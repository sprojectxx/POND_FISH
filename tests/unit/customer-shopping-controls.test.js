const test = require('node:test');
const assert = require('node:assert/strict');
const { mergeReorder } = require('../../lib/reorder-cart');
const { getPreference, setPreference, reorderOptions } = require('../../lib/engines/customer-shopping');
const { customerResponse } = require('../../lib/customer-shopping-http');

const booking = '10000000-0000-4000-8000-000000000001';
const customer = '20000000-0000-4000-8000-000000000002';
const fish = '30000000-0000-4000-8000-000000000003';
const option = { fishId:fish, name:'Rohu', requestedKg:2, availableKg:4, unitPrice:90, basePrice:100, bookable:true };

test('reorder reads snapshotted weight, current price, current discounts and current available stock only', async () => {
  let sqlReads = 0;
  const choices = await reorderOptions(customer,booking,{query:async(sql,args) => {
    assert.deepEqual(args,[booking,customer]); assert.match(sql,/b\.id = \$1 AND b\.customer_id = \$2/);
    assert.match(sql,/i\.available_quantity/); assert.doesNotMatch(sql,/bi\.(?:subtotal|unit_price)|INSERT|UPDATE|DELETE/i);
    sqlReads++;
    return {rows:[{item_id:'old', fish_id:fish,name:'Rohu',unit_price:'100.00',quantity_kg:'2.00',
      physical_available:true, online_bookable:true, available_quantity:'4.00'}]};
  },listActivePublicDiscounts:async()=>[{fish_id:fish,discount_percent:'10.00'}]});
  assert.equal(sqlReads,1);
  assert.equal(choices[0].unitPrice,90); assert.equal(choices[0].requestedKg,2); assert.equal(choices[0].availableKg,4);
  const existing=[{fishId:'catla',name:'Catla',weightKg:1,unitPrice:155},{fishId:fish,weightKg:0.5,unitPrice:20}];
  const {items,added,skipped}=mergeReorder(existing, choices);
  assert.deepEqual(items[0],existing[0]); assert.equal(items[1].weightKg,2.5); assert.equal(items[1].unitPrice,90);
  assert.equal(existing[1].weightKg,.5); assert.equal(added.length,1); assert.equal(skipped.length,0);
});
test('unavailable, insufficient combined weight, per-fish cap do not alter existing lines or replace quantities', () => {
  for (const [item, extra] of [[{...option, bookable:false},1],[{...option, availableKg:2},1],[{...option, availableKg:20},9]]) {
    const current = [{fishId:fish, weightKg:extra, unitPrice:250}];
    const {items, added, skipped}=mergeReorder(current,[item]);
    assert.equal(added.length,0); assert.equal(skipped.length,1); assert.deepEqual(items,current);
  }
  assert.throws(()=>mergeReorder({bad:true},[option])); assert.throws(()=>mergeReorder([{fishId:fish,weightKg:'bad'}],[option]));
});
test('mixed availability restores a partial cart with specific omissions and no checkout', () => {
  const {items, added, skipped} = mergeReorder([], [option,{...option,fishId:'unavailable',name:'Catla',availableKg:0}]);
  assert.equal(items.length,1); assert.equal(added.length,1); assert.equal(skipped[0].name,'Catla');
  assert.equal(items[0].weightKg,2); assert.equal(items[0].unitPrice,90);
});
test('missing or unowned booking produces the same not found result; malformed id does not query', async () => {
  let reads = 0;
  const deps={query:async()=>{reads++; return {rows:[]};},listActivePublicDiscounts:async()=>assert.fail('not needed')};
  for (const id of [booking,'bad']) await assert.rejects(reorderOptions(customer,id,deps),{code:'BOOKING_NOT_FOUND'});
  assert.equal(reads,1);
});
test('unknown state defaults off; repeated opt-in/opt-out affects only the signed-in owner and is idempotent', async () => {
  const ids=new Set();
  const run=async(sql,args)=>{
    assert.equal(args.length,1);
    if(sql.startsWith('SELECT')) return {rows:[{enabled:ids.has(args[0])}]};
    if(sql.startsWith('INSERT')){assert.match(sql,/ON CONFLICT \(customer_id\) DO NOTHING/);ids.add(args[0]);}
    else {assert.match(sql,/WHERE customer_id = \$1/);ids.delete(args[0]);}
    return {rows:[]};
  };
  assert.deepEqual(await getPreference(customer,run),{enabled:false});
  for(const value of [true,true,false,false]){
    assert.deepEqual(await setPreference(customer,{enabled:value},run),{enabled:value});
    assert.deepEqual(await getPreference(customer,run),{enabled:value});
    assert.deepEqual(await getPreference('another-owner',run),{enabled:false});
  }
  for(const body of [{enabled:true,customerId:'somebody'},null,{enabled:'true'},{}])
    await assert.rejects(setPreference(customer,body,()=>assert.fail('invalid input must not write')),{code:'INVALID_PREFERENCE'});
});
test('customer response always private; no anonymous/staff authorization; customerId only from verified token',async()=>{
  const request=token=>new Request('http://localhost/synthetic',{headers:token?{authorization:'Bearer '+token}:{}});
  for(const verify of [()=>{throw new Error('bad')},()=>({role:'WORKER',customerId:customer}),()=>({role:'CUSTOMER'})]){
    const response=await customerResponse(request('synthetic'),()=>assert.fail('no handler'),verify);
    assert.equal(response.status,401); assert.equal(response.headers.get('cache-control'),'private, no-store');
  }
  assert.equal((await customerResponse(request(null),()=>assert.fail('no handler'),()=>assert.fail('no token'))).status,401);
  const result=await customerResponse(request('synthetic'),s=>s.customerId,()=>({role:'CUSTOMER',customerId:customer}));
  assert.equal((await result.json()).data,customer);
});
