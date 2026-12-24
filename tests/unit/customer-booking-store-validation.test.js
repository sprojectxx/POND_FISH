/**
 * Regression Test Suite: Customer Booking Store ID Validation
 * Endpoint: POST /api/v1/customer/bookings
 * 
 * Verifies strict validation of client-supplied store identifier:
 * 1. storeId omitted — existing single-store behavior remains functional.
 * 2. storeId: "" — rejected with HTTP 400 INVALID_STORE_ID.
 * 3. storeId: "   " — rejected with HTTP 400 INVALID_STORE_ID.
 * 4. storeId: null explicitly supplied — rejected with HTTP 400 INVALID_STORE_ID.
 * 5. storeId supplied as number, object, or array — rejected with HTTP 400 INVALID_STORE_ID.
 * 6. Valid authorized store ID — existing single-store behavior preserved.
 * 7. Unauthorized store ID — rejected with HTTP 400 without inventory or booking mutations.
 * 8. Conflicting storeId and store_id — rejected with HTTP 400 deterministically.
 * 9. store_id alias supplied alone — behavior remains consistent with documented API contract.
 * 10. store_id: "" or store_id: null — rejected with HTTP 400 INVALID_STORE_ID.
 * 11. Matching storeId and store_id — succeeds with authorized store ID.
 * 12. Fail-closed behavior preserved when store configuration is missing or unavailable.
 */

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');
const jwt = require('jsonwebtoken');
const pg = require('pg');

