/**
 * Worker Transaction Details Endpoint
 * GET /api/v1/worker/transactions/[id]
 * Traceability: PondFish Worker Portal Spec (WP-10)
 * Retrieves authoritative transaction details, line items, customer info, and worker attribution
 * for the tablet completion & receipt screen.
 */

import { NextResponse } from 'next/server';
const { verifyWorkerSessionAsync, extractWorkerToken } = require('../../../../../../lib/engines/worker');
const workerRepository = require('../../../../../../lib/db/repositories/workerRepository');
const transactionRepository = require('../../../../../../lib/db/repositories/transactionRepository');
const billRepository = require('../../../../../../lib/db/repositories/billRepository');
const bookingRepository = require('../../../../../../lib/db/repositories/bookingRepository');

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

export async function GET(request, { params }) {
  try {
    const worker = await authenticateWorkerRequest(request);
    const workerStoreId = worker?.store_id || worker?.storeId || null;
    if (!workerStoreId) {
      return NextResponse.json(
        { success: false, error: { code: 'STORE_MISMATCH', message: 'Worker has no authoritative store assignment.' } },
        { status: 403 }
      );
    }

    const transactionId = params?.id;

    if (!transactionId) {
      return NextResponse.json(
        { success: false, error: { code: 'INVALID_ID', message: 'Transaction ID is required.' } },
        { status: 400 }
      );
    }

    const tx = await transactionRepository.getTransactionById(transactionId);
    if (!tx) {
      return NextResponse.json(
        { success: false, error: { code: 'TRANSACTION_NOT_FOUND', message: 'Transaction record not found.' } },
        { status: 404 }
      );
    }

    let receipt = null;
    let cashier = null;
    let billNumber = null;
    let resourceStoreId = null;
    if (tx.billId || tx.bill_id) {
      const bill = await billRepository.getBillById(tx.billId || tx.bill_id, null, true);
      if (bill) {
        receipt = bill.counter_receipt;
        cashier = { workerId: bill.worker_id, workerName: bill.worker_name };
        billNumber = bill.manual_bill_id || bill.bill_number;
        resourceStoreId = bill.store_id || null;
      }
    } else if (tx.bookingId || tx.booking_id) {
      const booking = await bookingRepository.findBookingById(tx.bookingId || tx.booking_id);
      if (booking) {
        resourceStoreId = booking.store_id || null;
      }
    }

    if (!resourceStoreId || String(resourceStoreId).trim() !== String(workerStoreId).trim()) {
      return NextResponse.json(
        { success: false, error: { code: 'STORE_MISMATCH', message: 'Worker is not authorized for this store resource.' } },
        { status: 403 }
      );
    }

    return NextResponse.json({
      success: true,
      data: {
        ...tx,
        billNumber: billNumber || tx.bookingCode || tx.transactionNumber,
        receipt,
        customerName: receipt?.walkInName || tx.customerName,
        workerAttribution: cashier || {
          workerId: worker.id,
          workerName: worker.name,
        },
      },
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    const status = error.status || (error.code === 'FORBIDDEN' ? 403 : error.code === 'UNAUTHORIZED' ? 401 : 500);
    console.error('[API ERROR] GET /api/v1/worker/transactions/[id]:', error.message);
    return NextResponse.json(
      {
        success: false,
        error: {
          code: error.code || 'TRANSACTION_FETCH_FAILED',
          message: error.message || 'Unable to retrieve transaction details.',
        },
      },
      { status }
    );
  }
}
