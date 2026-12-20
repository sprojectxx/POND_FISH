import { NextResponse } from 'next/server';
const { verifySessionToken } = require('../../../../../../../lib/engines/customer');
const { cancelBooking } = require('../../../../../../../lib/engines/booking');

export const dynamic = 'force-dynamic';

function authenticateRequest(request) {
  const authHeader = request.headers.get('authorization') || '';
  if (!authHeader.startsWith('Bearer ')) {
    const err = new Error('MISSING_BEARER_TOKEN');
    err.code = 'UNAUTHORIZED';
    throw err;
  }
  const token = authHeader.substring(7).trim();
  try {
    return verifySessionToken(token);
  } catch {
    const err = new Error('INVALID_SESSION_TOKEN');
    err.code = 'UNAUTHORIZED';
    throw err;
  }
}

export async function POST(request) {
  try {
    authenticateRequest(request);
    await cancelBooking();
  } catch (error) {
    const unauthorized = error.code === 'UNAUTHORIZED';
    return NextResponse.json({
      success: false,
      error: { code: error.code, message: unauthorized ? 'Authentication required.' : error.message },
    }, { status: unauthorized ? 401 : error.status || 500 });
  }
}
