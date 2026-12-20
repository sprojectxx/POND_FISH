import { NextResponse } from 'next/server';
const { authenticateWorkerAsync } = require('../../../../../../lib/engines/worker');
const { query } = require('../../../../../../lib/db/pool');
const { staffError } = require('../../../../../../lib/staff-error');

export const dynamic = 'force-dynamic';

export async function GET(request) {
  try {
    const { storeId } = await authenticateWorkerAsync(request);
    if (!storeId) return NextResponse.json({ success: false }, { status: 403 });
    // No pagination or customer data. A changing queue position must never look like a new order.
    const { rows } = await query(`
      SELECT id, booking_code, claimed_by, status FROM bookings
      WHERE store_id = $1 AND status IN ('CONFIRMED','PENDING_COLLECTION')
        AND (expires_at IS NULL OR expires_at > NOW()) AND is_demo IS NOT TRUE
      ORDER BY created_at, id`, [storeId]);
    return NextResponse.json({ storeId, orders: rows });
  } catch (error) {
    return staffError(error);
  }
}
