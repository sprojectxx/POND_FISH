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

test('admin dashboard batches 15 logical reads into three, preserving results', {
  skip: process.env.PONDFISH_ISOLATED_DASHBOARD_TEST !== '1', timeout: 120000,
}, async t => {
  const repo = path.resolve(__dirname, '../..');
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pf-dashboard-fixture-')));
  const data = path.join(root, 'pg');
  const bin = process.env.PONDFISH_TEST_PGBIN || 'C:/Program Files/PostgreSQL/17/bin';
  const baselineRef = process.env.PONDFISH_DASHBOARD_BASELINE_REF;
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
    run('initdb', ['-D', data, '-U', 'pf_dashboard_fixture', '--encoding=UTF8', '--locale=C',
      '--auth=scram-sha-256', '--pwfile=' + pw]);
    fs.unlinkSync(pw);
    run('pg_ctl', ['-D', data, '-l', path.join(root, 'pg.log'), '-o', '-h 127.0.0.1 -p ' + port, '-w', 'start']);
    // Only this freshly created cluster may be used. Its identity is verified before any fixture writes.
    delete process.env.VERCEL;
    delete process.env.AWS_LAMBDA_FUNCTION_NAME;
    Object.assign(process.env, {
      DATABASE_URL: 'postgresql://pf_dashboard_fixture:' + secret + '@127.0.0.1:' + port + '/postgres',
      DB_POOL_MAX: '2', NODE_ENV: 'test', TZ: 'Asia/Kolkata',
      RAZORPAY_KEY_ID: '', RAZORPAY_KEY_SECRET: '',
    });
    global.fetch = () => { throw Error('External fetch is forbidden'); };
    db = require('../../lib/db/pool');
    pool = db.getPool();
    const info = (await pool.query("SELECT current_user, inet_server_port() AS port, current_setting('data_directory') AS dir")).rows[0];
    assert.equal(info.current_user, 'pf_dashboard_fixture');
    assert.equal(info.port, port);
    assert.equal(fs.realpathSync(info.dir), fs.realpathSync(data));
    const setup = await pool.connect();
    try {
      await setup.query("SET pondfish.fixture='local-review'");
      await setup.query(fs.readFileSync(path.join(repo, 'tests/fixtures/counter.sql'), 'utf8'));
      await setup.query(fs.readFileSync(path.join(repo, 'tests/review/actual-fixture.sql'), 'utf8'));
    } finally { setup.release(); }

    const engine = require('../../lib/engines/admin-dashboard');
    const alerts = require('../../lib/engines/exceptions');
    const dateTools = require('../../lib/dashboard-dates');
    // An optional previous Git revision verifies exact legacy response parity locally.
    // The default test asserts independent expected values and does not need Git history.
    let baseline;
    if (baselineRef) {
      assert.match(baselineRef, /^[a-f0-9]{40}$/);
      const evaluate = (rel, overrides = {}) => {
        const file = path.join(repo, rel);
        const source = execFileSync('git', ['show', baselineRef + ':' + rel], { cwd: repo, encoding: 'utf8' });
        const requireFrom = createRequire(file);
        const m = { exports: {} };
        new Function('require', 'module', 'exports', source)(
          name => Object.hasOwn(overrides, name) ? overrides[name] : requireFrom(name), m, m.exports);
        return m.exports;
      };
      const legacyAlerts = evaluate('lib/engines/exceptions.js');
      baseline = evaluate('lib/engines/admin-dashboard.js', { './exceptions': legacyAlerts });
    }
    const compare = x => ({
      ...x, transactions: { ...x.transactions,
        // Legacy payment method GROUP BY had no ORDER BY; row order was undefined.
        payment_methods: [...x.transactions.payment_methods].sort((a, b) =>
          String(a.payment_method).localeCompare(String(b.payment_method))),
      },
    });
    const raw = db.query;
    const timed = async (eng, arg, fail) => {
      const calls = [];
      db.query = async (sql, params) => {
        const key = sql.includes('inventory_summary AS') ? 'core' : sql.includes('WITH completed AS') ? 'trend' :
          sql.includes('AS urgent_order_alerts') ? 'alerts' : 'legacy';
        calls.push(key);
        if (key === fail) throw Error('Intentional fixture query failure');
        return raw(sql, params);
      };
      const start = performance.now();
      try { return { result: await eng.getDashboardMetrics(arg), calls, ms: performance.now() - start }; }
      finally { db.query = raw; }
    };
    const verify = async (args = {}) => {
      const actual = await timed(engine, args);
      assert.deepEqual(actual.calls.sort(), ['alerts', 'core', 'trend']);
      if (baseline) {
        const prev = await timed(baseline, args);
        assert.equal(prev.calls.length, 15);
        assert.deepEqual(compare(actual.result), compare(prev.result));
      }
      return actual.result;
    };

    await t.test('empty tables retain zero metrics, empty ordered lists, seven-day trend, IDLE truck', async () => {
      const result = await verify();
      assert.deepEqual(result.operations, { pickups_due_today: 0, upcoming_pickups: [], order_alerts: 0, urgent_order_alerts: 0 });
      assert.equal(result.inventory.total_fish, 0);
      assert.deepEqual(result.inventory.stock_watch, []);
      assert.deepEqual(result.freshness_alerts, []);
      assert.deepEqual(result.transactions.payment_methods, []);
      assert.deepEqual(result.truck, { status: 'IDLE', truck_number: null, driver_name: null, latest_position: null });
      assert.equal(result.transactions.sales_trend.length, 7);
      assert.ok(result.transactions.sales_trend.every(d => d.online === 0 && d.counter === 0 && d.unlinked === 0));
    });

    const [customer, demo] = (await pool.query("INSERT INTO customers(name) VALUES ('Fixture person'),('Fixture demo') RETURNING id")).rows.map(r => r.id);
    const worker = (await pool.query("INSERT INTO workers(name,active) VALUES ('Fixture worker',true),('Fixture disabled',false) RETURNING id")).rows[0].id;
    const today = engine.parseDateRange('today').startDate;
    const dates = {
      inPeriod: new Date(today.getTime() + 12*60*60*1000),
      yesterday: new Date(today.getTime() - 12*3600000),
    };
    const storeTomorrow = new Date(dateTools.storeDayStart(dateTools.shiftDateKey(dateTools.recentStoreDays().at(-1), 1)));
    const dueToday = new Date(Date.now() + (storeTomorrow.getTime()-Date.now())/2);
    const later = new Date(storeTomorrow.getTime()+3600000);
    const realBooking = (await pool.query(
      "INSERT INTO bookings(customer_id,booking_code,status,is_demo,created_at,updated_at,expires_at) VALUES($1,'FIX-DUE','CONFIRMED',false,$2::text::timestamptz,$2::text::timestamp,$3) RETURNING id",
      [customer, dates.inPeriod.toISOString(), dueToday])).rows[0].id;
    await pool.query(
      "INSERT INTO bookings(customer_id,booking_code,status,is_demo,created_at,updated_at,expires_at) VALUES ($1,'FIX-DEMO','PENDING_COLLECTION',true,$3::text::timestamptz,$3::text::timestamp,$4),($2,'FIX-LATER','PENDING_COLLECTION',false,$3::text::timestamptz,$3::text::timestamp,$5),($2,'FIX-NULL-DEMO','CONFIRMED',null,$3::text::timestamptz,$3::text::timestamp,$5),($2,'FIX-COMPLETE','COMPLETED',false,$3::text::timestamptz,$3::text::timestamp,$4),($2,'FIX-CANCEL','CANCELLED',false,$3::text::timestamptz,$3::text::timestamp,$4),($2,'FIX-EXPIRED','EXPIRED',false,$3::text::timestamptz,$3::text::timestamp,$4)",
      [demo,customer,dates.inPeriod.toISOString(),dueToday,later]);
    // Back-dated overdue bookings exceed the category cap and include demos.
    await pool.query("INSERT INTO bookings(customer_id,booking_code,status,expires_at,created_at,updated_at,is_demo) SELECT $1,'FIX-OLD-'||g,'CONFIRMED',now()-interval '2 days'-g*interval '1 minute',$2::text::timestamptz,$2::text::timestamp,g%2=0 FROM generate_series(1,30) g",
      [customer, dates.yesterday.toISOString()]);
    const fish = (await pool.query("INSERT INTO fish(name,unit_price,physical_available,freshness_state,updated_at) SELECT 'Fixture fish '||g,100.25+g,g<>12,CASE WHEN g<=4 THEN 'RED' WHEN g<=8 THEN 'YELLOW' WHEN g<=12 THEN 'GREY' ELSE 'GREEN' END,now()-g*interval '1 minute' FROM generate_series(1,13) g RETURNING id")).rows.map(r => r.id);
    for (let i=0; i<fish.length-2; i++) {
      await pool.query('INSERT INTO inventory(fish_id,physical_quantity,available_quantity,reserved_quantity) VALUES($1,$2,$3,$4)',
        [fish[i],i===0?0:15.125,i===0?0:i===1?-0.125:i+0.125,i===1?-0.125:0.125]);
    }
    await pool.query("INSERT INTO inventory_batches(fish_id,batch_code,physical_qty,expiry_at) SELECT $1,'FIX-EX-'||g,2.125,now()-g*interval '1 minute' FROM generate_series(1,30) g", [fish[0]]);
    await pool.query("INSERT INTO payments(status,amount,method,created_at) SELECT CASE WHEN g%2=0 THEN 'FAILED' ELSE 'ERROR' END,25.10,'fixture',now()-g*interval '1 minute' FROM generate_series(1,30) g");
    await pool.query("INSERT INTO payments(status,amount,method) VALUES('COMPLETED',100,'fixture')");
    const n = (await pool.query("INSERT INTO notifications(id,customer_id,title) VALUES(gen_random_uuid(),$1,'Fixture notification') RETURNING id",[customer])).rows[0].id;
    await pool.query("INSERT INTO notification_deliveries(notification_id,status,channel,created_at,failed_at) SELECT $1,'FAILED','PUSH',now()-g*interval '1 minute',now()-g*interval '1 minute' FROM generate_series(1,25) g",[n]);
    const journey = (await pool.query("INSERT INTO gps_journeys(truck_number,driver_name,status,started_at,fish_manifest) VALUES('FIX-TRUCK','Fixture driver','LIVE',now()-interval '1 hour','[]') RETURNING id")).rows[0].id;
    await pool.query("INSERT INTO gps_positions(journey_id,latitude,longitude,speed,heading,recorded_at) VALUES($1,17.125,78.375,12.75,90.1,now()-interval '20 minutes')",[journey]);
    await pool.query("INSERT INTO gps_journeys(truck_number,status,created_at) VALUES('FIX-PAST','COMPLETED',now()+interval '1 hour')");
    const subscription = (await pool.query("INSERT INTO subscription_plans(id,title,price) VALUES(gen_random_uuid(),'Fixture plan',1999.25) RETURNING id")).rows[0].id;
    await pool.query("INSERT INTO customer_subscriptions(id,customer_id,plan_id,credit_balance,expires_at,status,created_at) VALUES(gen_random_uuid(),$1,$2,500.25,now()+interval '2 days','ACTIVE',$3),(gen_random_uuid(),$1,$2,200,now()+interval '20 days','ACTIVE',$3),(gen_random_uuid(),$1,$2,50,now()-interval '1 day','EXPIRED',$3)",
      [customer,subscription,dates.inPeriod.toISOString()]);
    const tx = [
      [realBooking,null,120.25,10.5,'RAZORPAY','COMPLETED',dates.inPeriod],
      [null,worker,80.5,0,'CASH','COMPLETED',dates.inPeriod],
      [null,null,25.25,0,null,'COMPLETED',dates.inPeriod],
      [null,null,0,45,'SUBSCRIPTION_ONLY','COMPLETED',dates.inPeriod],
      [null,null,-5.25,0,'CASH','COMPLETED',dates.inPeriod],
      [null,null,900,0,'CASH','FAILED',dates.inPeriod],
      [null,null,17.25,0,'CASH','COMPLETED',dates.yesterday],
      [null,null,null,null,'CASH','COMPLETED',dates.inPeriod],
    ];
    for (const [booking,staff,paid,credit,method,status,created] of tx) {
      await pool.query("INSERT INTO transactions(id,booking_id,worker_id,customer_id,total_bill_amount,sub_credit_used,final_paid_amount,payment_method,status,created_at) VALUES(gen_random_uuid(),$1,$2,$3,$4,$5,$4,$6,$7,$8)",
        [booking,staff,customer,paid,credit,method,status,created.toISOString()]);
    }
    const isUrgent = a => a.severity === 'CRITICAL' || a.severity === 'HIGH';
    await t.test('all periods match legacy outputs, demo pickup exclusion, capped lists, typed amounts and live metrics', async () => {
      for (const period of ['today', 'yesterday', 'this_week', 'this_month', 'all_time', 'custom', 'invalid-period']) {
        const args = period==='custom' ? {period,from:'2020-01-01',to:'2040-01-01'} : {period};
        const m = await verify(args);
        assert.equal(m.inventory.total_fish, 13);
        assert.equal(m.inventory.stock_watch.length, 5);
        assert.equal(m.inventory.stock_watch[0].available, 0);
        assert.ok(m.inventory.stock_watch.every(row => row.available >= 0 && row.reserved >= 0));
        assert.equal(m.operations.pickups_due_today, 1);
        assert.equal(m.operations.upcoming_pickups.length, 3);
        assert.ok(m.operations.upcoming_pickups.every(row => row.booking_code !== 'FIX-DEMO'));
        assert.equal(m.subscriptions.active_subscriptions, 2);
        assert.equal(m.subscriptions.expiring_soon, 1);
        assert.equal(m.workers.active_workers, 1);
        assert.equal(m.freshness_alerts.length, 10);
        assert.equal(m.freshness_alerts[0].freshness_state, 'RED');
        assert.equal(typeof m.freshness_alerts[0].unit_price, 'string');
        assert.ok(m.freshness_alerts[0].updated_at instanceof Date);
        assert.equal(m.truck.truck_number, 'FIX-TRUCK');
        assert.equal(m.truck.latest_position.latitude, '17.125');
        assert.ok(m.truck.latest_position.last_ping_at instanceof Date);
        const list = await alerts.listOperationalExceptions();
        assert.equal(list.filter(a=>a.category==='FAILED_PAYMENTS').length,25);
        assert.equal(list.filter(a=>a.category==='EXPIRED_BOOKINGS').length,25);
        assert.equal(list.filter(a=>a.category==='NOTIFICATION_FAILURES').length,20);
        assert.equal(m.operations.urgent_order_alerts, 76);
        assert.equal(m.operations.order_alerts, list.length);
        assert.equal(m.operations.urgent_order_alerts, list.filter(isUrgent).length);
        if (period==='today') {
          assert.equal(m.bookings.period_bookings,7);
          assert.equal(m.transactions.total_transactions,7);
          assert.equal(m.transactions.successful,6);
          assert.equal(m.transactions.failed,1);
          assert.equal(m.transactions.final_paid_amount,220.75);
          assert.equal(m.workers.completed_bookings,1);
          assert.equal(m.transactions.payment_methods.length,4);
          assert.ok(m.transactions.payment_methods.some(p=>p.payment_method===null&&p.total_amount==='25.25'));
          assert.equal(m.transactions.sales_trend.reduce((sum,d)=>sum+d.online+d.counter+d.unlinked,0),243.25);
        }
      }
    });

    await t.test('trend and alert failures remain independently nullable; core failure fails closed', async () => {
      const normal = await verify({period:'today'});
      const trendFailure = await timed(engine,{period:'today'},'trend');
      assert.deepEqual(trendFailure.result,{...normal,transactions:{...normal.transactions,sales_trend:null}});
      const alertFailure = await timed(engine,{period:'today'},'alerts');
      assert.deepEqual(alertFailure.result,{...normal,operations:{...normal.operations,order_alerts:null,urgent_order_alerts:null}});
      await assert.rejects(timed(engine,{period:'today'},'core'),/Intentional fixture query failure/);
      // The pool's other queued reads may still be completing; wait through a fresh verification.
      await verify({period:'today'});
    });

    await t.test('schema compatibility: double precision prices, timestamp and timestamptz', async () => {
      await pool.query('ALTER TABLE fish ALTER COLUMN unit_price TYPE double precision; ALTER TABLE transactions ALTER COLUMN final_paid_amount TYPE double precision; ALTER TABLE gps_positions ALTER COLUMN latitude TYPE double precision; ALTER TABLE gps_positions ALTER COLUMN recorded_at TYPE timestamp without time zone; ALTER TABLE transactions ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE \'UTC\'');
      const m = await verify({period:'all_time'});
      assert.equal(typeof m.freshness_alerts[0].unit_price,'number');
      assert.equal(typeof m.truck.latest_position.latitude,'number');
      assert.ok(m.truck.latest_position.last_ping_at instanceof Date);
      assert.ok(m.transactions.payment_methods.every(p=>typeof p.total_amount==='number'));
    });

    if (baseline) await t.test('latency sensitivity: exact three-vs-fifteen calls with 52 ms simulated per DB call (not live benchmark)', async () => {
      db.query = async (...args) => {
        await new Promise(resolve=>setTimeout(resolve,52));
        return raw(...args);
      };
      try {
        const a = performance.now(); const before = await baseline.getDashboardMetrics({period:'today'});
        const baselineMs = performance.now()-a;
        const b = performance.now(); const after = await engine.getDashboardMetrics({period:'today'});
        const candidateMs = performance.now()-b;
        assert.deepEqual(compare(after),compare(before));
        // Same results with fewer serialized round trips. No timing assertion:
        // wall clock can fluctuate when other applications use this computer.
        t.diagnostic('Simulated round-trip sensitivity: old '+Math.round(baselineMs)+'ms, new '+Math.round(candidateMs)+'ms');
      } finally { db.query=raw; }
    });
  } finally {
    if (db) await db.resetPool();
    if (fs.existsSync(path.join(data,'postmaster.pid'))) run('pg_ctl',['-D',data,'-m','fast','-w','stop']);
    if (!fs.existsSync(path.join(data,'postmaster.pid')) && path.dirname(root)===fs.realpathSync(os.tmpdir()) &&
        path.basename(root).startsWith('pf-dashboard-fixture-') && fs.realpathSync(root)===root) {
      try { fs.rmSync(root,{recursive:true,force:true,maxRetries:3,retryDelay:200}); }
      catch { t.diagnostic('Stopped isolated cluster; temp directory retained'); }
    }
  }
});
