/**
 * Engine 12: Payment Recovery & Webhook Ingestion Engine
 * Traceability: PondFish Core Business Engines Spec (Section 19), API Spec (Section 31),
 * and Master PRD v2 (Section 12, 17)
 * Authoritative, idempotent reconciliation of asynchronous Razorpay payment webhooks.
 * Prevents double-charging, double-booking, and double-credit deduction under concurrent deliveries.
 */

const crypto = require('crypto');
const { getPool, query } = require('../db/pool');
const paymentEngine = require('./payment');
const bookingEngine = require('./booking');
const cartEngine = require('./cart');
const customerSubscriptionEngine = require('./customer-subscription');
const bookingRepository = require('../db/repositories/bookingRepository');
const checkoutIntentRepository = require('../db/repositories/checkoutIntentRepository');
const domainEventsEngine = require('./domain-events');
const auditEngine = require('./audit');
const {reconcileHeldPayment}=require('./held-payment-recovery');
const stockHolds=require('./checkout-stock-holds');

/**
 * Reconciles an asynchronously captured Razorpay payment with customer checkout
 * @param {object} params
 * @param {string} params.eventId - Unique Razorpay webhook event ID
 * @param {string} params.orderId - Razorpay order ID (e.g. order_xxx)
 * @param {string} params.paymentId - Razorpay payment ID (e.g. pay_xxx)
 * @param {number} params.amountPaise - Amount in paise from Razorpay
 * @param {string} [params.customerId] - Customer UUID from notes or intent
 * @param {object} [params.notes={}] - Additional notes from Razorpay entity
 * @param {object} [params.client] - Optional database client for transaction
 * @returns {Promise<object>} Reconciliation outcome
 */
