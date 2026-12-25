// Run explicitly: node --test tests/integration/isolated-web-sales.test.js (set PONDFISH_ISOLATED_SALES_TEST=1).
// Always creates its OWN PostgreSQL cluster. Never loads dotenv or connects to an existing database.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),net=require('node:net');
const {execFileSync}=require('node:child_process');
const {randomUUID,randomBytes}=require('node:crypto');

test('website checkout, staff handoff, reorder and consent on an empty disposable PostgreSQL cluster',
 {skip:process.env.PONDFISH_ISOLATED_SALES_TEST!=='1',timeout:120000}, async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'pf-isolated-sales-')),data=path.join(root,'pg');
 const bin=process.env.PONDFISH_TEST_PGBIN || 'C:/Program Files/PostgreSQL/17/bin';
 const env={}; for(const key of ['PATH','Path','SystemRoot','windir','SystemDrive','TEMP','TMP','ComSpec','USERPROFILE','APPDATA','LOCALAPPDATA','HOME','LANG']) if(process.env[key])env[key]=process.env[key];
 const run=(name,args)=>{
   const log=path.join(root,'tool.log'),fd=fs.openSync(log,'a');
   try {execFileSync(path.join(bin,name+(process.platform==='win32'?'.exe':'')),args,{env,stdio:['ignore',fd,fd],windowsHide:true,timeout:60000});}
   catch(err){throw Error(name+' failed: '+fs.readFileSync(log,'utf8').split('\n').slice(-6).join(' '),{cause:err});} finally{fs.closeSync(fd);}
 };
 const fence=net.createServer();await new Promise((yes,no)=>fence.listen(0,'127.0.0.1',yes).once('error',no));const port=fence.address().port;await new Promise(yes=>fence.close(yes));
 const secret=randomBytes(20).toString('hex'),pw=path.join(root,'fixture-pw');
 let started=false,pool;
 try{
  fs.writeFileSync(pw,secret+'\n',{mode:0o600});
  run('initdb',['-D',data,'-U','pf_sales_fixture','--encoding=UTF8','--locale=C','--auth=scram-sha-256','--pwfile='+pw]);
  fs.unlinkSync(pw);
  started=true;run('pg_ctl',['-D',data,'-l',path.join(root,'pg.log'),'-o','-h 127.0.0.1 -p '+port,'-w','start']);
  const url='postgresql://pf_sales_fixture:'+secret+'@127.0.0.1:'+port+'/postgres';
  Object.assign(process.env,{DATABASE_URL:url,VERCEL:'0',DB_POOL_MAX:'12',NODE_ENV:'test',RAZORPAY_KEY_ID:'',RAZORPAY_KEY_SECRET:'',SESSION_SECRET:'local-disposable-session-key-only'});
  global.fetch=()=>{throw Error('External requests forbidden in this fixture')};
  const db=require('../../lib/db/pool');pool=db.getPool();
  const info=(await pool.query("select current_user,inet_server_port() p,current_setting('data_directory') d")).rows[0];
  assert.equal(info.current_user,'pf_sales_fixture');assert.equal(info.p,port);
  assert.equal(fs.realpathSync(info.d),fs.realpathSync(data));
  const read=name=>fs.readFileSync(path.resolve(__dirname,'../..',name),'utf8');
  await pool.query(read('tests/fixtures/counter.sql'));
  await pool.query(`CREATE TABLE categories(id uuid primary key,name text);
    ALTER TABLE fish ADD category_id uuid, ADD description text, ADD freshness_state text, ADD created_at timestamptz, ADD updated_at timestamptz, ADD online_bookable bool DEFAULT true, ADD physical_available bool DEFAULT true;
    ALTER TABLE bookings ADD claimed_by uuid;
    CREATE TABLE discounts(id uuid,fish_id uuid,discount_code text,discount_percent numeric,flat_discount_amount numeric,starts_at timestamptz,expires_at timestamptz,active bool,created_at timestamptz);
    CREATE TYPE "AuditActorType" AS ENUM ('ADMIN','SYSTEM','CUSTOMER');
    CREATE TYPE "InventoryChangeType" AS ENUM ('BOOKING_RESERVATION');`);
  await t.test('pre-migration account history and booking detail still load',async()=>{
    const oldRepo=require('../../lib/db/repositories/bookingRepository');
    const person=(await pool.query("insert into customers(name) values('Legacy fixture') returning id")).rows[0].id;
    const old=(await pool.query("insert into bookings(customer_id,booking_code) values($1,'LEGACY-FIXTURE') returning id",[person])).rows[0].id;
    const history=await oldRepo.listCustomerBookings(person);assert.equal(history[0].id,old);assert.equal(history[0].pickup_at,null);
    assert.equal((await oldRepo.findBookingById(old,person)).sales_snapshot,null);
    const legacyFish=(await pool.query("insert into fish(name,unit_price) values ('Legacy cart fish',50) returning id")).rows[0].id;
    const webItems=[{fishId:legacyFish,quantity:1}];
    const legacyBook=require('../../lib/engines/booking');
    const q=await legacyBook.previewCheckout(person,{webItems,isDemo:true});
    assert.equal(q.sales,undefined);assert.equal(q.summary.subtotal,50);
    await assert.rejects(legacyBook.previewCheckout(person,{webItems,salesSelection:{recommendedFishId:legacyFish}}),{code:'SALES_NOT_READY'});
    const placed=await legacyBook.createBooking({isDemo:true,customerId:person,webCheckout:{items:webItems,quoteKey:q.webQuoteKey,attemptId:randomUUID()}});
    assert.ok(placed.id);assert.equal(placed.sales_snapshot,null);
    await pool.query('delete from booking_items where booking_id=$1',[placed.id]);await pool.query('delete from bookings where id=$1',[placed.id]);await pool.query('delete from fish where id=$1',[legacyFish]);
    await pool.query('delete from bookings where id=$1',[old]);await pool.query('delete from customers where id=$1',[person]);
  });
  for(const migration of ['20261223170000_website_sales_controls.sql','20261223190100_fresh_stock_preferences.sql'])await pool.query(read('Documentation/database/migrations/'+migration));
  const booking=require('../../lib/engines/booking'),rules=require('../../lib/engines/sales-controls'), repo=require('../../lib/db/repositories/bookingRepository');
  const shopping=require('../../lib/engines/customer-shopping');
  const customers=(await pool.query("insert into customers(name) values ('Fixture A'),('Fixture B') returning id")).rows.map(r=>r.id);
  const [a,b]=(await pool.query("insert into fish(name,unit_price) values ('Fixture base',100),('Fixture add-on',50) returning id")).rows.map(r=>r.id);
  await pool.query('insert into inventory(fish_id,physical_quantity,reserved_quantity,available_quantity) select id,10,0,10 from fish');
  let config=rules.defaults();
  const select=[{fishId:a,quantity:1}], one=customers[0],two=customers[1];
  const quote=(who,choice={},opts={})=>booking.previewCheckout(who,{webItems:select,salesSelection:choice,...opts});
  const save=async(next)=>db.withTransaction(tx=>rules.saveControls(tx,'pond',next,{adminId:'fixture-admin',reason:'Isolated regression test'}));
  const tomorrow=rules.indiaDay(Date.now(),1),day7=rules.indiaDay(Date.now(),7),pickup={day:day7,time:'08:30'};
  await t.test('migration defaults: free fees, immediate only, no unsolicited add-on',async()=>{
    const q=await quote(one);assert.equal(q.sales.pickup,null);assert.deepEqual(q.sales.slots,[]);assert.deepEqual(q.sales.recommendations,[]);assert.equal(q.sales.pricing.cuttingFee+q.sales.pricing.labourFee,0);
  });
  config=await save({...config,eligibleFishIds:[b],threshold:{...config.threshold,enabled:true,minimum:100,discountPct:0},cutting:{enabled:true,amount:12},labour:{enabled:true,amount:5},slots:[{...pickup,capacity:1,fishKg:{[a]:2,[b]:1}},{day:tomorrow,time:'09:00',capacity:2,fishKg:{[b]:2}}]});
  const choice={pickup,recommendedFishId:b};let priceQuote;
  await t.test('explicit item allocation, genuine new add-on, locked total, fee and old quote rejection',async()=>{
    const plain=await quote(one);assert.equal(plain.sales.slots.length,1);assert.equal(plain.sales.recommendations[0].fishId,b);assert.equal(plain.summary.basePayableAmount,117);
    priceQuote=await quote(one,choice,{includePaymentSnapshot:true});assert.equal(priceQuote.items.length,2);assert.equal(priceQuote.sales.pricing.eligibleSpend,100);assert.equal(priceQuote.sales.pricing.thresholdDiscount,0);assert.equal(priceQuote.sales.pricing.recommendationDiscount,5);assert.equal(priceQuote.summary.basePayableAmount,162);assert.equal(priceQuote.salesSnapshot.storeId,'pond');
    await assert.rejects(quote(one,{recommendedFishId:a}),{code:'RECOMMENDATION_UNAVAILABLE'});
    await assert.rejects(quote(one,{...choice,price:1}),{code:'SALES_INVALID_INPUT'});
    await assert.rejects(quote(one,{pickup:{day:tomorrow,time:'09:00'}}),{code:'PICKUP_UNAVAILABLE'});
    await assert.rejects(booking.createBooking({customerId:one,webCheckout:{attemptId:randomUUID(),items:select,quoteKey:plain.webQuoteKey,salesSelection:choice}}),{code:'CHECKOUT_CHANGED'});
  });
  // Reach a true zero payable through an independent catalogue campaign, not an invented whole-cart checkout offer.
  const ordinaryItems=[...select,{fishId:b,quantity:1}], catalogCode='FIXTURE-ZERO-DUE';
  const catalogFree=fishId=>pool.query("insert into discounts(id,fish_id,discount_code,discount_percent,starts_at,expires_at,active,created_at) values($1,$2,$3,100,now()-interval '1 hour',now()+interval '1 hour',true,now())",[randomUUID(),fishId,catalogCode]);
  const clearFree=()=>pool.query('delete from discounts where discount_code=$1',[catalogCode]);
  config=await save({...config,cutting:{enabled:false,amount:0},labour:{enabled:false,amount:0}});
  await catalogFree(a);await catalogFree(b);
  let winner,other;
  await t.test('two customers race for final slot: one booking, one stock reservation per line; retries return same receipt',async()=>{
    const attempts=await Promise.all(customers.map(async who=>{
      const q=await quote(who,{pickup},{webItems:ordinaryItems});assert.equal(q.items.length,2);assert.ok(q.items.every(item=>Number(item.subtotal)===0));assert.equal(q.sales.pricing.thresholdDiscount,0);assert.equal(q.sales.pricing.recommendationDiscount,0);
      assert.equal(q.summary.finalPayableAmount,0);return {customerId:who,webCheckout:{items:ordinaryItems,salesSelection:{pickup},quoteKey:q.webQuoteKey,attemptId:randomUUID()}};
    }));
    const res=await Promise.allSettled(attempts.map(req=>booking.createBooking(req)));
    assert.equal(res.filter(r=>r.status==='fulfilled').length,1,JSON.stringify(res.map(x=>x.reason?.message)));
    const i=res.findIndex(x=>x.status==='fulfilled');winner=res[i].value;other=customers[1-i];
    assert.equal(res[1-i].reason.code,'PICKUP_UNAVAILABLE');assert.equal((await booking.createBooking(attempts[i])).id,winner.id);
    assert.equal(Number((await pool.query('select sum(reserved_quantity) n from inventory')).rows[0].n),2);
    assert.equal(winner.sales_snapshot.pricing.thresholdDiscount,0);assert.equal(Number(winner.total_amount),0);assert.equal(new Date(winner.pickup_at).toISOString(),rules.slotTime(day7,'08:30'));
    assert.ok(new Date(winner.expires_at)>new Date(winner.pickup_at));assert.equal((await repo.findBookingForWorker(winner.id)).sales_snapshot.pickup.day,day7);
    await assert.rejects(pool.query("update bookings set pickup_at=now() where id=$1",[winner.id]),/immutable/);
    await assert.rejects(save({...config,slots:[]}),{code:'PICKUP_IN_USE'});
    assert.equal((await pool.query('select count(*)::int n from bookings')).rows[0].n,1);
  });
  await clearFree();
  await t.test('current-price owned reorder, private opt-in/out and no sends',async()=>{
    await pool.query('update fish set unit_price=125 where id=$1',[a]);
    assert.equal((await shopping.reorderOptions(winner.customer_id,winner.id)).find(f=>f.fishId===a).unitPrice,125);
    await assert.rejects(shopping.reorderOptions(other,winner.id),{code:'BOOKING_NOT_FOUND'});
    assert.equal((await shopping.getPreference(one)).enabled,false);await shopping.setPreference(one,{enabled:true});await shopping.setPreference(one,{enabled:true});
    assert.equal((await shopping.getPreference(two)).enabled,false);await shopping.setPreference(one,{enabled:false});
    assert.equal((await shopping.getPreference(one)).enabled,false);assert.equal((await pool.query('select count(*)::int n from notifications')).rows[0].n,0);
  });

  await t.test('revised policy migration is additive; legacy controls and receipt remain exact',async()=>{
    const before=await rules.readSalesPolicy(pool,'pond');
    assert.equal(before.supported,false);assert.equal(before.scheduling,null);
    const legacySlots=JSON.stringify(before.storedSlots);
    await assert.rejects(db.withTransaction(tx=>rules.saveControls(tx,'pond',before.controls,{adminId:'fixture-admin',reason:'Before migration',scheduling:{enabled:false,eligibleFishIds:[]},preserveLegacySlots:true})),{code:'SALES_NOT_READY'});
    await pool.query(read('Documentation/database/migrations/20261223203000_website_scheduling_policy.sql'));
    const after=await rules.readSalesPolicy(pool,'pond');
    assert.equal(after.supported,true);assert.equal(after.scheduling,null);assert.equal(JSON.stringify(after.storedSlots),legacySlots);
    assert.deepEqual(after.controls,before.controls);
    const old=await repo.findBookingById(winner.id,winner.customer_id);
    assert.deepEqual(old.sales_snapshot,winner.sales_snapshot);
    await assert.rejects(db.withTransaction(tx=>rules.saveControls(tx,'pond',{...after.controls,slots:[]},{adminId:'fixture-admin',reason:'Attempt deleting legacy windows',preserveLegacySlots:true})),{code:'SALES_VERSION_CONFLICT'});
  });
  const revisedSave=async(changes,scheduling)=>db.withTransaction(async tx=>{
    const p=await rules.readSalesPolicy(tx,'pond');
    return rules.saveControls(tx,'pond',{...p.controls,...changes},{adminId:'fixture-admin',reason:'Revised scheduling fixture',scheduling,preserveLegacySlots:true,returnPolicy:true});
  });
  const settings={storeId:'pond',openingTime:'08:30 AM',closingTime:'06:00 PM'};
  const schedule={enabled:true,eligibleFishIds:[a,b]};
  await t.test('explicit store hours, valid eligibility, zero-due gate and real image/benefit fields',async()=>{
    await assert.rejects(revisedSave({},schedule),/Set valid opening and closing times/);
    await pool.query("insert into settings(key,value) values('store_info',$1)",[JSON.stringify({...settings,closingTime:'07:00 AM'})]);
    await assert.rejects(revisedSave({},schedule),/Set valid opening and closing times/);
    await pool.query("update settings set value=$1 where key='store_info'",[JSON.stringify(settings)]);
    await assert.rejects(revisedSave({}, {enabled:true,eligibleFishIds:[]}),{code:'SALES_INVALID_INPUT'});
    await assert.rejects(revisedSave({}, {enabled:true,eligibleFishIds:['11111111-1111-4111-8111-111111111111']}),{code:'SALES_INVALID_INPUT'});
    const saved=await revisedSave({threshold:{...config.threshold,enabled:false},cutting:{enabled:false,amount:0},labour:{enabled:false,amount:0}},schedule);
    assert.equal(saved.scheduling.configured,true);assert.deepEqual(saved.scheduling.hours,{openingTime:'08:30',closingTime:'18:00'});
    const without=await quote(one);assert.deepEqual(without.sales.recommendations,[]);await assert.rejects(quote(one,{recommendedFishId:b}),{code:'RECOMMENDATION_UNAVAILABLE'});assert.equal(without.sales.scheduling.mode,'configured');assert.equal(without.sales.scheduling.available,false);
    assert.match(without.sales.scheduling.reason,/online payment/);assert.deepEqual(without.sales.slots,[]);
    await assert.rejects(quote(one,{pickup:{day:tomorrow,time:'11:17'}}),{code:'PICKUP_UNAVAILABLE'});
    assert.equal((await pool.query('select count(*)::int n from bookings')).rows[0].n,1);
    await pool.query("update fish set image_url='/fixture-only-fish.jpg' where id=$1",[b]);
    await revisedSave({threshold:{enabled:true,minimum:150,discountPct:0,freeCutting:false,freeLabour:false}},undefined);
    const offer=await quote(one);assert.equal(offer.sales.recommendations.find(f=>f.fishId===b).imageUrl,'/fixture-only-fish.jpg');
    assert.equal(offer.sales.pricing.spendProgress.remaining,25);
    await assert.rejects(quote(one,{recommendedFishId:b}),{code:'RECOMMENDATION_UNAVAILABLE'}); // The extra cannot fund its own minimum.
    await catalogFree(a);
    await revisedSave({}, {enabled:true,eligibleFishIds:[b]});
    const excluded=await quote(one);assert.match(excluded.sales.scheduling.reason,/not eligible/);
    await revisedSave({},schedule);
    const ready=await quote(one);assert.equal(ready.sales.scheduling.available,true);
    assert.equal(ready.sales.scheduling.firstDay,tomorrow);assert.equal(ready.sales.scheduling.lastDay,day7);
    for(const bad of [{day:rules.indiaDay(),time:'11:17'},{day:rules.indiaDay(Date.now(),8),time:'11:17'},{day:tomorrow,time:'08:29'},{day:tomorrow,time:'18:00'},{day:tomorrow,time:'29:00'}])
      await assert.rejects(quote(one,{pickup:bad}),{code:'PICKUP_UNAVAILABLE'});
    for(const good of [{day:tomorrow,time:'08:30'},{day:day7,time:'17:59'}])
      assert.equal((await quote(one,{pickup:good})).sales.pickup.startsAt,rules.slotTime(good.day,good.time));
    // Hours can be edited in the existing store settings at any time; fail closed.
    await pool.query("update settings set value=$1 where key='store_info'",[JSON.stringify({...settings,openingTime:'unknown'})]);
    assert.equal((await quote(one)).sales.scheduling.available,false);
    await assert.rejects(quote(one,{pickup:{day:tomorrow,time:'11:17'}}),{code:'PICKUP_UNAVAILABLE'});
    await pool.query("update settings set value=$1 where key='store_info'",[JSON.stringify(settings)]);
  });
  await t.test('two configured advance orders race for last kg, exactly one receipt; OFF preserves both existing orders',async()=>{
    await pool.query('update inventory set physical_quantity=reserved_quantity+1,available_quantity=1 where fish_id=$1',[a]);
    const choice={pickup:{day:day7,time:'11:17'}};
    const attempts=await Promise.all(customers.map(async who=>{
      const q=await quote(who,choice);assert.equal(q.summary.finalPayableAmount,0);
      assert.equal(q.sales.scheduling.available,true);return {customerId:who,webCheckout:{attemptId:randomUUID(),items:select,salesSelection:choice,quoteKey:q.webQuoteKey}};
    }));
    const res=await Promise.allSettled(attempts.map(req=>booking.createBooking(req)));
    assert.equal(res.filter(r=>r.status==='fulfilled').length,1,JSON.stringify(res.map(r=>r.reason?.message)));
    const i=res.findIndex(r=>r.status==='fulfilled'),placed=res[i].value;
    assert.ok(['PICKUP_UNAVAILABLE','INSUFFICIENT_INVENTORY'].includes(res[1-i].reason.code),res[1-i].reason.message);
    assert.equal((await booking.createBooking(attempts[i])).id,placed.id);
    assert.equal(placed.sales_snapshot.scheduleMode,'configured');
    assert.equal(new Date(placed.pickup_at).toISOString(),rules.slotTime(day7,'11:17'));
    assert.equal(Number((await pool.query('select available_quantity from inventory where fish_id=$1',[a])).rows[0].available_quantity),0);
    const turnedOff=await revisedSave({}, {enabled:false,eligibleFishIds:[a,b]});assert.equal(turnedOff.scheduling.enabled,false);
    const q=await quote(one);assert.equal(q.sales.scheduling.available,false);assert.match(q.sales.scheduling.reason,/turned off/);
    const current=await repo.findBookingById(placed.id,placed.customer_id);
    assert.deepEqual(current.sales_snapshot,placed.sales_snapshot);
    assert.deepEqual((await repo.findBookingById(winner.id,winner.customer_id)).sales_snapshot,winner.sales_snapshot);
    assert.equal((await booking.createBooking(attempts[i])).id,placed.id);
    assert.equal((await pool.query('select count(*)::int n from bookings')).rows[0].n,2);
  });

  await clearFree();
  await t.test('pay-at-pickup requires the collection guard, binds the tender to the quote and reserves current stock with cash due',async()=>{
    await assert.rejects(quote(one,{}, {tender:'PAY_AT_PICKUP'}),{code:'SALES_NOT_READY'});
    await assert.rejects(quote(one,{}, {tender:'CASH'}),{code:'SALES_INVALID_INPUT'});
    await pool.query(read('Documentation/database/migrations/20261223213100_pay_at_pickup_completion_guard.sql'));
    await revisedSave({threshold:{...config.threshold,enabled:false},cutting:{enabled:true,amount:12},labour:{enabled:true,amount:5}},schedule);
    await pool.query('update inventory set physical_quantity=reserved_quantity+2,available_quantity=2 where fish_id=$1',[a]);
    const pickup={day:tomorrow,time:'10:47'},cash='PAY_AT_PICKUP';
    const q=await quote(one,{pickup},{tender:cash});
    assert.equal(q.paymentGateway.payAtPickupAvailable,true);
    assert.equal(q.paymentGateway.required,false);
    assert.equal(q.canProceedToBooking,true);
    assert.equal(q.summary.basePayableAmount,142);
    assert.equal(q.summary.finalPayableAmount,142);
    assert.equal(q.summary.totalFee,0);
    assert.equal(q.sales.scheduling.available,true);
    const immediate=await quote(one,{}, {tender:cash});
    const req={customerId:one,webCheckout:{attemptId:randomUUID(),items:select,quoteKey:immediate.webQuoteKey}};
    await assert.rejects(booking.createBooking(req),{code:'CHECKOUT_CHANGED'});
    await assert.rejects(quote(one,{pickup}),{code:'PICKUP_UNAVAILABLE'});
    await assert.rejects(quote(one,{pickup},{isDemo:true,tender:cash}),{code:'SALES_INVALID_INPUT'});
    const attempt={customerId:one,webCheckout:{attemptId:randomUUID(),items:select,salesSelection:{pickup},quoteKey:q.webQuoteKey,tender:cash}};
    const placed=await booking.createBooking(attempt);
    assert.equal(placed.status,'CONFIRMED');
    assert.equal(Number(placed.total_amount),142);
    assert.equal(Number(placed.razorpay_paid),0);
    assert.equal(placed.sales_snapshot.tender,cash);
    assert.equal(placed.sales_snapshot.balanceDue,142);
    assert.equal(placed.sales_snapshot.gatewayFee,0);
    assert.equal(placed.sales_snapshot.scheduleMode,'configured');
    assert.equal((await booking.createBooking(attempt)).id,placed.id);
    assert.equal(Number((await pool.query('select available_quantity from inventory where fish_id=$1',[a])).rows[0].available_quantity),1);
    await assert.rejects(pool.query("update bookings set status='COMPLETED' where id=$1",[placed.id]),/Unassigned or unprepared/);
    assert.equal((await repo.findBookingById(placed.id,one)).status,'CONFIRMED');
  });
 }finally{
  if(pool) await pool.end();
  if(started && fs.existsSync(path.join(data,'postmaster.pid')))run('pg_ctl',['-D',data,'-m','fast','-w','stop']);
  if(!fs.existsSync(path.join(data,'postmaster.pid')) && path.dirname(root)===os.tmpdir() && path.basename(root).startsWith('pf-isolated-sales-') && fs.realpathSync(root)===path.resolve(root)) { try {fs.rmSync(root,{recursive:true,force:true,maxRetries:4,retryDelay:250});}catch{t.diagnostic('Stopped test cluster; Windows retained temporary directory '+path.basename(root));} }
 }
});
