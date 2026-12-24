// Opt-in: PONDFISH_ISOLATED_PICKUP_TEST=1. Always creates a fresh, password protected cluster;
// never imports dotenv, reads connected database settings, or targets an existing cluster.
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),net=require('node:net');
const {execFileSync}=require('node:child_process');
const {randomUUID,randomBytes}=require('node:crypto');
const rootRepo=path.resolve(__dirname,'../..');

test('real worker pickup cash collection, guard and atomic rollback in a disposable PostgreSQL cluster',
 {skip:process.env.PONDFISH_ISOLATED_PICKUP_TEST!=='1',timeout:120000},async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'pf-pickup-fixture-'));
  const data=path.join(root,'pg'),pw=path.join(root,'pw'),pwd=randomBytes(20).toString('hex');
  const bin=process.env.PONDFISH_TEST_PGBIN||'C:/Program Files/PostgreSQL/17/bin';
  const env={};for(const k of ['PATH','Path','SystemRoot','windir','SystemDrive','TEMP','TMP','ComSpec','USERPROFILE','APPDATA','LOCALAPPDATA','HOME','LANG'])if(process.env[k])env[k]=process.env[k];
  const run=(name,args)=>{const log=path.join(root,'command.log'),fd=fs.openSync(log,'a');
    try{execFileSync(path.join(bin,name+(process.platform==='win32'?'.exe':'')),args,{env,stdio:['ignore',fd,fd],windowsHide:true,timeout:45000});}
    catch(err){throw Error(name+' failed: '+fs.readFileSync(log,'utf8').split('\n').slice(-6).join(' '),{cause:err});}finally{fs.closeSync(fd);}};
  const fence=net.createServer();await new Promise((yes,no)=>fence.listen(0,'127.0.0.1',yes).once('error',no));const port=fence.address().port;await new Promise(yes=>fence.close(yes));
  let started=false,db,pool;
  try{
    fs.writeFileSync(pw,pwd+'\n',{mode:0o600});
    run('initdb',['-D',data,'-U','pickup_fixture','--encoding=UTF8','--locale=C','--auth=scram-sha-256','--pwfile='+pw]);fs.unlinkSync(pw);
    started=true;run('pg_ctl',['-D',data,'-l',path.join(root,'pg.log'),'-o','-h 127.0.0.1 -p '+port,'-w','start']);
    Object.assign(process.env,{NODE_ENV:'test',VERCEL:'0',DATABASE_URL:'postgresql://pickup_fixture:'+pwd+'@127.0.0.1:'+port+'/postgres',DB_POOL_MAX:'8',JWT_SECRET:'pickup-fixture-only-no-user-credentials'});
    global.fetch=()=>{throw Error('Network calls forbidden in this fixture')};
    db=require('../../lib/db/pool');pool=db.getPool();
    const info=(await pool.query("select current_user,inet_server_port() port,current_setting('data_directory') dir")).rows[0];
    assert.equal(info.current_user,'pickup_fixture');assert.equal(info.port,port);assert.equal(fs.realpathSync(info.dir),fs.realpathSync(data));
    const read=f=>fs.readFileSync(path.join(rootRepo,f),'utf8');
    await pool.query(read('tests/fixtures/counter.sql'));
    await pool.query(read('Documentation/database/migrations/0023_counter_operations.sql'));
    await pool.query(read('Documentation/database/migrations/20261223170000_website_sales_controls.sql'));
    // Match deployed money columns by default; explicitly rerun with NUMERIC for local/schema compatibility.
    const moneyType=process.env.PONDFISH_PICKUP_MONEY_TYPE || 'double precision';
    assert.ok(['double precision','numeric'].includes(moneyType));
    if(moneyType==='double precision'){
      await pool.query(`ALTER TABLE bookings ALTER total_amount TYPE double precision,
        ALTER sub_credit_used TYPE double precision,ALTER razorpay_paid TYPE double precision;
        ALTER TABLE transactions ALTER total_bill_amount TYPE double precision,ALTER sub_credit_used TYPE double precision,
        ALTER extra_amount_payable TYPE double precision,ALTER final_paid_amount TYPE double precision,
        ALTER razorpay_gateway_fee TYPE double precision,ALTER gst_on_fee_18 TYPE double precision;`);
    }
    for(const [table,columns] of [['bookings',['total_amount','sub_credit_used','razorpay_paid']],
       ['transactions',['total_bill_amount','sub_credit_used','extra_amount_payable','final_paid_amount','razorpay_gateway_fee','gst_on_fee_18']]]){
      const rows=(await pool.query("SELECT data_type FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 AND column_name=ANY($2::text[])",[table,columns])).rows;
      assert.equal(rows.length,columns.length);assert.ok(rows.every(r=>r.data_type===moneyType));
    }
    console.log('Pickup cash guard fixture money type:',moneyType);
    await pool.query(read('Documentation/database/migrations/20261223213100_pay_at_pickup_completion_guard.sql'));
    // Actual booking detail repository expects these existing catalogue metadata fields.
    await pool.query('ALTER TABLE fish ADD COLUMN category_id uuid; CREATE TABLE categories(id uuid primary key,name text);');
    const worker=require('../../lib/engines/worker');
    const actor=(await pool.query("insert into workers(name,store_id) values('Fixture worker','pond') returning id")).rows[0].id;
    const coworker=(await pool.query("insert into workers(name,store_id) values('Fixture coworker','pond') returning id")).rows[0].id;
    const other=(await pool.query("insert into workers(name,store_id) values('Another store','other') returning id")).rows[0].id;
    const customer=(await pool.query("insert into customers(name) values('Synthetic') returning id")).rows[0].id;
    const fish=(await pool.query("insert into fish(name,unit_price) values('Fixture fish',100) returning id")).rows[0].id;
    await pool.query('insert into inventory(fish_id,physical_quantity,reserved_quantity,available_quantity) values($1,30,10,20)',[fish]);
    async function newBooking({due=70.25,credit=20,tender=true,status='PENDING_COLLECTION',online=0,expired=false,total=Math.round((due+credit)*100)/100}={}){
      const b=randomUUID(),value=total;
      await pool.query(`insert into bookings(id,customer_id,booking_code,store_id,claimed_by,total_amount,sub_credit_used,razorpay_paid,sales_snapshot,status,expires_at)
        values($1,$2,$3,'pond',$4,$5,$6,$7,$8,$9,case when $10 then now()-interval '1 sec' else now()+interval '1 day' end)`,
        [b,customer,'FIXTURE-'+b.slice(0,8),actor,value,credit,online,tender?JSON.stringify({tender:'PAY_AT_PICKUP',balanceDue:due}):null,status,expired]);
      await pool.query('insert into booking_items(booking_id,fish_id,quantity_kg,unit_price,subtotal) values($1,$2,1,100,100)',[b,fish]);return b;
    }
    const job=(id,amount=70.25)=>({bookingId:id,workerId:actor,workerStoreId:'pond',collection:{method:'CASH',amountReceived:amount}});
    const stock=async()=> (await pool.query("select physical_quantity,reserved_quantity,available_quantity from inventory where fish_id=$1",[fish])).rows.map(r=>[Number(r.physical_quantity),Number(r.reserved_quantity),Number(r.available_quantity)])[0];
    const count=async(table,id)=>(await pool.query('SELECT count(*)::int n FROM '+table+' WHERE booking_id=$1',[id])).rows[0].n;
    const currentStatus=async id=>(await pool.query('SELECT status FROM bookings WHERE id=$1',[id])).rows[0].status;
    let bookingId;
    await t.test('legacy completion fails at trigger; entire earlier inventory mutation and incorrect receipt roll back',async()=>{
      bookingId=await newBooking();const before=await stock();
      const old=await pool.connect();
      try {
        await old.query('BEGIN');
        await old.query('UPDATE inventory SET physical_quantity=physical_quantity-1,reserved_quantity=reserved_quantity-1 WHERE fish_id=$1',[fish]);
        await old.query(`INSERT INTO transactions(id,transaction_number,booking_id,customer_id,worker_id,total_bill_amount,sub_credit_used,
          extra_amount_payable,final_paid_amount,payment_method,status,razorpay_gateway_fee,gst_on_fee_18)
            VALUES(gen_random_uuid(),'OLD-WORKER', $1,$2,$3,90.25,20,0,0,'RAZORPAY','COMPLETED',0,0)`,[bookingId,customer,actor]);
        await assert.rejects(old.query("UPDATE bookings SET status='COMPLETED' WHERE id=$1",[bookingId]),/Correct pickup collection receipt/);
        await old.query('ROLLBACK');
      }finally{old.release();}
      assert.deepEqual(await stock(),before);assert.equal(await count('transactions',bookingId),0);assert.equal(await currentStatus(bookingId),'PENDING_COLLECTION');
      await assert.rejects(pool.query('UPDATE bookings SET razorpay_paid=70.25 WHERE id=$1',[bookingId]),/not online-paid/);
    });
    await t.test('missing, underpaid, overpaid, malformed, noncash, wrong store/owner rejected before stock mutation',async()=>{
      const before=await stock();
      for(const bad of [undefined,null,{method:'UPI',amountReceived:70.25},{method:'CASH',amountReceived:'70.25'},{method:'CASH',amountReceived:70.251},{method:'CASH',amountReceived:NaN}, {method:'CASH',amountReceived:70.25,upiReference:'x'}])
        await assert.rejects(worker.completeBookingOrder({...job(bookingId),collection:bad}),{code:'PICKUP_COLLECTION_REQUIRED'});
      for(const bad of [0,70.24,70.26,100])await assert.rejects(worker.completeBookingOrder(job(bookingId,bad)),{code:'PICKUP_BALANCE_MISMATCH'});
      await assert.rejects(worker.completeBookingOrder({...job(bookingId),workerId:coworker}),{code:'CLAIM_REQUIRED'});
      await assert.rejects(worker.completeBookingOrder({...job(bookingId),workerId:other,workerStoreId:'other'}),{code:'STORE_MISMATCH'});
      assert.deepEqual(await stock(),before);assert.equal(await count('transactions',bookingId),0);
    });
    await t.test('new worker collects exactly once; concurrent retry returns same receipt without second stock or money record',async()=>{
      const before=await stock();
      const [one,two]=await Promise.all([worker.completeBookingOrder(job(bookingId)),worker.completeBookingOrder(job(bookingId))]);
      assert.equal(one.transaction.id,two.transaction.id);
      assert.equal(one.transaction.payment_method,'CASH');assert.equal(Number(one.transaction.final_paid_amount),70.25);
      assert.equal(Number(one.transaction.sub_credit_used),20);assert.equal(Number(one.transaction.razorpay_gateway_fee),0);assert.equal(Number(one.transaction.gst_on_fee_18),0);
      assert.equal(Number(one.booking.razorpay_paid),0);assert.equal(await count('transactions',bookingId),1);
      assert.deepEqual(await stock(),[before[0]-1,before[1]-1,before[2]]);assert.equal(await currentStatus(bookingId),'COMPLETED');
      const audits=await pool.query("SELECT * FROM audit_logs WHERE entity_id=$1 AND action='BOOKING_PICKUP_COLLECTION_CONFIRMED'",[bookingId]);
      assert.equal(audits.rowCount,1);
      assert.deepEqual(JSON.parse(audits.rows[0].payload),{transactionId:one.transaction.id,method:'CASH',amountReceived:70.25});
      await assert.rejects(worker.completeBookingOrder(job(bookingId,70.24)),{code:'BOOKING_ALREADY_COMPLETED'});
      await assert.rejects(worker.completeBookingOrder({...job(bookingId),collection:undefined}),{code:'BOOKING_ALREADY_COMPLETED'});
      await assert.rejects(worker.completeBookingOrder({...job(bookingId),workerId:coworker}),{code:'CLAIM_REQUIRED'});
    });
    await t.test('cash audit write failure rolls back receipt and stock, allowing exact retry',async()=>{
      const id=await newBooking(),before=await stock();
      await pool.query("ALTER TABLE audit_logs ADD CONSTRAINT deny_fixture_pickup_confirmation CHECK (action <> 'BOOKING_PICKUP_COLLECTION_CONFIRMED') NOT VALID");
      try {
        await assert.rejects(worker.completeBookingOrder(job(id)),/deny_fixture_pickup_confirmation/);
        assert.deepEqual(await stock(),before);assert.equal(await count('transactions',id),0);assert.equal(await currentStatus(id),'PENDING_COLLECTION');
      }finally{await pool.query('ALTER TABLE audit_logs DROP CONSTRAINT deny_fixture_pickup_confirmation');}
      const result=await worker.completeBookingOrder(job(id));
      assert.equal(Number(result.transaction.final_paid_amount),70.25);
      assert.deepEqual(await stock(),[before[0]-1,before[1]-1,before[2]]);
    });
    await t.test('zero-due pickup still needs explicit collection marker, old worker cannot complete it',async()=>{
      const id=await newBooking({due:0,credit:40});const before=await stock();
      await db.withTransaction(async c=>{
        await c.query(`INSERT INTO transactions(id,transaction_number,booking_id,customer_id,worker_id,total_bill_amount,sub_credit_used,
          extra_amount_payable,final_paid_amount,payment_method,status,razorpay_gateway_fee,gst_on_fee_18)
          VALUES(gen_random_uuid(),'ZERO-OLD', $1,$2,$3,40,40,0,0,'SUBSCRIPTION_ONLY','COMPLETED',0,0)`,[id,customer,actor]);
        await c.query("UPDATE bookings SET status='COMPLETED' WHERE id=$1",[id]);
      }).then(()=>assert.fail('Old zero balance completion accepted'),e=>assert.match(e.message,/Explicit pickup cash collection confirmation/));
      assert.equal(await count('transactions',id),0);
      await assert.rejects(worker.completeBookingOrder({...job(id),collection:null}),{code:'PICKUP_COLLECTION_REQUIRED'});
      const result=await worker.completeBookingOrder(job(id,0));assert.equal(result.transaction.payment_method,'SUBSCRIPTION_ONLY');
      assert.equal(Number(result.transaction.final_paid_amount),0);assert.deepEqual(await stock(),[before[0]-1,before[1]-1,before[2]]);
    });
    await t.test('fractional partial credit is collected exactly and one-paisa errors/retries cannot alter stock',async()=>{
      for(const [total,credit,due] of [[300.10,90.20,209.90],[0.40,0.10,0.30]]){
        const id=await newBooking({total,credit,due}),before=await stock();
        for(const wrong of [Math.round(due*100-1)/100,Math.round(due*100+1)/100]){
          await assert.rejects(worker.completeBookingOrder(job(id,wrong)),{code:'PICKUP_BALANCE_MISMATCH'});
          assert.deepEqual(await stock(),before);assert.equal(await count('transactions',id),0);
        }
        const [one,two]=await Promise.all([worker.completeBookingOrder(job(id,due)),worker.completeBookingOrder(job(id,due))]);
        assert.equal(one.transaction.id,two.transaction.id);
        assert.equal(Number(one.transaction.total_bill_amount),total);
        assert.equal(Number(one.transaction.sub_credit_used),credit);
        assert.equal(Number(one.transaction.final_paid_amount),due);
        assert.equal(Number(one.booking.razorpay_paid),0);
        await assert.rejects(worker.completeBookingOrder(job(id,Math.round(due*100-1)/100)),{code:'BOOKING_ALREADY_COMPLETED'});
        assert.equal(await count('transactions',id),1);assert.deepEqual(await stock(),[before[0]-1,before[1]-1,before[2]]);
        assert.equal(await currentStatus(id),'COMPLETED');
      }
    });
    await t.test('guard rejects altered fractional, nonfinite or unsafe stored balances and receipts even with explicit audit marker',async()=>{
      async function attempt({total='300.10',credit='90.20',tGross='300.10',tCredit='90.20',extra='209.90',paid='209.90',fee='0',expected}){
        const id=await newBooking({total:300.10,credit:90.20,due:209.90}),before=await stock();
        const receipt=randomUUID();
        await pool.query('UPDATE bookings SET total_amount=$2,sub_credit_used=$3 WHERE id=$1',[id,total,credit]);
        const action=async c=>{
          // Simulate even a buggy/stale server performing its earlier stock/receipt writes.
          await c.query('UPDATE inventory SET physical_quantity=physical_quantity-1,reserved_quantity=reserved_quantity-1 WHERE fish_id=$1',[fish]);
          await c.query(`INSERT INTO transactions(id,transaction_number,booking_id,customer_id,worker_id,total_bill_amount,sub_credit_used,
            extra_amount_payable,final_paid_amount,payment_method,status,razorpay_gateway_fee,gst_on_fee_18)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'CASH','COMPLETED',$10,0)`,[receipt,'TAMPER-'+receipt,id,customer,actor,tGross,tCredit,extra,paid,fee]);
          await require('../../lib/engines/audit').recordAuditLog({actorType:'WORKER',actorId:actor,entityType:'BOOKING',
            entityId:id,action:'BOOKING_PICKUP_COLLECTION_CONFIRMED',
            payload:{transactionId:receipt,method:'CASH',amountReceived:209.90},client:c});
          await c.query("UPDATE bookings SET status='COMPLETED' WHERE id=$1",[id]);
        };
        await assert.rejects(db.withTransaction(action),expected);
        assert.deepEqual(await stock(),before);assert.equal(await count('transactions',id),0);
        assert.equal(await currentStatus(id),'PENDING_COLLECTION');
        assert.equal((await pool.query('SELECT count(*)::int n FROM audit_logs WHERE entity_id=$1',[id])).rows[0].n,0);
      }
      for(const invalid of ['300.101','300.1000000000001','NaN','Infinity','-1','90071992547410']) {
        await attempt({total:invalid,expected:/Invalid pickup balance/});
      }
      await attempt({credit:'90.2001',expected:/Invalid pickup balance/});
      await attempt({credit:'90.19999999999999',expected:/Invalid pickup balance/});
      for(const invalid of ['209.89','209.91','209.901','209.90000000000003','NaN','Infinity']) {
        await attempt({paid:invalid,expected:/Correct pickup collection receipt/});
      }
      await attempt({extra:'209.89',expected:/Correct pickup collection receipt/});
      await attempt({tGross:'300.1000000000001',expected:/Correct pickup collection receipt/});
      await attempt({tCredit:'90.20000000000002',expected:/Correct pickup collection receipt/});
      await attempt({fee:'0.00001',expected:/Correct pickup collection receipt/});
    });
    await t.test('expired/cancelled pickups never accept cash; legacy prepaid still completes without cash',async()=>{
      const before=await stock(),cancelled=await newBooking({status:'CANCELLED'}),overdue=await newBooking({expired:true});
      await assert.rejects(worker.completeBookingOrder(job(cancelled)),{code:'BOOKING_CANCELLED'});
      await assert.rejects(worker.completeBookingOrder(job(overdue)),{code:'BOOKING_EXPIRED'});
      const old=await newBooking({tender:false,credit:0,due:70.25,online:70.25});
      await assert.rejects(worker.completeBookingOrder(job(old)),{code:'PICKUP_COLLECTION_NOT_ALLOWED'});
      const {transaction}=await worker.completeBookingOrder({...job(old),collection:null});
      assert.equal(transaction.payment_method,'RAZORPAY');assert.equal(Number(transaction.final_paid_amount),70.25);
      assert.deepEqual(await stock(),[before[0]-1,before[1]-1,before[2]]);
    });
  }finally{
    if(pool)await pool.end();
    if(started)run('pg_ctl',['-D',data,'-m','fast','-w','stop']);
    if(path.dirname(root)===os.tmpdir()&&path.basename(root).startsWith('pf-pickup-fixture-')&&fs.realpathSync(root)===path.resolve(root))fs.rmSync(root,{recursive:true,force:true});
  }
});
