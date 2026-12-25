// Disposable browser review ONLY. No operational adapters, identities, stock or payments.
import { NextResponse } from 'next/server';
import { accountReply } from '@/sample-account-api';
const rule = require('@/lib/engines/sales-controls');
const {buildSpendProgress} = require('@/lib/engines/checkout-spend-progress');
export const dynamic='force-dynamic';
const extended=process.env.POND_REVIEW_PORT==='3350';
const host='127.0.0.1:'+process.env.POND_REVIEW_PORT;
const sampleImage='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 45"><ellipse cx="35" cy="23" rx="22" ry="11" fill="#30757c"/><path d="M55 22L70 11V34Z" fill="#30757c"/><circle cx="22" cy="21" r="2" fill="white"/></svg>');
const fishSeed=[{id:'10000000-0000-4000-8000-000000000001',name:'Rohu (sample)',unitPrice:180,availableKg:20},
  {id:'10000000-0000-4000-8000-000000000002',name:'Catla (sample)',imageUrl:sampleImage,unitPrice:220,availableKg:20}];
const seed=()=>{
  const [a,b]=fishSeed;
  const controls={...rule.defaults(),eligibleFishIds:[b.id],slots:[{day:rule.indiaDay(Date.now(),1),time:'09:00',
    capacity:extended?1:8,fishKg:{[a.id]:10,[b.id]:10}}]};
  controls.threshold={enabled:true,minimum:extended?350:180,discountPct:0,freeCutting:extended,freeLabour:false};
  return {fish:fishSeed.map(f=>({...f})),controls,orders:new Map(),history:[],usage:new Map()};
};
const reply=(data,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'no-store'}});
const failure=(code,message,status=409)=>reply({success:false,error:{code,message}},status);
const key=s=>s.day+'T'+s.time;
const unavailable=()=>failure('PICKUP_UNAVAILABLE','That sample pickup slot is full or its allocated quantity is no longer available. Choose standard pickup or a different window.');
const money=n=>Math.round(n*100)/100;
async function handle(req,{params}){
 try{
  if(process.env.POND_SYNTHETIC_REVIEW!=='1'||!['3349','3350'].includes(process.env.POND_REVIEW_PORT)||req.headers.get('host')!==host||
      (req.headers.get('origin')&&req.headers.get('origin')!=='http://'+host))return reply({},403);
  const path=params.fixture.join('/'),store=globalThis.__pondReviewState ||= seed();
  if(path==='admin/sales-controls'){
    if(req.method==='PUT'){
      const b=await req.json();
      if(!b.reason?.trim()||b.controls.version!==store.controls.version)return failure('SETTINGS_CHANGED','Provide a reason and reload the current revision.');
      const next=rule.validateControls({...b.controls,version:b.controls.version+1});
      for(const [id,u] of store.usage){
        const slot=next.slots.find(s=>key(s)===id);
        if(!slot||slot.capacity<u.count||Object.entries(u.grams).some(([f,g])=>!(slot.fishKg[f]*1000>=g)))return failure('PICKUP_IN_USE','The sample window already has a booking. Keep its booked capacity and kilograms.');
      }
      store.controls=next;
    }else if(req.method!=='GET')return reply({},405);
    return reply({success:true,data:{storeId:'Local sample store',controls:store.controls,fish:store.fish,firstDay:rule.indiaDay(Date.now(),1),lastDay:rule.indiaDay(Date.now(),7)}});
  }
  if(extended && !(req.method==='POST'&&['customer/bookings/preview','customer/bookings'].includes(path))){
    const out=await accountReply(req,path,store);if(out)return out;
  }
  if(req.method!=='POST'||!['customer/bookings/preview','customer/bookings'].includes(path))return reply({},404);
  const body=await req.json(), c=store.controls, creating=path==='customer/bookings', selection=creating?body.webCheckout:body;
  const auth=req.headers.get('authorization'), owner=auth==='Bearer preview-fixture-not-an-authentication-token'?'sample':
    auth==='Bearer preview-second-not-an-authentication-token'?'sample-two':null;
  if(!owner)return failure('SAMPLE_SESSION','Open a sample customer checkout from the preview home.',401);
  const attempt=creating && selection?.attemptId, id=owner+':'+attempt;
  // All checks + sample state writes below are synchronous in this one Node process.
  if(creating && store.orders.has(id))return reply({success:true,data:store.orders.get(id)});
  if(creating && (typeof attempt!=='string'||attempt.length>80||!attempt))return failure('INVALID_ATTEMPT','Reload the sample checkout.',400);
  const chosen=selection?.salesSelection||{},base=creating?selection?.items:selection?.webItems;
  if(!Array.isArray(base)||!base.length||base.length>store.fish.length)throw Error('Open a sample basket to review fish.');
  const ids=new Set();
  const items=base.map(v=>{
    const f=store.fish.find(x=>x.id===v.fishId), q=Number(v.quantity);
    if(!f||ids.has(f.id)||!Number.isFinite(q)||q<=0||q>10||Math.abs(q*1000-Math.round(q*1000))>0.00001||q>f.availableKg)throw Error('Edit the sample basket to use an available quantity of each fish.');
    ids.add(f.id);return {fishId:f.id,name:f.name,unitPrice:f.unitPrice,subtotal:money(f.unitPrice*q),quantity:q,quantityKg:q};
  });
  const recs=(c.threshold.enabled?store.fish:[]).filter(f=>!ids.has(f.id)&&c.eligibleFishIds.includes(f.id)&&c.recommendationPct>0&&f.availableKg>=1)
    .map(f=>({fishId:f.id,name:f.name,imageUrl:f.imageUrl||null,unitPrice:f.unitPrice,quantityKg:1,percent:c.recommendationPct}));
  if(chosen.recommendedFishId){
    const offer=recs.find(o=>o.fishId===chosen.recommendedFishId);
    if(!offer)return failure('RECOMMENDATION_UNAVAILABLE','Remove the unavailable extra fish and review again.');
    items.push({...offer,subtotal:offer.unitPrice,quantity:1});
  }
  const subtotal=money(items.reduce((n,i)=>n+i.subtotal,0)),pickup=chosen.pickup||null;
  const slots=c.slots.filter(s=>rule.isFutureDay(s.day)).map(s=>({day:s.day,time:s.time,remainingCapacity:rule.capacityFor(s,store.usage.get(key(s)),items)})).filter(s=>s.remainingCapacity>0);
  if(pickup&&!slots.some(s=>key(s)===key(pickup)))return unavailable();
  const pricing=rule.calculateSalesPricing(c,{items,subCoverage:{hasActiveSubscription:false,extraPayableAmount:subtotal,itemBreakdown:[]},recommendedFishId:chosen.recommendedFishId});
  const sales={pickup,pricing:{...pricing,spendProgress:buildSpendProgress(c,pricing)},recommendations:recs,slots},webQuoteKey=JSON.stringify([c.version,pickup,items.map(i=>[i.fishId,i.quantity]),pricing]);
  if(!creating)return reply({success:true,data:{items,sales,isDemo:true,webQuoteKey,canProceedToBooking:true,inventory:{isAvailable:true,issues:[]},
    paymentGateway:{required:false},summary:{subtotal,subscriptionCreditUsed:0,totalFee:0,basePayableAmount:0,finalPayableAmount:0}}});
  if(webQuoteKey!==selection.quoteKey)return failure('CHECKOUT_CHANGED','Review the changed sample order.');
  const now=new Date().toISOString(),starts=pickup&&rule.slotTime(pickup.day,pickup.time);
  const receipt={id:attempt,customer_id:owner,is_demo:true,booking_code:'SAMPLE-'+(store.orders.size+1),status:'CONFIRMED',
    created_at:now,updated_at:now,pickup_at:starts,expires_at:new Date((starts?Date.parse(starts):Date.now())+86400000).toISOString(),
    total_amount:pricing.basePayableAmount,sub_credit_used:0,razorpay_paid:0,first_fish_name:items[0].name,item_count:items.length,
    sales_snapshot:{pickup,pricing,subtotal},items:items.map(i=>({id:i.fishId,fish_id:i.fishId,fish_name:i.name,unit_price:i.unitPrice,quantity_kg:i.quantityKg,subtotal:i.subtotal}))};
  if(pickup){
    const u=store.usage.get(key(pickup))||{count:0,grams:{}};u.count++;
    for(const i of items)u.grams[i.fishId]=(u.grams[i.fishId]||0)+Math.round(i.quantityKg*1000);
    store.usage.set(key(pickup),u);
  }
  for(const i of items){const f=store.fish.find(x=>x.id===i.fishId);f.availableKg=Math.round((f.availableKg-i.quantityKg)*1000)/1000;}
  store.orders.set(id,receipt);store.history.unshift(receipt);return reply({success:true,data:receipt});
 }catch(e){return e.code==='RECOMMENDATION_UNAVAILABLE'?failure(e.code,e.message):failure('SAMPLE_INPUT',e.message,400);}
}
export { handle as GET, handle as PUT, handle as POST };
