import { NextResponse } from 'next/server';

const { verifySessionToken } = require('../../../../../../lib/engines/customer');
const { previewCheckout } = require('../../../../../../lib/engines/booking');
const { createRazorpayOrder } = require('../../../../../../lib/engines/payment');
const { reconcileCapturedPayment } = require('../../../../../../lib/engines/payment-recovery');
const intents = require('../../../../../../lib/db/repositories/checkoutIntentRepository');
const { findBookingById } = require('../../../../../../lib/db/repositories/bookingRepository');
const { getPool } = require('../../../../../../lib/db/pool');
const { isWebRazorpayTestEnabled } = require('../../../../../../lib/engines/web-razorpay-test');

export const dynamic = 'force-dynamic';

const namespace = 'web_razorpay_test_v1';
const validOrderId = id => typeof id === 'string' && /^order_[A-Za-z0-9]+$/.test(id);
const validPaymentId = id => typeof id === 'string' && /^pay_[A-Za-z0-9]+$/.test(id);
const unpack = data => typeof data === 'string' ? JSON.parse(data) : data;
const reply = (data, status = 200) => NextResponse.json({ success: true, data }, { status });
const fail = (code, message, status) => NextResponse.json({ success: false, error: { code, message } }, { status });

async function start(session, body) {
  if (!Array.isArray(body.items) || !body.items.length || body.items.length > 50 || typeof body.quoteKey !== 'string') {
    return fail('INVALID_CART_SELECTION', 'Review your cart before starting a test payment.', 400);
  }
  const client = await getPool().connect();
  let rollbackError = false;
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [namespace + ':' + session.customerId]);
    const pending = await client.query(
      "SELECT razorpay_order_id, amount_paise, currency, fee_breakdown, status FROM checkout_intents WHERE customer_id = $1 AND fee_breakdown->>'flow' = $2 AND status <> 'COMPLETED' ORDER BY created_at DESC LIMIT 1",
      [session.customerId, namespace]
    );
    const previous = pending.rows[0];
    if (previous) {
      await client.query('COMMIT');
      return reply({
        orderId: previous.razorpay_order_id,
        amount: Number(previous.amount_paise),
        currency: previous.currency,
        keyId: process.env.RAZORPAY_KEY_ID,
        resumeOnly: unpack(previous.fee_breakdown)?.originalQuoteKey !== body.quoteKey || previous.status !== 'CREATED',
      });
    }

    const preview = await previewCheckout(session.customerId, { webItems: body.items, includePaymentSnapshot: true });
    if (preview.webQuoteKey !== body.quoteKey || !preview.inventory.isAvailable) {
      await client.query('ROLLBACK');
      return fail('CHECKOUT_CHANGED', 'Price, stock, or credit changed. Review your cart again.', 409);
    }

    const amount = preview.summary.finalPayableAmount;
    const paise = Math.round(amount * 100);
    if (!Number.isSafeInteger(paise) || paise <= 0) {
      await client.query('ROLLBACK');
      return fail('NO_PAYMENT_REQUIRED', 'No online payment is due for this cart.', 409);
    }

    const order = await createRazorpayOrder({
      amount, currency: 'INR',
      receipt: 'pf_test_' + crypto.randomUUID().replaceAll('-', ''),
      notes: { type: 'WEB_CHECKOUT_TEST', customerId: session.customerId },
    });
    if (!validOrderId(order.orderId) || order.amount !== paise || order.currency !== 'INR'
      || order.keyId !== process.env.RAZORPAY_KEY_ID) throw new Error('Unexpected test order response');

    const saved = await intents.createIntent(client, {
      razorpayOrderId: order.orderId, customerId: session.customerId,
      cartSnapshot: preview.items.map(item => ({ ...item, quantity: item.quantityKg })),
      subscriptionSnapshot: preview.paymentSnapshot,
      feeBreakdown: { ...preview.summary, flow: namespace, originalQuoteKey: preview.webQuoteKey },
      amountPaise: paise, currency: 'INR',
    });
    if (!saved) throw new Error('Checkout intent not saved');
    await client.query('COMMIT');
    return reply({ orderId: order.orderId, amount: paise, currency: 'INR', keyId: order.keyId }, 201);
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { rollbackError = true; }
    if (['EMPTY_CART', 'INVALID_CART_SELECTION'].includes(error.code)) return fail(error.code, 'Review your cart and try again.', 400);
    throw error;
  } finally {
    client.release(rollbackError);
  }
}