async function reconcileCapturedPayment({
  eventId,
  orderId,
  paymentId,
  amountPaise,
  currency,
  invalidCapture=false,
  customerId,
  notes = {},
  client = null,
}) {
  if (!orderId || !paymentId || typeof amountPaise !== 'number') {
    const err = new Error('orderId, paymentId, and amountPaise are required for payment recovery.');
    err.code = 'INVALID_RECOVERY_PARAMS';
    err.status = 400;
    throw err;
  }

  const pool = client ? null : getPool();
  let dbClient = client || (await pool.connect());
  let clientError = false;
  const shouldManageTransaction = !client;

  try {
    if (shouldManageTransaction) {
      await dbClient.query('BEGIN');
    }

    // Held web orders have an independent, stricter state machine. Do not
    // fall through to the historical mutable/retry path for an expired hold.
    const held=await reconcileHeldPayment(dbClient,{eventId,orderId,paymentId,amountPaise,currency,customerId,invalidCapture,notes},bookingEngine.createBooking);
    if(held){
      if(shouldManageTransaction){
        await dbClient.query('COMMIT');try{dbClient.release();}catch{}dbClient=null;
        // Only a newly committed booking emits its normal operational event,
        // never a failed/repeated capture or a savepoint that rolled back.
        if(held.status==='RECONCILED')try{
          domainEventsEngine.emit('BOOKING_CREATED',{bookingId:held.bookingId,bookingCode:held.bookingCode,
            customerId:held.customerId,totalAmount:held.totalAmount,expiresAt:held.expiresAt});
        }catch(e){console.warn('[HELD BOOKING EVENT]',e.code||'EVENT_FAILED');}
      }
      return held;
    }

    // 1. Idempotency Check: Verify if webhook event was already completed successfully
    if (eventId) {
      const eventCheck = await dbClient.query(
        'SELECT id FROM webhook_events WHERE event_id = $1 LIMIT 1;',
        [eventId]
      );
      if (eventCheck.rows.length > 0) {
        if (shouldManageTransaction && dbClient) { await dbClient.query('COMMIT'); try { dbClient.release(); } catch (_) {} dbClient = null; }
        return {
          success: true,
          duplicate: true,
          status: 'EVENT_ALREADY_PROCESSED',
          eventId,
        };
      }
    }

    // 2. Concurrency Check: Verify if booking/payment was already confirmed by client app
    const paymentCheck = await dbClient.query(
      `SELECT id, booking_id, status FROM payments 
       WHERE razorpay_payment_id = $1 OR razorpay_order_id = $2 
       LIMIT 1 FOR UPDATE;`,
      [paymentId, orderId]
    );

    if (paymentCheck.rows.length > 0 && paymentCheck.rows[0].booking_id) {
      // Booking is already confirmed
      if (eventId) {
        await dbClient.query(
          `INSERT INTO webhook_events (id, event_id, event_type, processed_at)
           VALUES (gen_random_uuid(), $1, 'payment.captured', NOW())
           ON CONFLICT (event_id) DO NOTHING;`,
          [eventId]
        ).catch(() => {});
      }
      if (shouldManageTransaction && dbClient) { await dbClient.query('COMMIT'); try { dbClient.release(); } catch (_) {} dbClient = null; }
      return {
        success: true,
        status: 'ALREADY_CONFIRMED',
        bookingId: paymentCheck.rows[0].booking_id,
        paymentId,
        orderId,
      };
    }

    // 3. Resolve Customer Association
    const resolvedCustomerId = customerId || notes.customerId || notes.customer_id;
    if (!resolvedCustomerId) {
      // Payment captured on Razorpay but cannot be safely attributed to a customer
      await dbClient.query(
        `INSERT INTO payments (
          id, booking_id, transaction_id, razorpay_order_id, razorpay_payment_id,
          amount, method, status, created_at
        ) VALUES (
          gen_random_uuid(), NULL, NULL, $1, $2, $3, 'RAZORPAY', 'REQUIRES_RECONCILIATION', NOW()
        ) ON CONFLICT (razorpay_order_id) DO UPDATE SET 
          razorpay_payment_id = EXCLUDED.razorpay_payment_id,
          status = 'REQUIRES_RECONCILIATION';`,
        [orderId, paymentId, amountPaise / 100]
      );

      if (shouldManageTransaction && dbClient) { await dbClient.query('COMMIT'); try { dbClient.release(); } catch (_) {} dbClient = null; }

      try {
        await auditEngine.recordAuditLog({
          actorType: 'SYSTEM',
          actorId: 'webhook-engine',
          action: 'PAYMENT_ORPHANED_MISSING_CUSTOMER',
          entityType: 'PAYMENT',
          entityId: orderId,
          payload: { orderId, paymentId, amountPaise },
        });
      } catch (e) {}

      return {
        success: false,
        code: 'MISSING_CUSTOMER_ID',
        status: 'REQUIRES_RECONCILIATION',
        message: 'Payment captured on gateway but missing customerId in metadata notes.',
      };
    }

    // 4. Immutable Checkout Intent Verification (Phase 2J-K)
    // Never reconstruct checkout from a mutable cart when an immutable snapshot is required
    let checkoutIntent = await checkoutIntentRepository.getIntentByOrderId(dbClient, orderId, true);

    if (!checkoutIntent) {
      // Immutable checkout intent is not available.
      // Reconstructing from mutable cart is unsafe and prohibited.
      // Safely record payment in payments table with status 'REQUIRES_RECONCILIATION'
      await dbClient.query(
        `INSERT INTO payments (
          id, booking_id, transaction_id, razorpay_order_id, razorpay_payment_id,
          amount, method, status, created_at
        ) VALUES (
          gen_random_uuid(), NULL, NULL, $1, $2, $3, 'RAZORPAY', 'REQUIRES_RECONCILIATION', NOW()
        ) ON CONFLICT (razorpay_order_id) DO UPDATE SET 
          razorpay_payment_id = EXCLUDED.razorpay_payment_id,
          status = 'REQUIRES_RECONCILIATION';`,
        [orderId, paymentId, amountPaise / 100]
      );

      if (shouldManageTransaction && dbClient) { await dbClient.query('COMMIT'); try { dbClient.release(); } catch (_) {} dbClient = null; }

      try {
        await auditEngine.recordAuditLog({
          actorType: 'SYSTEM',
          actorId: 'webhook-engine',
          action: 'PAYMENT_PENDING_MANUAL_RECONCILIATION',
          entityType: 'PAYMENT',
          entityId: orderId,
          payload: {
            orderId,
            paymentId,
            amountPaise,
            customerId: resolvedCustomerId,
            reason: 'IMMUTABLE_CHECKOUT_INTENT_NOT_FOUND',
          },
        });
      } catch (e) {}

      return {
        success: true,
        status: 'REQUIRES_RECONCILIATION',
        reason: 'IMMUTABLE_CHECKOUT_INTENT_NOT_FOUND',
        message: 'Payment received safely but requires reconciliation: durable checkout_intents table is pending migration 0018. Mutable cart reconstruction refused to prevent inventory or credit corruption.',
        orderId,
        paymentId,
        customerId: resolvedCustomerId,
      };
    }

    // 5. Immutable Intent Recovery Path (when Migration 0018 is active)
    if (checkoutIntent.status === 'COMPLETED' && checkoutIntent.booking_id) {
      if (shouldManageTransaction && dbClient) { await dbClient.query('COMMIT'); try { dbClient.release(); } catch (_) {} dbClient = null; }
      return {
        success: true,
        status: 'ALREADY_CONFIRMED',
        bookingId: checkoutIntent.booking_id,
        orderId,
        paymentId,
      };
    }

    if (amountPaise !== checkoutIntent.amount_paise) {
      await checkoutIntentRepository.markIntentRequiresReconciliation(dbClient, orderId);
      await dbClient.query(
        `INSERT INTO payments (
          id, booking_id, transaction_id, razorpay_order_id, razorpay_payment_id,
          amount, method, status, created_at
        ) VALUES (
          gen_random_uuid(), NULL, NULL, $1, $2, $3, 'RAZORPAY', 'REQUIRES_RECONCILIATION', NOW()
        ) ON CONFLICT (razorpay_order_id) DO UPDATE SET 
          razorpay_payment_id = EXCLUDED.razorpay_payment_id,
          status = 'REQUIRES_RECONCILIATION';`,
        [orderId, paymentId, amountPaise / 100]
      );

      if (shouldManageTransaction && dbClient) { await dbClient.query('COMMIT'); try { dbClient.release(); } catch (_) {} dbClient = null; }
      return {
        success: true,
        status: 'REQUIRES_RECONCILIATION',
        reason: 'PAYMENT_AMOUNT_MISMATCH',
        expectedPaise: checkoutIntent.amount_paise,
        receivedPaise: amountPaise,
      };
    }

    // Atomically transition intent to PROCESSING with crash recovery and bounded retry
    const claimedIntent = await checkoutIntentRepository.claimIntentForProcessing(dbClient, orderId);
    if (!claimedIntent) {
      if (checkoutIntent.status === 'PROCESSING') {
        if (shouldManageTransaction && dbClient) { await dbClient.query('COMMIT'); try { dbClient.release(); } catch (_) {} dbClient = null; }
        return {
          success: true,
          status: 'PROCESSING_IN_PROGRESS',
          orderId,
        };
      }
      if (checkoutIntent.retry_count >= 3) {
        await checkoutIntentRepository.markIntentRequiresReconciliation(dbClient, orderId);
        if (shouldManageTransaction && dbClient) { await dbClient.query('COMMIT'); try { dbClient.release(); } catch (_) {} dbClient = null; }
        return {
          success: false,
          status: 'REQUIRES_RECONCILIATION',
          error: 'MAX_RETRIES_EXCEEDED',
          orderId,
        };
      }
    }

    const secret = process.env.RAZORPAY_KEY_SECRET;
    const generatedSig = secret
      ? crypto.createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex')
      : 'WEBHOOK_VERIFIED';

    // Reconstruct booking strictly from the immutable intent snapshot (never mutable cart)
    // Execute all booking mutations inside the SAME unified ACID transaction client
    const booking = await bookingEngine.createBooking({
      customerId: checkoutIntent.customer_id,
      paymentVerification: {
        orderId,
        paymentId,
        signature: generatedSig,
        razorpayOrderId: orderId,
        razorpayPaymentId: paymentId,
        razorpaySignature: generatedSig,
        source: 'WEBHOOK',
      },
      checkoutSnapshot: {
        items: typeof checkoutIntent.cart_snapshot === 'string'
          ? JSON.parse(checkoutIntent.cart_snapshot)
          : checkoutIntent.cart_snapshot,
        summary: typeof checkoutIntent.fee_breakdown === 'string'
          ? JSON.parse(checkoutIntent.fee_breakdown)
          : checkoutIntent.fee_breakdown,
        subscriptionCoverage: checkoutIntent.subscription_snapshot
          ? (typeof checkoutIntent.subscription_snapshot === 'string'
              ? JSON.parse(checkoutIntent.subscription_snapshot)
              : checkoutIntent.subscription_snapshot)
          : null,
      },
      client: dbClient,
    });

    // Record webhook event inside the SAME atomic transaction
    if (eventId) {
      await dbClient.query(
        `INSERT INTO webhook_events (id, event_id, event_type, processed_at)
         VALUES (gen_random_uuid(), $1, 'payment.captured', NOW())
         ON CONFLICT (event_id) DO NOTHING;`,
        [eventId]
      ).catch(() => {});
    }

    // Commit ALL changes atomically (intent completion, booking, items, inventory, payment, webhook event)
    if (shouldManageTransaction && dbClient) {
      await dbClient.query('COMMIT');
      try { dbClient.release(); } catch (_) {}
      dbClient = null;
    }

    return {
      success: true,
      status: 'RECONCILED',
      bookingId: booking.id,
      bookingCode: booking.booking_code,
      orderId,
      paymentId,
      customerId: checkoutIntent.customer_id,
    };
  } catch (err) {
    if (shouldManageTransaction && dbClient) {
      try {
        await dbClient.query('ROLLBACK');
      } catch (rbErr) {
        clientError = true;
      }
    }
    // Flag intent for reconciliation if business processing failed (e.g. out of stock)
    if (orderId) {
      await checkoutIntentRepository.markIntentRequiresReconciliation(orderId).catch(() => {});
    }
    console.error('[WEBHOOK PAYMENT RECOVERY ERROR]', err.message);
    throw err;
  } finally {
    if (shouldManageTransaction && dbClient) {
      try {
        dbClient.release(clientError ? true : undefined);
      } catch (_) {}
      dbClient = null;
    }
  }
}

