const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { randomUUID } = require('node:crypto');
const { isWebRazorpayTestEnabled } = require('../../lib/engines/web-razorpay-test');

const env = {
  NODE_ENV: 'development',
  WEB_RAZORPAY_TEST_MODE: 'true',
  RAZORPAY_KEY_ID: 'rzp_test_FIXTURE',
  RAZORPAY_KEY_SECRET: 'fixture-only',
  DATABASE_URL: 'postgres://fixture@127.0.0.1:5433/pondfish_test_db',
};
const source = fs.readFileSync(require.resolve('../../app/api/v1/payments/razorpay/web-checkout/route.js'), 'utf8')
  .replace("import { NextResponse } from 'next/server';", 'const { NextResponse } = require("next/server");')
  .replace("export const dynamic = 'force-dynamic';", '')
  .replace('export async function POST', 'async function POST');

function setup(options = {}) {
  const state = {
    providerOrders: 0, reconciliations: 0, providerReads: 0, saved: null, booking: null,
    hold: null, capturedChecks: [], transactions: [], sweeps: 0, releaseCount: 0,
  };
  const customerId = 'fixture-customer';
  const fishId = '10000000-0000-4000-8000-000000000001';
  const holdId = '20000000-0000-4000-8000-000000000001';
  const namespace = 'web_razorpay_test_v1';
  const expiresAt = '2099-01-01T00:00:00.000Z';
  const session = { customerId, demo: false, ...options.session };
  const credit = options.credit ?? 0;
  const balance = 700 - credit;
  const amounts = { 0: 0, 500: 512, 700: 716.8 };
  const summary = { subtotal: 700, subscriptionCreditUsed: credit, finalPayableAmount: amounts[balance] };
  const mockQuote = {
    webQuoteKey: 'server-quote', items: [{ fishId, name: 'Rohu', quantityKg: 1, subtotal: 700 }],
    inventory: { isAvailable: options.available !== false }, summary,
    paymentSnapshot: { hasActiveSubscription: credit > 0, subCreditUsed: credit, extraPayableAmount: balance },
    salesSnapshot: { tender: 'ONLINE' },
  };
  const provider = { orderId: 'order_fixture', currency: 'INR', keyId: env.RAZORPAY_KEY_ID, amount: Math.round(summary.finalPayableAmount * 100) };
  let tx = null;
  const dbClient = {
    async query(sql, params = []) {
      sql = sql.trim();
      if (sql === 'BEGIN') {
        assert.equal(tx, null);
        tx = { hold: structuredClone(state.hold), saved: structuredClone(state.saved) };
        state.transactions.push('BEGIN'); return { rows: [] };
      }
      if (sql === 'COMMIT') {
        assert.ok(tx); tx = null; state.transactions.push('COMMIT'); return { rows: [] };
      }
      if (sql === 'ROLLBACK') {
        assert.ok(tx);
        state.hold=tx.hold;state.saved=tx.saved;tx=null;state.transactions.push('ROLLBACK');return { rows: [] };
      }
      assert.ok(tx, 'Customer lock and checkout lookup must run in a transaction');
      assert.equal(params[0], sql.startsWith('SELECT pg_advisory_xact_lock') ? namespace+':'+session.customerId : session.customerId);
      if (sql.startsWith('SELECT pg_advisory_xact_lock')) return { rows: [] };
      if (sql.startsWith('SELECT i.razorpay_order_id')) {
        assert.equal(params[1], namespace);
        const intent = state.saved, h = state.hold;
        const applicable = intent && intent.customer_id===session.customerId && intent.fee_breakdown.flow===namespace &&
          intent.status!=='COMPLETED' && (!h || ['HELD','REFUND_REQUIRED'].includes(h.status) || (h.status==='RELEASED' && !h.unpaid_checked_at));
        return { rows: applicable ? [{ ...intent, hold_status: h?.status, hold_expires_at: h?.expires_at }] : [] };
      }
      if (sql.startsWith('SELECT id FROM checkout_stock_holds')) {
        return { rows: state.hold?.customer_id===session.customerId && state.hold.status==='HELD' ? [state.hold] : [] };
      }
      throw new Error('Unexpected checkout SQL in fixture: '+sql);
    },
    release() { assert.equal(tx, null, 'A transaction was returned open'); },
  };
  const dbPool = {
    connect: async () => dbClient,
    async query(sql, params) {
      assert.equal(tx,null);
      assert.equal(params[0],provider.orderId);
      const h=state.hold?.razorpay_order_id===provider.orderId ? state.hold : null;
      if (sql.startsWith('SELECT status,expires_at,expires_at>clock_timestamp()')) return {rows: h ? [h] : []};
      if (sql.startsWith('UPDATE checkout_stock_holds SET unpaid_checked_at')) {
        assert.equal(h?.status,'RELEASED');h.unpaid_checked_at=expiresAt;return {rows:[]};
      }
      throw new Error('Unexpected pool SQL in fixture: '+sql);
    },
  };
  // Route boundary doubles simulate the explicit durable hold contract. The
  // real PostgreSQL stock and conversion invariants have separate integration
  // coverage; no pool below can establish a socket or contact a provider.
  const holds = {
    async supportsStockHolds(pool) { assert.equal(pool,dbPool);return options.holdsReady!==false; },
    async sweepStockHolds(pool) {
      assert.equal(pool,dbPool);state.sweeps++;
      if(state.hold?.status==='HELD'&&!state.hold.live)state.hold.status='RELEASED';
    },
    async createHold(client, data) {
      assert.equal(client,dbClient);assert.ok(tx);
      assert.equal(data.customerId,session.customerId);assert.equal(data.amountPaise,provider.amount);
      assert.equal(data.items.length,1);assert.equal(data.items[0].fishId,fishId);assert.equal(data.items[0].quantityKg,1);
      assert.equal(state.hold,null);
      state.hold={id:holdId,customer_id:session.customerId,amount_paise:provider.amount,
        expires_at:expiresAt,status:'HELD',live:true,razorpay_order_id:null};
      return state.hold;
    },
    async bindOrder(client, data) {
      assert.equal(client,dbClient);assert.ok(tx);
      assert.equal(data.id,holdId);assert.equal(data.customerId,session.customerId);
      assert.equal(data.orderId,provider.orderId);assert.equal(data.amountPaise,provider.amount);
      assert.equal(state.hold.status,'HELD');assert.equal(state.hold.razorpay_order_id,null);
      if(options.rejectBinding)throw Object.assign(new Error('Hold expired'),{code:'PAYMENT_HOLD_EXPIRED'});
      state.hold.razorpay_order_id=data.orderId;return state.hold;
    },
    async releaseUnbound(client,id) {
      assert.equal(client,dbClient);assert.ok(tx);assert.equal(id,holdId);
      assert.equal(state.hold.razorpay_order_id,null);state.hold.status='RELEASED';state.releaseCount++;
    },
  };
  const mocks = {
    'next/server': { NextResponse: { json: (body, opts) => ({ body, status: opts?.status ?? 200 }) } },
    customer: { verifySessionToken: () => session },
    booking: { previewCheckout: async (id, request) => {
      assert.equal(id,session.customerId);assert.equal(request.client,dbClient);
      assert.ok(tx);assert.equal(request.includePaymentSnapshot,true);
      assert.equal(request.tender,'ONLINE');assert.equal(request.allowHeldPayment,true);
      return mockQuote;
    } },
    payment: { createRazorpayOrder: async details => {
      // Provider is contacted only after a successful commit with an unbound
      // customer-owned stock hold, not while holding open the DB transaction.
      assert.equal(tx,null);assert.equal(state.transactions.at(-1),'COMMIT');
      assert.equal(state.hold.customer_id,session.customerId);
      assert.equal(state.hold.status,'HELD');assert.equal(state.hold.razorpay_order_id,null);
      assert.equal(details.notes.stockHoldId,holdId);assert.equal(details.notes.customerId,session.customerId);
      assert.equal(details.amount, summary.finalPayableAmount);
      assert.equal(details.currency,'INR');
      state.providerOrders++;
      return options.badProviderOrder ? {...provider,amount:provider.amount-1} : provider;
    } },
    'payment-recovery': { reconcileCapturedPayment: async params => {
      assert.equal(params.customerId,customerId);
      assert.equal(params.orderId,provider.orderId);
      state.capturedChecks.push(params);
      const h=state.hold,i=state.saved;
      // The invalidCapture signal must never be treated as a valid booking.
      // A refund-required, mismatched, or missing hold is likewise unbookable.
      if(params.invalidCapture||!h||h.status!=='HELD'||!h.live||
         h.customer_id!==params.customerId||h.razorpay_order_id!==params.orderId||
         h.amount_paise!==params.amountPaise||i?.fee_breakdown.stockHoldId!==h.id||
         i.customer_id!==h.customer_id||i.amount_paise!==params.amountPaise||params.currency!=='INR'){
        if(h&&h.status!=='CONSUMED')h.status='REFUND_REQUIRED';
        if(i&&i.status!=='COMPLETED')i.status='REQUIRES_RECONCILIATION';
        return {status:'REQUIRES_RECONCILIATION'};
      }
      assert.equal(params.amountPaise,provider.amount);
      state.reconciliations++;
      state.booking = { id: 'fixture-booking', total_amount: 700, sub_credit_used: credit, razorpay_paid: provider.amount / 100 };
      state.saved.booking_id = state.booking.id;
      state.saved.status = 'COMPLETED';h.status='CONSUMED';
      return { bookingId: state.booking.id };
    } },
    checkoutIntentRepository: {
      async createIntent(client, data) {
        assert.equal(client,dbClient);assert.ok(tx);
        assert.equal(state.hold.razorpay_order_id,data.razorpayOrderId);
        assert.equal(data.feeBreakdown.stockHoldId,holdId);assert.equal(data.feeBreakdown.flow,namespace);
        assert.equal(data.amountPaise,state.hold.amount_paise);assert.equal(data.customerId,state.hold.customer_id);
        if (options.noPersistence) return null;
        const stored = {
          customer_id: data.customerId, razorpay_order_id: data.razorpayOrderId, amount_paise: data.amountPaise,
          currency: data.currency, cart_snapshot: data.cartSnapshot, fee_breakdown: data.feeBreakdown,
          subscription_snapshot: data.subscriptionSnapshot, status: 'CREATED',
        };
        state.saved = stored;
        return stored;
      },
      async getIntentByOrderId(clientOrId, orderId, forUpdate) {
        if(typeof clientOrId==='object'){
          assert.equal(clientOrId,dbClient);assert.ok(tx);assert.equal(forUpdate,true);
        }else{assert.equal(orderId,undefined);orderId=clientOrId;}
        return orderId===provider.orderId ? state.saved : null;
      },
    },
    bookingRepository: { findBookingById: async (id, owner) => {
      assert.equal(owner,session.customerId);return state.booking?.id===id ? state.booking : null;
    } },
    pool: { getPool: () => dbPool },
    'checkout-stock-holds': holds,
    'web-razorpay-test': { isWebRazorpayTestEnabled: () => isWebRazorpayTestEnabled(options.env || env) },
  };
  const ctx = {
    require: name => {
      const mock=mocks[name] || mocks[name.split('/').at(-1)];
      if(!mock)throw new Error('Unexpected require in sandbox fixture: '+name);
      return mock;
    },
    crypto: { randomUUID }, Buffer, process: { env }, AbortSignal,
    fetch: async url => {
      assert.equal(url,'https://api.razorpay.com/v1/orders/order_fixture/payments');
      state.providerReads++;
      return { ok: true, json: async () => ({ items: state.paymentItems || [] }) };
    },
  };
  const post = vm.runInNewContext(source + '\nPOST', ctx);
  return {
    state, provider,
    call: body => post({headers:{get: () => 'Bearer fixture'},json:async () => body}),
    start: extra => post({headers:{get: () => 'Bearer fixture'},json:async () => ({
      action:'start', items:[{fishId,quantity:1}], quoteKey:'server-quote', ...extra,
    })}),
  };
}

