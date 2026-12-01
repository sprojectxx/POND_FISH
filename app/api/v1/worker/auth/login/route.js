/**
 * Worker Login Endpoint
 * POST /api/v1/worker/auth/login
 * Traceability: PondFish API Spec & Worker Portal Spec (WP-01, Section 9)
 * Authenticates store worker via mobile number and password.
 */

import { NextResponse } from 'next/server';
const { authenticateWorker } = require('../../../../../../lib/engines/worker');

export const dynamic = 'force-dynamic';

export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}));
    const { mobileNumber, password } = body;

    if (!mobileNumber || !password) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'INVALID_CREDENTIALS',
            message: 'Mobile number and password are required.',
          },
        },
        { status: 400 }
      );
    }

    const result = await authenticateWorker({ mobileNumber, password });

    // Authentication token is strictly delivered via secure HttpOnly cookie.
    // The JSON response payload never discloses session tokens to browser JavaScript,
    // regardless of arbitrary request-body parameters or caller-supplied headers.
    const responseData = {
      worker: result.worker,
      sessionId: result.sessionId,
    };

    const response = NextResponse.json(
      {
        success: true,
        data: responseData,
        message: 'Worker signed in successfully.',
        timestamp: new Date().toISOString(),
      },
      { status: 200 }
    );

    // Set secure production-grade worker session cookie for page navigation and SSR
    response.cookies.set('worker_session', result.token, {
      path: '/',
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 12 * 60 * 60, // 12 hours
    });

    return response;
  } catch (error) {
    if (error.code === 'RATE_LIMIT_EXCEEDED') {
      return NextResponse.json(
        { success: false, error: { code: error.code, message: error.message } },
        { status: 429, headers: { 'Retry-After': String(error.remainingSeconds) } }
      );
    }

    if (error.code === 'WORKER_ACCOUNT_DISABLED') {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'WORKER_ACCOUNT_DISABLED',
            message: error.message,
          },
        },
        { status: 403 }
      );
    }

    if (error.code === 'INVALID_CREDENTIALS' || error.code === 'INVALID_MOBILE_NUMBER') {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: error.code,
            message: error.message,
          },
        },
        { status: 401 }
      );
    }

    console.error('[API ERROR] POST /api/v1/worker/auth/login:', error.message);
    return NextResponse.json(
      {
        success: false,
        error: {
          code: 'LOGIN_FAILED',
          message: 'Unable to sign in at this time. Please try again.',
        },
      },
      { status: 500 }
    );
  }
}
