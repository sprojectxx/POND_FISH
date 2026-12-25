'use strict';

const cart = require('./cart');
const rules = require('./sales-controls');
const inventory = require('./inventory');
const { buildSpendProgress } = require('./checkout-spend-progress');
const subs = require('../db/repositories/subscriptionRepository');

const failure = (code, message, status = 409) => Object.assign(new Error(message), { code, status });
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeSelection(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some(key => !['pickup','recommendedFishId'].includes(key))) {
    throw failure('SALES_INVALID_INPUT', 'Review your pickup and add-on selection.', 400);
  }
  const pickup = value.pickup ?? null;
  if (pickup !== null && (!pickup || typeof pickup !== 'object' || Array.isArray(pickup)
    || !/^\d{4}-\d{2}-\d{2}$/.test(pickup.day) || !/^\d{2}:\d{2}$/.test(pickup.time)
    || Object.keys(pickup).some(key => key !== 'day' && key !== 'time'))) {
    throw failure('SALES_INVALID_INPUT', 'Select a listed pickup time.', 400);
  }
  const id = value.recommendedFishId ?? null;
  if (id !== null && (typeof id !== 'string' || !uuid.test(id))) throw failure('SALES_INVALID_INPUT', 'Choose a listed add-on.', 400);
  return { pickup: pickup && { day: pickup.day, time: pickup.time }, recommendedFishId: id?.toLowerCase() ?? null };
}

// Only the server may offer an additional, configured, undiscounted and currently
// reservable SKU. Never use a price, quantity or discount supplied by the client.
async function prepare(db, storeId, webItems, value, { isDemo = false, lock = false } = {}) {
  const selection = normalizeSelection(value);
  if (!Array.isArray(webItems) || !webItems.length || webItems.length > 50) {
    throw failure('INVALID_CART_SELECTION', 'Review the fish in your cart.', 400);
  }
  // This checkout is also used by the pre-migration, immediate-pickup website.
  // Distinguish an explicitly absent schema from an unreachable database: the latter must fail.
  const schema = await db.query("SELECT to_regclass('sales_controls') IS NOT NULL AS ready");
  if (!schema.rows[0].ready) {
    if (selection.pickup || selection.recommendedFishId) throw failure('SALES_NOT_READY', 'Scheduled pickups and checkout offers are not enabled in this store yet.', 503);
    return {legacy:true, cart:await cart.quoteCartSelection(webItems,{isDemo,client:db,isWebCheckout:true})};
  }
  const policy = await rules.readSalesPolicy(db, storeId, {lock});
  const { controls } = policy;
  const base = new Set(webItems.map(row => String(row?.fishId).toLowerCase()));
  const ids = controls.eligibleFishIds.filter(id => !base.has(id));
  const recommendations = controls.threshold.enabled && ids.length && controls.recommendationPct > 0
    ? (await db.query(`SELECT f.id, f.name, f.unit_price, f.image_url FROM fish f
         JOIN inventory i ON i.fish_id = f.id
         WHERE f.id = ANY($1::uuid[]) AND f.online_bookable AND f.physical_available
           AND i.available_quantity >= 1 AND f.unit_price > 0
           AND NOT EXISTS (SELECT 1 FROM discounts d WHERE d.active
             AND d.starts_at <= NOW() AND d.expires_at >= NOW()
             AND (d.fish_id IS NULL OR d.fish_id = f.id))
         ORDER BY f.name, f.id`, [ids])).rows.map(row => ({
      fishId: row.id, name: row.name, quantityKg: 1, percent: controls.recommendationPct,
      unitPrice: Number(row.unit_price), imageUrl: row.image_url || null,
    })) : [];
  if (selection.recommendedFishId && !recommendations.some(row => row.fishId === selection.recommendedFishId)) {
    throw failure('RECOMMENDATION_UNAVAILABLE', 'That add-on is no longer available. Remove it to review your cart.');
  }
  const items = selection.recommendedFishId
    ? [...webItems, { fishId: selection.recommendedFishId, quantity: 1 }] : webItems;
  const pricedCart = await cart.quoteCartSelection(items, {isDemo, client: db, isWebCheckout: true});
  return {storeId, controls, policy, recommendations, selection, isDemo, lock, cart: pricedCart};
}

