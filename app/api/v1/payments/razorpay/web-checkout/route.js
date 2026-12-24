import { NextResponse } from 'next/server';

const { verifySessionToken } = require('../../../../../../lib/engines/customer');
const { previewCheckout } = require('../../../../../../lib/engines/booking');
const { createRazorpayOrder } = require('../../../../../../lib/engines/payment');
const { reconcileCapturedPayment } = require('../../../../../../lib/engines/payment-recovery');
const intents = require('../../../../../../lib/db/repositories/checkoutIntentRepository');
const { findBookingById } = require('../../../../../../lib/db/repositories/bookingRepository');
const { getPool } = require('../../../../../../lib/db/pool');
const holds = require('../../../../../../lib/engines/checkout-stock-holds');
const { isWebRazorpayTestEnabled } = require('../../../../../../lib/engines/web-razorpay-test');

export const dynamic = 'force-dynamic';

const namespace = 'web_razorpay_test_v1';
const validOrderId = id => typeof id === 'string' && /^order_[A-Za-z0-9]+$/.test(id);
const validPaymentId = id => typeof id === 'string' && /^pay_[A-Za-z0-9]+$/.test(id);
const unpack = data => typeof data === 'string' ? JSON.parse(data) : data;
const reply = (data, status = 200) => NextResponse.json({ success: true, data }, { status });
const fail = (code, message, status) => NextResponse.json({ success: false, error: { code, message } }, { status });

