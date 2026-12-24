/**
 * Customer Bookings Collection Endpoint
 * POST /api/v1/customer/bookings - Create online booking from cart with atomic reservation
 * GET /api/v1/customer/bookings - List authenticated customer's booking history
 * Traceability: PondFish API Spec (Section 37) & Core Engines Spec (Section 14)
 */

import { NextResponse } from 'next/server';
const { verifySessionToken } = require('../../../../../lib/engines/customer');
const { createBooking, listBookings } = require('../../../../../lib/engines/booking');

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

export async function GET(request) {
  try {
    const session = authenticateRequest(request);
    const { searchParams } = new URL(request.url);
    const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') || '50', 10)));
    const offset = Math.max(0, parseInt(searchParams.get('offset') || '0', 10));

    const bookings = await listBookings({
      customerId: session.customerId,
      limit,
      offset,
    });

    return NextResponse.json({
      success: true,
      data: bookings,
      count: bookings.length,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    if (error.code === 'UNAUTHORIZED') {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'UNAUTHORIZED',
            message: 'A valid customer authentication session is required to view bookings.',
          },
        },
        { status: 401 }
      );
    }

    console.error('[API ERROR] GET /api/v1/customer/bookings:', error.message);
    return NextResponse.json(
      {
        success: false,
        error: {
          code: 'BOOKINGS_FETCH_FAILED',
          message: 'Unable to retrieve customer bookings at this time.',
        },
      },
      { status: 500 }
    );
  }
}

/**
 * Deterministically extracts and validates client-supplied store identifier from request body.
 * Distinguishes between omitted store ID (Single-Store fallback allowed) and explicitly
 * supplied invalid/blank/conflicting store IDs (fail closed with 400 INVALID_STORE_ID).
 *
 * @param {object} body
 * @returns {{ omitted: boolean, storeId?: string }}
 */
function extractAndValidateStoreId(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { omitted: true };
  }

  const hasStoreId = Object.prototype.hasOwnProperty.call(body, 'storeId');
  const hasStore_id = Object.prototype.hasOwnProperty.call(body, 'store_id');

  if (!hasStoreId && !hasStore_id) {
    return { omitted: true };
  }

  // If both storeId and store_id are supplied, reject conflicting or invalid values
  if (hasStoreId && hasStore_id) {
    const valCamel = body.storeId;
    const valSnake = body.store_id;

    if (typeof valCamel !== 'string' || typeof valSnake !== 'string') {
      const err = new Error('Requested store ID must be a non-empty string.');
      err.code = 'INVALID_STORE_ID';
      err.status = 400;
      throw err;
    }

    const cleanCamel = valCamel.trim();
    const cleanSnake = valSnake.trim();

    if (!cleanCamel || !cleanSnake) {
      const err = new Error('Requested store ID cannot be blank.');
      err.code = 'INVALID_STORE_ID';
      err.status = 400;
      throw err;
    }

    if (cleanCamel !== cleanSnake) {
      const err = new Error('Conflicting storeId and store_id provided in request body.');
      err.code = 'INVALID_STORE_ID';
      err.status = 400;
      throw err;
    }

    return { omitted: false, storeId: cleanCamel };
  }

  const rawVal = hasStoreId ? body.storeId : body.store_id;

  if (rawVal === null || typeof rawVal !== 'string') {
    const err = new Error('Requested store ID must be a non-empty string.');
    err.code = 'INVALID_STORE_ID';
    err.status = 400;
    throw err;
  }

  const cleanVal = rawVal.trim();
  if (!cleanVal) {
    const err = new Error('Requested store ID cannot be blank.');
    err.code = 'INVALID_STORE_ID';
    err.status = 400;
    throw err;
  }

  return { omitted: false, storeId: cleanVal };
}

