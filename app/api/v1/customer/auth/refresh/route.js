import { NextResponse } from 'next/server';
const { refreshCustomerSession } = require('../../../../../../lib/engines/customer');

export const dynamic = 'force-dynamic';

export async function POST(request) {
  try {
    const body = await request.json().catch(() => null);
    const data = await refreshCustomerSession(body?.refreshToken);
    return NextResponse.json(
      { success: true, data },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    const status = error.status || 401;
    return NextResponse.json(
      {
        success: false,
        error: {
          code: error.code || 'REFRESH_FAILED',
          message: error.message || 'Unable to refresh session.',
        },
      },
      { status, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
