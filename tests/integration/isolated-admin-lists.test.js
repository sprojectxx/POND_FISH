// Explicit opt-in only: creates its own loopback PostgreSQL cluster.
// No dotenv, existing database, real identities, gateway or website services.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { execFileSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { createRequire } = require('node:module');
const { performance } = require('node:perf_hooks');

test('admin lists and reports preserve data with fewer round trips', {
  skip: process.env.PONDFISH_ISOLATED_ADMIN_LISTS !== '1', timeout: 120000,
}, async t => {
  const repo = path.resolve(__dirname, '../..');
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pf-admin-lists-')));
  const data = path.join(root, 'pg');
  const bin = process.env.PONDFISH_TEST_PGBIN || 'C:/Program Files/PostgreSQL/17/bin';
  const baselineRef = process.env.PONDFISH_ADMIN_LISTS_BASELINE_REF;
  const env = {};
  for (const key of Object.keys(process.env)) {
    if (['PATH','SYSTEMROOT','WINDIR','SYSTEMDRIVE','TEMP','TMP','COMSPEC','USERPROFILE','APPDATA','LOCALAPPDATA','HOME','LANG'].includes(key.toUpperCase())) env[key] = process.env[key];
  }
  const run = (name, args) => {
    const logfile = path.join(root, 'tools.log');
    const fd = fs.openSync(logfile, 'a');
    try {
      execFileSync(path.join(bin, name + (process.platform === 'win32' ? '.exe' : '')), args,
        { env, stdio: ['ignore', fd, fd], windowsHide: true, timeout: 60000 });
    } catch (error) {
      throw Error(name + ' failed: ' + fs.readFileSync(logfile, 'utf8').split('\n').slice(-6).join(' '), { cause: error });
    } finally { fs.closeSync(fd); }
  };
  const fence = net.createServer();
  await new Promise((yes, no) => fence.listen(0, '127.0.0.1', yes).once('error', no));
  const port = fence.address().port;
  await new Promise(yes => fence.close(yes));
  const secret = randomBytes(24).toString('hex');
  const pw = path.join(root, 'pw');
  let db, pool;
  try {
    fs.writeFileSync(pw, secret + '\n', { mode: 0o600 });
    run('initdb', ['-D', data, '-U', 'pf_admin_lists_fixture', '--encoding=UTF8', '--locale=C',
      '--auth=scram-sha-256', '--pwfile=' + pw]);
    fs.unlinkSync(pw);
    run('pg_ctl', ['-D', data, '-l', path.join(root, 'pg.log'), '-o', '-h 127.0.0.1 -p ' + port, '-w', 'start']);
    // Only this freshly created cluster may be used. Its identity is verified before any fixture writes.
    delete process.env.VERCEL;
    delete process.env.AWS_LAMBDA_FUNCTION_NAME;
    Object.assign(process.env, {
      DATABASE_URL: 'postgresql://pf_admin_lists_fixture:' + secret + '@127.0.0.1:' + port + '/postgres',
      DB_POOL_MAX: '2', NODE_ENV: 'test', TZ: 'Asia/Kolkata',
      RAZORPAY_KEY_ID: '', RAZORPAY_KEY_SECRET: '',
    });
    global.fetch = () => { throw Error('External fetch is forbidden'); };
    db = require('../../lib/db/pool');
    pool = db.getPool();
    const info = (await pool.query("SELECT current_user, inet_server_port() AS port, current_setting('data_directory') AS dir")).rows[0];
    assert.equal(info.current_user, 'pf_admin_lists_fixture');
    assert.equal(info.port, port);
    assert.equal(fs.realpathSync(info.dir), fs.realpathSync(data));
    const setup = await pool.connect();
    try {
      await setup.query("SET pondfish.fixture='local-review'");
      await setup.query(fs.readFileSync(path.join(repo, 'tests/fixtures/counter.sql'), 'utf8'));
      await setup.query(fs.readFileSync(path.join(repo, 'tests/review/actual-fixture.sql'), 'utf8'));
    } finally { setup.release(); }

    await pool.query(`ALTER TABLE bookings ADD claimed_by uuid;
      CREATE TABLE admin_broadcasts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), title text,
        message text,status text,created_by uuid,created_at timestamptz DEFAULT now());`);
    const defs = [
      ['booking','db/repositories/bookingRepository','listAdminBookings','bookings'],
      ['transaction','db/repositories/transactionRepository','listAdminTransactions','transactions'],
      ['inbox','db/repositories/notificationRepository','listAdminNotifications','notifications'],
      ['broadcast','db/repositories/broadcastRepository','listBroadcasts','broadcasts'],
      ['report','engines/reporting','generateReport','rows'],
    ];
    // Bind only these known modules to our verified loopback database. No dotenv.
    if (baselineRef) assert.match(baselineRef, /^[a-f0-9]{40}$/);
    let calls = 0;
    const runner = { query: async (...args) => { calls++; return pool.query(...args); } };
    function load(rel, revision) {
      const name = 'lib/' + rel + '.js', file = path.join(repo,name), local = createRequire(file);
      const source = revision ? execFileSync('git',['show', revision+':'+name],{cwd:repo,encoding:'utf8'}) :
        fs.readFileSync(file,'utf8');
      const mod = { exports:{} };
      new Function('require','module','exports',source)(
        dep => (dep === '../pool' || dep === '../db/pool') ? runner : local(dep),mod,mod.exports);
      return mod.exports;
    }
    const ops = Object.fromEntries(defs.map(([k,rel,fn,rows]) => [k,{
      current: load(rel)[fn], previous: baselineRef && load(rel,baselineRef)[fn], rows,
    }]));
    async function verify(k,arg={},expected) {
      const op=ops[k]; calls=0;
      const got=await op.current(arg);
      const readCount = k==='report' ? (arg.type==='revenue'?3:2) : 1;
      assert.equal(calls, readCount, k+' query count');
      if(op.previous) {
        calls=0; const prev=await op.previous(arg);
        assert.deepEqual(got,prev,k+' response parity '+JSON.stringify(arg));
        const oldCount=k==='report' ? readCount+1 : arg.source==='physical-store'?1:3;
        assert.equal(calls,oldCount,k+' baseline query count');
      }
      if(expected!==undefined) assert.equal(k==='report'?got.pagination.total:got.total,expected);
      return got;
    }
    await t.test('empty schema preserves counts and original row types',async()=>{
      for(const k of ['booking','transaction','inbox','broadcast']) {
        assert.deepEqual((await verify(k,{},0))[ops[k].rows],[]);
      }
    });
    const when = new Date('2026-06-14T05:30:00Z');
    const when2 = new Date(when.getTime()+10000);
    const cust = (await pool.query("INSERT INTO customers(name,mobile_number) VALUES ('Fixture buyer','9000000000') RETURNING id")).rows[0].id;
    const fish = (await pool.query("INSERT INTO fish(name,unit_price) VALUES ('Fixture rohu',25.50) RETURNING id")).rows[0].id;
    const worker = (await pool.query("INSERT INTO workers(name) VALUES ('Fixture worker') RETURNING id")).rows[0].id;
    const admin = (await pool.query("INSERT INTO admins(id,name,email,password_hash) VALUES(gen_random_uuid(),'Fixture admin','x@example.invalid','not-a-login') RETURNING id")).rows[0].id;
    const booked = (await pool.query("INSERT INTO bookings(customer_id,booking_code,status,total_amount,claimed_by,created_at) VALUES ($1,'FIX-B1','CONFIRMED',42.50,$2,$3),($1,'FIX-B2','CANCELLED',12.00,NULL,$4) RETURNING id", [cust,worker,when,when2])).rows[0].id;
    await pool.query("INSERT INTO booking_items(booking_id,fish_id,quantity_kg,unit_price,subtotal) VALUES ($1,$2,1,42.5,42.5)",[booked,fish]);
    const sold = (await pool.query("INSERT INTO transactions(id,customer_id,transaction_number,booking_id,total_bill_amount,final_paid_amount,payment_method,status,worker_id,created_at) VALUES (gen_random_uuid(),$1,'FIX-T1',$2,42.5,41.25,'CASH','COMPLETED',$3,$4),(gen_random_uuid(),$1,'FIX-T2',NULL,-2.25,0,NULL,'FAILED',NULL,$5) RETURNING id",[cust,booked,worker,when,when2])).rows[0].id;
    await pool.query("INSERT INTO transaction_items(id,transaction_id,fish_id,quantity_kg,unit_price,subtotal) VALUES (gen_random_uuid(),$1,$2,1,42.5,42.5)",[sold,fish]);
    const n=(await pool.query("INSERT INTO notifications(id,customer_id,title,message,type,read,created_at) VALUES(gen_random_uuid(),$1,'Stock1','Fixture info','SYSTEM',false,$2),(gen_random_uuid(),$1,'Stock2','Fixture info','BOOKING',true,$3) RETURNING id",[cust,when,when2])).rows[0].id;
    await pool.query("INSERT INTO notification_deliveries(notification_id,channel,status,created_at) VALUES ($1,'PUSH','SENT',$2)",[n,when]);
    await pool.query("INSERT INTO admin_broadcasts(title,message,status,created_by,created_at) VALUES ('Posted','Fixture now','SENT',$1,$2),('Not posted',NULL,'DRAFT',NULL,$3)",[admin,when,when2]);
    const plan=(await pool.query("INSERT INTO subscription_plans(id,title,price) VALUES(gen_random_uuid(),'Fixture plan',99.50) RETURNING id")).rows[0].id;
    await pool.query("INSERT INTO customer_subscriptions(id,customer_id,plan_id,credit_balance,weekly_qty_used,starts_at,expires_at,status,created_at) VALUES(gen_random_uuid(),$1,$2,7.60,1.5,$3,now()+interval '1 day','ACTIVE',$3)",[cust,plan,when]);
    await t.test('populated pages, totals, hidden metadata, out-of-range and no-match',async()=>{
      for(const k of ['booking','transaction','inbox','broadcast']) {
        const r=await verify(k,{limit:1},2);
        assert.equal(r[ops[k].rows].length,1);
        assert(!Object.keys(r[ops[k].rows][0]).some(key=>key.startsWith('__pf_')));
        assert.deepEqual((await verify(k,{limit:1,offset:99},2))[ops[k].rows],[]);
        assert.deepEqual((await verify(k,{search:'absent-fixture-term'},0))[ops[k].rows],[]);
      }
    });
    await t.test('group scope, customer vs joined details and filters',async()=>{
      assert.equal((await verify('booking',{status:'CANCELLED'},1)).counts.all,2);
      assert.equal((await verify('booking',{search:'Fixture rohu'},1)).bookings[0].id, booked);
      assert.equal((await verify('booking',{search:'42.5',dateFrom:'2026-06-14'},1)).bookings[0].id, booked);
      assert.equal((await verify('booking',{source:'physical-store'},0)).counts.all,2);
      await verify('booking',{status:'PICKUPS_DUE'});
      const tr=await verify('transaction',{paymentMethod:'CASH',search:'Fixture rohu',dateTo:'2026-06-14'},1);
      assert.equal(tr.transactions[0].id,sold);assert.equal(tr.counts.all,2);
      assert.equal((await verify('inbox',{channel:'PUSH',type:'SYSTEM'},1)).notifications[0].deliveries.length,1);
      assert.equal((await verify('broadcast',{status:'DRAFT',search:'not posted'},1)).broadcasts[0].created_by_name,null);
      // Errors on invalid enum inputs must not degrade into a successful empty page.
      await assert.rejects(ops.booking.current({status:'BAD_STATUS'}));
    });
    await t.test('all six reports preserve pagination past the end and date filtering',async()=>{
      for(const [type,n] of Object.entries({revenue:1,sales:2,bookings:2,subscriptions:1,inventory:1,workers:1})){
        const params={type,period:'custom',from:'2026-06-13',to:'2026-06-16',limit:1};
        const first=await verify('report',params,n); assert.equal(first.rows.length,1);
        const end=await verify('report',{...params,page:9},n); assert.equal(end.rows.length,0);
      }
    });
    await t.test('legacy nonfinite money sums remain numbers and serialize as null',async()=>{
      for (const [pgValue,jsValue] of [['NaN',NaN],['Infinity',Infinity],['-Infinity',-Infinity]]) {
        await pool.query('UPDATE transactions SET total_bill_amount=$1,final_paid_amount=$1 WHERE id=$2',[pgValue,sold]);
        const {counts}=await verify('transaction',{limit:1},2);
        assert.equal(counts.totalBillSum,jsValue);
        assert.equal(counts.finalPaidSum,jsValue);
        assert.equal(JSON.parse(JSON.stringify(counts)).totalBillSum,null);
        assert.equal(JSON.parse(JSON.stringify(counts)).finalPaidSum,null);
      }
    });
  } finally {
    if (db) await db.resetPool();
    if (fs.existsSync(path.join(data,'postmaster.pid'))) run('pg_ctl',['-D',data,'-m','fast','-w','stop']);
    if (!fs.existsSync(path.join(data,'postmaster.pid')) && path.dirname(root)===fs.realpathSync(os.tmpdir()) &&
        path.basename(root).startsWith('pf-admin-lists-') && fs.realpathSync(root)===root) {
      try { fs.rmSync(root,{recursive:true,force:true,maxRetries:3,retryDelay:200}); }
      catch { t.diagnostic('Stopped isolated cluster; temp directory retained'); }
    }
  }
});