export async function POST(request) {
  try {
    const session = authenticateRequest(request);
    const rawBody = await request.json().catch(() => ({}));
    const body = (rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)) ? rawBody : {};

    const storeValidation = extractAndValidateStoreId(body);

    const bookingPayload = {
      customerId: session.customerId,
      paymentVerification: body.paymentVerification || null,
      isDemo: session.demo === true,
      demoItems: session.demo === true ? body.demoItems : undefined,
      webCheckout: body.webCheckout,
    };

    if (!storeValidation.omitted) {
      bookingPayload.storeId = storeValidation.storeId;
    }

    const booking = await createBooking(bookingPayload);

    return NextResponse.json(
      {
        success: true,
        data: booking,
        message: booking.is_demo ? 'Demo booking created. No payment or stock reservation was made.' : 'Online booking created and inventory reserved successfully.',
        timestamp: new Date().toISOString(),
      },
      { status: 201 }
    );
  } catch (error) {
    if (error.code === 'UNAUTHORIZED') {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'UNAUTHORIZED',
            message: 'A valid customer authentication session is required to create a booking.',
          },
        },
        { status: 401 }
      );
    }

    if (['EMPTY_CART', 'INVALID_DEMO_CART', 'INVALID_CART_SELECTION', 'QUANTITY_EXCEEDS_LIMIT'].includes(error.code)) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: error.code,
            message: error.message,
          },
        },
        { status: 400 }
      );
    }

    if (['SALES_INVALID_INPUT','PICKUP_UNAVAILABLE','RECOMMENDATION_UNAVAILABLE','SALES_NOT_READY'].includes(error.code)) return NextResponse.json({success:false,error:{code:error.code,message:error.message}}, {status:error.status || 409});
    if (error.code === 'CHECKOUT_CHANGED') {
      return NextResponse.json({ success: false, error: { code: error.code, message: error.message } }, { status: 409 });
    }

    if (error.code === 'INSUFFICIENT_INVENTORY') {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'INSUFFICIENT_INVENTORY',
            message: error.message,
            available: error.available,
            requested: error.requested,
            fishId: error.fishId,
          },
        },
        { status: 409 }
      );
    }

    if (error.code === 'PAYMENT_REQUIRED') {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'PAYMENT_REQUIRED',
            message: error.message,
            amount: error.amount,
          },
        },
        { status: 402 }
      );
    }

    if (error.code === 'PAYMENT_GATEWAY_NOT_CONFIGURED') {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'PAYMENT_GATEWAY_NOT_CONFIGURED',
            message: error.message,
            amount: error.amount,
          },
        },
        { status: 503 }
      );
    }

    if (error.code === 'PAYMENT_VERIFICATION_FAILED') {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'PAYMENT_VERIFICATION_FAILED',
            message: error.message,
          },
        },
        { status: 400 }
      );
    }

    if (error.code === 'FISH_UNAVAILABLE') {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'FISH_UNAVAILABLE',
            message: error.message,
            fishId: error.fishId,
          },
        },
        { status: 400 }
      );
    }

    if (error.code === 'INSUFFICIENT_SUBSCRIPTION_CREDIT') {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'INSUFFICIENT_SUBSCRIPTION_CREDIT',
            message: 'Your remaining subscription credit is insufficient for this order.',
          },
        },
        { status: 400 }
      );
    }

    if (error.code === 'WEEKLY_SUBSCRIPTION_LIMIT_EXCEEDED') {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'WEEKLY_SUBSCRIPTION_LIMIT_EXCEEDED',
            message: 'Your remaining weekly subscription fish allowance has been exceeded.',
          },
        },
        { status: 400 }
      );
    }

    if (error.code === 'SUBSCRIPTION_INACTIVE') {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'SUBSCRIPTION_INACTIVE',
            message: error.message || 'Your subscription is no longer active or has expired.',
          },
        },
        { status: 400 }
      );
    }

    if (error.code === 'CART_ALREADY_PROCESSED') {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'CART_ALREADY_PROCESSED',
            message: error.message || 'Cart has already been processed or is empty.',
          },
        },
        { status: 409 }
      );
    }

    if (error.code === 'CUSTOMER_BLOCKED') {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'CUSTOMER_BLOCKED',
            message: error.message,
          },
        },
        { status: 403 }
      );
    }

    if (error.code === 'PAYMENT_ALREADY_USED') {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'PAYMENT_ALREADY_USED',
            message: error.message,
          },
        },
        { status: 409 }
      );
    }

    if (['MISSING_PAYMENT_ORDER_ID', 'PAYMENT_ORDER_NOT_FOUND', 'PAYMENT_ORDER_ID_MISMATCH', 'PAYMENT_CURRENCY_MISMATCH'].includes(error.code)) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: error.code,
            message: error.message,
          },
        },
        { status: 400 }
      );
    }

    if (error.code === 'PAYMENT_AMOUNT_MISMATCH') {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'PAYMENT_AMOUNT_MISMATCH',
            message: error.message,
          },
        },
        { status: 400 }
      );
    }

    if (error.code === 'INVALID_STORE_ID') {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'INVALID_STORE_ID',
            message: error.message,
          },
        },
        { status: 400 }
      );
    }

    if (error.code === 'STORE_MISMATCH') {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'STORE_MISMATCH',
            message: error.message,
          },
        },
        { status: 403 }
      );
    }

    if (['STORE_CONFIG_UNAVAILABLE', 'STORE_CONFIG_INVALID', 'STORE_CONFIG_AMBIGUOUS', 'STORE_NOT_CONFIGURED'].includes(error.code)) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: error.code,
            message: error.message,
          },
        },
        { status: 500 }
      );
    }

    console.error('[API ERROR] POST /api/v1/customer/bookings:', error.message);
    return NextResponse.json(
      {
        success: false,
        error: {
          code: 'BOOKING_CREATION_FAILED',
          message: error.message || 'Unable to finalize booking reservation at this time.',
        },
      },
      { status: 500 }
    );
  }
}