// Dynamic Next.js Route Loader adhering to repository conventions
function loadRoute(relPath) {
  const fullPath = path.resolve(__dirname, relPath);
  let code = fs.readFileSync(fullPath, 'utf8');

  code = code.replace(/import\s*\{\s*NextResponse\s*\}\s*from\s*['"]next\/server(\.js)?['"];?/g, 'const { NextResponse } = require("next/server");');
  code = code.replace(/import\s*\{\s*([a-zA-Z0-9_,\s]+)\s*\}\s*from\s*['"]([^'"]+)['"];?/g, 'const { $1 } = require("$2");');
  code = code.replace(/export\s+const\s+dynamic\s*=\s*['"][^'"]+['"];?/g, '');
  code = code.replace(/export\s+async\s+function\s+([a-zA-Z0-9_]+)/g, 'exports.$1 = async function $1');

  const m = { exports: {} };
  const customRequire = (specifier) => {
    if (specifier === 'next/server') {
      return {
        NextResponse: {
          json: (body, init = {}) => ({
            status: init.status || 200,
            json: async () => body,
            body,
            headers: init.headers || {},
          }),
        },
      };
    }
    const resolved = path.resolve(path.dirname(fullPath), specifier);
    return require(resolved);
  };

  const fn = new Function('require', 'module', 'exports', '__dirname', '__filename', code);
  fn(customRequire, m, m.exports, path.dirname(fullPath), fullPath);
  return m.exports;
}

// Intercept PostgreSQL pool/client for isolated, reproducible unit testing
async function withMockPgClient(queryHandler, callback) {
  const origQuery = pg.Pool.prototype.query;
  const origClientQuery = pg.Client.prototype.query;
  const origPoolConnect = pg.Pool.prototype.connect;
  const origDbUrl = process.env.DATABASE_URL;

  process.env.DATABASE_URL = 'postgres://mock:mock@localhost:5432/mock_db';

  let clientReleaseCount = 0;
  let poolConnectCount = 0;

  const mockQuery = async (sql, params) => {
    const sqlStr = typeof sql === 'string' ? sql : sql?.text || '';
    return queryHandler(sqlStr, params);
  };

  const mockClient = {
    query: mockQuery,
    release: () => {
      clientReleaseCount++;
    },
  };

  pg.Pool.prototype.query = mockQuery;
  pg.Client.prototype.query = mockQuery;
  pg.Pool.prototype.connect = async function () {
    poolConnectCount++;
    return mockClient;
  };

  try {
    return await callback({
      getClientReleaseCount: () => clientReleaseCount,
      getPoolConnectCount: () => poolConnectCount,
    });
  } finally {
    pg.Pool.prototype.query = origQuery;
    pg.Client.prototype.query = origClientQuery;
    pg.Pool.prototype.connect = origPoolConnect;
    if (origDbUrl !== undefined) process.env.DATABASE_URL = origDbUrl;
    else delete process.env.DATABASE_URL;
  }
}

function generateCustomerToken(customerId) {
  const secret = process.env.JWT_SECRET || 'pondfish-dev-only-secret-do-not-use-in-production';
  return jwt.sign(
    {
      customerId,
      mobileNumber: '9876543210',
      role: 'CUSTOMER',
    },
    secret,
    { expiresIn: '1h' }
  );
}

function createCustomerPostRequest(token, body) {
  return {
    headers: {
      get: (headerName) => {
        if (headerName.toLowerCase() === 'authorization') {
          return `Bearer ${token}`;
        }
        return null;
      },
    },
    url: 'http://localhost/api/v1/customer/bookings',
    json: async () => body,
  };
}

test('Customer Booking API: Store ID Validation and Fail-Closed Security', async (t) => {
  t.mock.method(globalThis,'fetch',()=>{throw new Error('Unexpected real provider request in store fixture');});
  t.mock.method(require('node:net').Socket.prototype,'connect',()=>{throw new Error('Unexpected real network connection in store fixture');});
  const customerBookingsRoute = loadRoute('../../app/api/v1/customer/bookings/route.js');
  const customerId = 'c0000000-0000-4000-8000-000000000001';
  const token = generateCustomerToken(customerId);

  const paymentVerification = {
    source: 'WEBHOOK',
    orderId: 'order_test_123',
    razorpayOrderId: 'order_test_123',
    paymentId: 'pay_test_123',
    razorpayPaymentId: 'pay_test_123',
    signature: 'WEBHOOK_VERIFIED',
    razorpaySignature: 'WEBHOOK_VERIFIED',
  };

  const testSnapshot = {
    customer_id: customerId,
    cart_snapshot: JSON.stringify([{ fishId: 'f0000000-0000-4000-8000-000000000001', name: 'Catla', quantityKg: 2.0, pricePerKg: 250, subtotal: 500 }]),
    fee_breakdown: JSON.stringify({ totalAmount: 500, totalQuantity: 2 }),
    subscription_snapshot: JSON.stringify({ subCreditUsed: 500, extraPayableAmount: 0 }),
  };

  // Base mock query dispatcher for booking creation
  function createStandardMockDispatcher(options = {}) {
    const {
      configuredStoreId = 'store_authority_main',
      throwOnSettings = false,
      missingSettings = false,
      failOnCapability = false,
      onMutation = () => {},
    } = options;

    return async (sql, params) => {
      const cleaned = sql.replace(/\/\*[\s\S]*?\*\/|--[^\n]*/g, '').trim();
      const isMutation = /^\s*(INSERT\s+INTO|UPDATE\s+|DELETE\s+FROM)/i.test(cleaned);
      if (isMutation) {
        onMutation(sql, params);
      }

      // Original store/weight/retry scenarios exercise a legacy schema without website sales controls.
      if (cleaned === "SELECT to_regclass('sales_controls') IS NOT NULL AS ready") {
        if (failOnCapability) throw new Error('Connection lost during capability lookup');
        return { rows: [{ready:false}] };
      }
      if (cleaned === "SELECT to_regclass('public.checkout_stock_holds') IS NOT NULL AS supported") {
        return { rows: [{supported:false}] };
      }

      if (sql.includes('FROM settings') && sql.includes('blocked_customer_ids')) {
        return { rows: [] };
      }

      if (sql.includes('FROM settings')) {
        if (throwOnSettings) {
          throw new Error('Connection to settings table lost');
        }
        if (missingSettings) {
          return { rows: [] };
        }
        return {
          rows: [
            { key: 'active_store_id', value: JSON.stringify(configuredStoreId) },
          ],
        };
      }

      if (sql.includes('FROM checkout_intents')) {
        return { rows: [testSnapshot] };
      }

      if (sql.includes('FROM fish')) {
        return {
          rows: [{
            id: 'f0000000-0000-4000-8000-000000000001',
            name: 'Catla',
            physical_available: true,
            online_bookable: true,
            unit_price: 250,
            price_per_kg: 250,
            stock_quantity_kg: 100,
          }],
        };
      }

      if (sql.includes('FROM inventory')) {
        return { rows: [{ id: 'inv-1', fish_id: params[0], available_quantity: 100, reserved_quantity: 0, physical_quantity: 100 }] };
      }

      if (sql.includes('UPDATE inventory')) {
        return { rows: [{ id: 'inv-1', fish_id: params[1], available_quantity: 98, reserved_quantity: 2 }] };
      }

      if (sql.includes('INSERT INTO inventory_ledger')) {
        return { rows: [] };
      }

      if (sql.includes('SELECT is_active FROM subscription_plans')) {
        return { rows: [{ is_active: true }] };
      }

      if (sql.includes('INSERT INTO booking_items')) {
        return { rows: [] };
      }

      if (sql.includes('DELETE FROM customer_cart_items')) {
        return { rows: [] };
      }

      if (sql.includes('INSERT INTO bookings')) {
        return {
          rows: [{
            id: 'b0000000-0000-4000-8000-000000000001',
            customer_id: customerId,
            booking_code: 'BK-TEST-001',
            store_id: params[8] || configuredStoreId,
            status: 'CONFIRMED',
            total_amount: 500,
            sub_credit_used: 500,
            pickup_date: '2026-10-26',
            created_at: new Date().toISOString(),
          }],
        };
      }

      if (sql.includes('FROM bookings') || (sql.includes('SELECT') && sql.includes('bookings'))) {
        return {
          rows: [{
            id: 'b0000000-0000-4000-8000-000000000001',
            customer_id: customerId,
            booking_code: 'BK-TEST-001',
            store_id: configuredStoreId,
            status: 'CONFIRMED',
            total_amount: 500,
            sub_credit_used: 500,
            pickup_date: '2026-10-26',
            created_at: new Date().toISOString(),
          }],
        };
      }

      return { rows: [] };
    };
  }

  // --------------------------------------------------------------------------
  // TEST 1: storeId omitted — existing single-store behavior remains functional
  // --------------------------------------------------------------------------
  await t.test('1. storeId omitted allows authoritative single-store resolution', async () => {
    let mutations = 0;
    const mockDispatcher = createStandardMockDispatcher({
      configuredStoreId: 'store_authority_main',
      onMutation: () => { mutations++; },
    });

    await withMockPgClient(mockDispatcher, async () => {
      const req = createCustomerPostRequest(token, {
        paymentVerification,
      });

      const res = await customerBookingsRoute.POST(req);
      assert.strictEqual(res.status, 201);
      const resBody = await res.json();
      assert.strictEqual(resBody.success, true);
      assert.strictEqual(resBody.data.store_id, 'store_authority_main');
      assert.ok(mutations > 0, 'Mutations should execute for authorized booking');
    });
  });

  // --------------------------------------------------------------------------
  // TEST 2: storeId: "" — rejected with HTTP 400
  // --------------------------------------------------------------------------
  await t.test('2. storeId: "" rejected with HTTP 400 INVALID_STORE_ID before mutations', async () => {
    let mutations = 0;
    const mockDispatcher = createStandardMockDispatcher({
      onMutation: () => { mutations++; },
    });

    await withMockPgClient(mockDispatcher, async () => {
      const req = createCustomerPostRequest(token, {
        paymentVerification,
        storeId: '',
      });

      const res = await customerBookingsRoute.POST(req);
      assert.strictEqual(res.status, 400);
      const resBody = await res.json();
      assert.strictEqual(resBody.success, false);
      assert.strictEqual(resBody.error.code, 'INVALID_STORE_ID');
      assert.ok(resBody.error.message.includes('blank'));
      assert.strictEqual(mutations, 0, 'Zero mutations on blank storeId');
    });
  });

  // --------------------------------------------------------------------------
  // TEST 3: storeId: "   " (whitespace) — rejected with HTTP 400
  // --------------------------------------------------------------------------
  await t.test('3. storeId: "   " rejected with HTTP 400 INVALID_STORE_ID before mutations', async () => {
    let mutations = 0;
    const mockDispatcher = createStandardMockDispatcher({
      onMutation: () => { mutations++; },
    });

    await withMockPgClient(mockDispatcher, async () => {
      const req = createCustomerPostRequest(token, {
        paymentVerification,
        storeId: '   ',
      });

      const res = await customerBookingsRoute.POST(req);
      assert.strictEqual(res.status, 400);
      const resBody = await res.json();
      assert.strictEqual(resBody.success, false);
      assert.strictEqual(resBody.error.code, 'INVALID_STORE_ID');
      assert.ok(resBody.error.message.includes('blank'));
      assert.strictEqual(mutations, 0, 'Zero mutations on whitespace storeId');
    });
  });

  // --------------------------------------------------------------------------
  // TEST 4: storeId: null explicitly supplied — rejected with HTTP 400
  // --------------------------------------------------------------------------
  await t.test('4. storeId: null explicitly supplied rejected with HTTP 400 INVALID_STORE_ID before mutations', async () => {
    let mutations = 0;
    const mockDispatcher = createStandardMockDispatcher({
      onMutation: () => { mutations++; },
    });

    await withMockPgClient(mockDispatcher, async () => {
      const req = createCustomerPostRequest(token, {
        paymentVerification,
        storeId: null,
      });

      const res = await customerBookingsRoute.POST(req);
      assert.strictEqual(res.status, 400);
      const resBody = await res.json();
      assert.strictEqual(resBody.success, false);
      assert.strictEqual(resBody.error.code, 'INVALID_STORE_ID');
      assert.ok(resBody.error.message.includes('non-empty string'));
      assert.strictEqual(mutations, 0, 'Zero mutations on storeId: null');
    });
  });

  // --------------------------------------------------------------------------
  // TEST 5: storeId supplied as number, object, or array — rejected with HTTP 400
  // --------------------------------------------------------------------------
  await t.test('5. Non-string storeId (number, object, array) rejected with HTTP 400', async () => {
    let mutations = 0;
    const mockDispatcher = createStandardMockDispatcher({
      onMutation: () => { mutations++; },
    });

    await withMockPgClient(mockDispatcher, async () => {
      const invalidPayloads = [
        { storeId: 12345 },
        { storeId: { id: 'store_authority_main' } },
        { storeId: ['store_authority_main'] },
        { storeId: true },
      ];

      for (const payload of invalidPayloads) {
        const req = createCustomerPostRequest(token, {
          paymentVerification,
          ...payload,
        });

        const res = await customerBookingsRoute.POST(req);
        assert.strictEqual(res.status, 400);
        const resBody = await res.json();
        assert.strictEqual(resBody.success, false);
        assert.strictEqual(resBody.error.code, 'INVALID_STORE_ID');
        assert.ok(resBody.error.message.includes('non-empty string'));
      }

      assert.strictEqual(mutations, 0, 'Zero mutations on non-string storeId payloads');
    });
  });

  // --------------------------------------------------------------------------
  // TEST 6: Valid authorized store ID — existing behavior preserved
  // --------------------------------------------------------------------------
  await t.test('6. Valid authorized store ID succeeds and persists authoritative store', async () => {
    let mutations = 0;
    const mockDispatcher = createStandardMockDispatcher({
      configuredStoreId: 'store_authority_main',
      onMutation: () => { mutations++; },
    });

    await withMockPgClient(mockDispatcher, async () => {
      const req = createCustomerPostRequest(token, {
        paymentVerification,
        storeId: 'store_authority_main',
      });

      const res = await customerBookingsRoute.POST(req);
      assert.strictEqual(res.status, 201);
      const resBody = await res.json();
      assert.strictEqual(resBody.success, true);
      assert.strictEqual(resBody.data.store_id, 'store_authority_main');
      assert.ok(mutations > 0, 'Mutations should execute for authorized store');
    });
  });

  // --------------------------------------------------------------------------
  // TEST 7: Unauthorized store ID — rejected without inventory or booking mutations
  // --------------------------------------------------------------------------
  await t.test('7. Unauthorized store ID rejected with HTTP 400 without mutations', async () => {
    let mutations = 0;
    const mockDispatcher = createStandardMockDispatcher({
      configuredStoreId: 'store_authority_main',
      onMutation: () => { mutations++; },
    });

    await withMockPgClient(mockDispatcher, async () => {
      const req = createCustomerPostRequest(token, {
        paymentVerification,
        storeId: 'store_unauthorized_999',
      });

      const res = await customerBookingsRoute.POST(req);
      assert.strictEqual(res.status, 400);
      const resBody = await res.json();
      assert.strictEqual(resBody.success, false);
      assert.strictEqual(resBody.error.code, 'INVALID_STORE_ID');
      assert.ok(resBody.error.message.includes('not an authorized active store'));
      assert.strictEqual(mutations, 0, 'Zero mutations on unauthorized store ID');
    });
  });

  // --------------------------------------------------------------------------
  // TEST 8: Conflicting storeId and store_id — rejected deterministically
  // --------------------------------------------------------------------------
  await t.test('8. Conflicting storeId and store_id rejected with HTTP 400 INVALID_STORE_ID', async () => {
    let mutations = 0;
    const mockDispatcher = createStandardMockDispatcher({
      onMutation: () => { mutations++; },
    });

    await withMockPgClient(mockDispatcher, async () => {
      const req = createCustomerPostRequest(token, {
        paymentVerification,
        storeId: 'store_authority_main',
        store_id: 'store_other_conflict',
      });

      const res = await customerBookingsRoute.POST(req);
      assert.strictEqual(res.status, 400);
      const resBody = await res.json();
      assert.strictEqual(resBody.success, false);
      assert.strictEqual(resBody.error.code, 'INVALID_STORE_ID');
      assert.ok(resBody.error.message.includes('Conflicting'));
      assert.strictEqual(mutations, 0, 'Zero mutations on conflicting storeId and store_id');
    });
  });

  // --------------------------------------------------------------------------
  // TEST 9: store_id alias supplied alone — behavior remains consistent
  // --------------------------------------------------------------------------
  await t.test('9. store_id alias supplied alone succeeds when authorized', async () => {
    let mutations = 0;
    const mockDispatcher = createStandardMockDispatcher({
      configuredStoreId: 'store_authority_main',
      onMutation: () => { mutations++; },
    });

    await withMockPgClient(mockDispatcher, async () => {
      const req = createCustomerPostRequest(token, {
        paymentVerification,
        store_id: 'store_authority_main',
      });

      const res = await customerBookingsRoute.POST(req);
      assert.strictEqual(res.status, 201);
      const resBody = await res.json();
      assert.strictEqual(resBody.success, true);
      assert.strictEqual(resBody.data.store_id, 'store_authority_main');
      assert.ok(mutations > 0, 'Mutations should execute for authorized store_id alias');
    });
  });

  // --------------------------------------------------------------------------
  // TEST 10: store_id alias supplied alone with invalid values rejected
  // --------------------------------------------------------------------------
  await t.test('10. Invalid store_id alias (null, empty, number) rejected with HTTP 400', async () => {
    let mutations = 0;
    const mockDispatcher = createStandardMockDispatcher({
      onMutation: () => { mutations++; },
    });

    await withMockPgClient(mockDispatcher, async () => {
      const invalidAliasCases = [
        { store_id: '' },
        { store_id: '   ' },
        { store_id: null },
        { store_id: 999 },
      ];

      for (const payload of invalidAliasCases) {
        const req = createCustomerPostRequest(token, {
          paymentVerification,
          ...payload,
        });

        const res = await customerBookingsRoute.POST(req);
        assert.strictEqual(res.status, 400);
        const resBody = await res.json();
        assert.strictEqual(resBody.success, false);
        assert.strictEqual(resBody.error.code, 'INVALID_STORE_ID');
      }

      assert.strictEqual(mutations, 0, 'Zero mutations on invalid store_id payloads');
    });
  });

  // --------------------------------------------------------------------------
  // TEST 11: Matching storeId and store_id succeeds with authorized store
  // --------------------------------------------------------------------------
  await t.test('11. Identical storeId and store_id succeed with authorized store', async () => {
    let mutations = 0;
    const mockDispatcher = createStandardMockDispatcher({
      configuredStoreId: 'store_authority_main',
      onMutation: () => { mutations++; },
    });

    await withMockPgClient(mockDispatcher, async () => {
      const req = createCustomerPostRequest(token, {
        paymentVerification,
        storeId: 'store_authority_main',
        store_id: 'store_authority_main',
      });

      const res = await customerBookingsRoute.POST(req);
      assert.strictEqual(res.status, 201);
      const resBody = await res.json();
      assert.strictEqual(resBody.success, true);
      assert.strictEqual(resBody.data.store_id, 'store_authority_main');
      assert.ok(mutations > 0);
    });
  });

  // --------------------------------------------------------------------------
  // TEST 12: System fails closed when store settings are unavailable or missing
  // --------------------------------------------------------------------------
  await t.test('12. Fails closed with 500 when store settings are unavailable or unconfigured', async () => {
    let mutations = 0;

    // Sub-case A: DB error reading settings -> 500 STORE_CONFIG_UNAVAILABLE
    const dbErrDispatcher = createStandardMockDispatcher({
      throwOnSettings: true,
      onMutation: () => { mutations++; },
    });

    await withMockPgClient(dbErrDispatcher, async () => {
      const req = createCustomerPostRequest(token, {
        paymentVerification,
      });

      const res = await customerBookingsRoute.POST(req);
      assert.strictEqual(res.status, 500);
      const resBody = await res.json();
      assert.strictEqual(resBody.success, false);
      assert.strictEqual(resBody.error.code, 'STORE_CONFIG_UNAVAILABLE');
      assert.strictEqual(mutations, 0, 'No mutations on DB error');
    });

    // Sub-case B: No store configured -> 500 STORE_NOT_CONFIGURED
    const missingSettingsDispatcher = createStandardMockDispatcher({
      missingSettings: true,
      onMutation: () => { mutations++; },
    });

    await withMockPgClient(missingSettingsDispatcher, async () => {
      const req = createCustomerPostRequest(token, {
        paymentVerification,
      });

      const res = await customerBookingsRoute.POST(req);
      assert.strictEqual(res.status, 500);
      const resBody = await res.json();
      assert.strictEqual(resBody.success, false);
      assert.strictEqual(resBody.error.code, 'STORE_NOT_CONFIGURED');
      assert.strictEqual(mutations, 0, 'No mutations when store not configured');
    });
  });

  await t.test('Unmigrated or unreachable sales capability rejects new pickup choices without mutations',async()=>{
    const previewRoute=loadRoute('../../app/api/v1/customer/bookings/preview/route.js');
    const items=[{fishId:'f0000000-0000-4000-8000-000000000001',quantity:1}];
    let mutations=0;
    const preview=(fields={})=>previewRoute.POST(createCustomerPostRequest(token,{webItems:items,...fields}));
    const book=(fields={})=>customerBookingsRoute.POST(createCustomerPostRequest(token,{
      webCheckout:{attemptId:'50000000-0000-4000-8000-000000000123',items,...fields},
    }));
    const dispatcher=(options={})=>{
      const standard=createStandardMockDispatcher({...options,onMutation:()=>{mutations++;}});
      return (sql,params)=>sql.includes('FROM bookings')?{rows:[]}:standard(sql,params);
    };
    await withMockPgClient(dispatcher(),async()=>{
      for(const fields of [{salesSelection:{pickup:{day:'2099-01-01',time:'09:30'}}},{tender:'PAY_AT_PICKUP'}]) {
        for(const response of [await preview(fields),await book(fields)]) {
          assert.strictEqual(response.status,503);
          assert.strictEqual(response.body.error.code,'SALES_NOT_READY');
        }
      }
      assert.strictEqual(mutations,0);
    });
    await withMockPgClient(dispatcher({failOnCapability:true}),async()=>{
      for(const response of [await preview(),await book()]) {
        assert.strictEqual(response.status,500);
        assert.strictEqual(response.body.success,false);
        assert.notStrictEqual(response.body.error.code,'SALES_NOT_READY','Unreachable database is not an unmigrated capability');
      }
      assert.strictEqual(mutations,0);
    });
  });

  await t.test('Website checkout enforces 10 kg per fish for previews and new bookings', async () => {
    const previewRoute = loadRoute('../../app/api/v1/customer/bookings/preview/route.js');
    const fishId = 'f0000000-0000-4000-8000-000000000001';
    const otherFishId = 'f0000000-0000-4000-8000-000000000002';
    const standardDispatch = createStandardMockDispatcher();
    let bookingInserts = 0;
    await withMockPgClient(async (sql, params) => {
      if (sql.includes('FROM bookings')) return { rows: [] };
      if (sql.includes('INSERT INTO bookings')) bookingInserts++;
      const result = await standardDispatch(sql, params);
      if (sql.includes('FROM fish') && result.rows[0]) return { rows: [{ ...result.rows[0], id: params[0] }] };
      return result;
    }, async () => {
      const selection = (quantity) => [{ fishId, quantity }, { fishId: otherFishId, quantity: 1 }];
      const atLimit = await previewRoute.POST(createCustomerPostRequest(token, { webItems: selection(10) }));
      assert.strictEqual(atLimit.status, 200);
      assert.strictEqual(atLimit.body.data.summary.totalQuantityKg, 11);
      assert.deepStrictEqual(atLimit.body.data.items.map((item) => item.quantityKg), [10, 1]);

      const items = selection(10.5);
      const preview = await previewRoute.POST(createCustomerPostRequest(token, { webItems: items }));
      const bookingResponse = await customerBookingsRoute.POST(createCustomerPostRequest(token, {
        webCheckout: { attemptId: '50000000-0000-4000-8000-000000000002', items },
      }));
      for (const response of [preview, bookingResponse]) {
        assert.strictEqual(response.status, 400);
        assert.strictEqual(response.body.error.code, 'INVALID_CART_SELECTION');
        assert.match(response.body.error.message, /10 kg of each fish/);
      }
      assert.strictEqual(bookingInserts, 0);

      const { quoteCartSelection } = require('../../lib/engines/cart');
      await assert.rejects(quoteCartSelection(selection(10.5), { isDemo: true }), { code: 'QUANTITY_EXCEEDS_LIMIT' });
      await assert.rejects(quoteCartSelection(selection(10.5), { isDemo: true, isWebCheckout: true }), /10 kg of each fish/);
    });
  });

  await t.test('Web checkout preserves the exact selection across shortfalls and successful retries', async (t) => {
    const previewRoute = loadRoute('../../app/api/v1/customer/bookings/preview/route.js');
    const detailRoute = loadRoute('../../app/api/v1/customer/bookings/[id]/route.js');
    const paymentEngine = require('../../lib/engines/payment');
    t.mock.method(paymentEngine, 'isRazorpayConfigured', () => true);

    const fishId = 'f0000000-0000-4000-8000-000000000001';
    const selection = {
      webCheckout: {
        attemptId: '50000000-0000-4000-8000-000000000001',
        items: [{ fishId, quantity: 2 }],
      },
    };
    const expiresAt = new Date(Date.now() + 86_400_000);
    const subscription = {
      subscription_id: 'sub-1',
      plan_id: 'plan-1',
      credit_balance: 499,
      weekly_qty_limit_kg: 3,
      weekly_qty_used: 0,
      status: 'ACTIVE',
      expires_at: expiresAt,
    };
    const bookingItems = [];
    let booking = null;
    let bookingInserts = 0;
    const standardDispatch = createStandardMockDispatcher();
    const dispatch = async (sql, params) => {
      assert.doesNotMatch(sql, /customer_cart_items/, 'Web checkout must leave the persistent cart alone');
      if (sql.includes('FROM customer_subscriptions')) return { rows: [subscription] };
      if (sql.includes('FROM subscription_plan_fish')) return { rows: [{ enabled: true }] };
      if (sql.includes('FROM inventory') && sql.includes('ANY(')) return { rows: [{ fish_id: fishId, available_quantity: 100 }] };
      if (sql.includes('FROM bookings')) return { rows: booking ? [booking] : [] };
      if (sql.includes('FROM booking_items')) {
        return { rows: bookingItems.map((params) => ({ id: 'line-1', fish_name: 'Catla', quantity_kg: params[2], subtotal: params[4] })) };
      }
      if (sql.includes('INSERT INTO bookings')) {
        bookingInserts++;
        booking = { id: params[11], booking_code: params[1], status: 'CONFIRMED', sub_credit_used: params[4] };
        return { rows: [booking] };
      }
      if (sql.includes('INSERT INTO booking_items')) bookingItems.push(params);
      return standardDispatch(sql, params);
    };

    await withMockPgClient(dispatch, async () => {
      const previewRequest = () => createCustomerPostRequest(token, { webItems: selection.webCheckout.items });
      const partialPreview = await previewRoute.POST(previewRequest());
      assert.strictEqual(partialPreview.status, 200);
      assert.strictEqual(partialPreview.body.data.summary.basePayableAmount, 1);
      assert.strictEqual(partialPreview.body.data.canProceedToBooking, false);

      const missingQuote=await customerBookingsRoute.POST(createCustomerPostRequest(token,selection));
      assert.strictEqual(missingQuote.status,409,'A new website booking requires the reviewed quote key');
      assert.strictEqual(missingQuote.body.error.code,'CHECKOUT_CHANGED');
      assert.strictEqual(bookingInserts,0);

      for (const [credit, amount] of [[499, 1.02], [499.99, 0.01]]) {
        subscription.credit_balance = credit;
        // Confirm the exact current quote, not an unreviewed request. The 402
        // path must still reject even the smallest genuine unpaid shortfall.
        const currentPreview=await previewRoute.POST(previewRequest());
        assert.strictEqual(currentPreview.status,200);
        assert.strictEqual(currentPreview.body.data.summary.finalPayableAmount,amount);
        assert.strictEqual(currentPreview.body.data.canProceedToBooking,false);
        const quotedSelection={webCheckout:{...selection.webCheckout,quoteKey:currentPreview.body.data.webQuoteKey}};
        const result = await customerBookingsRoute.POST(createCustomerPostRequest(token, quotedSelection));
        assert.strictEqual(result.status, 402);
        assert.strictEqual(result.body.error.code, 'PAYMENT_REQUIRED');
        assert.strictEqual(result.body.error.amount, amount);
        assert.strictEqual(bookingInserts, 0);
      }

      subscription.credit_balance = 500;
      const staleSelection = { webCheckout: { ...selection.webCheckout, quoteKey: partialPreview.body.data.webQuoteKey } };
      const stale = await customerBookingsRoute.POST(createCustomerPostRequest(token, staleSelection));
      assert.strictEqual(stale.status, 409);
      assert.strictEqual(stale.body.error.code, 'CHECKOUT_CHANGED');
      assert.strictEqual(bookingInserts, 0);

      const newPreview = await previewRoute.POST(previewRequest());
      assert.strictEqual(newPreview.body.data.canProceedToBooking, true);
      selection.webCheckout.quoteKey = newPreview.body.data.webQuoteKey;
      const confirmed = await customerBookingsRoute.POST(createCustomerPostRequest(token, selection));
      assert.strictEqual(confirmed.status, 201);
      assert.match(confirmed.body.data.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      assert.strictEqual(confirmed.body.data.sub_credit_used, 500);
      assert.strictEqual(bookingItems[0][2], 2);
      const details = await detailRoute.GET(createCustomerPostRequest(token, {}), { params: { id: confirmed.body.data.id } });
      assert.deepStrictEqual(details.body.data.items, [{ id: 'line-1', fish_name: 'Catla', quantity_kg: 2, subtotal: 500 }]);

      subscription.credit_balance = 0;
      const replay = await customerBookingsRoute.POST(createCustomerPostRequest(token, selection));
      assert.strictEqual(replay.status, 201);
      assert.strictEqual(replay.body.data.id, confirmed.body.data.id);
      assert.strictEqual(bookingInserts, 1);
      assert.strictEqual(bookingItems.length, 1);
    });
  });
});
