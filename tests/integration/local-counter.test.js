const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');

const local = process.env.PONDFISH_FIXTURE_URL;
test('local counter operations', { skip: !local }, async t => {
  const url = new URL(local);
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.search, '');
  const schema = 'counter_' + randomUUID().replaceAll('-', '');
  const owner = new Pool({ connectionString: url.href });
  await owner.query('CREATE SCHEMA ' + schema);
  url.searchParams.set('options', '-c search_path=' + schema);
  process.env.DATABASE_URL = url.href;
  process.env.DB_POOL_MAX = '6';
  const db = require('../../lib/db/pool');
  const { query } = db;
  t.after(async () => {
    await db.resetPool();
    await owner.query('DROP SCHEMA ' + schema + ' CASCADE');
    await owner.end();
  });
  const sql = file => fs.readFileSync(path.join(__dirname, file), 'utf8');
  assert.equal((await query('SELECT current_schema() AS name')).rows[0].name, schema);
  await query(sql('../fixtures/counter.sql'));
  const migration = sql('../../Documentation/database/migrations/0023_counter_operations.sql');
  await query(migration);
  await query(migration);

  const { assignOrder } = require('../../lib/engines/order-assignment');
  const { applyDelivery } = require('../../lib/engines/stock-delivery');
  const { updateBookingPreparationStatus: start, completeBookingOrder: complete } = require('../../lib/engines/worker');
  const { finalizePhysicalPurchaseAtomic: sell } = require('../../lib/engines/pos-finalization');
  const { getAuditLogs, recordAuditLog } = require('../../lib/engines/audit');
  const { rows: workers } = await query("INSERT INTO workers(name,store_id) VALUES ('A','pond'),('B','pond'),('C','other') RETURNING *");
  const [a, b, other] = workers.map(row => ({ id: row.id, storeId: row.store_id, type: 'WORKER' }));
  const admin = { id: randomUUID(), type: 'ADMIN' };
  const { rows: [customer] } = await query("INSERT INTO customers(name) VALUES ('Synthetic') RETURNING id");
  const { rows: [fish, second] } = await query("INSERT INTO fish(name,unit_price) VALUES ('Rohu',200),('Catla',150) RETURNING id");
  await query('INSERT INTO inventory(fish_id,physical_quantity,reserved_quantity,available_quantity) SELECT id,10,3,7 FROM fish');
  const { rows: [{ id }] } = await query("INSERT INTO bookings(customer_id,store_id,booking_code) VALUES ($1,'pond','BOOK-1') RETURNING id", [customer.id]);
  await query('INSERT INTO booking_items(booking_id,fish_id,quantity_kg,unit_price,subtotal) VALUES ($1,$2,1,200,200)', [id, fish.id]);
  const job = actor => ({ bookingId: id, workerStoreId: actor.storeId, workerId: actor.id });
  const stock = async () => {
    const { rows: [row] } = await query('SELECT * FROM inventory WHERE fish_id=$1', [fish.id]);
    return [row.physical_quantity, row.reserved_quantity, row.available_quantity].map(Number);
  };

  await t.test('claim race, scoped handoff, manager reassignment and duplicate completion', async () => {
    await assert.rejects(start(job(a)), { code: 'CLAIM_REQUIRED' });
    await assert.rejects(assignOrder(id, other, { action: 'claim' }), { status: 403 });
    const race = await Promise.allSettled([a, b].map(actor => assignOrder(id, actor, { action: 'claim' })));
    assert.equal(race.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(race.find(r => r.reason).reason.code, 'ALREADY_CLAIMED');
    const [winner, loser] = race[0].status === 'fulfilled' ? [a,b] : [b,a];
    await assert.rejects(start(job(loser)), { code: 'CLAIM_REQUIRED' });
    await assert.rejects(complete(job(winner)), { code: 'INVALID_BOOKING_STATUS' });
    const prepared = await start(job(winner));
    assert.equal(prepared.claimed_by, winner.id);
    await assert.rejects(complete(job(loser)), { code: 'CLAIM_REQUIRED' });
    const transfer = { action: 'handoff', expectedOwner: winner.id, targetId: loser.id };
    await assert.rejects(assignOrder(id, winner, { ...transfer, targetId: other.id }), { status: 403 });
    await assignOrder(id, winner, transfer);
    await assert.rejects(complete(job(winner)), { code: 'CLAIM_REQUIRED' });
    await assignOrder(id, admin, { action: 'reassign', expectedOwner: loser.id, targetId: winner.id });
    await complete(job(winner));
    await assert.rejects(complete(job(winner)), { code: 'BOOKING_ALREADY_COMPLETED' });
    assert.deepEqual(await stock(), [9,2,7]);
    assert.equal((await query("SELECT count(*)::int AS n FROM audit_logs WHERE action IN ('BOOKING_CLAIM','BOOKING_HANDOFF','BOOKING_REASSIGN')")).rows[0].n, 3);
  });

  const delivery = { key: randomUUID(), kind: 'RECEIVING', storeId: 'pond',
    items: [{ fishId: fish.id, kg: '1.125' }, { fishId: second.id, kg: '2' }] };
  await t.test('bulk retry, parallel additions and protected corrections', async () => {
    const [first, repeat] = await Promise.all([applyDelivery(a, delivery), applyDelivery(a, delivery)]);
    assert.deepEqual(first, repeat);
    assert.deepEqual(await stock(), [10.125,2,8.125]);
    assert.equal((await query('SELECT * FROM inventory_ledger WHERE actor_id=$1 AND created_at IS NOT NULL', [a.id])).rowCount, 2);
    await assert.rejects(applyDelivery(b, delivery), { status: 409 });
    await assert.rejects(applyDelivery(other, delivery), { status: 403 });
    await Promise.all([a,admin].map(actor => applyDelivery(actor, { ...delivery, key: randomUUID() })));
    assert.deepEqual(await stock(), [12.375,2,10.375]);
    const correction = { ...delivery, key: randomUUID(), kind: 'ADJUSTMENT', items: [{ fishId: fish.id, kg: '-11' }] };
    await assert.rejects(applyDelivery(a, correction), { status: 403 });
    await assert.rejects(applyDelivery(admin, correction), { status: 400 });
    await assert.rejects(applyDelivery(admin, { ...correction, reason: 'test' }), { status: 409 });
    for (const kg of ['-1','0','0.0001','2kg']) {
      await assert.rejects(applyDelivery(a, { ...delivery, items: [{ fishId: fish.id, kg }] }), { status: 400 });
    }
    await assert.rejects(applyDelivery(a, { ...delivery, key: randomUUID(),
      items: [...delivery.items, { fishId: 'ffffffff-ffff-ffff-ffff-ffffffffffff', kg: 1 }] }));
    assert.deepEqual(await stock(), [12.375,2,10.375]);
    await applyDelivery(admin, { ...correction, reason: 'test', items: [{ fishId: fish.id, kg: '-0.25' }] });
    assert.deepEqual(await stock(), [12.125,2,10.125]);
  });

  await t.test('manual walk-in, no account, explicit confirmation and duplicate receipt race', async () => {
    const receipt = { walkIn: true, name: '', storeId: 'pond', date: '2026-12-20', time: '10:00', billNumber: 'PF-123',
      totalKg: '1.125', total: 225, items: [{ fishId: fish.id, quantityKg: '1.125', unitPrice: 200, subtotal: 225 }] };
    const args = { receipt, workerId: a.id, workerStoreId: a.storeId, customerId: null, paymentMethod: 'CASH',
      quote: { total: 225, credit: 0, fees: 0, due: 225 }, confirmed: true };
    await assert.rejects(sell({ ...args, receipt: { ...receipt, walkInPhone: 'invalid' } }), { status: 400 });
    await assert.rejects(sell({ ...args, confirmed: false }), { status: 400 });
    await assert.rejects(sell({ ...args, receipt: { ...receipt, date: '' } }), { status: 400 });
    await assert.rejects(sell({ ...args, workerId: other.id }), { status: 403 });
    await assert.rejects(sell({ ...args, quote: {} }), { status: 409 });
    const race = await Promise.allSettled([sell(args), sell({ ...args, workerId: b.id })]);
    assert.equal(race.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(race.find(r => r.reason).reason.status, 409);
    await assert.rejects(sell(args), { status: 409 });
    assert.deepEqual(await stock(), [11,2,9]);
    assert.equal((await query('SELECT * FROM bills')).rowCount, 1);
    assert.equal((await query('SELECT * FROM transactions WHERE customer_id IS NULL')).rowCount, 1);
    assert.equal((await query('SELECT * FROM customers')).rowCount, 1);
    const bad = { ...receipt, billNumber: 'PF-124', totalKg: 10, total: 2000,
      items: [{ ...receipt.items[0], quantityKg: 10, subtotal: 2000 }] };
    await assert.rejects(sell({ ...args, receipt: bad, quote: { ...args.quote, total: 2000, due: 2000 } }), { code: 'INSUFFICIENT_INVENTORY' });
    assert.equal((await query('SELECT * FROM bills')).rowCount, 1);
    assert.deepEqual(await stock(), [11,2,9]);
  });

  await t.test('two reviewed linked sales cannot consume one weekly allowance twice', async () => {
    const plan = randomUUID(), subscription = randomUUID();
    await query('INSERT INTO subscription_plans(id,title,weekly_qty_limit_kg) VALUES ($1,$2,1)', [plan,'Fixture']);
    await query("INSERT INTO customer_subscriptions(id,customer_id,plan_id,credit_balance,weekly_qty_used,expires_at,status,created_at) VALUES ($1,$2,$3,1000,0,now()+interval '2 days','ACTIVE',now())", [subscription,customer.id,plan]);
    await query('INSERT INTO subscription_plan_fish VALUES ($1,$2,true)', [plan,fish.id]);
    const template = { walkIn:false, storeId:'pond', date:'2026-12-20', time:'10:00', totalKg:1, total:200,
      items:[{fishId:fish.id,quantityKg:1,unitPrice:200,subtotal:200}] };
    const args = { customerId:customer.id,workerStoreId:a.storeId,workerId:a.id,paymentMethod:'CASH',confirmed:true };
    const { reviewReceipt } = require('../../lib/engines/counter-receipt');
    const sales = await Promise.all(['PF-RACE-A','PF-RACE-B'].map(async billNumber => {
      const receipt = { ...template,billNumber };
      const { quote } = await db.withTransaction(client => reviewReceipt(client,{...args,receipt}));
      assert.equal(quote.credit,200);
      return {...args,receipt,quote};
    }));
    const before = await stock();
    const result = await Promise.allSettled(sales.map(sell));
    assert.equal(result.filter(r => r.status === 'fulfilled').length,1);
    assert.match(result.find(r => r.status === 'rejected').reason.message,/Payment changed/);
    assert.deepEqual(await stock(),[before[0]-1,before[1],before[2]-1]);
    const { rows:[row] } = await query('SELECT credit_balance,weekly_qty_used FROM customer_subscriptions WHERE id=$1',[subscription]);
    assert.equal(Number(row.credit_balance),800);
    assert.equal(Number(row.weekly_qty_used),1);
    assert.equal((await query("SELECT * FROM bills WHERE bill_number LIKE 'PF-RACE-%'")).rowCount,1);
    assert.equal((await query('SELECT * FROM subscription_usage_ledger')).rowCount,1);
    assert.equal((await query('SELECT * FROM subscription_credit_ledger')).rowCount,1);
  });

  await t.test('optional walk-in contact stays out of ordinary bill results and audit payloads', async () => {
    const customerCount = (await query('SELECT id FROM customers')).rowCount;
    const receipt = { walkIn:true, name:'Fixture', walkInPhone:'9000000098', storeId:'pond', date:'2026-12-20',
      time:'10:05', billNumber:'PF-CONTACT', totalKg:0.125, total:25,
      items:[{fishId:fish.id,quantityKg:0.125,unitPrice:200,subtotal:25}] };
    const sale = await sell({receipt,customerId:null,workerId:a.id,workerStoreId:a.storeId,
      paymentMethod:'CASH',confirmed:true,quote:{total:25,credit:0,fees:0,due:25}});
    const {getBillById} = require('../../lib/db/repositories/billRepository');
    const ordinary = await getBillById(sale.bill_id);
    const detail = await getBillById(sale.bill_id,null,true);
    assert.equal(ordinary.counter_receipt.walkInPhone,undefined);
    assert.equal(detail.counter_receipt.walkInPhone,receipt.walkInPhone);
    assert.equal(detail.customer_id,null);
    assert.equal((await query('SELECT id FROM customers')).rowCount,customerCount);
    assert.equal((await query('SELECT id FROM audit_logs WHERE payload::text LIKE $1',['%'+receipt.walkInPhone+'%'])).rowCount,0);
  });

  await t.test('worker removal requires store and reason, protects reservations and logs retries once', async () => {
    const before = await stock();
    const removal = { ...delivery, key: randomUUID(), kind: 'REMOVAL', reason: 'Damaged fish',
      items: [{ fishId: fish.id, kg: '0.125' }] };
    await assert.rejects(applyDelivery(other, removal), { status: 403 });
    await assert.rejects(applyDelivery(a, { ...removal, storeId: 'other' }), { status: 403 });
    await assert.rejects(applyDelivery(a, { ...removal, reason: ' ' }), { status: 400 });
    for (const kg of ['-1', '0', '0.0001']) {
      await assert.rejects(applyDelivery(a, { ...removal, items: [{ fishId: fish.id, kg }] }), { status: 400 });
    }
    await assert.rejects(applyDelivery(a, { ...removal,
      items: [{ fishId: fish.id, kg: before[2] + 1 }] }), { status: 409 });
    assert.deepEqual(await stock(), before);
    const [first, retry] = await Promise.all([applyDelivery(a, removal), applyDelivery(a, removal)]);
    assert.deepEqual(first, retry);
    assert.deepEqual(await stock(), [before[0] - 0.125, before[1], before[2] - 0.125]);
    const ledger = await query('SELECT quantity_change FROM inventory_ledger WHERE delivery_id=$1 AND actor_id=$2 AND created_at IS NOT NULL', [removal.key, a.id]);
    assert.deepEqual(ledger.rows.map(row => Number(row.quantity_change)), [-0.125]);
    const audit = await query("SELECT payload FROM audit_logs WHERE entity_id=$1 AND actor_id=$2 AND action='REMOVAL'", [removal.key, a.id]);
    assert.equal(audit.rowCount, 1);
    assert.equal(JSON.parse(audit.rows[0].payload).reason, removal.reason);
  });

  await t.test('inventory migration preserves balances and allows an exact 1.050 kg counter sale', async () => {
    const migrate = sql('../../Documentation/database/migrations/20261221154204_exact_inventory_kilograms.sql')
      .replaceAll('public.inventory', schema + '.inventory');
    await query(`ALTER TABLE inventory ALTER physical_quantity TYPE double precision,
      ALTER available_quantity TYPE double precision, ALTER reserved_quantity TYPE double precision;
      ALTER TABLE inventory ADD CHECK (physical_quantity >= 0 AND reserved_quantity <= physical_quantity);
      ALTER TABLE inventory_ledger ALTER quantity_change TYPE double precision, ALTER resulting_qty TYPE double precision;
      ALTER TABLE transaction_items ALTER quantity_kg TYPE double precision`);
    const before = await stock();
    const args = { workerId: a.id, workerStoreId: a.storeId, customerId: null, paymentMethod: 'CASH',
      quote: { total: 525, credit: 0, fees: 0, due: 525 }, confirmed: true,
      receipt: { walkIn: true, name: '', storeId: 'pond', date: '2026-12-20', time: '10:00', billNumber: 'PF-GRAM',
        totalKg: '1.050', total: 525, items: [{ fishId: fish.id, quantityKg: '1.050', unitPrice: 500, subtotal: 525 }] } };
    await query('UPDATE fish SET unit_price=500 WHERE id=$1', [fish.id]);
    await assert.rejects(sell(args), /Inventory cannot store that weight exactly/);
    assert.deepEqual(await stock(), before);
    await assert.rejects(db.withTransaction(async client => {
      await client.query('UPDATE inventory SET physical_quantity = physical_quantity + 0.0001');
      await client.query(migrate);
    }), /sub-gram/);
    await query(migrate);
    assert.deepEqual(await stock(), before);
    await sell(args);
    const after = before.map((kg, i) => i === 1 ? kg : (kg * 1000 - 1050) / 1000);
    assert.deepEqual(await stock(), after);
    await assert.rejects(sell(args), { status: 409 });
    assert.deepEqual(await stock(), after);
  });

  await t.test('activity view filters before count and limit, full history intact', async () => {
    for (const actorType of ['SYSTEM','ADMIN','WORKER','CUSTOMER']) await recordAuditLog({ actorType, action: 'TEST', entityType: 'FIXTURE' });
    const view = await getAuditLogs({ activityView: true, entityType: 'FIXTURE', limit: 2 });
    assert.equal(view.pagination.total, 3);
    assert.equal(view.logs.length, 2);
    assert.ok(view.logs.every(row => row.actor_type !== 'CUSTOMER'));
    assert.equal((await getAuditLogs({ entityType: 'FIXTURE' })).pagination.total, 4);
  });
});