test('enabled only for development, test key, feature flag and isolated loopback PostgreSQL', () => {
  assert.equal(isWebRazorpayTestEnabled(env), true);
  for (const override of [
    {NODE_ENV:'production'}, {RAZORPAY_KEY_ID:'rzp_live_FIXTURE'}, {WEB_RAZORPAY_TEST_MODE:'false'},
    {DATABASE_URL:'postgres://u@db.example:5433/pondfish_test_db'},
    {DATABASE_URL:'postgres://u@localhost:5432/pondfish_test_db'},
    {DATABASE_URL:'postgres://u@localhost:5433/main'},
    {DATABASE_URL:'postgres://u@localhost:5433/pondfish_test_db?host=db.example'},
  ]) assert.equal(isWebRazorpayTestEnabled({...env,...override}),false);
});

test('orders use only server amounts; zero, partial and full wallet coverage', async () => {
  for (const [credit, expected] of [[0,71680],[200,51200]]) {
    const f = setup({credit});
    const res = await f.start({amount:1});
    assert.equal(res.status,201);
    assert.equal(res.body.data.amount,expected);
    assert.equal(f.state.saved.subscription_snapshot.subCreditUsed,credit);
    assert.equal(f.state.saved.cart_snapshot[0].quantity,1);
    assert.equal((await f.start()).body.data.orderId,res.body.data.orderId);
    assert.equal((await f.start({quoteKey:'changed'})).body.data.resumeOnly,true);
    assert.equal(f.state.providerOrders,1);
  }
  const f = setup({credit:700});
  assert.equal((await f.start()).body.error.code,'NO_PAYMENT_REQUIRED');
  assert.equal(f.state.providerOrders,0);
});