/**
 * Ingest, verify, and orchestrate raw Razorpay webhook payload
 * @param {object} params
 * @param {string|Buffer} params.rawBody - Raw request body
 * @param {string} params.signature - Value of 'x-razorpay-signature' header
 * @param {string} [params.secret] - Optional secret override for testing
 * @returns {Promise<object>} Processing result
 */
async function processRazorpayWebhook({ rawBody, signature, secret = null }) {
  if (!signature) {
    const err = new Error('Missing x-razorpay-signature header.');
    err.code = 'MISSING_SIGNATURE';
    err.status = 400;
    throw err;
  }

  const webhookSecret = secret || process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!webhookSecret) {
    const err = new Error('Razorpay webhook secret is not configured in this server environment.');
    err.code = 'WEBHOOK_SECRET_NOT_CONFIGURED';
    err.status = 503;
    throw err;
  }

  // Authoritative timing-safe HMAC signature verification
  const isValid = paymentEngine.verifyWebhookSignature(rawBody, signature, webhookSecret);
  if (!isValid) {
    const err = new Error('Invalid Razorpay webhook signature.');
    err.code = 'INVALID_SIGNATURE';
    err.status = 400;
    throw err;
  }

  let event;
  try {
    event = typeof rawBody === 'string' ? JSON.parse(rawBody) : JSON.parse(rawBody.toString('utf8'));
  } catch (parseErr) {
    const err = new Error('Malformed webhook payload JSON.');
    err.code = 'MALFORMED_PAYLOAD';
    err.status = 400;
    throw err;
  }

  const eventId = event.event_id || event.id;
  const eventType = event.event;

  // Documented event filtering
  if (eventType === 'payment.captured' || eventType === 'order.paid') {
    const paymentEntity = event.payload?.payment?.entity;
    const orderEntity = event.payload?.order?.entity;

    const orderId = paymentEntity?.order_id || orderEntity?.id;
    const paymentId = paymentEntity?.id;
    const amountPaise = paymentEntity?.amount || orderEntity?.amount_paid;
    const customerId = paymentEntity?.notes?.customerId || orderEntity?.notes?.customerId;
    const notes = paymentEntity?.notes || orderEntity?.notes || {};

    // Validate that payment is genuinely captured (not merely authorized)
    if (paymentEntity && paymentEntity.status !== 'captured' && eventType !== 'order.paid') {
      return {
        success: true,
        status: 'IGNORED_UNCAPTURED',
        message: `Payment status is "${paymentEntity.status}". Only captured payments are booked.`,
      };
    }

    return await reconcileCapturedPayment({
      currency:paymentEntity?.currency || orderEntity?.currency,
      invalidCapture:!paymentEntity || paymentEntity.status!=='captured' || Number(paymentEntity.amount_refunded||0)!==0,
      eventId,
      orderId,
      paymentId,
      amountPaise,
      customerId,
      notes,
    });
  }

  if (eventType === 'payment.failed') {
    const paymentEntity = event.payload?.payment?.entity;
    if (paymentEntity && paymentEntity.order_id) {
      // A failed attempt is not terminal for a held order and must never
      // overwrite a subsequently captured, booked or reconciliation payment.
      const pool=getPool();
      if(await stockHolds.supportsStockHolds(pool)){
        const {rows:[held]}=await pool.query('SELECT id FROM checkout_stock_holds WHERE razorpay_order_id=$1',[paymentEntity.order_id]);
        if(held)return {success:true,status:'HELD_ATTEMPT_FAILED'};
      }
      await query(
        `INSERT INTO payments (
          id, booking_id, transaction_id, razorpay_order_id, razorpay_payment_id,
          amount, method, status, created_at
        ) VALUES (
          gen_random_uuid(), NULL, NULL, $1, $2, $3, 'RAZORPAY', 'FAILED', NOW()
        ) ON CONFLICT (razorpay_order_id) DO UPDATE SET status = 'FAILED';`,
        [paymentEntity.order_id, paymentEntity.id || null, (paymentEntity.amount || 0) / 100]
      ).catch(() => {});
    }

    if (eventId) {
      await query(
        `INSERT INTO webhook_events (id, event_id, event_type, processed_at)
         VALUES (gen_random_uuid(), $1, 'payment.failed', NOW())
         ON CONFLICT (event_id) DO NOTHING;`,
        [eventId]
      ).catch(() => {});
    }

    return {
      success: true,
      event: 'payment.failed',
      acknowledged: true,
    };
  }

  return {
    success: true,
    event: eventType,
    ignored: true,
    message: `Event type "${eventType}" is not relevant to checkout lifecycle.`,
  };
}

module.exports = {
  name: 'PaymentRecoveryEngine',
  reconcileCapturedPayment,
  processRazorpayWebhook,
};
