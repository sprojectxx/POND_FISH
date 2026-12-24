'use strict';
const holds=require('./checkout-stock-holds');
const intents=require('../db/repositories/checkoutIntentRepository');
const unpack=x=>typeof x==='string'?JSON.parse(x):x;

// Called only after authenticated provider capture evidence. The same hold lock
// serializes check-status, webhook and expiry, independent of delivery IDs.
async function reconcileHeldPayment(client,params,createBooking) {
  const {orderId,paymentId,amountPaise,customerId,currency,invalidCapture,eventId,notes={}}=params;
  const hasSchema=await holds.supportsStockHolds(client);
  const h=hasSchema?await holds.lockByOrder(client,orderId):null;
  if(!h&&!notes.stockHoldId)return null; // Existing non-held intents keep their old recovery path.
  if(!/^order_[A-Za-z0-9]+$/.test(orderId)||!/^pay_[A-Za-z0-9]+$/.test(paymentId)||
    !Number.isSafeInteger(amountPaise)||amountPaise<=0)throw Object.assign(new Error('Invalid provider capture fields'),{code:'INVALID_RECOVERY_PARAMS'});
  if(!h){
    // Provider creation may have succeeded before process loss or a failed
    // binding transaction. The previously unseen provider ID is NEVER used to
    // reconstruct a booking, even if an unrelated legacy intent exists.
    if(hasSchema&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(notes.stockHoldId)){
      const {rows:[unbound]}=await client.query('SELECT * FROM checkout_stock_holds WHERE id=$1 FOR UPDATE',[notes.stockHoldId]);
      if(unbound&&!unbound.razorpay_order_id&&unbound.customer_id===customerId)
        await holds.markRefundRequired(client,{...unbound,razorpay_order_id:orderId},{paymentId,amountPaise,reason:'PROVIDER_ORDER_NOT_BOUND'});
    }
    await client.query(`INSERT INTO payments(id,booking_id,transaction_id,razorpay_order_id,razorpay_payment_id,amount,method,status,created_at)
       VALUES(gen_random_uuid(),NULL,NULL,$1,$2,$3,'RAZORPAY','REQUIRES_RECONCILIATION',NOW())
       ON CONFLICT (razorpay_order_id) DO NOTHING`,[orderId,paymentId,amountPaise/100]);
    return {success:false,status:'REQUIRES_RECONCILIATION',reason:'PROVIDER_ORDER_NOT_BOUND',orderId};
  }
  const intent=await intents.getIntentByOrderId(client,orderId,true);
  const summary=unpack(intent?.fee_breakdown);
  const mismatch=invalidCapture||currency!=='INR'||Number(h.amount_paise)!==amountPaise||
    !intent||intent.customer_id!==h.customer_id||Number(intent.amount_paise)!==amountPaise||intent.currency!=='INR'||
    summary?.stockHoldId!==h.id||summary?.flow!=='web_razorpay_test_v1'||(customerId&&customerId!==h.customer_id);
  const reconcile=async reason=>{
    await holds.markRefundRequired(client,h,{paymentId,amountPaise,reason});
    if(h.status!=='CONSUMED') {
      if(intent)await intents.markIntentRequiresReconciliation(client,orderId);
      // Preserve an existing confirmed payment. A previously failed attempt is
      // changed only if no booking was ever attached.
      await client.query(`INSERT INTO payments(id,booking_id,transaction_id,razorpay_order_id,razorpay_payment_id,amount,method,status,created_at)
       VALUES(gen_random_uuid(),NULL,NULL,$1,$2,$3,'RAZORPAY','REQUIRES_RECONCILIATION',NOW())
       ON CONFLICT (razorpay_order_id) DO UPDATE SET razorpay_payment_id=EXCLUDED.razorpay_payment_id,
       amount=EXCLUDED.amount,status='REQUIRES_RECONCILIATION' WHERE payments.booking_id IS NULL`,[orderId,paymentId,amountPaise/100]);
    }
    return {success:false,status:'REQUIRES_RECONCILIATION',reason,orderId};
  };
  if(h.status==='CONSUMED'){
    const {rows:[payment]}=await client.query("SELECT booking_id,razorpay_payment_id FROM payments WHERE razorpay_order_id=$1",[orderId]);
    if(!mismatch&&intent?.status==='COMPLETED'&&intent.booking_id&&payment?.booking_id===intent.booking_id&&payment.razorpay_payment_id===paymentId)
      return {success:true,status:'ALREADY_CONFIRMED',bookingId:intent.booking_id,orderId,paymentId};
    return reconcile('UNEXPECTED_CAPTURE_FOR_BOOKED_ORDER');
  }
  if(mismatch)return reconcile('CAPTURE_DOES_NOT_MATCH_HELD_INTENT');
  if(h.status!=='HELD'||!h.live)return reconcile('CAPTURE_AFTER_HOLD_EXPIRY_OR_RELEASE');
  if(!holds.sameItems(h.items,unpack(intent.cart_snapshot)))return reconcile('HOLD_ITEMS_MISMATCH');
  // All booking mutations, stock conversion, subscription and payment entries
  // share this savepoint. No partial booking or partial deduction can persist.
  await client.query('SAVEPOINT held_booking');
  try{
    const booking=await createBooking({
      customerId:h.customer_id, paymentVerification:{orderId,paymentId,source:'WEBHOOK'},
      checkoutSnapshot:{items:unpack(intent.cart_snapshot),summary,subscriptionCoverage:unpack(intent.subscription_snapshot)},client
    });
    if(!booking?.id)throw new Error('NO_BOOKING_RESULT');
    // Assert booking consumed the hold and marked the intent; refuse a stale
    // deployment of the booking engine that inadvertently reserved twice.
    const after=await holds.lockByOrder(client,orderId);
    const completed=await intents.getIntentByOrderId(client,orderId,true);
    if(after?.status!=='CONSUMED'||completed?.status!=='COMPLETED'||completed?.booking_id!==booking.id)
      throw new Error('HOLD_CONVERSION_NOT_COMPLETE');
    if(eventId)await client.query(`INSERT INTO webhook_events(id,event_id,event_type,processed_at)
      VALUES(gen_random_uuid(),$1,'payment.captured',NOW()) ON CONFLICT(event_id) DO NOTHING`,[eventId]);
    await client.query('RELEASE SAVEPOINT held_booking');
    return {success:true,status:'RECONCILED',bookingId:booking.id,bookingCode:booking.booking_code,customerId:h.customer_id,
      totalAmount:Number(booking.total_amount),expiresAt:booking.expires_at,orderId,paymentId};
  }catch(e){
    await client.query('ROLLBACK TO SAVEPOINT held_booking');
    await client.query('RELEASE SAVEPOINT held_booking');
    const reason=typeof e.code==='string'&&/^[A-Z_]{1,60}$/.test(e.code)?e.code:'BOOKING_CONVERSION_FAILED';
    return reconcile(reason);
  }
}
module.exports={reconcileHeldPayment};