test('no gateway checkout for demo, outdated quote, or missing persistence', async () => {
  const demo=setup({session:{demo:true}});
  assert.equal((await demo.start()).status,403);
  assert.equal(demo.state.providerOrders,0);
  const stale=setup();
  assert.equal((await stale.start({quoteKey:'stale'})).status,409);
  assert.equal(stale.state.providerOrders,0);
  const noIntent=setup({noPersistence:true});
  const failed=await noIntent.start();
  assert.equal(failed.status,503);
  assert.equal(failed.body.data,undefined);
});

test('failed, cancelled and authorized payments do not create a booking; capture is checked exactly once', async () => {
  const f=setup({credit:200});
  const started=await f.start();
  assert.equal(started.status,201);
  const order=started.body.data;
  const check=()=>f.call({action:'check',orderId:order.orderId,status:'captured'});
  const unpaid=await check();
  assert.equal(unpaid.body.data.status,'unpaid');
  assert.equal(unpaid.body.data.retryOrder.orderId,order.orderId);
  f.state.paymentItems=[{status:'failed'}];
  assert.equal((await check()).body.data.status,'unpaid');
  f.state.paymentItems=[{status:'authorized'}];
  assert.equal((await check()).body.data.status,'pending');
  assert.equal(f.state.reconciliations,0);
  assert.equal(f.state.capturedChecks.length,0);
  const payment={id:'pay_fixture',order_id:order.orderId,amount:order.amount,currency:'INR',status:'captured'};
  // Ownership is checked before interrogating the provider or converting a hold.
  f.state.saved.customer_id='another-customer';
  const reads=f.state.providerReads;
  assert.equal((await check()).status,404);
  assert.equal(f.state.providerReads,reads);
  f.state.saved.customer_id='fixture-customer';
  f.state.paymentItems=[payment];
  assert.equal((await check()).body.data.booking.id,'fixture-booking');
  assert.equal(f.state.hold.status,'CONSUMED');
  const completedReads=f.state.providerReads;
  assert.equal((await check()).body.data.booking.id,'fixture-booking');
  assert.equal(f.state.providerReads,completedReads);
  assert.equal(f.state.reconciliations,1);
});

