// Isolated website payment integration: opt-in only, disposable PostgreSQL,
// synthetic provider fetch, and injected HTTP auth. Never reads .env or uses
// operational credentials, provider network, user records, or live services.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),net=require('node:net');
const {execFileSync}=require('node:child_process');
const {randomUUID,randomBytes}=require('node:crypto');
const {createRequire}=require('node:module');
const {runInNewContext}=require('node:vm');

test('website stock hold commits before synthetic provider order; captures convert atomically or require review',
 {skip:process.env.PONDFISH_ISOLATED_HOLD_TEST!=='1',timeout:150000},async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'pf-isolated-hold-')),data=path.join(root,'pg');
 const bin=process.env.PONDFISH_TEST_PGBIN||'C:/Program Files/PostgreSQL/17/bin';
 const env={};for(const key of ['PATH','Path','SystemRoot','windir','SystemDrive','TEMP','TMP','ComSpec','USERPROFILE','APPDATA','LOCALAPPDATA','HOME','LANG'])if(process.env[key])env[key]=process.env[key];
 const run=(name,args)=>{
   const fd=fs.openSync(path.join(root,'tool.log'),'a');
   try{execFileSync(path.join(bin,name+(process.platform==='win32'?'.exe':'')),args,{env,stdio:['ignore',fd,fd],windowsHide:true,timeout:60000});}
   finally{fs.closeSync(fd);}
 };
 const fence=net.createServer();await new Promise((yes,no)=>fence.listen(0,'127.0.0.1',yes).once('error',no));const port=fence.address().port;await new Promise(yes=>fence.close(yes));
 const secret=randomBytes(20).toString('hex'),pw=path.join(root,'fixture-pw');
 let pool,started=false;
 try{
   fs.writeFileSync(pw,secret+'\n',{mode:0o600});
   run('initdb',['-D',data,'-U','pf_hold_fixture','--encoding=UTF8','--locale=C','--auth=scram-sha-256','--pwfile='+pw]);
   fs.unlinkSync(pw);started=true;run('pg_ctl',['-D',data,'-l',path.join(root,'pg.log'),'-o','-h 127.0.0.1 -p '+port,'-w','start']);
   Object.assign(process.env,{DATABASE_URL:'postgresql://pf_hold_fixture:'+secret+'@127.0.0.1:'+port+'/postgres',
    VERCEL:'0',DB_POOL_MAX:'1',NODE_ENV:'test',RAZORPAY_KEY_ID:'rzp_test_SYNTHETIC',RAZORPAY_KEY_SECRET:'synthetic-no-provider-secret',
    SESSION_SECRET:'synthetic-no-real-user-session'});
   const read=name=>fs.readFileSync(path.resolve(__dirname,'../..',name),'utf8');
   const db=require('../../lib/db/pool');pool=db.getPool();
   const info=(await pool.query("SELECT current_user,inet_server_port() p,current_setting('data_directory') d")).rows[0];
   assert.equal(info.current_user,'pf_hold_fixture');assert.equal(info.p,port);assert.equal(fs.realpathSync(info.d),fs.realpathSync(data));
   global.fetch=()=>{throw Error('All external requests forbidden before fixture setup')};
   await pool.query(read('tests/fixtures/counter.sql'));
   await pool.query(`CREATE TABLE categories(id uuid primary key,name text);
    ALTER TABLE fish ADD category_id uuid, ADD description text, ADD freshness_state text, ADD created_at timestamptz, ADD updated_at timestamptz, ADD online_bookable bool DEFAULT true, ADD physical_available bool DEFAULT true;
    ALTER TABLE bookings ADD claimed_by uuid;
    CREATE TABLE discounts(id uuid,fish_id uuid,discount_code text,discount_percent numeric,flat_discount_amount numeric,starts_at timestamptz,expires_at timestamptz,active bool,created_at timestamptz);
    CREATE TYPE "AuditActorType" AS ENUM ('ADMIN','SYSTEM','CUSTOMER');
    CREATE TYPE "InventoryChangeType" AS ENUM ('BOOKING_RESERVATION');
    CREATE TABLE customer_cart_items(id uuid DEFAULT gen_random_uuid(),customer_id uuid,fish_id uuid,quantity_kg numeric,created_at timestamptz,updated_at timestamptz);
    CREATE TABLE payments(id uuid PRIMARY KEY, booking_id uuid REFERENCES bookings, transaction_id uuid REFERENCES transactions,
      razorpay_order_id text UNIQUE, razorpay_payment_id text UNIQUE, razorpay_signature text, amount numeric, method text,status text,created_at timestamptz);
    CREATE TABLE webhook_events(id uuid PRIMARY KEY,event_id text UNIQUE,event_type text,processed_at timestamptz);
    CREATE ROLE anon; CREATE ROLE authenticated;`);
   for(const migration of ['0018_checkout_intents.sql','20261223170000_website_sales_controls.sql','20261223203000_website_scheduling_policy.sql','20261223213000_checkout_stock_holds.sql'])
      await pool.query(read('Documentation/database/migrations/'+migration));
   assert.equal((await pool.query("select has_table_privilege('anon','checkout_stock_holds','SELECT') permitted")).rows[0].permitted,false);
   const holds=require('../../lib/engines/checkout-stock-holds');
   const booking=require('../../lib/engines/booking'), rules=require('../../lib/engines/sales-controls');
   const emitted=[];const events=require('../../lib/engines/domain-events');events.emit=(type,payload)=>emitted.push({type,payload}); // no notifications or broadcasts
   const providerOrders=new Map();let creates=0,failCreation=false,decodeProvider=0;
   const rows=(await pool.query("INSERT INTO customers(name) VALUES('Fixture A'),('Fixture B'),('Fixture C'),('Fixture D') RETURNING id")).rows;
   const customers=rows.map(r=>r.id),[a,b,c,d]=customers;
   const [fish,secondFish]=(await pool.query("INSERT INTO fish(name,unit_price,image_url) VALUES('Fixture fish',100,'/fixture-fish.png'),('Another fixture fish',90,null) RETURNING id")).rows.map(r=>r.id);
   await pool.query('INSERT INTO inventory(fish_id,physical_quantity,reserved_quantity,available_quantity) SELECT id,1,0,1 FROM fish');
   await pool.query("insert into settings(key,value) values('store_info',$1)",[JSON.stringify({storeId:'pond',openingTime:'08:30 AM',closingTime:'06:00 PM'})]);
   await db.withTransaction(tx=>rules.saveControls(tx,'pond',rules.defaults(),{adminId:'fixture-admin',reason:'Isolated payment scheduling',scheduling:{enabled:true,eligibleFishIds:[fish,secondFish]},preserveLegacySlots:true,returnPolicy:true}));
   const pickup={day:rules.indiaDay(Date.now(),1),time:'12:47'};
   const selections={pickup,recommendedFishId:null};
   const inventory=async(id=fish)=>{const {rows:[r]}=await pool.query("select reserved_quantity,available_quantity from inventory where fish_id=$1",[id]);return [Number(r.reserved_quantity),Number(r.available_quantity)];};
   const number=async(sql,params=[])=>Number((await pool.query(sql,params)).rows[0].n);
   const fakeResponse=data=>({ok:true,json:async()=>data});
   global.fetch=async(url,options={})=>{
     const x=new URL(url);
     assert.equal(x.origin,'https://api.razorpay.com'); // Intercept every request in-process, NEVER perform fetch.
     if(x.pathname==='/v1/orders'&&options.method==='POST'){
       const payload=JSON.parse(options.body);creates++;
       const held=(await pool.query("SELECT * FROM checkout_stock_holds WHERE id=$1",[payload.notes.stockHoldId])).rows[0];
       assert.equal(held.status,'HELD');assert.equal(held.razorpay_order_id,null);
       assert.equal(held.customer_id,payload.notes.customerId);assert.equal(Number(held.amount_paise),payload.amount);
       for(const line of held.items)assert.equal((await inventory(line.fishId))[0],line.quantity);
       if(failCreation){failCreation=false;throw Error('Synthetic provider failure');}
       const orderId='order_fixture'+creates;const value={id:orderId,amount:payload.amount,currency:'INR',notes:payload.notes,captures:[]};
       providerOrders.set(orderId,value);return fakeResponse(value);
     }
     const match=x.pathname.match(/^\/v1\/orders\/(order_fixture\d+)(\/payments)?$/);
     assert.ok(match,'Unexpected provider path');const order=providerOrders.get(match[1]);assert.ok(order);
     if(match[2])return fakeResponse({items:order.captures});
     decodeProvider++;return fakeResponse(order);
   };
   // Execute the real route, injecting the authenticated identity and its
   // development-only port flag. Production source/gate remains unmodified.
   const file=path.resolve(__dirname,'../../app/api/v1/payments/razorpay/web-checkout/route.js');
   const rr=createRequire(file),m={exports:{}};
   const transformed=fs.readFileSync(file,'utf8').replace("import { NextResponse } from 'next/server';",'const NextResponse={json:(body,opts={})=>({body,status:opts.status||200})};')
    .replace("export const dynamic = 'force-dynamic';",'').replace('export async function POST(request)','async function POST(request)')+'\nmodule.exports={POST};';
   runInNewContext(transformed,{module:m,require:id=>id.endsWith('/engines/customer')?{verifySessionToken:token=>{assert.ok(customers.includes(token));return {customerId:token};}}:
      id.endsWith('/engines/web-razorpay-test')?{isWebRazorpayTestEnabled:()=>true}:rr(id),
      process,Buffer,URL,crypto:require('node:crypto'),AbortSignal,fetch:(...args)=>global.fetch(...args),console});
   const request=(who,body)=>m.exports.POST({headers:{get:key=>key==='authorization'?'Bearer '+who:null},json:async()=>body});
   const items=[{fishId:fish,quantity:1}];
   const startBody=async(who,items)=>({action:'start',items,salesSelection:selections,quoteKey:(await booking.previewCheckout(who,{webItems:items,salesSelection:selections,allowHeldPayment:true})).webQuoteKey});
   const capt=order=>{const p=providerOrders.get(order);p.captures=[{id:'pay_'+order.slice(6),order_id:order,amount:p.amount,currency:'INR',status:'captured',amount_refunded:0}];};
   let orderA;
   await t.test('concurrent scarce stock: one committed hold and one provider order',async()=>{
     const ba=await startBody(a,items),bb=await startBody(b,items);
     const res=await Promise.all([request(a,ba),request(b,bb)]);
     const idx=res.findIndex(r=>r.status===201);assert.ok(idx>=0,JSON.stringify(res));
     assert.equal(res.filter(r=>r.status===201).length,1);assert.equal(res[1-idx].status,409);assert.equal(creates,1);
     orderA=res[idx].body.data.orderId;
     const owner=[a,b][idx],other=[b,a][idx];
     const again=await request(owner,[ba,bb][idx]);assert.equal(again.body.data.orderId,orderA);assert.equal(creates,1);
     assert.deepEqual(await inventory(),[1,0]);
     assert.equal((await request(other,{action:'check',orderId:orderA})).status,404);
     assert.equal((await request(owner,{action:'check',orderId:orderA})).body.data.status,'unpaid');
     const heldRow=(await pool.query("select extract(epoch from expires_at-created_at)::float8 as duration from checkout_stock_holds where razorpay_order_id=$1",[orderA])).rows[0];
     assert.ok(heldRow.duration>719&&heldRow.duration<=720);
     capt(orderA);
     const results=await Promise.all([request(owner,{action:'check',orderId:orderA}),request(owner,{action:'check',orderId:orderA})]);
     assert.ok(results.every(r=>r.body.data?.status==='confirmed'),JSON.stringify(results));
     const id=results[0].body.data.booking.id;
     assert.equal(results[1].body.data.booking.id,id);
     assert.equal(Number(results[0].body.data.booking.razorpay_paid),providerOrders.get(orderA).amount/100);
     assert.equal(results[0].body.data.booking.sales_snapshot.scheduleMode,'configured');
     assert.equal((await pool.query("select status from checkout_stock_holds where razorpay_order_id=$1",[orderA])).rows[0].status,'CONSUMED');
     assert.equal(await number('select count(*) n from bookings where razorpay_order_id=$1',[orderA]),1);
     assert.equal(await number("select count(*) n from payments where razorpay_order_id=$1 and status='SUCCESS'",[orderA]),1);
     assert.equal(await number("select count(*) n from checkout_intents where razorpay_order_id=$1 and status='COMPLETED'",[orderA]),1);
     assert.equal(await number("select count(*) n from inventory_ledger where fish_id=$1 and change_type='BOOKING_RESERVATION'",[fish]),1);
     assert.deepEqual(await inventory(),[1,0]);assert.ok(decodeProvider>=1);
     assert.equal(emitted.length,1);assert.equal(emitted[0].type,'BOOKING_CREATED');assert.equal(emitted[0].payload.bookingId,id);
   });
   const extra=[{fishId:secondFish,quantity:1}];
   await t.test('failed provider create releases exactly once; expired hold and late capture cannot steal stock',async()=>{
     const cb=await startBody(c,extra);failCreation=true;
     assert.equal((await request(c,cb)).status,503);assert.deepEqual(await inventory(secondFish),[0,1]);
     const fresh=await request(c,await startBody(c,extra));assert.equal(fresh.status,201,JSON.stringify(fresh));
     const old=fresh.body.data.orderId;
     await pool.query("update checkout_stock_holds set expires_at=clock_timestamp()-interval '1 second' where razorpay_order_id=$1",[old]);
     await Promise.all([holds.sweepStockHolds(pool),holds.sweepStockHolds(pool)]);
     assert.deepEqual(await inventory(secondFish),[0,1]);
     // A fresh device first gets the old order's check-only handoff, not a
     // new provider order, until the provider confirms no payment is pending.
     const countBefore=creates;
     const previous=await request(c,await startBody(c,extra));
     assert.equal(previous.body.data.orderId,old);assert.equal(previous.body.data.resumeOnly,true);assert.equal(creates,countBefore);
     assert.equal((await request(c,{action:'check',orderId:old})).body.data.status,'expired');
     const other=await request(d,await startBody(d,extra));assert.equal(other.status,201,JSON.stringify(other));
     assert.deepEqual(await inventory(secondFish),[1,0]);capt(old);
     const late=await request(c,{action:'check',orderId:old});assert.equal(late.status,409,JSON.stringify(late));
     assert.equal(late.body.error.code,'PAYMENT_RECONCILIATION_REQUIRED');
     assert.equal(await number("select count(*) n from bookings where razorpay_order_id=$1",[old]),0);
     assert.equal(await number("select count(*) n from checkout_hold_reconciliations where razorpay_order_id=$1",[old]),1);
     assert.equal(await number("select count(*) n from payments where razorpay_order_id=$1 and status='REQUIRES_RECONCILIATION'",[old]),1);
     assert.equal((await request(c,{action:'check',orderId:old})).status,409);
     assert.equal(await number("select count(*) n from checkout_hold_reconciliations where razorpay_order_id=$1",[old]),1);
     assert.deepEqual(await inventory(secondFish),[1,0]); // The new customer's hold survives.
   });
   assert.equal(await number('select count(*) n from notifications'),0);assert.equal(emitted.length,1);
 }finally{
   if(pool)await pool.end();
   if(started&&fs.existsSync(path.join(data,'postmaster.pid')))run('pg_ctl',['-D',data,'-m','fast','-w','stop']);
   if(!fs.existsSync(path.join(data,'postmaster.pid'))&&path.dirname(root)===os.tmpdir()&&path.basename(root).startsWith('pf-isolated-hold-')&&fs.realpathSync(root)===path.resolve(root)){
     try{fs.rmSync(root,{recursive:true,force:true,maxRetries:4,retryDelay:250});}catch{t.diagnostic('Stopped fixture; Windows retained temp directory.');}
   }
 }
});