async function check(session, body) {
  if (!validOrderId(body.orderId)) return fail('INVALID_TEST_ORDER', 'Invalid test payment order.', 400);
  const intent = await intents.getIntentByOrderId(body.orderId);
  if (!intent || intent.customer_id !== session.customerId || unpack(intent.fee_breakdown)?.flow !== namespace) {
    return fail('TEST_ORDER_NOT_FOUND', 'Test payment order not found.', 404);
  }

  if (intent.status === 'COMPLETED' && intent.booking_id) {
    const booking = await findBookingById(intent.booking_id, session.customerId);
    if (!booking) throw new Error('Confirmed booking not found');
    return reply({ status: 'confirmed', booking });
  }

  // Read captured status and the amount from Razorpay directly; no browser payment claims are trusted.
  const authorization = Buffer.from(process.env.RAZORPAY_KEY_ID + ':' + process.env.RAZORPAY_KEY_SECRET).toString('base64');
  const response = await fetch('https://api.razorpay.com/v1/orders/' + encodeURIComponent(body.orderId) + '/payments', {
    headers: { Authorization: 'Basic ' + authorization },
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error('Could not check test payment status');
  const data = await response.json();
  if (!Array.isArray(data.items)) throw new Error('Unexpected payment status response');

  const captured = data.items.filter(payment => payment.status === 'captured');
  if (captured.length === 0) {
    const pending = data.items.some(payment => !['failed', 'refunded'].includes(payment.status));
    return reply({ status: pending ? 'pending' : 'unpaid' });
  }
  if (captured.length !== 1 || !validPaymentId(captured[0].id)
    || captured[0].order_id !== body.orderId || captured[0].currency !== 'INR'
    || captured[0].amount !== Number(intent.amount_paise) || Number(captured[0].amount_refunded || 0) !== 0) {
    return fail('PAYMENT_RECONCILIATION_REQUIRED', 'The test payment needs review. Do not pay again.', 409);
  }

  const result = await reconcileCapturedPayment({
    orderId: body.orderId, paymentId: captured[0].id, amountPaise: captured[0].amount,
    customerId: session.customerId,
  });
  if (!result.bookingId) {
    if (result.status === 'PROCESSING_IN_PROGRESS') return reply({ status: 'pending' });
    return fail('PAYMENT_RECONCILIATION_REQUIRED', 'The test payment was captured but booking needs review. Do not pay again.', 409);
  }
  const booking = await findBookingById(result.bookingId, session.customerId);
  if (!booking) throw new Error('Confirmed booking not found');
  return reply({ status: 'confirmed', booking });
}

export async function POST(request) {
  if (!isWebRazorpayTestEnabled()) return fail('TEST_CHECKOUT_DISABLED', 'Test payments are not enabled here.', 404);

  let session;
  try {
    const auth = request.headers.get('authorization') || '';
    if (!auth.startsWith('Bearer ')) throw new Error('Missing session');
    session = verifySessionToken(auth.slice(7).trim());
    if (!session?.customerId) throw new Error('Invalid session');
  } catch {
    return fail('UNAUTHORIZED', 'Sign in to continue.', 401);
  }
  if (session.demo) return fail('DEMO_PAYMENT_DISABLED', 'Use a regular test customer to test payments.', 403);

  try {
    const body = await request.json().catch(() => ({}));
    if (body?.action === 'start') return await start(session, body);
    if (body?.action === 'check') return await check(session, body);
    return fail('INVALID_ACTION', 'Invalid payment request.', 400);
  } catch {
    return fail('TEST_PAYMENT_UNAVAILABLE', 'Could not complete the test payment step. If you already paid, check its status before trying again.', 503);
  }
}
