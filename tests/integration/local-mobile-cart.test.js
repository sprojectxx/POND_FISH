const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');

const { CART_FISH_MAX_KG, CART_FISH_LIMIT_MESSAGE } = require('../../lib/cart-limit');
const localUrl = process.env.PONDFISH_FIXTURE_URL;

test('standalone Android bundle uses the same per-fish policy as the server', () => {
  assert.deepEqual(require('../../customer-app/src/utils/cart-limit'), {
    CART_FISH_MAX_KG,
    CART_FISH_LIMIT_MESSAGE,
  });
});

function loadRoute(relativePath) {
  const file = path.resolve(__dirname, relativePath);
  const code = fs.readFileSync(file, 'utf8')
    .replace("import { NextResponse } from 'next/server';", "const { NextResponse } = require('next/server');")
    .replace(/export const dynamic = .*;/, '')
    .replace(/export async function (\w+)/g, 'exports.$1 = async function $1');
  const route = {};
  const requireForRoute = (name) => name === 'next/server'
    ? { NextResponse: { json: (body, options) => ({ body, status: options?.status ?? 200 }) } }
    : require(path.resolve(path.dirname(file), name));
  new Function('require', 'exports', code)(requireForRoute, route);
  return route;
}

test('native persistent cart limit with isolated PostgreSQL', { skip: !localUrl }, async (t) => {
  const url = new URL(localUrl);
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.search, '');
  const schema = 'mobile_cart_' + randomUUID().replaceAll('-', '');
  const control = new Pool({ connectionString: url.href });
  await control.query('CREATE SCHEMA ' + schema);
  url.searchParams.set('options', '-c search_path=' + schema);
  process.env.DATABASE_URL = url.href;
  process.env.DB_POOL_MAX = '4';
  const db = require('../../lib/db/pool');

  t.after(async () => {
    await db.resetPool();
    await control.query('DROP SCHEMA ' + schema + ' CASCADE');
    await control.end();
  });
  assert.equal((await db.query('SELECT current_schema() AS name')).rows[0].name, schema);
  await db.query('CREATE TABLE customer_cart_items (id uuid DEFAULT gen_random_uuid(), ' +
    'customer_id uuid NOT NULL, fish_id uuid NOT NULL, quantity_kg numeric(10,2) NOT NULL, ' +
    'created_at timestamptz, updated_at timestamptz, UNIQUE(customer_id, fish_id))');

  const customerId = randomUUID();
  const fishId = randomUUID();
  const secondFishId = randomUUID();
  const fish = require('../../lib/db/repositories/fishRepository');
  const discounts = require('../../lib/db/repositories/discountRepository');
  const customers = require('../../lib/db/repositories/customerRepository');
  const customerEngine = require('../../lib/engines/customer');
  const paymentEngine = require('../../lib/engines/payment');
  t.mock.method(fish, 'findFishById', async (id) => ({
    id, name: 'Fixture fish', unit_price: 200, physical_available: true, online_bookable: true,
  }));
  t.mock.method(discounts, 'listActivePublicDiscounts', async () => []);
  t.mock.method(customers, 'getBlockedCustomerIds', async () => new Set());
  t.mock.method(customerEngine, 'verifySessionToken', () => ({ customerId }));
  t.mock.method(require('../../lib/engines/inventory'), 'validateAvailability', async (items) => ({
    isAvailable: true, issues: [], inventoryMap: new Map(items.map(({ fishId }) => [fishId, { available_quantity: 30 }])),
  }));
  t.mock.method(require('../../lib/engines/customer-subscription'), 'calculateSubscriptionCoverage', async ({ cartItems }) => ({
    hasActiveSubscription: false, itemBreakdown: [], subCreditUsed: 0, coveredQuantityKg: 0,
    extraQuantityKg: cartItems.reduce((sum, line) => sum + line.quantity, 0),
    extraPayableAmount: cartItems.reduce((sum, line) => sum + line.subtotal, 0),
  }));
  const provider = t.mock.method(paymentEngine, 'createRazorpayOrder', async () => {
    assert.fail('An invalid cart must not create a payment order');
  });

  const cart = require('../../lib/engines/cart');
  const add = loadRoute('../../app/api/v1/customer/cart/items/route.js').POST;
  const item = loadRoute('../../app/api/v1/customer/cart/items/[id]/route.js');
  const preview = loadRoute('../../app/api/v1/customer/bookings/preview/route.js').POST;
  const finalize = loadRoute('../../app/api/v1/customer/bookings/route.js').POST;
  const payment = loadRoute('../../app/api/v1/payments/razorpay/orders/route.js').POST;
  const req = (data = {}) => ({ headers: { get: () => 'Bearer synthetic-fixture' }, json: async () => data });
  const itemParams = { params: { id: fishId } };
  const qty = async (id = fishId) => (await cart.getCart(customerId)).items.find((line) => line.fishId === id)?.quantity;
  const checkLimit = (result) => {
    assert.equal(result.status, 400);
    assert.equal(result.body.error.code, 'QUANTITY_EXCEEDS_LIMIT');
    assert.match(result.body.error.message, /up to 10 kg of each fish/);
  };

  assert.equal((await add(req({ fish_id: fishId, quantity: 6 }))).status, 201);
  checkLimit(await add(req({ fish_id: fishId, quantity: 6 })));
  assert.equal(await qty(), 6);
  checkLimit(await item.PATCH(req({ quantity: 10.01 }), itemParams));
  assert.equal(await qty(), 6);

  // Two ordinary app taps from separate clients both encounter the same item.
  const racingAdds = await Promise.all([4, 4].map((quantity) => add(req({ fish_id: fishId, quantity }))));
  assert.deepEqual(racingAdds.map((response) => response.status).sort(), [201, 400]);
  checkLimit(racingAdds.find((response) => response.status === 400));
  assert.equal(await qty(), 10);

  const second = await add(req({ fish_id: secondFishId, quantity: 1 }));
  assert.equal(second.status, 201);
  assert.equal(second.body.data.summary.totalQuantity, 11, 'the cap is not an order-wide total');
  assert.equal((await item.PATCH(req({ quantity: 10 }), itemParams)).status, 200);
  assert.equal(await qty(), 10);
  assert.equal(await qty(secondFishId), 1);
  const validPreview = await preview(req());
  assert.equal(validPreview.status, 200);
  assert.equal(validPreview.body.data.summary.totalQuantityKg, 11);
  assert.equal(validPreview.body.data.inventory.isAvailable, true);

  // Restore an old, validly saved line from before the new policy.
  await db.query('UPDATE customer_cart_items SET quantity_kg=13 WHERE customer_id=$1 AND fish_id=$2', [customerId, fishId]);
  assert.equal(await qty(), 13, 'retrieval must not clamp or delete a saved line');
  for (const action of [preview, finalize, payment]) checkLimit(await action(req()));
  assert.equal(provider.mock.callCount(), 0);
  assert.equal(await qty(), 13);
  assert.equal(await qty(secondFishId), 1);

  const corrected = await item.PATCH(req({ quantity: 10 }), itemParams);
  assert.equal(corrected.status, 200);
  assert.equal(corrected.body.data.summary.totalQuantity, 11);
  assert.equal(corrected.body.data.items.length, 2);
  await item.DELETE(req(), itemParams);
  assert.equal(await qty(), undefined);
  assert.equal(await qty(secondFishId), 1);
});
