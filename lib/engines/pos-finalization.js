/**
 * Engine 13: In-Store POS Checkout & Financial Ledger Engine
 * Traceability: PondFish Core Business Engines Specification v1 (Sections 18, 33),
 *               API Specification v1 (Sections 33, 80), Master PRD v2 (Sections 6, 11)
 * 
 * Responsibilities:
 * 1. Atomically finalize physical store purchase transactions.
 * 2. Enforce duplicate bill protection under row lock (FOR UPDATE).
 * 3. Atomic deduction of physical counter inventory (inventory_ledger SALE).
 * 4. Atomic deduction of subscription credit (subscription_credit_ledger DEBIT_BILL).
 * 5. Atomic recording of weekly quantity usage (subscription_usage_ledger BILL_USAGE).
 * 6. Update bill status to PROCESSED.
 * 7. Emit TRANSACTION_COMPLETED domain event for real-time TV broadcast.
 * 8. Customer transaction notification dispatch.
 */

const { withTransaction } = require('../db/pool');
const billRepository = require('../db/repositories/billRepository');
const transactionRepository = require('../db/repositories/transactionRepository');
const inventoryRepository = require('../db/repositories/inventoryRepository');
const subscriptionRepository = require('../db/repositories/subscriptionRepository');
const fishRepository = require('../db/repositories/fishRepository');
const { calculateSubscriptionCoverage } = require('./customer-subscription');
const paymentEngine = require('./payment');
const { reviewReceipt, reject } = require('./counter-receipt');
const domainEventsEngine = require('./domain-events');
const { sendNotificationToCustomer } = require('./notifications');
const auditEngine = require('./audit');

/**
 * Execute atomic finalization of a physical in-store purchase
 * @param {object} params
 * @param {string} params.billId
 * @param {string} params.customerId
 * @param {string} [params.workerId]
 * @param {string} [params.workerStoreId]
 * @param {string} [params.paymentMethod] - 'RAZORPAY' | 'SUBSCRIPTION_ONLY'
 * @param {string} [params.razorpayPaymentId]
 * @param {string} [params.razorpayOrderId]
 * @param {string} [params.razorpaySignature]
 * @param {Array<object>} [params.items] - Optional customer/worker confirmed items
 * @returns {Promise<object>} Authoritative transaction record
 */
