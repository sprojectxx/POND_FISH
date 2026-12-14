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
  const state = { providerOrders: 0, reconciliations: 0, providerReads: 0, saved: null, booking: null };
  const session = { customerId: 'fixture-customer', demo: false, ...options.session };
  const credit = options.credit ?? 0;
  const balance = 700 - credit;
  const amounts = { 0: 0, 500: 512, 700: 716.8 };
  const summary = { subtotal: 700, subscriptionCreditUsed: credit, finalPayableAmount: amounts[balance] };
  const mockQuote = {
    webQuoteKey: 'server-quote', items: [{ fishId: 'fixture-fish', name: 'Rohu', quantityKg: 1, subtotal: 700 }],
    inventory: { isAvailable: options.available !== false }, summary,
    paymentSnapshot: { hasActiveSubscription: credit > 0, subCreditUsed: credit, extraPayableAmount: balance },
  };
  const provider = { orderId: 'order_fixture', currency: 'INR', keyId: env.RAZORPAY_KEY_ID, amount: Math.round(summary.finalPayableAmount * 100) };
  const dbClient = {
    async query(sql) {
      if (sql.startsWith('SELECT razorpay_order_id')) return { rows: state.saved && state.saved.status !== 'COMPLETED' ? [state.saved] : [] };
      return { rows: [] };
    },
    release() {},
  };
  const mocks = {
    'next/server': { NextResponse: { json: (body, opts) => ({ body, status: opts?.status ?? 200 }) } },
    customer: { verifySessionToken: () => session },
    booking: { previewCheckout: async (_id, request) => {
      assert.equal(request.includePaymentSnapshot, true);
      return mockQuote;
    } },
    payment: { createRazorpayOrder: async details => {
      state.providerOrders++;
      assert.equal(details.amount, summary.finalPayableAmount);
      return provider;
    } },
    'payment-recovery': { reconcileCapturedPayment: async params => {
      assert.equal(params.customerId, 'fixture-customer');
      assert.equal(params.amountPaise, provider.amount);
      state.reconciliations++;
      state.booking = { id: 'fixture-booking', total_amount: 700, sub_credit_used: credit, razorpay_paid: provider.amount / 100 };
      state.saved.booking_id = state.booking.id;
      state.saved.status = 'COMPLETED';
      return { bookingId: state.booking.id };
    } },
    checkoutIntentRepository: {
      async createIntent(_client, data) {
        if (options.noPersistence) return null;
        const stored = {
          customer_id: data.customerId, razorpay_order_id: data.razorpayOrderId, amount_paise: data.amountPaise,
          currency: data.currency, cart_snapshot: data.cartSnapshot, fee_breakdown: data.feeBreakdown,
          subscription_snapshot: data.subscriptionSnapshot, status: 'CREATED',
        };
        state.saved = stored;
        return stored;
      },
      async getIntentByOrderId(id) { return id === provider.orderId ? state.saved : null; },
    },
    bookingRepository: { findBookingById: async () => state.booking },
    pool: { getPool: () => ({ connect: async () => dbClient }) },
    'web-razorpay-test': { isWebRazorpayTestEnabled: () => isWebRazorpayTestEnabled(options.env || env) },
  };
  const ctx = {
    require: name => mocks[name] || mocks[name.split('/').at(-1)],
    crypto: { randomUUID }, Buffer, process: { env }, AbortSignal,
    fetch: async url => {
      assert.match(url, /\/orders\/order_fixture\/payments$/);
      state.providerReads++;
      return { ok: true, json: async () => ({ items: state.paymentItems || [] }) };
    },
  };
  const post = vm.runInNewContext(source + '\nPOST', ctx);
  return {
    state, provider,
    call: body => post({headers:{get: () => 'Bearer fixture'},json:async () => body}),
    start: extra => post({headers:{get: () => 'Bearer fixture'},json:async () => ({
      action:'start', items:[{fishId:'fixture-fish',quantity:1}], quoteKey:'server-quote', ...extra,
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
  const order=(await f.start()).body.data;
  const check=()=>f.call({action:'check',orderId:order.orderId,status:'captured'});
  assert.equal((await check()).body.data.status,'unpaid');
  f.state.paymentItems=[{status:'failed'}];
  assert.equal((await check()).body.data.status,'unpaid');
  f.state.paymentItems=[{status:'authorized'}];
  assert.equal((await check()).body.data.status,'pending');
  assert.equal(f.state.reconciliations,0);
  const payment={id:'pay_fixture',order_id:order.orderId,amount:order.amount,currency:'INR',status:'captured'};
  f.state.paymentItems=[{...payment,amount:order.amount-1}];
  assert.equal((await check()).status,409);
  assert.equal(f.state.reconciliations,0);
  f.state.saved.customer_id='another-customer';
  assert.equal((await check()).status,404);
  f.state.saved.customer_id='fixture-customer';
  f.state.paymentItems=[payment];
  assert.equal((await check()).body.data.booking.id,'fixture-booking');
  assert.equal((await check()).body.data.booking.id,'fixture-booking');
  assert.equal(f.state.reconciliations,1);
});