test('missing hold capability, binding failure and invalid provider order never expose checkout', async () => {
  const missing=setup({holdsReady:false});
  const notReady=await missing.start();
  assert.equal(notReady.status,503);
  assert.equal(notReady.body.error.code,'PAYMENT_HOLDS_NOT_READY');
  assert.equal(missing.state.providerOrders,0);
  assert.equal(missing.state.hold,null);
  const bound=setup({rejectBinding:true});
  const failed=await bound.start();
  assert.equal(failed.status,409);
  assert.equal(failed.body.error.code,'PAYMENT_HOLD_EXPIRED');
  assert.equal(failed.body.data,undefined);
  assert.equal(bound.state.saved,null);
  assert.equal(bound.state.hold.razorpay_order_id,null);
  const bad=setup({badProviderOrder:true});
  const rejected=await bad.start();
  assert.equal(rejected.status,503);
  assert.equal(rejected.body.data,undefined);
  assert.equal(bad.state.releaseCount,1);
  assert.equal(bad.state.hold.status,'RELEASED');
  assert.equal(bad.state.saved,null);
});

test('wrong capture amount is reported for reconciliation and cannot create a booking', async () => {
  const f=setup({credit:200});
  const started=await f.start();assert.equal(started.status,201);
  const order=started.body.data;
  const check=()=>f.call({action:'check',orderId:order.orderId,status:'captured'});
  const payment={id:'pay_fixture',order_id:order.orderId,amount:order.amount,currency:'INR',status:'captured'};
  f.state.paymentItems=[{...payment,amount:order.amount-1}];
  const wrong=await check();
  assert.equal(wrong.status,409);
  assert.equal(wrong.body.error.code,'PAYMENT_RECONCILIATION_REQUIRED');
  assert.equal(f.state.reconciliations,0);
  assert.equal(f.state.capturedChecks.length,1);
  assert.equal(f.state.capturedChecks[0].invalidCapture,true);
  assert.equal(f.state.capturedChecks[0].amountPaise,order.amount-1);
  assert.equal(f.state.hold.status,'REFUND_REQUIRED');
  // Unlike the pre-hold behavior, a subsequent valid-looking capture for this
  // same refund-required intent must not manufacture a second booking.
  f.state.paymentItems=[payment];
  assert.equal((await check()).status,409);
  assert.equal(f.state.booking,null);
  assert.equal(f.state.reconciliations,0);
});

test('missing or expired hold cannot be retried as an unpaid checkout', async () => {
  const gone=setup();
  const started=await gone.start();assert.equal(started.status,201);
  gone.state.hold=null;
  const missing=await gone.call({action:'check',orderId:started.body.data.orderId});
  assert.equal(missing.status,409);
  assert.equal(missing.body.error.code,'PAYMENT_RECONCILIATION_REQUIRED');
  assert.equal(gone.state.reconciliations,0);
  const expiry=setup();
  const order=(await expiry.start()).body.data;
  expiry.state.hold.live=false;
  const timedOut=await expiry.call({action:'check',orderId:order.orderId});
  assert.equal(timedOut.body.data.status,'expired');
  assert.equal(timedOut.body.data.retryOrder,undefined);
  assert.equal(expiry.state.hold.status,'RELEASED');
  assert.equal(expiry.state.reconciliations,0);
});