async function finish(db, state, coverage, {inventoryAvailable,now=Date.now(),tender='ONLINE',onlineSchedule=false}={}) {
  const {storeId, controls, policy, selection, cart: pricedCart, isDemo, lock} = state;
  const item = coverage.itemBreakdown?.find(i => i.fishId === selection.recommendedFishId);
  if (Number(item?.subCreditAmount) > 0 || Number(item?.coveredQty) > 0) {
    throw failure('RECOMMENDATION_UNAVAILABLE', 'Subscription-covered fish cannot also receive an add-on offer.');
  }
  const sub = coverage.subscription;
  const coveredFish = state.recommendations.length && sub?.planId && sub.remainingWeeklyKg > 0 && sub.remainingCreditBalance > 0
    ? new Set(await subs.getEligibleFishIdsForPlan(sub.planId, db)) : null;
  const recommendations = coveredFish ? state.recommendations.filter(offer => !coveredFish.has(offer.fishId)) : state.recommendations;
  if (selection.recommendedFishId && coveredFish?.has(selection.recommendedFishId))
    throw failure('RECOMMENDATION_UNAVAILABLE', 'This fish is already eligible for your subscription. Remove the add-on to update your order.');
  const pricing = rules.calculateSalesPricing(controls, { items: pricedCart.items, subCoverage: coverage, recommendedFishId: selection.recommendedFishId });
  if(policy.scheduling?.enabled && inventoryAvailable===undefined)
    inventoryAvailable=isDemo || (await inventory.validateAvailability(pricedCart.items,db)).isAvailable;
  let {slots,scheduling}=await rules.pickupOptions(db,storeId,policy,pricedCart.items,{
    now,lock,inventoryAvailable,paymentRequired:!isDemo&&pricing.basePayableAmount>0&&tender!=='PAY_AT_PICKUP'&&!onlineSchedule
  });
  // Old published slots have independent order/kg capacities. A new online
  // stock hold cannot guarantee those capacities, so do not start a paid
  // legacy scheduled checkout. Already-issued legacy intents still recover.
  if(scheduling.mode==='legacy' && onlineSchedule && !isDemo && tender==='ONLINE' && pricing.basePayableAmount>0) {
    slots=[];scheduling={...scheduling,available:false,reason:'Online payment is not available for legacy scheduled windows. Choose cash at pickup or standard pickup.'};
  }
  const configured=scheduling.mode==='configured';
  if(selection.pickup) {
    if(configured) {
      if(!scheduling.available) throw failure('PICKUP_UNAVAILABLE',scheduling.reason);
      if(!rules.validConfiguredPickup(selection.pickup,scheduling,now))
        throw failure('PICKUP_UNAVAILABLE','Choose a pickup time within the store hours tomorrow through seven days ahead (IST).');
    } else if(!slots.some(slot=>slot.day===selection.pickup.day && slot.time===selection.pickup.time && slot.remainingCapacity>0)) {
      throw failure('PICKUP_UNAVAILABLE','That pickup slot no longer fits this order. Choose another time.');
    }
  }
  const pickup = selection.pickup && { ...selection.pickup, startsAt: rules.slotTime(selection.pickup.day,selection.pickup.time) };
  // Only configured scheduled orders need a mode marker. Legacy and standard
  // snapshot shape (including existing issued payment intents) remains unchanged.
  const snapshot = { version: 1, storeId, pickup, pricing, addOnFishId: selection.recommendedFishId,
    ...(configured&&pickup?{scheduleMode:'configured'}:{}),
    ...(tender==='PAY_AT_PICKUP'?{tender,balanceDue:pricing.basePayableAmount}:{}) };
  return {snapshot, sales: {pickup, pricing:{...pricing,spendProgress:buildSpendProgress(controls,pricing)}, slots, recommendations,scheduling}};
}

module.exports = { normalizeSelection, prepare, finish };
