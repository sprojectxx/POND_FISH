'use strict';

// Each hold is created and committed before the provider is contacted. All stock
// changes, state transitions and booking conversion use the caller's transaction.
const inventory = require('./inventory');
const HOLD_MINUTES = 12;
const fail = (code,message,status=409) => Object.assign(new Error(message),{code,status});
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const quantities = items => {
  if (!Array.isArray(items) || !items.length || items.length>51) throw fail('INVALID_HOLD_ITEMS','Review your order.');
  const seen=new Set();
  return items.map(item=>{
    const fishId=String(item.fishId??item.fish_id??'').toLowerCase();
    const quantity=Number(item.quantityKg??item.quantity_kg??item.quantity);
    const grams=Math.round(quantity*1000);
    if (!uuid.test(fishId)||seen.has(fishId)||!Number.isSafeInteger(grams)||grams<1||
        Math.abs(quantity*1000-grams)>0.000001) throw fail('INVALID_HOLD_ITEMS','Review your order.');
    seen.add(fishId);
    return {fishId,quantity:grams/1000};
  }).sort((a,b)=>a.fishId.localeCompare(b.fishId));
};
const sameItems=(a,b)=>JSON.stringify(quantities(a))===JSON.stringify(quantities(b));
async function supportsStockHolds(db) {
  const {rows:[r]}=await db.query("SELECT to_regclass('public.checkout_stock_holds') IS NOT NULL AS supported");
  return r?.supported===true;
}
async function createHold(client,{customerId,items,amountPaise}) {
  if(!Number.isSafeInteger(amountPaise)||amountPaise<=0) throw fail('INVALID_HOLD_AMOUNT','Review your order.');
  const normalized=quantities(items);
  const {rows:[h]}=await client.query(`INSERT INTO checkout_stock_holds(customer_id,items,amount_paise,expires_at)
    VALUES ($1,$2::jsonb,$3,clock_timestamp()+($4*interval '1 minute')) RETURNING *`,
    [customerId,JSON.stringify(normalized),amountPaise,HOLD_MINUTES]);
  await inventory.reserveItemsAtomic(client,normalized,{bookingCode:'PAYMENT-HOLD:'+h.id});
  return h;
}
async function lockByOrder(client,orderId) {
  const {rows:[h]}=await client.query(`SELECT *,expires_at>clock_timestamp() AS live FROM checkout_stock_holds
    WHERE razorpay_order_id=$1 FOR UPDATE`,[orderId]);
  return h??null;
}
async function bindOrder(client,{id,customerId,orderId,amountPaise}) {
  const {rows:[h]}=await client.query(`UPDATE checkout_stock_holds SET razorpay_order_id=$3,updated_at=clock_timestamp()
    WHERE id=$1 AND customer_id=$2 AND status='HELD' AND expires_at>clock_timestamp()
      AND amount_paise=$4 AND razorpay_order_id IS NULL RETURNING *`,[id,customerId,orderId,amountPaise]);
  if(!h)throw fail('PAYMENT_HOLD_EXPIRED','The stock hold expired. Review your order before paying.');
  return h;
}
// Strictly refuse a corrupt aggregate rather than silently releasing somebody
// else's stock. The hold row lock prevents duplicate releases.
async function releaseLocked(client,h,reason) {
  if(h.status!=='HELD') return false;
  for(const item of quantities(h.items)){
    const {rows:[row]}=await client.query('SELECT reserved_quantity FROM inventory WHERE fish_id=$1 FOR UPDATE',[item.fishId]);
    if(!row||Number(row.reserved_quantity)<item.quantity)throw fail('HOLD_INVENTORY_MISMATCH','Reserved stock requires staff review.',500);
    await inventory.releaseItemsAtomic(client,[item],{bookingCode:'PAYMENT-HOLD:'+h.id,reason});
  }
  await client.query(`UPDATE checkout_stock_holds SET status='RELEASED',release_reason=$2,updated_at=clock_timestamp()
    WHERE id=$1 AND status='HELD'`,[h.id,reason]);
  return true;
}
async function releaseUnbound(client,id) {
  const {rows:[h]}=await client.query('SELECT * FROM checkout_stock_holds WHERE id=$1 AND razorpay_order_id IS NULL FOR UPDATE',[id]);
  if(!h)return false;
  return releaseLocked(client,h,'PROVIDER_ORDER_NOT_BOUND');
}
async function consumeForBooking(client,{orderId,customerId,items,required=null,verifiedCapture=false}) {
  if(!await supportsStockHolds(client)) {
    if(required)throw fail('PAYMENT_RECONCILIATION_REQUIRED','Payment stock hold is unavailable.');
    return false;
  }
  const h=await lockByOrder(client,orderId);
  if(!h) {
    if(required)throw fail('PAYMENT_RECONCILIATION_REQUIRED','Payment stock hold is missing.');
    return false;
  }
  if(!verifiedCapture||required!==h.id||h.customer_id!==customerId||!sameItems(h.items,items))
    throw fail('PAYMENT_RECONCILIATION_REQUIRED','Payment stock hold does not match the verified order.');
  if(h.status!=='HELD'||!h.live) throw fail('PAYMENT_HOLD_EXPIRED','Payment captured after the stock hold expired.');
  for(const item of quantities(h.items)){
    const {rows:[row]}=await client.query('SELECT reserved_quantity FROM inventory WHERE fish_id=$1 FOR UPDATE',[item.fishId]);
    if(!row||Number(row.reserved_quantity)<item.quantity)throw fail('HOLD_INVENTORY_MISMATCH','Reserved stock requires staff review.',500);
  }
  // The row lock prevents expiry release; check the DB clock again after any
  // inventory lock wait so a hold cannot convert after its bounded deadline.
  const {rows:[changed]}=await client.query("UPDATE checkout_stock_holds SET status='CONSUMED',updated_at=clock_timestamp() WHERE id=$1 AND expires_at>clock_timestamp() RETURNING id",[h.id]);
  if(!changed)throw fail('PAYMENT_HOLD_EXPIRED','Payment captured after the stock hold expired.');
  return true;
}
async function expireStockHolds(pool) {
  const client=await pool.connect();
  let broken=false;
  try {
    await client.query('BEGIN');
    if(!await supportsStockHolds(client)){await client.query('COMMIT');return 0;}
    // A single transaction locks at most one hold, avoiding multi-hold inventory
    // interleaving. Concurrent sweepers safely skip a hold currently being booked.
    const {rows:[h]}=await client.query(`SELECT * FROM checkout_stock_holds WHERE status='HELD'
       AND expires_at<=clock_timestamp() ORDER BY expires_at LIMIT 1 FOR UPDATE SKIP LOCKED`);
    const count=h&&await releaseLocked(client,h,'HOLD_EXPIRED')?1:0;
    await client.query('COMMIT');return count;
  }catch(e){
    try{await client.query('ROLLBACK');}catch{broken=true;}
    throw e;
  }finally{client.release(broken);}
}
async function sweepStockHolds(pool,max=50){
  let count=0;
  while(count<max&&await expireStockHolds(pool))count++;
  return count;
}
async function markRefundRequired(client,h,{paymentId,amountPaise,reason}) {
  if(h.status==='CONSUMED') {
    // Never release or mutate an already-booked reservation even if a second
    // unexpected capture arrives; the independent incident remains auditable.
  } else {
    await client.query('SAVEPOINT refund_hold_release');
    try{await releaseLocked(client,h,reason);await client.query('RELEASE SAVEPOINT refund_hold_release');}
    catch(e){
      await client.query('ROLLBACK TO SAVEPOINT refund_hold_release');
      await client.query('RELEASE SAVEPOINT refund_hold_release');
      // Keep inconsistent stock reserved for staff investigation; never
      // release an uncertain quantity from other bookings.
      await client.query("UPDATE checkout_stock_holds SET release_reason='INVENTORY_REQUIRES_MANUAL_REVIEW' WHERE id=$1",[h.id]);
    }
    await client.query(`UPDATE checkout_stock_holds SET status='REFUND_REQUIRED',updated_at=clock_timestamp()
      WHERE id=$1 AND status IN ('HELD','RELEASED','REFUND_REQUIRED')`,[h.id]);
  }
  await client.query(`INSERT INTO checkout_hold_reconciliations(hold_id,razorpay_order_id,razorpay_payment_id,amount_paise,reason)
    VALUES($1,$2,$3,$4,$5) ON CONFLICT (razorpay_payment_id) DO NOTHING`,[h.id,h.razorpay_order_id,paymentId,amountPaise,reason]);
}
module.exports={HOLD_MINUTES,quantities,sameItems,supportsStockHolds,createHold,lockByOrder,bindOrder,releaseLocked,
  releaseUnbound,consumeForBooking,expireStockHolds,sweepStockHolds,markRefundRequired};