// Provider requests run only after a committed hold. The server never exposes
// an order ID until its exact amount, owner, immutable quote and hold are bound.
async function start(session, body) {
  if (!Array.isArray(body.items) || !body.items.length || body.items.length > 50 || typeof body.quoteKey !== 'string' || (body.tender!==undefined&&body.tender!=='ONLINE')) {
    return fail('INVALID_CART_SELECTION', 'Review your cart before starting a test payment.', 400);
  }
  const pool=getPool();
  if(!await holds.supportsStockHolds(pool))return fail('PAYMENT_HOLDS_NOT_READY','Online checkout is not enabled yet.',503);
  await holds.sweepStockHolds(pool);
  let staged, preview, paise;
  const transaction=async(work)=>{
    const client=await pool.connect();let broken=false;
    try{await client.query('BEGIN');const result=await work(client);await client.query('COMMIT');return result;}
    catch(e){try{await client.query('ROLLBACK');}catch{broken=true;}throw e;}
    finally{client.release(broken);}
  };
  try {
    const resumed=await transaction(async client=>{
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',[namespace+':'+session.customerId]);
      const pending=await client.query(`SELECT i.razorpay_order_id,i.amount_paise,i.currency,i.fee_breakdown,i.status,
        h.expires_at AS hold_expires_at, h.status AS hold_status FROM checkout_intents i
        LEFT JOIN checkout_stock_holds h ON h.razorpay_order_id=i.razorpay_order_id
        WHERE i.customer_id=$1 AND i.fee_breakdown->>'flow'=$2 AND i.status<>'COMPLETED'
        AND (h.id IS NULL OR h.status IN ('HELD','REFUND_REQUIRED') OR (h.status='RELEASED' AND h.unpaid_checked_at IS NULL)) ORDER BY i.created_at DESC LIMIT 1`,[session.customerId,namespace]);
      const previous=pending.rows[0];
      if(previous)return {orderId:previous.razorpay_order_id,amount:Number(previous.amount_paise),currency:previous.currency,keyId:process.env.RAZORPAY_KEY_ID,
        expiresAt:previous.hold_expires_at,
        resumeOnly:unpack(previous.fee_breakdown)?.originalQuoteKey!==body.quoteKey||previous.status!=='CREATED'||previous.hold_status!=='HELD'};
      const {rows:[inFlight]}=await client.query("SELECT id FROM checkout_stock_holds WHERE customer_id=$1 AND status='HELD' FOR UPDATE",[session.customerId]);
      if(inFlight)throw Object.assign(new Error('Your payment checkout is still preparing. Try again shortly.'),{code:'PAYMENT_START_PENDING',status:409});
      preview=await previewCheckout(session.customerId,{webItems:body.items,salesSelection:body.salesSelection,client,includePaymentSnapshot:true,tender:'ONLINE',allowHeldPayment:true});
      if(preview.webQuoteKey!==body.quoteKey||!preview.inventory.isAvailable)
        throw Object.assign(new Error('Price, stock or credit changed. Review your cart again.'),{code:'CHECKOUT_CHANGED',status:409});
      if(preview.salesSnapshot?.pickup && preview.salesSnapshot.scheduleMode!=='configured')
        throw Object.assign(new Error('Choose standard pickup or pay at pickup for this scheduled window.'),{code:'PICKUP_UNAVAILABLE',status:409});
      paise=Math.round(preview.summary.finalPayableAmount*100);
      if(!Number.isSafeInteger(paise)||paise<=0)throw Object.assign(new Error('No online payment is due for this cart.'),{code:'NO_PAYMENT_REQUIRED',status:409});
      staged=await holds.createHold(client,{customerId:session.customerId,items:preview.items,amountPaise:paise});
      return null;
    });
    if(resumed)return reply(resumed);
    let order;
    try{
      order=await createRazorpayOrder({amount:paise/100,currency:'INR',receipt:'pf_test_'+staged.id.replaceAll('-',''),
        notes:{type:'WEB_CHECKOUT_TEST',customerId:session.customerId,stockHoldId:staged.id}});
      if(!validOrderId(order.orderId)||order.amount!==paise||order.currency!=='INR'||order.keyId!==process.env.RAZORPAY_KEY_ID)
        throw new Error('Unexpected test order response');
    }catch(e){
      // No provider order ID was ever handed to the browser.
      await transaction(client=>holds.releaseUnbound(client,staged.id));
      throw e;
    }
    const bound=await transaction(async client=>{
      const h=await holds.bindOrder(client,{id:staged.id,customerId:session.customerId,orderId:order.orderId,amountPaise:paise});
      // Do not overwrite any pre-existing provider ID.
      if(await intents.getIntentByOrderId(client,order.orderId,true))throw new Error('Duplicate provider order');
      const saved=await intents.createIntent(client,{razorpayOrderId:order.orderId,customerId:session.customerId,
        cartSnapshot:preview.items.map(item=>({...item,quantity:item.quantityKg})),subscriptionSnapshot:preview.paymentSnapshot,
        feeBreakdown:{...preview.summary,salesSnapshot:preview.salesSnapshot,flow:namespace,originalQuoteKey:preview.webQuoteKey,stockHoldId:staged.id},
        amountPaise:paise,currency:'INR'});
      if(!saved)throw new Error('Checkout intent not saved');
      return h;
    });
    return reply({orderId:order.orderId,amount:paise,currency:'INR',keyId:order.keyId,expiresAt:bound.expires_at},201);
  }catch(error){
    if(['SALES_INVALID_INPUT','PICKUP_UNAVAILABLE','RECOMMENDATION_UNAVAILABLE','SALES_NOT_READY','CHECKOUT_CHANGED','NO_PAYMENT_REQUIRED',
        'PAYMENT_START_PENDING','PAYMENT_HOLD_EXPIRED','INSUFFICIENT_INVENTORY'].includes(error.code))
      return fail(error.code,error.message,error.status||409);
    if(['EMPTY_CART','INVALID_CART_SELECTION'].includes(error.code))return fail(error.code,'Review your cart and try again.',400);
    throw error;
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
    if(unpack(intent.fee_breakdown)?.stockHoldId) {
      const pool=getPool();
      const {rows:[h]}=await pool.query("SELECT status,expires_at,expires_at>clock_timestamp() AS live FROM checkout_stock_holds WHERE razorpay_order_id=$1",[body.orderId]);
      if(!h||h.status==='REFUND_REQUIRED')return fail('PAYMENT_RECONCILIATION_REQUIRED','Payment needs staff review. Do not pay again.',409);
      if(h.status!=='HELD'||!h.live) {
        await holds.sweepStockHolds(pool);
        if(!pending)await pool.query(`UPDATE checkout_stock_holds SET unpaid_checked_at=clock_timestamp()
          WHERE razorpay_order_id=$1 AND status='RELEASED'`,[body.orderId]);
        // An authorized/processing payment may still capture later. Do not
        // invite a second payment while the provider reports it in progress.
        return reply({status:pending?'pending':'expired'});
      }
      return reply({status:pending?'pending':'unpaid',expiresAt:h.expires_at,
        ...(!pending?{retryOrder:{orderId:body.orderId,amount:Number(intent.amount_paise),currency:intent.currency,keyId:process.env.RAZORPAY_KEY_ID,expiresAt:h.expires_at}}:{})});
    }
    return reply({ status: pending ? 'pending' : 'unpaid' });
  }
  if (captured.length !== 1 || !validPaymentId(captured[0].id)
    || captured[0].order_id !== body.orderId || captured[0].currency !== 'INR'
    || captured[0].amount !== Number(intent.amount_paise) || Number(captured[0].amount_refunded || 0) !== 0) {
    if(unpack(intent.fee_breakdown)?.stockHoldId) {
      for(const payment of captured) {
        if(validPaymentId(payment.id)&&payment.order_id===body.orderId&&Number.isSafeInteger(payment.amount)&&payment.amount>0)
          await reconcileCapturedPayment({orderId:body.orderId,paymentId:payment.id,amountPaise:payment.amount,
            currency:payment.currency,customerId:session.customerId,invalidCapture:true});
      }
    }
    return fail('PAYMENT_RECONCILIATION_REQUIRED', 'The test payment needs review. Do not pay again.', 409);
  }

  const result = await reconcileCapturedPayment({
    orderId: body.orderId, paymentId: captured[0].id, amountPaise: captured[0].amount,
    customerId: session.customerId, currency: captured[0].currency,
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
