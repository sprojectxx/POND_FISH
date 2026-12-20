import { NextResponse } from 'next/server';
const { authenticateAdminAsync } = require('../../../../../lib/auth/admin-auth');
const { listStock, applyDelivery } = require('../../../../../lib/engines/stock-delivery');
const { staffError } = require('../../../../../lib/staff-error');

export const dynamic = 'force-dynamic';

async function actorFor(request) {
  const admin = await authenticateAdminAsync(request);
  return { type: 'ADMIN', id: admin.id };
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
