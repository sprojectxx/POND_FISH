import { NextResponse } from 'next/server';
const { authenticateWorkerAsync } = require('../../../../../../lib/engines/worker');
const { withTransaction } = require('../../../../../../lib/db/pool');
const { reviewReceipt } = require('../../../../../../lib/engines/counter-receipt');
const { staffError } = require('../../../../../../lib/staff-error');

export async function POST(request) {
  try {
    const { worker, storeId } = await authenticateWorkerAsync(request);
    const { receipt, customerId } = await request.json();
    const { quote } = await withTransaction(client => reviewReceipt(client, {
      receipt, customerId, workerId: worker.id, workerStoreId: storeId,
    }));
    return NextResponse.json({ success: true, data: quote });
  } catch (error) {
    return staffError(error);
  }
}
