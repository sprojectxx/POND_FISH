'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const api=require('../../lib/engines/sales-controls');
const a='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', b='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const clock=Date.parse('2026-12-23T18:29:00Z'),store='test-shop';
const slot=()=>({day:'2026-12-24',time:'09:30',capacity:2,fishKg:{[a]:2,[b]:1}});
const rules=()=>({...api.defaults(),eligibleFishIds:[b],threshold:{...api.defaults().threshold,enabled:true,minimum:100},slots:[slot()]});
const items = [{fishId:a,quantity:1,subtotal:100},{fishId:b,quantity:1,subtotal:50.05}];
const coverage = {extraPayableAmount:150.05,itemBreakdown:[]};
const quote=(r=rules(),params={})=>api.calculateSalesPricing(r,{items,subCoverage:coverage,recommendedFishId:b,...params});
test('defaults do not promise stock, activate fees or assume promotion eligibility',async()=>{
  const def=await api.readControls({query:async()=>({rows:[]})},store);
  assert.deepEqual(def,api.defaults());
  const p=quote(def,{recommendedFishId:null});
  assert.deepEqual([p.cuttingFee,p.labourFee,p.totalDiscount,p.basePayableAmount],[0,0,0,150.05]);
  assert.throws(()=>quote(def),{code:'RECOMMENDATION_UNAVAILABLE'});
  assert.deepEqual(await api.listPickupSlots({},store,def,items,clock),[]);
});
test('one extra fish gets the configured rate only after the original cart qualifies',()=>{
  const p=quote();assert.equal(p.totalDiscount,5.01);assert.equal(p.recommendationDiscount,5.01);assert.equal(p.basePayableAmount,145.04);
  assert.equal(quote(rules(),{recommendedFishId:null}).totalDiscount,0);
  assert.throws(()=>quote(rules(),{items:[items[1]]}),{code:'RECOMMENDATION_UNAVAILABLE'});
  const r=rules();r.threshold.minimum=100.01;
  assert.throws(()=>quote(r),{code:'RECOMMENDATION_UNAVAILABLE'});
});
test('discounted, unavailable and subscription lines cannot collect the add-on benefit',()=>{
  for(const fields of [{hasDiscount:true},{physicalAvailable:false},{onlineBookable:false}])
    assert.throws(()=>quote(rules(),{items:[items[0],{...items[1],...fields}]}),{code:'RECOMMENDATION_UNAVAILABLE'});
  assert.throws(()=>quote(rules(),{subCoverage:{...coverage,itemBreakdown:[{fishId:b,subCreditAmount:1,coveredQty:.01,extraAmount:49.05}]}}),{code:'RECOMMENDATION_UNAVAILABLE'});
  assert.throws(()=>quote(rules(),{subCoverage:{...coverage,hasActiveSubscription:true}}),{code:'RECOMMENDATION_UNAVAILABLE'});
});
test('the legacy basket rate is inert; waivers still apply to qualified orders',()=>{
  const r=rules();r.cutting={enabled:true,amount:15};r.labour={enabled:true,amount:8.25};
  r.threshold={enabled:true,minimum:100,discountPct:80,freeCutting:true,freeLabour:false};
  const p=quote(r);assert.equal(p.thresholdDiscount,0);assert.equal(p.recommendationDiscount,5.01);assert.equal(p.cuttingFee,0);assert.equal(p.labourFee,8.25);assert.equal(p.basePayableAmount,153.29);
  r.threshold.minimum=150.06;
  const plain=quote(r,{recommendedFishId:null});assert.equal(plain.thresholdQualified,false);assert.equal(plain.cuttingFee,15);
});
test('even a 100% extra-fish discount does not discount the base basket or fees',()=>{
  const r=rules();r.recommendationPct=100;r.labour={enabled:true,amount:3};
  assert.equal(quote(r).basePayableAmount,103);
});
test('India-local calendar and upper bound across midnight/year-end',()=>{
  assert.equal(api.indiaDay(clock),'2026-12-23');assert.equal(api.indiaDay(clock+60000),'2026-12-24');
  assert.equal(api.isFutureDay('2026-12-23',clock),false);assert.equal(api.isFutureDay('2026-12-24',clock),true);
  assert.equal(api.isFutureDay('2026-12-30',clock),true);assert.equal(api.isFutureDay('2026-12-31',clock),false);
  assert.equal(api.slotTime('2026-12-24','09:30'),'2026-12-24T04:00:00.000Z');
});
test('bad admin fields reject rather than coercing or silently saving',()=>{
  const r=rules();
  for(const fields of [{eligibleFishIds:[a,a]},{eligibleFishIds:['no-id']},{cutting:{enabled:'yes',amount:10}},{cutting:{enabled:true,amount:0}},
    {recommendationPct:-1},{recommendationPct:100.01},{recommendationPct:1.111},{unknown:1},
    {slots:[slot(),slot()]},{slots:[{...slot(),day:'2026-12-31'}]},{slots:[{...slot(),time:'29:90'}]},
    {slots:[{...slot(),fishKg:{}}]},{slots:[{...slot(),fishKg:{[a]:.0001}}]}])
    assert.throws(()=>api.validateControls({...r,...fields},clock),{code:'SALES_INVALID_INPUT'});
  assert.deepEqual(api.validateControls(r,clock),r);
});
test('slot availability is scoped by store, order count and per-fish grams',async()=>{
  const s=slot(),t=api.slotTime(s.day,s.time);
  const rows=[{pickup_at:t,fish_id:null,bookings:1,kg:'1'},{pickup_at:t,fish_id:a,bookings:1,kg:'.999'}];
  const calls=[];
  const db={query:async(sql,p)=>{calls.push({sql,p});return {rows:sql.includes('GROUPING SETS')?rows:[]}}};
  assert.deepEqual(await api.listPickupSlots(db,store,rules(),[{fishId:a,quantity:1.001}],clock),[{day:s.day,time:s.time,remainingCapacity:1}]);
  assert.equal((await api.listPickupSlots(db,store,rules(),[{fishId:a,quantity:1.002}],clock)).length,0);
  assert.equal((await api.listPickupSlots(db,store,rules(),[{fishId:'not-allocated',quantity:1}],clock)).length,0);
  assert.equal(calls[0].p[0],store);
  const allowed=await api.reservePickupSlot(db,store,rules(),{day:s.day,time:s.time},items,clock);assert.equal(allowed.startsAt,t);
  assert.match(calls.at(-2).sql,/pg_advisory_xact_lock/);assert.match(calls.at(-2).p[0],/test-shop/);
  rows[0].bookings=2;await assert.rejects(api.reservePickupSlot(db,store,rules(),s,items,clock),{code:'PICKUP_UNAVAILABLE',status:409});
  assert.equal(await api.reservePickupSlot({},store,rules(),null,items,clock),null);
});
test('first-checkout reads take shared guard even when settings row has not been created',async()=>{
  const calls=[];await api.readControls({query:async(sql)=>{calls.push(sql);return {rows:[]};}},store,{lock:true,now:clock});
  assert.match(calls[0],/pg_advisory_xact_lock_shared/);assert.match(calls[1],/SELECT version/);
});
test('admin edits require identity, reason, matching revision, real catalogue IDs',async()=>{
  const queryCalls=[];const db={query:async(sql)=>{queryCalls.push(sql);return {rows:[],rowCount:0}}};
  await assert.rejects(api.saveControls(db,store,rules(),{reason:'adjust',now:clock}),{code:'UNAUTHORIZED'});
  await assert.rejects(api.saveControls(db,store,rules(),{adminId:'admin',reason:'',now:clock}),{code:'SALES_INVALID_INPUT'});
  await assert.rejects(api.saveControls(db,store,{...rules(),version:4},{adminId:'admin',reason:'adjust',now:clock}),{code:'SALES_VERSION_CONFLICT'});
  await assert.rejects(api.saveControls(db,store,rules(),{adminId:'admin',reason:'adjust',now:clock}),{code:'SALES_INVALID_INPUT'});
  assert.ok(!queryCalls.some(x=>x.includes('INSERT')));
});
test('staff cannot remove or under-allocate an already booked window',async()=>{
  const r=rules(),t=api.slotTime(slot().day,slot().time);
  const db={query:async sql=>sql.includes('SELECT version')?{rows:[{version:1,controls:r}]}:sql.includes('GROUPING SETS')?{rows:[{pickup_at:t,fish_id:null,bookings:1,kg:1},{pickup_at:t,fish_id:a,bookings:1,kg:1}]}:
    sql.includes('FROM fish')?{rows:[{id:a},{id:b}],rowCount:2}:{rows:[],rowCount:0}};
  for(const slots of [[],[{...slot(),fishKg:{[a]:.9,[b]:1}}]]) await assert.rejects(api.saveControls(db,store,{...r,eligibleFishIds:[],version:1,slots},{adminId:'admin',reason:'adjust',now:clock}),{code:'PICKUP_IN_USE'});
});

