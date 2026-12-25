'use strict';

const rules = require('./sales-controls-rules');
const { readAuthoritativeStoreContext } = require('./store-context');
const {defaults,fail,indiaDay,isFutureDay,slotTime,validateControls} = rules;

const storeLockKey = storeId => 'website-sales-controls:' + storeId;
async function lockControls(db, storeId, exclusive) {
  // Store registry may not have a settings row yet. An advisory lock covers that first-write race too.
  const lock = exclusive ? 'pg_advisory_xact_lock' : 'pg_advisory_xact_lock_shared';
  await db.query('SELECT '+lock+'(hashtextextended($1, 0))',[storeLockKey(storeId)]);
}
async function readControls(db, storeId, {lock=false,now=Date.now()}={}) {
  if(typeof storeId !== 'string' || !storeId.trim()) fail('A configured store is required.');
  if(lock) await lockControls(db,storeId,false);
  const {rows:[r]}=await db.query('SELECT version, controls FROM sales_controls WHERE store_id=$1',[storeId]);
  if(!r) return defaults();
  // Prune past windows on read, but never silently synthesize settings for a corrupt record.
  return validateControls({...r.controls,version:r.version,slots:r.controls.slots.filter(s=>s.day>=indiaDay(now,1))},now);
}
// The additive column is deliberately separate from the old JSON controls, so a
// deployed pre-revision reader can continue validating the old strict shape.
async function supportsScheduling(db) {
  const {rows:[r]}=await db.query("SELECT EXISTS (SELECT FROM pg_attribute WHERE attrelid=to_regclass('public.sales_controls') AND attname='scheduling' AND NOT attisdropped) AS supported");
  return r.supported===true;
}
async function readSalesPolicy(db,storeId,{lock=false,now=Date.now(),supported}={}) {
  if(typeof storeId!=='string'||!storeId.trim()) fail('A configured store is required.');
  if(lock) await lockControls(db,storeId,false);
  supported=supported??await supportsScheduling(db);
  const {rows:[r]}=await db.query('SELECT version, controls'+(supported?', scheduling':'')+' FROM sales_controls WHERE store_id=$1',[storeId]);
  return decodePolicy(r, supported, now);
}
function decodePolicy(r,supported,now) {
  const controls=r?validateControls({...r.controls,version:r.version,slots:r.controls.slots.filter(s=>s.day>=indiaDay(now,1))},now):defaults();
  const scheduling=supported&&r?.scheduling!=null?rules.validateScheduling(r.scheduling):null;
  return {controls,scheduling,supported,storedSlots:r?.controls.slots??[]};
}
// Read-only admin path: one statement reports both schema capability and the
// saved record, including the no-record case. JSON access tolerates the older
// schema without the optional scheduling column. Transaction/write paths
// keep the existing explicit capability and locking behavior.
async function readAdminSalesPolicy(db,storeId,now) {
  if(typeof storeId!=='string'||!storeId.trim()) fail('A configured store is required.');
  const {rows:[row]}=await db.query(`SELECT EXISTS (
      SELECT FROM pg_attribute WHERE attrelid=to_regclass('public.sales_controls')
      AND attname='scheduling' AND NOT attisdropped
    ) AS supported, sc.store_id, sc.version, sc.controls, to_jsonb(sc)->'scheduling' AS scheduling
    FROM (SELECT 1) seed LEFT JOIN sales_controls sc ON sc.store_id=$1`,[storeId]);
  if(!row) throw new Error('Sales policy snapshot was not returned.');
  return decodePolicy(row.store_id==null?null:row,row.supported===true,now);
}
async function readStoreHours(db,storeId,{lock=false}={}) {
  const {rows:[r]}=await db.query("SELECT value FROM settings WHERE key='store_info'"+(lock?' FOR SHARE':''));
  // Do not use the example/fallback hours in business-settings.js.
  return rules.normalizeStoreHours(r?.value,storeId);
}
function schedulingView(policy,hours) {
  const legacyIds=[...new Set(policy.controls.slots.flatMap(s=>Object.keys(s.fishKg)))].sort();
  return {supported:policy.supported,configured:policy.scheduling!==null,
    enabled:policy.scheduling?.enabled??policy.controls.slots.length>0,
    eligibleFishIds:policy.scheduling?.eligibleFishIds??legacyIds,
    hours:policy.supported?hours:null};
}
async function adminScheduling(db,storeId,policy) {
  return schedulingView(policy,policy.supported?await readStoreHours(db,storeId):null);
}
// Both ordinary admin GET and initial bootstrap use this same fresh data read.
// The timing callback is request-local; never stores query text or customer data.
async function readAdminSalesControls(db,{measure=(_name,operation)=>operation()}={}) {
  const now=Date.now();
  const {storeId,storeInfo}=await measure('store',()=>readAuthoritativeStoreContext(db));
  const [policy,fish]=await Promise.all([
    measure('policy',()=>readAdminSalesPolicy(db,storeId,now)),
    measure('fish',()=>db.query('SELECT id,name FROM fish ORDER BY name'))
  ]);
  return {storeId,controls:policy.controls,
    scheduling:schedulingView(policy,policy.supported?rules.normalizeStoreHours(storeInfo,storeId):null),
    fish:fish.rows,firstDay:indiaDay(now,1),lastDay:indiaDay(now,7)};
}
async function pickupOptions(db,storeId,policy,items,{now=Date.now(),lock=false,inventoryAvailable,paymentRequired=false}={}) {
  const dates={firstDay:indiaDay(now,1),lastDay:indiaDay(now,7)};
  if(policy.scheduling===null) {
    const slots=await listPickupSlots(db,storeId,policy.controls,items,now);
    return {slots,scheduling:{mode:'legacy',enabled:slots.length>0,available:slots.length>0,...dates}};
  }
  const {scheduling}=policy;
  const hours=scheduling.enabled?await readStoreHours(db,storeId,{lock}):null;
  const reason=!scheduling.enabled?'Scheduled booking is turned off.':
    !hours?'Pickup hours have not been confirmed.':
    !rules.eligibleScheduledItems(scheduling,items)?'One or more fish in this cart are not eligible for advance pickup.':
    !inventoryAvailable?'Current stock cannot cover this order.':
    paymentRequired?'Advance pickup with online payment is not available yet. Choose standard pickup.':null;
  return {slots:[],scheduling:{mode:'configured',enabled:scheduling.enabled,available:reason===null,reason,
    ...dates,openingTime:hours?.openingTime??null,closingTime:hours?.closingTime??null}};
}
async function reserveConfiguredPickup(db,storeId,policy,pickup,items,{now=Date.now(),paymentRequired=false}={}) {
  const hours=await readStoreHours(db,storeId,{lock:true});
  if(paymentRequired || !rules.eligibleScheduledItems(policy.scheduling,items) ||
      !rules.validConfiguredPickup(pickup,hours,now))
    fail('This order no longer qualifies for advance pickup. Review your booking.','PICKUP_UNAVAILABLE',409);
  // No manually assigned capacity or future supply. The caller reserves existing
  // physical stock atomically, inside the same booking transaction.
  return {day:pickup.day,time:pickup.time,startsAt:slotTime(pickup.day,pickup.time)};
}
async function fetchUsage(db,storeId,slots) {
  if (!slots.length) return new Map();
  const result=await db.query(`
    SELECT b.pickup_at, bi.fish_id, count(DISTINCT b.id)::int AS bookings,
           coalesce(sum(bi.quantity_kg),0)::text AS kg
    FROM bookings b LEFT JOIN booking_items bi ON bi.booking_id=b.id
    WHERE b.store_id=$1 AND b.pickup_at=ANY($2::timestamptz[]) AND NOT b.is_demo
      AND b.status NOT IN ('CANCELLED','EXPIRED')
    GROUP BY GROUPING SETS ((b.pickup_at), (b.pickup_at,bi.fish_id))
  `,[storeId,slots.map(s=>slotTime(s.day,s.time))]);
  const usage=new Map();
  for (const r of result.rows) {
    const key=new Date(r.pickup_at).toISOString();
    const use=usage.get(key)||{count:0,grams:{}};
    if(r.fish_id) use.grams[r.fish_id]=Math.round(Number(r.kg)*1000);
    else use.count=Math.max(use.count,r.bookings);
    usage.set(key,use);
  }
  return usage;
}
function capacityFor(slot,use,items) {
  const remaining=slot.capacity-(use?.count??0);
  if(remaining<=0) return 0;
  const grams=new Map();
  for(const i of items) {
    const g=Math.round(Number(i.quantity ?? i.quantityKg)*1000);
    if(!Number.isSafeInteger(g) || g<=0) return 0;
    grams.set(i.fishId,(grams.get(i.fishId)||0)+g);
  }
  for(const [id,g] of grams) {
    if(!Object.hasOwn(slot.fishKg,id) || g+(use?.grams[id]||0)>Math.round(slot.fishKg[id]*1000)) return 0;
  }
  return remaining;
}
async function listPickupSlots(db,storeId,controls,items,now=Date.now()) {
  const slots=controls.slots.filter(s=>isFutureDay(s.day,now));
  const use=await fetchUsage(db,storeId,slots);
  return slots.map(s=>({day:s.day,time:s.time,remainingCapacity:capacityFor(s,use.get(slotTime(s.day,s.time)),items)}))
    .filter(s=>s.remainingCapacity>0);
}
async function reservePickupSlot(db,storeId,controls,pickup,items,now=Date.now()) {
  if(pickup==null || pickup==='immediate' ||
     (pickup.mode==='immediate' && Object.keys(pickup).length===1)) return null;
  const unavailable=()=>fail('This pickup window is no longer available for your fish and quantity. Choose another window.','PICKUP_UNAVAILABLE',409);
  if(typeof pickup!=='object'||Array.isArray(pickup)||!isFutureDay(pickup.day,now)||
      typeof pickup.time!=='string'||!Array.isArray(items)||!items.length) return unavailable();
  const slot=controls.slots.find(s=>s.day===pickup.day && s.time===pickup.time);
  if(!slot) return unavailable();
  const startsAt=slotTime(slot.day,slot.time);
  // Caller already holds shared store configuration lock, then locks a single concrete window.
  // Check, booking + its items, current inventory reservation, and snapshot must all share this transaction.
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',['website-pickup:'+storeId+':'+startsAt]);
  const use=await fetchUsage(db,storeId,[slot]);
  if(!capacityFor(slot,use.get(startsAt),items)) return unavailable();
  return {day:slot.day,time:slot.time,startsAt};
}
async function saveControls(db,storeId,input,{adminId,reason,now=Date.now(),scheduling:scheduleUpdate,preserveLegacySlots=false,returnPolicy=false}) {
  // Called only inside withTransaction after authenticating the admin and resolving the authoritative store.
  if(!adminId) fail('Admin authentication is required.','UNAUTHORIZED',401);
  if(typeof reason!=='string'||reason.trim().length<5||reason.length>300) fail('Enter a change reason (5–300 characters).');
  const proposed=validateControls(input,now);
  await lockControls(db,storeId,true);
  const policy=(returnPolicy||scheduleUpdate!==undefined||preserveLegacySlots)?await readSalesPolicy(db,storeId,{now}):null;
  const previous=policy?policy.controls:await readControls(db,storeId,{now});
  if(preserveLegacySlots&&JSON.stringify(proposed.slots)!==JSON.stringify(previous.slots))
    fail('Legacy pickup windows are read-only. Reload before making changes.','SALES_VERSION_CONFLICT',409);
  if(previous.version!==proposed.version) fail('These controls changed. Reload before saving.','SALES_VERSION_CONFLICT',409);
  let scheduling=policy?.scheduling??null;
  if(scheduleUpdate!==undefined) {
    if(!policy.supported) fail('Scheduled booking settings require the new database migration.','SALES_NOT_READY',503);
    scheduling=rules.validateScheduling(scheduleUpdate);
    if(scheduling.enabled&&!await readStoreHours(db,storeId,{lock:true}))
      fail('Set valid opening and closing times in Store Settings before enabling scheduled booking.');
  }
  const ids=[...new Set([...proposed.eligibleFishIds,...(preserveLegacySlots?[]:proposed.slots.flatMap(s=>Object.keys(s.fishKg))),
    ...(scheduleUpdate!==undefined?scheduling.eligibleFishIds:[])])];
  if(ids.length) {
    const fish=await db.query('SELECT id FROM fish WHERE id=ANY($1::uuid[]) FOR KEY SHARE',[ids]);
    if(fish.rowCount!==ids.length) fail('An allocated fish no longer exists.');
  }
  const use=preserveLegacySlots?new Map():await fetchUsage(db,storeId,previous.slots);
  for(const [instant,used] of use) {
    const slot=proposed.slots.find(s=>slotTime(s.day,s.time)===instant);
    if(!slot||slot.capacity<used.count||Object.entries(used.grams).some(([id,g])=>g>Math.round((slot.fishKg[id]||0)*1000)))
      fail('An existing pickup uses this window. Keep enough capacity and stock for placed orders.','PICKUP_IN_USE',409);
  }
  const {version,...config}=proposed;
  const next=version+1;
  const stored={...config,slots:preserveLegacySlots?policy.storedSlots:config.slots};
  if(scheduleUpdate!==undefined) {
    await db.query(`INSERT INTO sales_controls(store_id,version,controls,scheduling) VALUES($1,$2,$3::jsonb,$4::jsonb)
      ON CONFLICT(store_id) DO UPDATE SET version=EXCLUDED.version,controls=EXCLUDED.controls,scheduling=EXCLUDED.scheduling,updated_at=now()`,
      [storeId,next,JSON.stringify(stored),JSON.stringify(scheduling)]);
  } else {
    await db.query(`INSERT INTO sales_controls(store_id,version,controls) VALUES($1,$2,$3::jsonb)
      ON CONFLICT(store_id) DO UPDATE SET version=EXCLUDED.version,controls=EXCLUDED.controls,updated_at=now()`,
      [storeId,next,JSON.stringify(stored)]);
  }
  const updated={...config,version:next};
  await require('./audit').recordAuditLog({actorType:'ADMIN',actorId:adminId,action:'WEBSITE_SALES_CONTROLS_CHANGED',entityType:'SALES_CONTROLS',entityId:storeId,
    payload:{reason:reason.trim(),previous,next:updated,...(scheduleUpdate!==undefined?{previousScheduling:policy.scheduling,nextScheduling:scheduling}:{})},client:db});
  return returnPolicy?{controls:updated,scheduling:await adminScheduling(db,storeId,{...policy,controls:updated,scheduling})}:updated;
}
module.exports={...rules,readControls,readSalesPolicy,readAdminSalesPolicy,readAdminSalesControls,adminScheduling,readStoreHours,supportsScheduling,pickupOptions,reserveConfiguredPickup,listPickupSlots,reservePickupSlot,saveControls,capacityFor};
