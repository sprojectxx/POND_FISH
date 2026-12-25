'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {buildSpendProgress}=require('../../lib/engines/checkout-spend-progress');
const {defaults,calculateSalesPricing}=require('../../lib/engines/sales-controls-rules');

const a='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', b='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const fee=amount=>({enabled:amount>0,amount});
function quote({minimum=350, discountPct=10, freeCutting=false, freeLabour=false, cutting=0, labour=0,
                items=[{fishId:a,subtotal:250}], addOn=false, coverage, recommendationPct=10}={}) {
  const c={...defaults(),eligibleFishIds:[b],recommendationPct,cutting:fee(cutting),labour:fee(labour),
    threshold:{enabled:true,minimum,discountPct,freeCutting,freeLabour}};
  const p=calculateSalesPricing(c,{items,recommendedFishId:addOn?b:null,
    subCoverage:coverage||{extraPayableAmount:items.reduce((sum,i)=>sum+i.subtotal,0),itemBreakdown:[]}});
  return {c,p,progress:buildSpendProgress(c,p)};
}

test('remaining uses paise and the current server rule; no extra discount below the threshold',()=>{
  const {progress:p}=quote({minimum:300.11,recommendationPct:7.25,items:[{fishId:a,subtotal:299.83}]});
  assert.deepEqual([p.minimum,p.eligibleSpend,p.remaining,p.discountPct,p.qualified,p.spendDiscount],
    [300.11,299.83,.28,7.25,false,0]);
});
test('fee and discounted/subscription lines do not add to eligible spend',()=>{
  const {progress:p}=quote({minimum:210,cutting:60,items:[{fishId:a,subtotal:160},{fishId:b,subtotal:50,hasDiscount:true},
    {fishId:'subscription',subtotal:100}],coverage:{extraPayableAmount:285,hasActiveSubscription:true,
    itemBreakdown:[{fishId:a,extraAmount:160},{fishId:b,extraAmount:50},{fishId:'subscription',subCreditAmount:25,extraAmount:75}]}});
  assert.equal(p.eligibleSpend,160); assert.equal(p.remaining,50); assert.equal(p.qualified,false);
});
test('reaching the minimum without an extra never discounts the base; eligible fee waivers still apply',()=>{
  for (const eligible of [160,230]) {
    const {progress:p}=quote({minimum:160,items:[{fishId:a,subtotal:eligible}],cutting:15,freeCutting:true,freeLabour:true});
    assert.deepEqual([p.qualified,p.remaining,p.spendDiscount,p.addOnDiscount,p.freeCutting,p.cuttingWaived,p.freeLabour,p.labourWaived],
      [true,0,0,0,true,true,false,false]);
  }
});
test('the original cart qualifies before the extra, whose own rate is independent of the old basket rate',()=>{
  const {progress:p}=quote({minimum:100,discountPct:99,recommendationPct:7.25,freeLabour:true,labour:5,
    items:[{fishId:a,subtotal:100},{fishId:b,subtotal:100}],addOn:true});
  assert.deepEqual([p.qualified,p.eligibleSpend,p.spendDiscount,p.addOnDiscount,p.labourWaived],[true,100,0,7.25,true]);
});
test('an extra cannot unlock itself even when it would push the basket above the minimum',()=>{
  assert.throws(()=>quote({minimum:1500,items:[{fishId:a,subtotal:1300},{fishId:b,subtotal:250}],addOn:true}),
    {code:'RECOMMENDATION_UNAVAILABLE'});
});
test('fee-only offer can unlock without a percentage or change in discounts',()=>{
  const {progress:p}=quote({minimum:250,recommendationPct:0,freeLabour:true,labour:8});
  assert.deepEqual([p.qualified,p.discountPct,p.spendDiscount,p.labourWaived],[true,0,0,true]);
  assert.equal(quote({recommendationPct:0,freeLabour:true,labour:0}).progress,null);
});
test('missing, disabled, inconsistent or legacy quote metadata never invents a target',()=>{
  const {c,p}=quote();
  assert.equal(buildSpendProgress(null,p),null);
  assert.equal(buildSpendProgress(c,null),null);
  assert.equal(buildSpendProgress(defaults(),p),null);
  assert.equal(buildSpendProgress({...c,threshold:{...c.threshold,minimum:0}},p),null);
  assert.equal(buildSpendProgress(c,{...p,eligibleSpend:'250'}),null);
  assert.equal(buildSpendProgress(c,{...p,thresholdQualified:true}),null);
  assert.equal(buildSpendProgress(c,{...p,thresholdDiscount:5,recommendationDiscount:5}),null);
});

// Load the real checkout engine with isolated, in-memory data adapters. Resolve
// filenames only: the operational DB pool, inventory and subscription modules never load.
test('production prepare/finish exposes selected catalogue image and public progress but not snapshot metadata',async()=>{
  const {readFileSync}=require('node:fs');
  const {runInNewContext}=require('node:vm');
  const {c}=quote({minimum:250});
  const d='dddddddd-dddd-dddd-dddd-dddddddddddd', controls={...c,eligibleFishIds:[b,d]};
  const photo='/catalogue/fish-b.webp';
  const input=[{fishId:a,quantity:1}], rows=[
    {id:b,name:'Fish B',unit_price:'100.00',image_url:photo},{id:d,name:'Fish D',unit_price:'80.00',image_url:null}];
  const db={query:async(sql,params)=>{
    if(sql.includes('AS ready')) return {rows:[{ready:true}]};
    if(sql.includes('pg_attribute')) return {rows:[{supported:false}]};
    if(sql.includes('SELECT version, controls')) return {rows:[{version:controls.version,controls}]};
    if(sql.includes('FROM fish f')) {
      assert.match(sql.split('FROM fish f')[0],/\bf\.image_url\b/); assert.deepEqual(Array.from(params[0]),[b,d]);
      return {rows};
    }
    assert.fail('Unexpected query in isolated checkout contract');
  }};
  const cart={quoteCartSelection:async(selection)=>({items:selection.map(({fishId,quantity})=>({fishId,quantity,subtotal:fishId===a?250:100}))})};
  const deps={
    './cart':cart, './inventory':{}, '../db/repositories/subscriptionRepository':{},
    './sales-controls':require('../../lib/engines/sales-controls'),'./checkout-spend-progress':{buildSpendProgress},
  };
  const fake={exports:{}};
  runInNewContext(readFileSync(require.resolve('../../lib/engines/web-sales-checkout'),'utf8'),{
    module:fake, require:id=>{assert.ok(Object.hasOwn(deps,id),'Unapproved test dependency: '+id); return deps[id];}
  });
  const {prepare,finish}=fake.exports;
  for(const selected of [null,b]){
    const state=await prepare(db,'test-store',input,{recommendedFishId:selected});
    assert.equal(state.recommendations[0].imageUrl,photo);
    assert.equal(state.recommendations[1].imageUrl,null);
    const {sales,snapshot}=await finish(db,state,{extraPayableAmount:selected?350:250,itemBreakdown:[]});
    const progress=sales.pricing.spendProgress;
    assert.equal(sales.recommendations[0].imageUrl,photo); assert.equal(sales.recommendations[1].imageUrl,null);
    assert.equal(progress.remaining,0); assert.equal(progress.spendDiscount,0);
    assert.equal(progress.eligibleSpend,250); assert.equal(progress.addOnDiscount,selected?10:0); assert.equal(progress.qualified,true);
    assert.equal(Object.hasOwn(snapshot.pricing,'spendProgress'),false);
    assert.equal(sales.pricing.basePayableAmount,snapshot.pricing.basePayableAmount);
  }
});
