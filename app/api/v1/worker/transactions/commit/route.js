/**
 * Worker Counter Physical Purchase Commit & Financial Finalization Endpoint
 * POST /api/v1/worker/transactions/commit
 * Traceability: PondFish Worker Portal Spec (WP-09) & Master PRD v2 (Sections 6, 7, 11)
 * 
 * Invokes authoritative single engine: finalizePhysicalPurchaseAtomic() from pos-finalization.js.
 * Passes verified worker ID, customer ID, items, and supports CASH (worker-assisted only)
 * and RAZORPAY online payments. Enforces duplicate bill protection and ledger atomicity.
 */

import { NextResponse } from 'next/server';
const { verifyWorkerSessionAsync, extractWorkerToken } = require('../../../../../../lib/engines/worker');
const workerRepository = require('../../../../../../lib/db/repositories/workerRepository');
const customerRepository = require('../../../../../../lib/db/repositories/customerRepository');
const billRepository = require('../../../../../../lib/db/repositories/billRepository');
const { finalizePhysicalPurchaseAtomic } = require('../../../../../../lib/engines/pos-finalization');

export const dynamic = 'force-dynamic';

async function authenticateWorkerRequest(request) {
  const token = extractWorkerToken(request);
  if (!token) {
    const err = new Error('A valid worker authentication token is required.');
    err.code = 'UNAUTHORIZED';
    err.status = 401;
    throw err;
  }

  const session = await verifyWorkerSessionAsync(token);
  return session.worker;
}

export async function POST(request) {
  try {
    const worker = await authenticateWorkerRequest(request);
    const body = await request.json().catch(() => ({}));

    const {
      billId,
      customerId,
      paymentMethod = 'CASH',
      razorpayPaymentId = null,
      razorpayOrderId = null,
      razorpaySignature = null,
      items = [],
    } = body;

    if (body.receipt) {
      const transaction = await finalizePhysicalPurchaseAtomic({
        workerId: worker.id, workerStoreId: worker.store_id, customerId: customerId || null,
        paymentMethod, receipt: body.receipt, quote: body.quote, confirmed: body.confirmed,
      });
      return NextResponse.json({ success: true, data: transaction });
    }

    if (!billId) {
      return NextResponse.json(
        { success: false, error: { code: 'BILL_ID_REQUIRED', message: 'Bill ID is required to finalize transaction.' } },
        { status: 400 }
      );
    }

    if (!customerId) {
      return NextResponse.json(
        { success: false, error: { code: 'CUSTOMER_ID_REQUIRED', message: 'Customer ID is required to finalize transaction.' } },
        { status: 400 }
      );
    }

    // Verify bill exists
    const bill = await billRepository.getBillById(billId);
    if (!bill) {
      return NextResponse.json(
        { success: false, error: { code: 'BILL_NOT_FOUND', message: 'Bill record not found.' } },
        { status: 404 }
      );
    }

    // Authoritative Invariant: Customer on the bill MUST match the requested customer
    if (bill.customer_id && customerId && bill.customer_id !== customerId) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'CUSTOMER_BILL_MISMATCH',
            message: 'The requested customer does not match the customer associated with this bill.',
          },
        },
        { status: 403 }
      );
    }

    const authoritativeCustomerId = bill.customer_id || customerId;

    // Verify customer exists
    const customer = await customerRepository.findCustomerById(authoritativeCustomerId);
    if (!customer) {
      return NextResponse.json(
        { success: false, error: { code: 'CUSTOMER_NOT_FOUND', message: 'The specified customer could not be found.' } },
        { status: 404 }
      );
    }

    // Worker Store Scoping: Enforce explicit, non-empty store identity on both worker and bill
    const effectiveWorkerStore = typeof worker?.storeId === 'string' ? worker.storeId.trim() : (typeof worker?.store_id === 'string' ? worker.store_id.trim() : '');
    const effectiveBillStore = typeof bill.store_id === 'string' ? bill.store_id.trim() : '';

    if (!effectiveWorkerStore || !effectiveBillStore || effectiveWorkerStore !== effectiveBillStore) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'STORE_MISMATCH',
            message: 'Unauthorized: Missing or mismatched store identity for checkout.',
          },
        },
        { status: 403 }
      );
    }

    // Call authoritative business engine with worker ID and store ID
    const transaction = await finalizePhysicalPurchaseAtomic({
      billId,
      customerId: authoritativeCustomerId,
      workerId: worker.id,
      workerStoreId: effectiveWorkerStore,
      paymentMethod: paymentMethod.toUpperCase(),
      razorpayPaymentId,
      razorpayOrderId,
      razorpaySignature,
      items,
    });

    return NextResponse.json({
      success: true,
      data: {
        ...transaction,
        worker: {
          id: worker.id,
          name: worker.name,
        },
      },
      message: 'In-store transaction finalized successfully.',
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    let status = error.status || 500;
    if (error.code === 'UNAUTHORIZED' || error.code === 'SESSION_EXPIRED' || error.code === 'SESSION_REVOKED' || error.code === 'WORKER_NOT_FOUND') status = 401;
    else if (error.code === 'FORBIDDEN' || error.code === 'WORKER_ACCOUNT_DISABLED' || error.code === 'CUSTOMER_BILL_MISMATCH' || error.code === 'STORE_MISMATCH') status = 403;
    else if (error.code === 'BILL_NOT_FOUND' || error.code === 'CUSTOMER_NOT_FOUND') status = 404;
    else if (['BILL_ALREADY_PROCESSED', 'INSUFFICIENT_INVENTORY', '23505'].includes(error.code)) status = 409;
    else if (error.code === '22P02') status = 400;
    else if (error.code === 'BILL_NUMBER_MISSING' || error.code === 'INVALID_PAYMENT_SIGNATURE' || error.code === 'PAYMENT_REQUIRED' || error.code === 'BILL_ID_REQUIRED' || error.code === 'CUSTOMER_ID_REQUIRED' || error.code === 'BILL_REVIEW_REQUIRED' || error.code === 'INVALID_ITEM_QUANTITY' || error.code === 'INVALID_FISH_ITEM' || error.code === 'NO_ITEMS_FOUND') status = 400;

    console.error('[API ERROR] POST /api/v1/worker/transactions/commit:', error.message);
    return NextResponse.json(
      {
        success: false,
        error: {
          code: error.code || 'TRANSACTION_COMMIT_FAILED',
          message: status >= 500 ? 'Unable to finalize transaction.' : error.message,
        },
      },
      { status }
    );
  }
}