// The accelerated admin-only read keeps the legacy-schema and no-row behavior.
test('admin sales snapshot uses three fresh statements and preserves hours and capability',async()=>{
  const storeId='fixture-store';
  const config={...api.defaults(),version:2};
  const fixture=(supported,stored)=>({
    calls:[],
    async query(sql,args) {
      this.calls.push(sql);
      if(sql.includes('FROM settings')) return {rows:[
        {key:'active_store_id',value:storeId},
        {key:'store_info',value:JSON.stringify({storeId,openingTime:'6:00 AM',closingTime:'9:00 PM'})}
      ]};
      if(sql.includes('pg_attribute')) {
        assert.deepEqual(args,[storeId]);
        assert.ok(sql.includes("to_jsonb(sc)->'scheduling'"));
        return {rows:[{supported,store_id:stored?storeId:null,version:stored?2:null,controls:stored?config:null,
          scheduling:supported&&stored?{enabled:true,eligibleFishIds:[a]}:null}]};
      }
      if(sql.includes('FROM fish')) return {rows:[{id:a,name:'Fixture fish'}]};
      throw Error('unexpected read');
    }
  });
  for(const supported of [false,true])for(const stored of [false,true]){
    const db=fixture(supported,stored),result=await api.readAdminSalesControls(db);
    assert.equal(db.calls.length,3);
    assert.equal(result.storeId,storeId);
    assert.equal(result.controls.version,stored?2:0);
    assert.equal(result.scheduling.supported,supported);
    assert.equal(result.scheduling.configured,supported&&stored);
    assert.deepEqual(result.scheduling.hours,supported?{openingTime:'06:00',closingTime:'21:00'}:null);
    assert.deepEqual(result.fish,[{id:a,name:'Fixture fish'}]);
  }
});
