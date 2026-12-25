'use strict';

// Store staff explicitly release dated windows and stock. No implicit opening hours, prices, or limits.
const defaults = () => ({
  version: 0, recommendationPct: 10, eligibleFishIds: [],
  cutting: { enabled: false, amount: 0 }, labour: { enabled: false, amount: 0 },
  threshold: { enabled: false, minimum: 0, discountPct: 0, freeCutting: false, freeLabour: false },
  slots: [],
});
const fail = (message, code = 'SALES_INVALID_INPUT', status = 400) => {
  throw Object.assign(new Error(message), { code, status });
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const plain = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const shape = (x, keys, label) => {
  if (!plain(x) || keys.some(k => !Object.prototype.hasOwnProperty.call(x, k)) ||
      Object.keys(x).some(k => !keys.includes(k))) fail('Invalid ' + label + ' fields.');
};
const bool = (v, label) => typeof v === 'boolean' ? v : fail(label + ' must be on or off.');
function decimal(v, max, precision, label, min = 0) {
  const scale = 10 ** precision;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max ||
      Math.abs(Math.round(v * scale) - v * scale) > 1e-6) fail('Invalid ' + label + '.');
  return Math.round(v * scale) / scale;
}
function indiaDay(now = Date.now(), offset = 0) {
  return new Date(Number(now) + (330 + offset * 1440) * 60000).toISOString().slice(0, 10);
}
const slotTime = (day,time) => new Date(day + 'T' + time + ':00+05:30').toISOString();
function isFutureDay(day, now = Date.now()) {
  return typeof day === 'string' && /^\d{4}-\d\d-\d\d$/.test(day) &&
    day >= indiaDay(now, 1) && day <= indiaDay(now, 7) &&
    Number.isFinite(Date.parse(day + 'T00:00Z')) &&
    day === new Date(day + 'T00:00Z').toISOString().slice(0, 10);
}
function validateScheduling(input) {
  shape(input,['enabled','eligibleFishIds'],'scheduled booking');
  const enabled=bool(input.enabled,'Scheduled booking');
  if (!Array.isArray(input.eligibleFishIds) || input.eligibleFishIds.length>250)
    fail('Select at most 250 fish for advance booking.');
  const ids=input.eligibleFishIds.map(id=>typeof id==='string' && uuid.test(id) ? id.toLowerCase() : fail('Select a valid fish.'));
  if(new Set(ids).size!==ids.length) fail('A scheduled fish can only be selected once.');
  if(enabled&&!ids.length) fail('Select at least one eligible fish before enabling scheduled booking.');
  return {enabled,eligibleFishIds:ids.sort()};
}
function normalizeHour(value) {
  if(typeof value!=='string') return null;
  const text=value.trim();
  const military=/^([0-9]|[01][0-9]|2[0-3]):([0-5][0-9])$/.exec(text);
  if(military) return military[1].padStart(2,'0')+':'+military[2];
  const clock=/^(0?[1-9]|1[0-2]):([0-5][0-9]) +([AP]M)$/i.exec(text);
  if(!clock) return null;
  return String(Number(clock[1])%12+(clock[3].toUpperCase()==='PM'?12:0)).padStart(2,'0')+':'+clock[2];
}
function normalizeStoreHours(value,storeId) {
  if(typeof value==='string') { try {value=JSON.parse(value);} catch {return null;} }
  if(!plain(value)) return null;
  const id=value.storeId??value.store_id??value.id;
  if(id!=null && String(id).trim()!==storeId) return null;
  const openingTime=normalizeHour(value.openingTime),closingTime=normalizeHour(value.closingTime);
  // No assumed opening hours, overnight service or exception calendar.
  return openingTime&&closingTime&&openingTime<closingTime?{openingTime,closingTime}:null;
}
function eligibleScheduledItems(scheduling,items) {
  return scheduling?.enabled===true && Array.isArray(items) && items.length>0 &&
    items.every(item=>typeof item.fishId==='string' && scheduling.eligibleFishIds.includes(item.fishId.toLowerCase()) &&
      item.physicalAvailable!==false && item.onlineBookable!==false);
}
function validConfiguredPickup(pickup,hours,now=Date.now()) {
  return pickup && isFutureDay(pickup.day,now) &&
    typeof pickup.time==='string' && /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(pickup.time) &&
    hours && pickup.time>=hours.openingTime && pickup.time<hours.closingTime;
}
function validateControls(input, now = Date.now()) {
  shape(input, Object.keys(defaults()), 'sales controls');
  const fee = (f,name) => {
    shape(f,['enabled','amount'], name);
    const enabled = bool(f.enabled, name);
    return { enabled, amount: decimal(f.amount,100000,2,name+' fee',enabled ? 0.01 : 0) };
  };
  const fishId = id => typeof id === 'string' && uuid.test(id) ? id.toLowerCase() : fail('Select a valid fish.');
  const fishIds = ids => {
    if (!Array.isArray(ids) || ids.length > 250) fail('Select at most 250 eligible fish.');
    const out = ids.map(fishId);
    if (new Set(out).size !== out.length) fail('A fish can only be selected once.');
    return out.sort();
  };
  const t = input.threshold;
  shape(t,['enabled','minimum','discountPct','freeCutting','freeLabour'],'spend benefit');
  const threshold = {enabled:bool(t.enabled,'Spend benefit'),minimum:decimal(t.minimum,10000000,2,'minimum spend',t.enabled ? .01 : 0),
    discountPct:decimal(t.discountPct,100,2,'spend discount'),freeCutting:bool(t.freeCutting,'Free cutting'),freeLabour:bool(t.freeLabour,'Free labour')};
  if (threshold.enabled && !input.recommendationPct && !threshold.discountPct && !threshold.freeCutting && !threshold.freeLabour) fail('Choose at least one spend benefit.');
  if (!Array.isArray(input.slots) || input.slots.length > 224) fail('Use at most 224 pickup slots.');
  const keys = new Set();
  const slots = input.slots.map(s => {
    shape(s,['day','time','capacity','fishKg'],'pickup slot');
    if (!isFutureDay(s.day,now) || typeof s.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(s.time))
      fail('Choose a pickup time tomorrow through seven days ahead, in India time.');
    const key = s.day+'T'+s.time;
    if(keys.has(key)) fail('Two pickup slots cannot have the same day and time.');
    keys.add(key);
    if (!plain(s.fishKg)) fail('Enter confirmed pickup stock in kilograms.');
    const ids = Object.keys(s.fishKg); fishIds(ids);
    if (!ids.length) fail('Allocate at least one fish to each pickup slot.');
    const fishKg = Object.fromEntries(ids.sort().map(id => [fishId(id),decimal(s.fishKg[id],1000000,3,'confirmed stock',.001)]));
    return {day:s.day,time:s.time,capacity:decimal(s.capacity,10000,0,'slot capacity',1),fishKg};
  }).sort((a,b) => (a.day+a.time).localeCompare(b.day+b.time));
  return {version:decimal(input.version,2147483646,0,'version'),recommendationPct:decimal(input.recommendationPct,100,2,'recommendation discount'),
    eligibleFishIds:fishIds(input.eligibleFishIds),cutting:fee(input.cutting,'Cutting'),labour:fee(input.labour,'Labour'),threshold,slots};
}
function money(v) {
  const n = Number(v);
  if (v == null || n < 0 || !Number.isFinite(n) || !Number.isSafeInteger(Math.round(n*100)) || n > 1000000000) fail('Invalid server pricing data.','SALES_PRICE_INVALID',500);
  return Math.round((n+Number.EPSILON)*100);
}
const rupees = paise => paise / 100;
const percent = (paise,pct) => Math.floor((paise * Math.round(pct*100)+5000)/10000);
function calculateSalesPricing(controls, {items,subCoverage,recommendedFishId=null}) {
  // The caller must verify a checkout-bound offer for a previously absent SKU. Never accept a client price.
  const payable = money(subCoverage.extraPayableAmount);
  const byId = new Map((subCoverage.itemBreakdown || []).map(line => [line.fishId,line]));
  let eligible = 0, offerBase = 0;
  for (const line of items) {
    const coverage = byId.get(line.fishId);
    // Without a coverage allocation never infer that a subscription line was undiscounted.
    if (line.hasDiscount || line.physicalAvailable === false || line.onlineBookable === false ||
        (!coverage && subCoverage.hasActiveSubscription) || Number(coverage?.subCreditAmount || 0) > 0 || Number(coverage?.coveredQty || 0)>0) continue;
    const amount = Math.min(money(line.subtotal),money(coverage?.extraAmount ?? line.subtotal));
    eligible += amount;
    if (items.length > 1 && line.fishId === recommendedFishId && controls.eligibleFishIds.includes(line.fishId)) offerBase=amount;
  }
  eligible = Math.min(eligible,payable);
  // An optional extra may benefit from an unlocked offer, but may not unlock
  // itself. Normal cart lines are unaffected. Use the same eligible paise
  // already priced by the server, excluding this extra before comparisons.
  const t=controls.threshold;
  const originalEligible=Math.max(0,eligible-offerBase);
  const thresholdQualified=Boolean(t.enabled && originalEligible>=money(t.minimum));
  if (recommendedFishId && (!thresholdQualified || !offerBase || !controls.recommendationPct))
    fail('This discounted add-on is not unlocked for your current cart. Remove it and review your order.','RECOMMENDATION_UNAVAILABLE',409);
  const recommendationDiscount=thresholdQualified ? percent(Math.min(eligible,offerBase),controls.recommendationPct) : 0;
  // Keep the snapshot shape for old receipts and issued payments, but never
  // apply a second, basket-wide discount to a newly calculated order.
  const thresholdDiscount=0;
  const cutting = controls.cutting.enabled && !(thresholdQualified && t.freeCutting) ? money(controls.cutting.amount) : 0;
  const labour = controls.labour.enabled && !(thresholdQualified && t.freeLabour) ? money(controls.labour.amount) : 0;
  return {version:controls.version, eligibleSpend:rupees(originalEligible),thresholdQualified,
    recommendedFishId: recommendationDiscount ? recommendedFishId : null, recommendationDiscount:rupees(recommendationDiscount),
    thresholdDiscount:rupees(thresholdDiscount),totalDiscount:rupees(recommendationDiscount+thresholdDiscount),
    cuttingFee:rupees(cutting),labourFee:rupees(labour),basePayableAmount:rupees(payable-recommendationDiscount-thresholdDiscount+cutting+labour)};
}
module.exports={defaults,fail,indiaDay,slotTime,isFutureDay,validateControls,calculateSalesPricing,validateScheduling,normalizeStoreHours,eligibleScheduledItems,validConfiguredPickup};
