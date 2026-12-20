import { NextResponse } from 'next/server';
const { authenticateWorkerAsync } = require('../../../../../lib/engines/worker');
const { listStock, applyDelivery } = require('../../../../../lib/engines/stock-delivery');
const { staffError } = require('../../../../../lib/staff-error');

export const dynamic = 'force-dynamic';

async function actorFor(request) {
  const session = await authenticateWorkerAsync(request);
  return { type: 'WORKER', id: session.worker.id, storeId: session.storeId };
}

export async function GET(request) {
  try {
    const data = await listStock(await actorFor(request));
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return staffError(error);
  }
}

export async function POST(request) {
  try {
    const actor = await actorFor(request);
    const data = await applyDelivery(actor, await request.json());
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return staffError(error);
  }
}
