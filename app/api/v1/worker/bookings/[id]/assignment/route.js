import { NextResponse } from 'next/server';
const { authenticateWorkerAsync } = require('../../../../../../../lib/engines/worker');
const { assignOrder, assignmentOptions } = require('../../../../../../../lib/engines/order-assignment');
const { staffError } = require('../../../../../../../lib/staff-error');

export const dynamic = 'force-dynamic';

async function actorFor(request) {
  const session = await authenticateWorkerAsync(request);
  return { type: 'WORKER', id: session.worker.id, storeId: session.storeId };
}

export async function GET(request, { params }) {
  try {
    const data = await assignmentOptions(params.id, await actorFor(request));
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return staffError(error);
  }
}

export async function POST(request, { params }) {
  try {
    const actor = await actorFor(request);
    await assignOrder(params.id, actor, await request.json());
    return NextResponse.json({ success: true });
  } catch (error) {
    return staffError(error);
  }
}
