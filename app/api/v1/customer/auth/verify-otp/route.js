import { NextResponse } from 'next/server';
const { verifyCustomerOtp, getRequestSource } = require('../../../../../../lib/engines/customer-otp');

export const dynamic = 'force-dynamic';

export async function POST(request) {
  try {
    const body = await request.json().catch(() => null);
    const data = await verifyCustomerOtp({
      mobileNumber: body?.mobileNumber,
      otp: body?.otp,
      source: getRequestSource(request),
    });
    return NextResponse.json({ success: true, data }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const status = error.status || 503;
    const headers = { 'Cache-Control': 'no-store' };
    if (error.retryAfterSeconds) headers['Retry-After'] = String(error.retryAfterSeconds);
    return NextResponse.json({
      success: false,
      error: {
        code: error.status ? error.code : 'SIGN_IN_UNAVAILABLE',
        message: error.status ? error.message : 'Customer sign-in is temporarily unavailable.',
      },
    }, { status, headers });
  }
}