async function finalizePhysicalPurchaseAtomic({
  billId,
  customerId,
  workerId = null,
  workerStoreId = null,
  paymentMethod = 'RAZORPAY',
  razorpayPaymentId = null,
  razorpayOrderId = null,
  razorpaySignature = null,
  items = [],
  receipt = null,
  confirmed = false,
  quote = null,
}) {
  if (receipt && (!workerId || confirmed !== true || billId || paymentMethod !== 'CASH')) {
    reject('Explicit worker confirmation is required.');
  }
  if (!receipt && (!billId || !customerId)) {
    throw new Error('billId and customerId are required for physical purchase finalization.');
  }

  // Execute within atomic PostgreSQL transaction
  const finalizedTransaction = await withTransaction(async (client) => {
    let reviewed;
    if (receipt) {
      reviewed = await reviewReceipt(client, { receipt, customerId, workerId, workerStoreId, lockForSale: true });
      if (Object.entries(reviewed.quote).some(([key, value]) => value !== quote?.[key])) {
        reject('Payment changed. Review the receipt again.', 409);
      }
      const created = await billRepository.createBill(client, {
        customerId, imageUrl: null, billNumber: reviewed.billNumber,
        status: 'CONFIRMED', workerId, storeId: workerStoreId,
      });
      billId = created.id;
      await client.query('UPDATE bills SET counter_receipt=$1 WHERE id=$2', [reviewed.metadata, billId]);
    }

    // 1. Lock bill row with FOR UPDATE
    const billLockSql = `
      SELECT * FROM bills
      WHERE id = $1
      FOR UPDATE;
    `;
    const billLockRes = await client.query(billLockSql, [billId]);
    if (billLockRes.rows.length === 0) {
      const err = new Error('Bill record not found.');
      err.code = 'BILL_NOT_FOUND';
      throw err;
    }

    const bill = billLockRes.rows[0];

    // Authoritative Invariant: Customer on the bill MUST match the requested customer.
    // Strictly enforced for both customer self-checkout and worker-assisted counter sales.
    if (bill.customer_id && customerId && bill.customer_id !== customerId) {
      const err = new Error('The customer associated with this bill does not match the requested customer.');
      err.code = 'CUSTOMER_BILL_MISMATCH';
      err.status = 403;
      throw err;
    }

    if (!workerId && bill.customer_id !== customerId) {
      const err = new Error('Unauthorized to finalize this bill.');
      err.code = 'FORBIDDEN';
      err.status = 403;
      throw err;
    }

    // Worker store isolation: Enforce strict, non-empty store matching for worker-assisted checkouts
    if (workerId) {
      const effectiveWorkerStore = typeof workerStoreId === 'string' ? workerStoreId.trim() : '';
      const effectiveBillStore = typeof bill.store_id === 'string' ? bill.store_id.trim() : '';

      if (!effectiveWorkerStore) {
        const err = new Error('Forbidden: Authenticated worker lacks a valid store assignment.');
        err.code = 'STORE_MISMATCH';
        err.status = 403;
        throw err;
      }

      if (!effectiveBillStore) {
        const err = new Error('Forbidden: Bill record lacks a valid store assignment.');
        err.code = 'STORE_MISMATCH';
        err.status = 403;
        throw err;
      }

      if (effectiveWorkerStore !== effectiveBillStore) {
        const err = new Error('Forbidden: Unauthorized cross-store transaction. Bill belongs to a different store.');
        err.code = 'STORE_MISMATCH';
        err.status = 403;
        throw err;
      }
    }

    const authoritativeCustomerId = bill.customer_id || customerId;
    if (!authoritativeCustomerId && !reviewed) {
      const err = new Error('A customer must be associated with the bill to finalize.');
      err.code = 'CUSTOMER_ID_REQUIRED';
      err.status = 400;
      throw err;
    }

    if (bill.status === 'PROCESSED') {
      const err = new Error('This bill has already been processed successfully.');
      err.code = 'BILL_ALREADY_PROCESSED';
      err.status = 409;
      throw err;
    }

    // Invariant (Integration Spec §8.4): AI/OCR extraction alone is never authoritative for financial or inventory mutations.
    // The bill must be in a verified human-reviewed state (CONFIRMED or MANUALLY_VERIFIED).
    if (bill.status !== 'CONFIRMED' && bill.status !== 'MANUALLY_VERIFIED') {
      const err = new Error('Bill requires human review and confirmation before checkout can be finalized.');
      err.code = 'BILL_REVIEW_REQUIRED';
      err.status = 400;
      throw err;
    }

    const effectiveBillNumber = bill.manual_bill_id || bill.bill_number;
    if (!effectiveBillNumber) {
      const err = new Error('A valid Bill ID is required before checkout. Please enter the Bill ID.');
      err.code = 'BILL_NUMBER_MISSING';
      err.status = 400;
      throw err;
    }

    // 2. Concurrency-safe atomic serialization on effectiveBillNumber
    // Acquires transaction-scoped PostgreSQL advisory lock to serialize race conditions across different bill records
    await client.query('SELECT pg_advisory_xact_lock(hashtext(\'bill_checkout:\' || UPPER($1)));', [effectiveBillNumber]);

    // 3. Duplicate bill check
    const isDuplicate = await billRepository.isBillNumberAlreadyProcessed(effectiveBillNumber, billId, client);
    if (isDuplicate) {
      const err = new Error('This bill has already been processed successfully.');
      err.code = 'BILL_ALREADY_PROCESSED';
      err.status = 409;
      throw err;
    }

    // 3. Resolve fish cuts against catalog
    const resolvedItems = reviewed?.items || [];
    if (!reviewed && Array.isArray(items) && items.length > 0) {
      for (const it of items) {
        const fish = await fishRepository.getFishById(it.fishId || it.fish_id, client);
        if (!fish) {
          const err = new Error(`Item specifies unknown fish: ${it.fishId || it.fish_id}.`);
          err.code = 'INVALID_FISH_ITEM';
          err.status = 400;
          throw err;
        }
        const qty = Number(it.quantityKg ?? it.quantity);
        if (!Number.isFinite(qty) || qty <= 0 || Number(qty.toFixed(3)) !== qty) {
          const err = new Error('Invalid item quantity. Quantity must be greater than zero.');
          err.code = 'INVALID_ITEM_QUANTITY';
          err.status = 400;
          throw err;
        }
        const unitPrice = parseFloat(fish.unit_price ?? fish.unitPrice ?? 0);
        resolvedItems.push({
          fishId: fish.id,
          fishName: fish.name,
          quantity: qty,
          quantityKg: qty,
          unitPrice,
          subtotal: parseFloat((qty * unitPrice).toFixed(2)),
        });
      }
    }

    if (resolvedItems.length === 0) {
      const err = new Error('No fish items identified for this bill. Please review and specify items.');
      err.code = 'NO_ITEMS_FOUND';
      err.status = 400;
      throw err;
    }

    const grossTotal = resolvedItems.reduce((acc, it) => acc + (it.subtotal || 0), 0);

    // 4. Server-authoritative subscription coverage recalculation
    const subResult = reviewed?.coverage || await calculateSubscriptionCoverage({
      customerId: authoritativeCustomerId,
      cartItems: resolvedItems,
      lockForSale: true,
      client,
    });

    const extraPayable = subResult.extraPayableAmount || 0;
    const fees = reviewed?.fees || paymentEngine.calculatePaymentFees(extraPayable);
    const finalAmount = fees.finalPayable;

    // 5. Payment Validation
    let authoritativePaymentMethod = 'RAZORPAY';
    if (finalAmount === 0) {
      authoritativePaymentMethod = 'SUBSCRIPTION_ONLY';
    } else {
      if (paymentMethod === 'CASH' && workerId) {
        authoritativePaymentMethod = 'CASH';
      } else {
        authoritativePaymentMethod = 'RAZORPAY';
      }

      if (authoritativePaymentMethod === 'RAZORPAY') {
        // Enforce genuine server-side Razorpay credentials
        if (!paymentEngine.isRazorpayConfigured()) {
          const err = new Error('Razorpay credentials are not configured on this environment. Online payment cannot be completed.');
          err.code = 'PAYMENT_GATEWAY_NOT_CONFIGURED';
          err.amount = finalAmount;
          throw err;
        }

        // Require genuine order ID, payment ID, and signature
        if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
          const err = new Error('Payment required. Please complete online checkout through Razorpay.');
          err.code = 'PAYMENT_REQUIRED';
          err.amount = finalAmount;
          throw err;
        }

        // Cryptographic HMAC-SHA256 signature verification
        const isValidSignature = paymentEngine.verifyPaymentSignature({
          orderId: razorpayOrderId,
          paymentId: razorpayPaymentId,
          signature: razorpaySignature,
        });
        if (!isValidSignature) {
          const err = new Error('Razorpay payment signature verification failed.');
          err.code = 'INVALID_PAYMENT_SIGNATURE';
          throw err;
        }

        // Verify that the Razorpay order corresponds to the expected server-calculated amount
        const razorpayOrder = await paymentEngine.getRazorpayOrder(razorpayOrderId);
        if (!razorpayOrder) {
          const err = new Error('Razorpay order could not be retrieved or verified.');
          err.code = 'PAYMENT_ORDER_NOT_FOUND';
          throw err;
        }

        if (razorpayOrder.id !== razorpayOrderId) {
          const err = new Error(`Payment order ID mismatch. Expected: ${razorpayOrderId}, Order: ${razorpayOrder.id}.`);
          err.code = 'PAYMENT_ORDER_ID_MISMATCH';
          throw err;
        }

        if (!razorpayOrder.currency || razorpayOrder.currency.toUpperCase() !== 'INR') {
          const err = new Error(`Payment currency mismatch. Expected: INR, Order: ${razorpayOrder.currency || 'UNKNOWN'}.`);
          err.code = 'PAYMENT_CURRENCY_MISMATCH';
          throw err;
        }

        const expectedPaise = Math.round(finalAmount * 100);

        if (typeof razorpayOrder.amount !== 'number' || razorpayOrder.amount !== expectedPaise) {
          const err = new Error(`Payment amount mismatch. Expected: ₹${finalAmount}, Order: ₹${((razorpayOrder.amount || 0) / 100).toFixed(2)}.`);
          err.code = 'PAYMENT_AMOUNT_MISMATCH';
          err.expectedAmount = finalAmount;
          err.orderAmount = (razorpayOrder.amount || 0) / 100;
          throw err;
        }

        // Prevent payment reuse: ensure neither razorpay_payment_id nor razorpay_order_id has already been used
        const existingPaymentRes = await client.query(
          `SELECT id FROM payments 
           WHERE razorpay_payment_id = $1 
              OR ($2::text IS NOT NULL AND razorpay_order_id = $2) 
           LIMIT 1;`,
          [razorpayPaymentId, razorpayOrderId || null]
        );
        if (existingPaymentRes.rows.length > 0) {
          const err = new Error('This Razorpay payment or order has already been applied to another transaction.');
          err.code = 'PAYMENT_ALREADY_USED';
          throw err;
        }
      }
    }

    // 6. Deduct Physical Counter Inventory (SALE in inventory_ledger)
    for (const item of [...resolvedItems].sort((a, b) => a.fishId.localeCompare(b.fishId))) {
      await inventoryRepository.deductPhysicalInventoryAtomic(client, {
        fishId: item.fishId,
        quantityKg: item.quantityKg,
        billNumber: effectiveBillNumber,
        transactionNumber: null,
        workerId,
      });
    }

    // 7. Atomic Transaction & Line Items Record
    const transaction = await transactionRepository.createPhysicalTransactionAtomic(client, {
      billId: bill.id,
      customerId: authoritativeCustomerId,
      workerId,
      totalBillAmount: parseFloat(grossTotal.toFixed(2)),
      subQtyCoveredKg: subResult.coveredQuantityKg,
      subCreditUsed: subResult.subCreditUsed,
      extraAmountPayable: extraPayable,
      razorpayGatewayFee: fees.gatewayFee,
      gstOnFee: fees.feeGst,
      finalPaidAmount: finalAmount,
      paymentMethod: authoritativePaymentMethod,
      status: 'COMPLETED',
      items: resolvedItems,
    });

    if (reviewed && transaction.items.some((line, i) => Number(line.quantity_kg) !== resolvedItems[i].quantityKg)) {
      reject('Transaction cannot store that weight exactly.');
    }

    // Record verified payment in payments table
    if (authoritativePaymentMethod === 'RAZORPAY') {
      await client.query(
        `INSERT INTO payments (
          id, transaction_id, booking_id, razorpay_order_id, razorpay_payment_id, razorpay_signature, amount, method, status, created_at
        ) VALUES (
          gen_random_uuid(), $1, NULL, $2, $3, $4, $5, 'RAZORPAY', 'SUCCESS', NOW()
        )`,
        [transaction.id, razorpayOrderId, razorpayPaymentId, razorpaySignature, finalAmount]
      );
    }

    // 8. Deduct Subscription Credit & Record Usage (if applicable)
    if (subResult.hasActiveSubscription && subResult.subscription?.subscriptionId) {
      const subId = subResult.subscription.subscriptionId;

      if (subResult.subCreditUsed > 0) {
        await subscriptionRepository.recordBillCreditDeduction(client, {
          subscriptionId: subId,
          transactionId: transaction.id,
          amount: subResult.subCreditUsed,
        });
      }

      // Record weekly usage for each covered item
      for (const item of subResult.itemBreakdown || []) {
        if (item.coveredQty > 0) {
          await subscriptionRepository.recordBillWeeklyUsage(client, {
            subscriptionId: subId,
            fishId: item.fishId,
            quantityKg: item.coveredQty,
          });
        }
      }
    }

    // 9. Update Bill Status to PROCESSED
    await billRepository.updateBillStatus(client, bill.id, 'PROCESSED', workerId);

    return {
      ...transaction,
      customerId: authoritativeCustomerId,
      billNumber: effectiveBillNumber,
      billImageUrl: bill.image_url,
      storeId: workerId ? (workerStoreId ? String(workerStoreId).trim() : null) : (bill.store_id ? String(bill.store_id).trim() : null),
      subscriptionCoverage: subResult,
      fees,
    };
  });

  // 10. Post-commit side effects: Domain Events & Realtime Notifications
  const postCommitCustomerId = finalizedTransaction.customer_id || finalizedTransaction.customerId || customerId;

  try {
    domainEventsEngine.emit('TRANSACTION_COMPLETED', {
      transactionId: finalizedTransaction.id,
      billNumber: finalizedTransaction.billNumber,
      billId,
      customerId: postCommitCustomerId,
      storeId: finalizedTransaction.storeId || null,
      finalPaidAmount: finalizedTransaction.final_paid_amount || finalizedTransaction.finalPaidAmount,
      timestamp: new Date().toISOString(),
    });
  } catch (eventErr) {
    console.warn('[POS FINALIZATION] TV broadcast event warning:', eventErr.message);
  }

  try {
    if (postCommitCustomerId) await sendNotificationToCustomer({
      customerId: postCommitCustomerId,
      title: 'Counter Purchase Successful',
      message: `Your transaction of ₹${finalizedTransaction.final_paid_amount || finalizedTransaction.finalPaidAmount} for Bill ${finalizedTransaction.billNumber} has been completed.`,
      type: 'BOOKING',
      data: {
        transactionId: finalizedTransaction.id,
        billId,
      },
    });
  } catch (notifErr) {
    console.warn('[POS FINALIZATION] Customer notification warning:', notifErr.message);
  }

  // 11. Authoritative immutable audit trail
  try {
    await auditEngine.recordAuditLog({
      actorType: workerId ? 'WORKER' : 'CUSTOMER',
      actorId: workerId || postCommitCustomerId,
      action: 'TRANSACTION_FINALIZED',
      entityType: 'TRANSACTION',
      entityId: finalizedTransaction.id,
      payload: {
        billNumber: finalizedTransaction.billNumber,
        billId,
        customerId: postCommitCustomerId,
        workerId: workerId || null,
        totalBillAmount: finalizedTransaction.total_bill_amount || finalizedTransaction.totalBillAmount,
        finalPaidAmount: finalizedTransaction.final_paid_amount || finalizedTransaction.finalPaidAmount,
        paymentMethod: finalizedTransaction.payment_method || finalizedTransaction.paymentMethod || 'CASH',
      },
    });
  } catch (auditErr) {
    console.warn('[POS FINALIZATION] Audit logging warning:', auditErr.message);
  }

  return finalizedTransaction;
}

module.exports = {
  name: 'POSFinalizationEngine',
  finalizePhysicalPurchaseAtomic,
};
