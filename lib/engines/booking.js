/**
 * Engine 06: Customer Booking & Checkout Orchestration Engine
 * Traceability: PondFish Core Business Engines Specification v1 (Sections 13, 14) & API Spec (Sections 37, 38, 39)
 * Full vertical orchestration for checkout calculation, atomic inventory reservation,
 * subscription ledger deductions, payment boundary, QR ticket generation, cancellation,
 * and 48-hour lifecycle expiration.
 */

const { createHash } = require('node:crypto');
const { getPool } = require('../db/pool');
const cartEngine = require('./cart');
const inventoryEngine = require('./inventory');
const customerSubscriptionEngine = require('./customer-subscription');
const paymentEngine = require('./payment');
const qrVerificationEngine = require('./qr-verification');
const domainEventsEngine = require('./domain-events');
const bookingRepository = require('../db/repositories/bookingRepository');
const subscriptionRepository = require('../db/repositories/subscriptionRepository');
const cartRepository = require('../db/repositories/cartRepository');
const fishRepository = require('../db/repositories/fishRepository');
const inventoryRepository = require('../db/repositories/inventoryRepository');
const customerRepository = require('../db/repositories/customerRepository');
const businessSettingsEngine = require('./business-settings');
const auditEngine = require('./audit');
const webSales = require('./web-sales-checkout');
const salesControls = require('./sales-controls');
const stockHolds = require('./checkout-stock-holds');
const {isWebRazorpayTestEnabled} = require('./web-razorpay-test');

function normalizeTender(value,web,isDemo) {
  if(value===undefined||value==='ONLINE') return 'ONLINE';
  if(web&&!isDemo&&value==='PAY_AT_PICKUP') return value;
  throw Object.assign(new Error('Choose a supported website payment method.'),{code:'SALES_INVALID_INPUT',status:400});
}
async function supportsPickupTender(db) {
  // Do not create unpaid bookings while an old worker backend could complete
  // them without collecting cash. The separate migration installs this guard.
  const {rows:[r]}=await db.query(`SELECT EXISTS(
    SELECT FROM pg_trigger WHERE tgrelid=to_regclass('public.bookings')
    AND tgname='pondfish_guard_pickup_collection' AND tgenabled IN ('O','A')
    AND tgfoid=to_regprocedure('public.pondfish_guard_pickup_collection()')
  ) AS supported`);
  return r?.supported===true;
}
function feeForTender(tender,amount) {
  if(tender!=='PAY_AT_PICKUP') return paymentEngine.calculatePaymentFees(amount);
  const due=Math.round(amount*100)/100;
  if(!Number.isFinite(due)||due<0) throw Object.assign(new Error('Invalid amount due.'),{code:'SALES_INVALID_INPUT',status:400});
  return {basePayable:due,gatewayFee:0,feeGst:0,totalFee:0,finalPayable:due};
}
function assertPickupTender(available,tender) {
  if(tender==='PAY_AT_PICKUP'&&!available)
    throw Object.assign(new Error('Pay at pickup is not available for this store yet.'),{code:'SALES_NOT_READY',status:503});
}

function demoCheckoutCoverage(cart) {
  return {
    hasActiveSubscription: false,
    itemBreakdown: [],
    subCreditUsed: 0,
    coveredQuantityKg: 0,
    extraQuantityKg: cart.summary.totalQuantity,
    extraPayableAmount: cart.summary.totalAmount,
    statusText: 'Demo booking. No payment is collected.',
  };
}

function webQuoteKey(items, creditUsed, fees, snapshot) {
  return JSON.stringify([
    items.map(({ fishId, quantity, subtotal }) => [fishId, quantity, subtotal]),
    creditUsed,
    fees.basePayable,
    fees.totalFee,
    ...(snapshot ? [snapshot] : []),
  ]);
}

/**
 * Preview checkout summary from persistent cart with live authoritative recalculation
 * @param {string} customerId
 * @returns {Promise<object>} Authoritative checkout preview
 */
async function previewCheckout(customerId, { isDemo = false, webItems, salesSelection, tender:requestedTender, client = null, includePaymentSnapshot = false, allowHeldPayment=false } = {}) {
  if (!customerId) {
    const err = new Error('CUSTOMER_ID_REQUIRED');
    err.code = 'CUSTOMER_ID_REQUIRED';
    throw err;
  }

  // 1. Fetch live persistent cart
  const webDb = webItems === undefined ? null : client || getPool();
  const store = webDb && await resolveAuthoritativeBookingStore(webDb);
  const tender=normalizeTender(requestedTender,Boolean(webDb),isDemo);
  const state = webDb && await webSales.prepare(webDb, store, webItems, salesSelection, {isDemo,lock:Boolean(client&&includePaymentSnapshot)});
  const pickupTenderAvailable=Boolean(state&&!state.legacy&&!isDemo&&await supportsPickupTender(webDb));
  assertPickupTender(pickupTenderAvailable,tender);
  const onlineHoldAvailable=Boolean(state&&!state.legacy&&!isDemo&&await stockHolds.supportsStockHolds(webDb));
  const onlineSchedule=onlineHoldAvailable&&(allowHeldPayment||isWebRazorpayTestEnabled());
  const cart = state ? state.cart : await cartEngine.getCart(customerId);
  if (webItems === undefined) cartEngine.assertCartWeightLimit(cart.items ?? [], { savedCart: true });
  if (!cart.items || cart.items.length === 0) {
    const err = new Error('Your cart is empty. Please add fish before proceeding to checkout.');
    err.code = 'EMPTY_CART';
    throw err;
  }

  // 2. Validate operational inventory availability
  const inventoryCheck = isDemo
    ? { isAvailable: true, issues: [], inventoryMap: new Map() }
    : await inventoryEngine.validateAvailability(cart.items, webDb);

  // 3. Authoritative subscription coverage calculation
  const subCoverage = isDemo ? demoCheckoutCoverage(cart) : await customerSubscriptionEngine.calculateSubscriptionCoverage({
    customerId,
    cartItems: cart.items, client: webDb,
  });

  const sale = state && !state.legacy ? await webSales.finish(webDb, state, subCoverage, {inventoryAvailable:inventoryCheck.isAvailable,tender,onlineSchedule}) : null;
  const feeCalculation = feeForTender(tender,isDemo ? 0 : (sale?.snapshot.pricing.basePayableAmount ?? subCoverage.extraPayableAmount));

  // 5. Combine and enrich item records
  const itemsWithStatus = cart.items.map((item) => {
    const inv = inventoryCheck.inventoryMap.get(item.fishId);
    const available = isDemo ? item.quantity : inv ? parseFloat(inv.available_quantity) : 0;
    const subItem = subCoverage.itemBreakdown.find((b) => b.fishId === item.fishId);

    return {
      fishId: item.fishId,
      name: item.name,
      imageUrl: item.imageUrl,
      categoryName: item.categoryName,
      quantityKg: item.quantity,
      unitPrice: item.unitPrice,
      effectivePrice: item.effectivePrice,
      subtotal: item.subtotal,
      hasDiscount: item.hasDiscount,
      discount: item.discount,
      availableStockKg: available,
      isStockSufficient: available >= item.quantity,
      subscriptionCoveredKg: subItem ? (subItem.coveredQty ?? 0) : 0,
      subscriptionCreditUsed: subItem ? (subItem.subCreditAmount ?? 0) : 0,
      extraQuantityKg: subItem && typeof subItem.extraQty === 'number' ? subItem.extraQty : item.quantity,
      extraAmountPayable: subItem && typeof subItem.extraAmount === 'number' ? subItem.extraAmount : item.subtotal,
      isSubscriptionEligible: subItem ? Boolean(subItem.isEligible) : false,
    };
  });

  const isRazorpayConfigured = paymentEngine.isRazorpayConfigured();
  const paymentRequired = tender!=='PAY_AT_PICKUP' && feeCalculation.finalPayable > 0;
  const unavailableItems = webItems === undefined ? [] : cart.items
    .filter((item) => !item.physicalAvailable || !item.onlineBookable)
    .map(({ fishId, name }) => ({ fishId, fishName: name, message: `${name} is no longer bookable online.` }));
  const isAvailable = inventoryCheck.isAvailable && unavailableItems.length === 0;

  return {
    isDemo,
    ...(webDb?{tender}:{}),
    ...(sale ? {sales: sale.sales} : {}),
    ...(includePaymentSnapshot && !isDemo ? { paymentSnapshot: subCoverage, salesSnapshot: sale?.snapshot } : {}),
    ...(webItems === undefined ? {} : { webQuoteKey: webQuoteKey(cart.items, subCoverage.subCreditUsed, feeCalculation, sale?.snapshot) }),
    items: itemsWithStatus,
    summary: {
      totalItems: itemsWithStatus.length,
      totalQuantityKg: cart.summary.totalQuantity,
      subtotal: cart.summary.totalAmount,
      subscriptionCoveredKg: subCoverage.coveredQuantityKg,
      subscriptionCreditUsed: subCoverage.subCreditUsed,
      extraQuantityKg: subCoverage.extraQuantityKg,
      basePayableAmount: feeCalculation.basePayable,
      gatewayFeeRatePercent: feeCalculation.gatewayFeeRate || 0,
      gatewayFee: feeCalculation.gatewayFee,
      gstRatePercent: feeCalculation.gstRate || 0,
      feeGst: feeCalculation.feeGst,
      totalFee: feeCalculation.totalFee,
      finalPayableAmount: feeCalculation.finalPayable,
    },
    subscription: subCoverage.hasActiveSubscription
      ? {
          active: true,
          planTitle: subCoverage.subscription.planTitle,
          weeklyLimitKg: subCoverage.subscription.weeklyLimitKg,
          weeklyUsedKg: subCoverage.subscription.weeklyUsedKg,
          remainingWeeklyKg: subCoverage.subscription.remainingWeeklyKg,
          creditBalance: subCoverage.subscription.creditBalance,
          remainingCreditBalance: subCoverage.subscription.remainingCreditBalance,
          statusText: subCoverage.statusText,
        }
      : {
          active: false,
          statusText: subCoverage.statusText,
        },
    inventory: {
      isAvailable,
      issues: [...inventoryCheck.issues, ...unavailableItems],
    },
    paymentGateway: {
      required: paymentRequired,
      configured: isRazorpayConfigured,
      provider: isDemo ? 'DEMO' : tender==='PAY_AT_PICKUP' ? 'CASH_AT_PICKUP' : 'RAZORPAY',
      ...(webDb?{payAtPickupAvailable:pickupTenderAvailable,onlineHoldAvailable}:{}),
      status: paymentRequired && !isRazorpayConfigured
        ? 'GATEWAY_CREDENTIALS_PENDING'
        : 'READY',
    },
    canProceedToBooking: isAvailable && (!paymentRequired || (webItems === undefined && isRazorpayConfigured)),
  };
}

/**
 * Resolve and validate authoritative store identity for a new booking.
 * Enforces server-side validation for client-supplied store IDs and derives
 * from authoritative database settings if omitted.
 * @param {object} client - Active pg client or pool
 * @param {string} [requestedStoreId]
 * @returns {Promise<string>} authoritative store_id
 */
/**
 * Safely parse a database setting value.
 * Throws STORE_CONFIG_INVALID (500) if JSON is syntactically malformed.
 * @param {string} key
 * @param {*} rawValue
 * @returns {*}
 */
function parseSettingValue(key, rawValue) {
  if (rawValue === null || rawValue === undefined) {
    return null;
  }
  if (typeof rawValue === 'object') {
    return rawValue;
  }
  if (typeof rawValue === 'string') {
    const trimmed = rawValue.trim();
    if (!trimmed) {
      return null;
    }
    // If it starts with JSON syntax indicators, parse strictly
    if (trimmed.startsWith('{') || trimmed.startsWith('[') || (trimmed.startsWith('"') && trimmed.endsWith('"'))) {
      try {
        return JSON.parse(trimmed);
      } catch (parseErr) {
        const err = new Error('Authoritative store configuration is malformed or invalid.');
        err.code = 'STORE_CONFIG_INVALID';
        err.status = 500;
        err.cause = parseErr;
        throw err;
      }
    }
    return trimmed;
  }
  return rawValue;
}

/**
 * Extract clean string store ID from parsed setting value.
 * @param {*} val
 * @returns {string|null}
 */
function extractStoreId(val) {
  if (!val) return null;
  if (typeof val === 'string') {
    const t = val.trim();
    return t || null;
  }
  if (typeof val === 'object' && !Array.isArray(val)) {
    const sid = val.storeId || val.store_id || val.id;
    if (typeof sid === 'string') {
      const t = sid.trim();
      return t || null;
    }
    if (sid !== undefined && sid !== null) {
      const t = String(sid).trim();
      return t || null;
    }
  }
  return null;
}

/**
 * Resolves and strictly validates the authoritative store assignment for booking creation.
 * Single-Store MVP Policy:
 * 1. Derives authoritative store from database settings ('active_store_id', 'store_info', 'store_destination').
 *    - 'active_store_id' is the explicit, primary authoritative setting.
 *    - In the absence of 'active_store_id', non-conflicting store ID from 'store_info' or 'store_destination' is accepted.
 *    - Contradictory store IDs between 'store_info' and 'store_destination' fail closed (STORE_CONFIG_AMBIGUOUS 500).
 * 2. Fail-closed on settings query failure or malformed JSON (STORE_CONFIG_UNAVAILABLE / STORE_CONFIG_INVALID 500).
 *    No silent fallback to process.env or hardcoded defaults.
 * 3. Enforces Single-Store isolation: In Single-Store mode, metadata (store_info, store_destination)
 *    and multi-store registry keys cannot authorize non-primary stores.
 *    Any requested store ID that does not strictly match the single configured active store is rejected (400 INVALID_STORE_ID).
 * 4. Blank, malformed, inactive, or conflicting requested store IDs are rejected with 400 INVALID_STORE_ID.
 * 5. Omitted store ID resolves to the configured authoritative store.
 *
 * @param {object} [client] - Optional transactional pg client
 * @param {string} [requestedStoreId]
 * @returns {Promise<string>} authoritative store_id
 */
async function resolveAuthoritativeBookingStore(client, requestedStoreId = undefined) {
  const runner = client || getPool();

  // 1. Fetch configured store identity from database settings
  let settingsRows;
  try {
    const res = await runner.query(
      "SELECT key, value FROM settings WHERE key IN ('active_store_id', 'store_info', 'store_destination', 'authorized_stores', 'store_registry', 'stores');"
    );
    settingsRows = res?.rows || [];
  } catch (err) {
    const dbErr = new Error('Authoritative store configuration is temporarily unavailable.');
    dbErr.code = 'STORE_CONFIG_UNAVAILABLE';
    dbErr.status = 500;
    dbErr.cause = err;
    throw dbErr;
  }

  let activeStoreFound = false;
  let activeStoreId = null;
  let storeInfoStoreId = null;
  let storeDestStoreId = null;

  for (const r of settingsRows) {
    const parsed = parseSettingValue(r.key, r.value);

    if (r.key === 'active_store_id') {
      activeStoreFound = true;
      activeStoreId = extractStoreId(parsed);
      if (!activeStoreId) {
        const err = new Error('Authoritative store configuration is malformed or invalid.');
        err.code = 'STORE_CONFIG_INVALID';
        err.status = 500;
        throw err;
      }
    } else if (r.key === 'store_info') {
      storeInfoStoreId = extractStoreId(parsed);
    } else if (r.key === 'store_destination') {
      storeDestStoreId = extractStoreId(parsed);
    }
  }

  // 2. Resolve Single-Store authoritative active store ID
  let configuredStoreId = null;

  if (activeStoreFound) {
    // Primary authoritative key is active_store_id
    configuredStoreId = activeStoreId;
  } else if (storeInfoStoreId && storeDestStoreId) {
    // If both store_info and store_destination specify store IDs without primary active_store_id,
    // they must not contradict each other
    if (storeInfoStoreId !== storeDestStoreId) {
      const err = new Error('Authoritative store configuration is ambiguous or contradictory.');
      err.code = 'STORE_CONFIG_AMBIGUOUS';
      err.status = 500;
      throw err;
    }
    configuredStoreId = storeInfoStoreId;
  } else if (storeInfoStoreId) {
    configuredStoreId = storeInfoStoreId;
  } else if (storeDestStoreId) {
    configuredStoreId = storeDestStoreId;
  }

  // Fail closed if no authoritative store ID is configured in settings
  if (!configuredStoreId) {
    const err = new Error('Authoritative store is not configured in system settings.');
    err.code = 'STORE_NOT_CONFIGURED';
    err.status = 500;
    throw err;
  }

  // 3. Validate client-supplied storeId
  if (requestedStoreId !== undefined) {
    if (requestedStoreId === null || typeof requestedStoreId !== 'string') {
      const err = new Error('Requested store ID must be a non-empty string.');
      err.code = 'INVALID_STORE_ID';
      err.status = 400;
      throw err;
    }

    const cleanRequested = requestedStoreId.trim();
    if (!cleanRequested) {
      const err = new Error('Requested store ID cannot be blank.');
      err.code = 'INVALID_STORE_ID';
      err.status = 400;
      throw err;
    }

    // In Single-Store mode, only the single configured active store may be accepted.
    // Client cannot choose any conflicting, unauthorized, or inactive store.
    if (cleanRequested !== configuredStoreId) {
      const err = new Error(`Requested store "${cleanRequested}" is not an authorized active store.`);
      err.code = 'INVALID_STORE_ID';
      err.status = 400;
      throw err;
    }

    return configuredStoreId;
  }

  // Omitted optional store ID resolves to the configured authoritative store
  return configuredStoreId;
}

/**
 * Create customer booking with atomic concurrency-safe inventory reservation and ledger updates.
 * @param {object} params
 * @param {string} params.customerId
 * @param {object} [params.paymentVerification] - { razorpayOrderId, razorpayPaymentId, razorpaySignature }
 * @param {object} [params.checkoutSnapshot]
 * @param {string} [params.storeId]
 * @param {object} [params.client]
 * @param {{attemptId: string, items: Array}} [params.webCheckout]
 * @returns {Promise<object>} Created booking with QR pickup ticket
 */
async function createBooking({ customerId, paymentVerification = null, checkoutSnapshot = null, storeId = undefined, client: externalClient = null, isDemo = false, demoItems, webCheckout }) {
  if (!customerId) {
    const err = new Error('CUSTOMER_ID_REQUIRED');
    err.code = 'CUSTOMER_ID_REQUIRED';
    throw err;
  }

  // 0. Enforce account governance: blocked customers cannot create bookings
  const blockedIds = await customerRepository.getBlockedCustomerIds(externalClient);
  if (blockedIds.has(customerId)) {
    const err = new Error('Your customer account is currently blocked from creating new bookings.');
    err.code = 'CUSTOMER_BLOCKED';
    err.status = 403;
    throw err;
  }

  const usesDemoSelection = isDemo && demoItems !== undefined;
  const tender=normalizeTender(webCheckout?.tender,webCheckout!==undefined,isDemo);
  let webBookingId = null;
  if (webCheckout !== undefined) {
    const attemptId = webCheckout?.attemptId;
    if (typeof attemptId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(attemptId)
      || paymentVerification || checkoutSnapshot || usesDemoSelection) {
      throw Object.assign(new Error('The checkout request is invalid. Review your cart and try again.'), { code: 'INVALID_CART_SELECTION' });
    }
    const idBytes = createHash('sha256').update(`${customerId}:${attemptId.toLowerCase()}`).digest().subarray(0, 16);
    idBytes[6] = (idBytes[6] & 0x0f) | 0x40;
    idBytes[8] = (idBytes[8] & 0x3f) | 0x80;
    webBookingId = idBytes.toString('hex').replace(/^(........)(....)(....)(....)(............)$/, '$1-$2-$3-$4-$5');
  }
  if (isDemo && (paymentVerification || checkoutSnapshot)) {
    throw Object.assign(new Error('Demo bookings do not accept payments.'), { code: 'PAYMENT_VERIFICATION_FAILED' });
  }

  // Auto-resolve immutable snapshot from checkout intent if razorpay order ID is provided and snapshot is absent (Phase 2J-L)
  const pId = paymentVerification?.razorpayPaymentId || paymentVerification?.paymentId || paymentVerification?.razorpay_payment_id || null;
  const oId = paymentVerification?.razorpayOrderId || paymentVerification?.orderId || paymentVerification?.razorpay_order_id || null;
  if (!checkoutSnapshot && oId) {
    try {
      const checkoutIntentRepo = require('../db/repositories/checkoutIntentRepository');
      const storedIntent = externalClient ? await checkoutIntentRepo.getIntentByOrderId(externalClient, oId) : await checkoutIntentRepo.getIntentByOrderId(oId);
      if (storedIntent) {
        if (storedIntent.customer_id && storedIntent.customer_id !== customerId) {
          const err = new Error('Checkout intent belongs to another customer account.');
          err.code = 'PAYMENT_ALREADY_USED';
          err.status = 403;
          throw err;
        }
        if (storedIntent.cart_snapshot) {
          checkoutSnapshot = {
            items: typeof storedIntent.cart_snapshot === 'string'
              ? JSON.parse(storedIntent.cart_snapshot)
              : storedIntent.cart_snapshot,
            summary: typeof storedIntent.fee_breakdown === 'string'
              ? JSON.parse(storedIntent.fee_breakdown)
              : storedIntent.fee_breakdown,
            subscriptionCoverage: storedIntent.subscription_snapshot
              ? (typeof storedIntent.subscription_snapshot === 'string'
                  ? JSON.parse(storedIntent.subscription_snapshot)
                  : storedIntent.subscription_snapshot)
              : null,
          };
        }
      }
    } catch (e) {
      if (e.code === '42P01') {
        // Table unapplied fallback (Migration 0018 unapplied)
      } else {
        throw e;
      }
    }
  }

  const shouldManageTransaction = !externalClient;
  let client = externalClient;
  let clientError = false;

  try {
    if (webBookingId) {
      if (shouldManageTransaction) {
        client = await getPool().connect();
        await client.query('BEGIN');
      }

      // Serialize web checkouts for this customer and return any booking from a prior attempt.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`web-booking:${customerId}`]);
      const existingBooking = await bookingRepository.findBookingById(webBookingId, customerId, client);
      if (existingBooking) {
        if (shouldManageTransaction) await client.query('COMMIT');
        return existingBooking;
      }
    }

    // 1. Price the submitted selection, persistent cart, or immutable checkout snapshot.
    let cartItems;
    let cartSummary;
    let subCoverage;
    let feeCalc;
    let salesSnapshot = null;
    let salePolicy = null;

    if (checkoutSnapshot && checkoutSnapshot.items && checkoutSnapshot.items.length > 0) {
      // Honor already-issued payment intents. New oversized carts cannot get an
      // intent, but the recovery path must not strand a prior captured payment.
      cartItems = checkoutSnapshot.items;
      const derivedTotal = cartItems.reduce((acc, i) => acc + (parseFloat(i.subtotal) || (parseFloat(i.quantityKg || i.quantity || 0) * parseFloat(i.effectivePrice || i.unitPrice || 0))), 0);
      const derivedQty = cartItems.reduce((acc, i) => acc + parseFloat(i.quantityKg || i.quantity || 0), 0);
      cartSummary = {
        ...(checkoutSnapshot.summary || {}),
        totalAmount: checkoutSnapshot.summary?.totalAmount ?? checkoutSnapshot.summary?.subtotal ?? checkoutSnapshot.summary?.finalPayableAmount ?? derivedTotal,
        totalQuantity: checkoutSnapshot.summary?.totalQuantity ?? checkoutSnapshot.summary?.totalQuantityKg ?? derivedQty,
      };
      if (checkoutSnapshot.subscriptionCoverage) {
        subCoverage = checkoutSnapshot.subscriptionCoverage;
      } else {
        if(checkoutSnapshot.summary?.stockHoldId)
          throw Object.assign(new Error('Saved payment coverage requires reconciliation.'),{code:'CHECKOUT_CHANGED'});
        subCoverage = await customerSubscriptionEngine.calculateSubscriptionCoverage({
          customerId,
          cartItems,
        });
      }
      salesSnapshot = checkoutSnapshot.summary?.salesSnapshot ?? null;
      if(salesSnapshot?.tender==='PAY_AT_PICKUP') throw Object.assign(new Error('A cash pickup is not an online payment.'),{code:'PAYMENT_VERIFICATION_FAILED'});
      if (salesSnapshot && (salesSnapshot.version !== 1 || !Number.isFinite(salesSnapshot.pricing?.basePayableAmount))) {
        throw Object.assign(new Error('The saved checkout requires review.'), {code:'CHECKOUT_CHANGED'});
      }
      feeCalc = checkoutSnapshot.feeCalc || paymentEngine.calculatePaymentFees(salesSnapshot?.pricing.basePayableAmount ?? subCoverage.extraPayableAmount);
    } else {
      const state = webBookingId ? await webSales.prepare(client, await resolveAuthoritativeBookingStore(client, storeId), webCheckout.items, webCheckout.salesSelection, {isDemo, lock:true}) : null;
      if(tender==='PAY_AT_PICKUP') assertPickupTender(Boolean(state&&!state.legacy&&await supportsPickupTender(client)),tender);
      const onlineSchedule=Boolean(state&&!state.legacy&&!isDemo&&await stockHolds.supportsStockHolds(client)&&isWebRazorpayTestEnabled());
      const cart = state ? state.cart : usesDemoSelection
        ? await cartEngine.quoteCartSelection(demoItems, {isDemo})
        : await cartEngine.getCart(customerId);
      if (!webBookingId && !usesDemoSelection) cartEngine.assertCartWeightLimit(cart.items ?? [], { savedCart: true });
      if (!cart.items || cart.items.length === 0) {
        const err = new Error('Cannot create booking with an empty cart.');
        err.code = 'EMPTY_CART';
        throw err;
      }
      cartItems = cart.items;
      cartSummary = cart.summary;
      subCoverage = isDemo ? demoCheckoutCoverage(cart) : await customerSubscriptionEngine.calculateSubscriptionCoverage({
        customerId,
        cartItems,
        client: webBookingId ? client : null, lockForSale: Boolean(webBookingId),
      });
      if (state && !state.legacy) {
        salesSnapshot = (await webSales.finish(client, state, subCoverage,{tender,onlineSchedule})).snapshot;
        salePolicy = state.policy;
      }
      feeCalc = feeForTender(tender,isDemo ? 0 : (salesSnapshot?.pricing.basePayableAmount ?? subCoverage.extraPayableAmount));
    }

    if (webBookingId && webCheckout.quoteKey !== webQuoteKey(cartItems, subCoverage.subCreditUsed, feeCalc, salesSnapshot)) {
      throw Object.assign(new Error('The order total or credit has changed. Review the updated order before confirming.'), { code: 'CHECKOUT_CHANGED' });
    }

    // 2. Validate all fish active & online bookable
    for (const item of cartItems) {
      const fishId = item.fishId || item.id;
      const fish = await fishRepository.findFishById(fishId, client);
      if (!fish || !fish.physical_available || !fish.online_bookable) {
        const err = new Error(`Fish "${item.name}" is no longer available for online booking.`);
        err.code = 'FISH_UNAVAILABLE';
        err.fishId = fishId;
        throw err;
      }
    }

    const paymentRequired = tender!=='PAY_AT_PICKUP' && feeCalc.finalPayable > 0;

    // 4. Verify payment boundary: if payment is required, enforce genuine server-side verification
    if (paymentRequired) {
      if (!paymentVerification) {
        const isConfigured = paymentEngine.isRazorpayConfigured();
        const err = new Error(
          isConfigured
            ? 'Payment required. Please complete online checkout through Razorpay.'
            : 'Razorpay credentials are not configured on this environment. Online payment cannot be completed.'
        );
        err.code = isConfigured ? 'PAYMENT_REQUIRED' : 'PAYMENT_GATEWAY_NOT_CONFIGURED';
        err.amount = feeCalc.finalPayable;
        throw err;
      }

      // Verify signature: if verified via webhook HMAC ingress boundary, accept authoritative webhook source
      const isWebhookSource = Boolean(externalClient && checkoutSnapshot && paymentVerification.source === 'WEBHOOK');
      const isValid = isWebhookSource || paymentEngine.verifyPaymentSignature(paymentVerification);
      if (!isValid) {
        const err = new Error('Razorpay payment signature verification failed.');
        err.code = 'PAYMENT_VERIFICATION_FAILED';
        throw err;
      }

      // If Razorpay is configured, verify that paid order amount matches current cart payable total (fail-closed)
      if (paymentEngine.isRazorpayConfigured()) {
        if (!oId) {
          const err = new Error('Razorpay orderId is required for payment verification.');
          err.code = 'MISSING_PAYMENT_ORDER_ID';
          throw err;
        }
        const rzpOrder = await paymentEngine.getRazorpayOrder(oId);
        if (!rzpOrder) {
          const err = new Error('Razorpay order could not be retrieved from gateway for payment verification.');
          err.code = 'PAYMENT_ORDER_NOT_FOUND';
          throw err;
        }
        if (rzpOrder.id !== oId) {
          const err = new Error(`Payment order ID mismatch: expected ${oId}, received ${rzpOrder.id}.`);
          err.code = 'PAYMENT_ORDER_ID_MISMATCH';
          throw err;
        }
        if (!rzpOrder.currency || rzpOrder.currency.toUpperCase() !== 'INR') {
          const err = new Error(`Payment currency mismatch: expected INR, received ${rzpOrder.currency || 'UNKNOWN'}.`);
          err.code = 'PAYMENT_CURRENCY_MISMATCH';
          throw err;
        }
        const expectedPaise = Math.round(feeCalc.finalPayable * 100);
        if (typeof rzpOrder.amount !== 'number' || rzpOrder.amount !== expectedPaise) {
          const err = new Error('Payment order amount does not match current cart total. Please review your cart.');
          err.code = 'PAYMENT_AMOUNT_MISMATCH';
          throw err;
        }
      }
    }

    if (!client) {
      client = await getPool().connect();
      await client.query('BEGIN');
    }

    // Refuse a direct signature-only claim on held website stock before
    // acquiring the intent lock, which server capture recovery acquires after
    // its hold lock. Provider proof from a request body is not trusted capture.
    if(oId && !externalClient) await stockHolds.consumeForBooking(client,{
      orderId:oId,customerId,items:cartItems,required:checkoutSnapshot?.summary?.stockHoldId??null,verifiedCapture:false
    });

    // Step 0: Idempotency check for payment retries
    if (pId || oId) {
      const existingPayment = await client.query(
        `SELECT booking_id FROM payments
         WHERE ($1::text IS NOT NULL AND razorpay_payment_id = $1)
            OR ($2::text IS NOT NULL AND razorpay_order_id = $2)
         LIMIT 1`,
        [pId || null, oId || null]
      );
      if (existingPayment.rows.length > 0) {
        const existingBooking = await bookingRepository.findBookingById(
          existingPayment.rows[0].booking_id,
          customerId,
          client
        );
        if (!existingBooking) {
          const err = new Error('Payment reference has already been claimed by another account.');
          err.code = 'PAYMENT_ALREADY_USED';
          err.status = 403;
          throw err;
        }
        if (shouldManageTransaction && client) {
          await client.query('COMMIT');
          try { client.release(); } catch (_) {}
          client = null;
        }
        return existingBooking;
      }

      // Lock checkout intent row if exists to serialize concurrent submissions and prevent duplicate bookings for same order
      if (oId) {
        let intentRow = null;
        try {
          await client.query('SAVEPOINT sp_intent_lock');
          const intentLock = await client.query(
            'SELECT customer_id, booking_id, status FROM checkout_intents WHERE razorpay_order_id = $1 FOR UPDATE LIMIT 1;',
            [oId]
          );
          await client.query('RELEASE SAVEPOINT sp_intent_lock');
          if (intentLock.rows.length > 0) {
            intentRow = intentLock.rows[0];
          }
        } catch (intentErr) {
          if (intentErr.code === '42P01') {
            // Table unapplied fallback (Migration 0018 unapplied)
            await client.query('ROLLBACK TO SAVEPOINT sp_intent_lock');
            await client.query('RELEASE SAVEPOINT sp_intent_lock');
          } else {
            throw intentErr;
          }
        }

        if (intentRow) {
          // Reject cross-customer replay of checkout intent
          if (intentRow.customer_id && intentRow.customer_id !== customerId) {
            const err = new Error('Checkout intent belongs to another customer account.');
            err.code = 'PAYMENT_ALREADY_USED';
            err.status = 403;
            throw err;
          }

          // Return existing booking if intent already completed
          if (intentRow.booking_id) {
            const existingBooking = await bookingRepository.findBookingById(
              intentRow.booking_id,
              customerId,
              client
            );
            if (!existingBooking) {
              const err = new Error('Checkout intent has already been completed by another account.');
              err.code = 'PAYMENT_ALREADY_USED';
              err.status = 403;
              throw err;
            }
            if (shouldManageTransaction) {
              await client.query('COMMIT');
            }
            return existingBooking;
          }
        }
      }
    } else if (!checkoutSnapshot && !usesDemoSelection && !webBookingId) {
      // Step 0b: Check and lock customer persistent cart rows FOR UPDATE (concurrency safeguard for non-snapshot path)
      const liveCartCheck = await client.query(
        isDemo
          ? 'SELECT id, fish_id, quantity_kg FROM customer_cart_items WHERE customer_id = $1 FOR UPDATE'
          : 'SELECT id FROM customer_cart_items WHERE customer_id = $1 FOR UPDATE',
        [customerId]
      );
      const changedDemoCart = isDemo && (liveCartCheck.rows.length !== cartItems.length
        || cartItems.some((item) => !liveCartCheck.rows.some((row) =>
          row.fish_id === item.fishId && Number(row.quantity_kg) === Number(item.quantity),
        )));
      if (liveCartCheck.rows.length === 0 || changedDemoCart) {
        const err = new Error('Cart has already been checked out or is empty.');
        err.code = 'CART_ALREADY_PROCESSED';
        throw err;
      }
    }

    // Step A0: Resolve and validate authoritative store assignment
    const authoritativeStoreId = await resolveAuthoritativeBookingStore(client, storeId);
    if (salesSnapshot && salesSnapshot.storeId !== authoritativeStoreId) {
      throw Object.assign(new Error('The pickup store changed. Review your order again.'), {code:'CHECKOUT_CHANGED'});
    }
    // Only the authenticated server recovery path can convert a bound stock
    // hold. A direct/mobile signature submission cannot claim held web stock.
    const held=Boolean(oId && !isDemo && await stockHolds.consumeForBooking(client,{
      orderId:oId,customerId,items:cartItems,required:checkoutSnapshot?.summary?.stockHoldId??null,
      verifiedCapture:paymentRequired&&Boolean(externalClient&&checkoutSnapshot&&paymentVerification?.source==='WEBHOOK')
    }));
    if (salesSnapshot?.pickup && !isDemo && !held) {
      const policy = salePolicy || await salesControls.readSalesPolicy(client,authoritativeStoreId,{lock:true});
      if(salesSnapshot.scheduleMode==='configured') {
        await salesControls.reserveConfiguredPickup(client,authoritativeStoreId,policy,salesSnapshot.pickup,cartItems,{paymentRequired});
      } else {
        // Preserve already-issued legacy paid checkout intents and their
        // original published windows. New direct checkouts use the new policy.
        await salesControls.reservePickupSlot(client,authoritativeStoreId,policy.controls,salesSnapshot.pickup,cartItems);
      }
    }
    // Booking value before gateway fees / tender, including the actual sales adjustments.
    if (salesSnapshot) cartSummary.totalAmount = Math.round((salesSnapshot.pricing.basePayableAmount + Number(subCoverage.subCreditUsed || 0)) * 100) / 100;

    // Step A: Concurrency-safe atomic inventory reservation
    // Locks rows using SELECT ... FOR UPDATE; throws INSUFFICIENT_INVENTORY if stock < requested
    const code = bookingRepository.generateBookingCode();
    const bookingCode = isDemo ? code.replace('PF-BK-', 'PF-DEMO-') : code;
    if (!isDemo && !held) await inventoryEngine.reserveItemsAtomic(client, cartItems, { bookingCode });

    // Step B: Generate secure server-side QR booking ticket data
    const opRules = await businessSettingsEngine.getSetting('operational_rules', client);
    const bookingExpiryHours = typeof opRules?.bookingExpiryHours === 'number' ? opRules.bookingExpiryHours : 48;
    const expiryStart = salesSnapshot?.pickup ? new Date(salesSnapshot.pickup.startsAt).getTime() : Date.now();
    const expiresAt = new Date(expiryStart + bookingExpiryHours * 60 * 60 * 1000);
    const tempBooking = {
      booking_code: bookingCode,
      customer_id: customerId,
      store_id: authoritativeStoreId,
      created_at: new Date(),
    };
    const qrCodeData = qrVerificationEngine.generateBookingQrData(tempBooking);

    // Step C: Create booking record
    const bookingRecord = await bookingRepository.createBooking(client, {
      bookingId: webBookingId,
      customerId,
      bookingCode,
      qrCodeData,
      totalAmount: cartSummary.totalAmount,
      subCreditUsed: subCoverage.subCreditUsed,
      razorpayPaid: paymentRequired ? feeCalc.finalPayable : 0,
      razorpayOrderId: paymentVerification?.razorpayOrderId || paymentVerification?.orderId || paymentVerification?.razorpay_order_id || null,
      status: 'CONFIRMED',
      expiresAt,
      storeId: authoritativeStoreId,
      isDemo,
    });

    if (salesSnapshot) {
      const frozen = {...salesSnapshot, subtotal: cartItems.reduce((n, item) => n + Math.round(Number(item.subtotal) * 100), 0) / 100,
        totalAmount: cartSummary.totalAmount, subscriptionCreditUsed: subCoverage.subCreditUsed,
        gatewayFee: feeCalc.gatewayFee, feeGst: feeCalc.feeGst, finalPayableAmount: feeCalc.finalPayable};
      await client.query('UPDATE bookings SET sales_snapshot = $2::jsonb, pickup_at = $3::timestamptz WHERE id = $1', [bookingRecord.id, JSON.stringify(frozen), salesSnapshot.pickup?.startsAt ?? null]);
      Object.assign(bookingRecord, {sales_snapshot:frozen, pickup_at:salesSnapshot.pickup?.startsAt ?? null});
    }

    // Step D: Deduct subscription credit and log weekly quantity usage linked to bookingId
    if (subCoverage.hasActiveSubscription && subCoverage.subCreditUsed > 0) {
      await subscriptionRepository.recordCreditDeduction(client, {
        subscriptionId: subCoverage.subscription.subscriptionId,
        bookingId: bookingRecord.id,
        amount: subCoverage.subCreditUsed,
      });

      for (const item of subCoverage.itemBreakdown) {
        if (item.coveredQty > 0) {
          await subscriptionRepository.recordWeeklyUsage(client, {
            subscriptionId: subCoverage.subscription.subscriptionId,
            bookingId: bookingRecord.id,
            fishId: item.fishId,
            quantityKg: item.coveredQty,
          });
        }
      }
    }

    // Step E: Create booking line items
    const bookingItemsData = cartItems.map((item) => ({
      fishId: item.fishId || item.id,
      quantityKg: item.quantityKg || item.quantity,
      unitPrice: item.effectivePrice ?? item.unitPrice,
      subtotal: item.subtotal ?? ((item.quantityKg ?? item.quantity) * (item.effectivePrice ?? item.unitPrice)),
    }));
    await bookingRepository.createBookingItems(client, bookingRecord.id, bookingItemsData);

    // Step F: Record payment if payment occurred
    if (paymentRequired && paymentVerification) {
      await bookingRepository.createPayment(client, {
        bookingId: bookingRecord.id,
        razorpayOrderId: paymentVerification.razorpayOrderId || paymentVerification.orderId || paymentVerification.razorpay_order_id,
        razorpayPaymentId: paymentVerification.razorpayPaymentId || paymentVerification.paymentId || paymentVerification.razorpay_payment_id,
        razorpaySignature: paymentVerification.razorpaySignature || paymentVerification.signature || paymentVerification.razorpay_signature,
        amount: feeCalc.finalPayable,
        method: 'RAZORPAY',
        status: 'SUCCESS',
      });
    }

    // Step G: Clear customer persistent cart upon successful booking
    if (!usesDemoSelection && !webBookingId && !salesSnapshot) await cartRepository.clearCart(customerId, client);

    // Step G2: Mark checkout intent completed if razorpay order ID is associated (Phase 2J-K)
    if (oId) {
      try {
        await client.query('SAVEPOINT sp_intent_complete');
        const checkoutIntentRepo = require('../db/repositories/checkoutIntentRepository');
        await checkoutIntentRepo.markIntentCompleted(client, oId, bookingRecord.id);
        await client.query('RELEASE SAVEPOINT sp_intent_complete');
      } catch (intentErr) {
        if (intentErr.code === '42P01') {
          // Table unapplied fallback (Migration 0018 unapplied)
          await client.query('ROLLBACK TO SAVEPOINT sp_intent_complete');
          await client.query('RELEASE SAVEPOINT sp_intent_complete');
        } else {
          throw intentErr;
        }
      }
    }

    const bookingAudit={
      actorType:'CUSTOMER',actorId:customerId,action:'BOOKING_CREATED',entityType:'BOOKING',entityId:bookingRecord.id,
      payload:{bookingCode:bookingRecord.booking_code,totalAmount:cartSummary.totalAmount,
        subCreditUsed:subCoverage.subCreditUsed,razorpayPaid:paymentRequired?feeCalc.finalPayable:0,
        ...(tender==='PAY_AT_PICKUP'?{tender,balanceDue:feeCalc.finalPayable}:{}),expiresAt:expiresAt.toISOString()}
    };
    const atomicAudit=held||tender==='PAY_AT_PICKUP';
    if(atomicAudit) await auditEngine.recordAuditLog({...bookingAudit,client});
    if (shouldManageTransaction && client) {
      await client.query('COMMIT');
      try { client.release(); } catch (_) {}
      client = null;
    }

    // Step H: Emit domain event for real-time TV display / notifications
    try {
      // Held-payment recovery owns the outer commit; no precommit
      // booking event can escape a failed savepoint.
      if (!held && !isDemo && domainEventsEngine?.emit) {
        domainEventsEngine.emit('BOOKING_CREATED', {
          bookingId: bookingRecord.id,
          bookingCode: bookingRecord.booking_code,
          customerId,
          totalAmount: cartSummary.totalAmount,
          expiresAt: expiresAt.toISOString(),
          timestamp: new Date().toISOString(),
        });
      }
    } catch (eventErr) {
      console.warn('[DOMAIN EVENT EMIT WARNING]', eventErr.message);
    }

    // Step I: Record authoritative audit log
    try {
      if(!atomicAudit) await auditEngine.recordAuditLog(bookingAudit,externalClient);
    } catch (auditErr) {
      console.warn('[BOOKING AUDIT WARNING]', auditErr.message);
    }

    // Retrieve fresh booking details to return
    let createdBooking = null;
    try {
      createdBooking = await bookingRepository.findBookingById(bookingRecord.id, customerId, client);
    } catch (fetchErr) {
      console.warn('[BOOKING POST-COMMIT FETCH WARNING]', fetchErr.message);
    }
    return createdBooking || bookingRecord;
  } catch (err) {
    if (shouldManageTransaction && client) {
      try {
        await client.query('ROLLBACK');
      } catch (rbErr) {
        clientError = true;
        console.error('[BOOKING TRANSACTION ROLLBACK ERROR] Rollback failed:', rbErr.message);
      }
    }
    console.error('[BOOKING TRANSACTION ROLLBACK]', err.message);
    throw err;
  } finally {
    if (shouldManageTransaction && client) {
      try {
        client.release(clientError ? true : undefined);
      } catch (_) {}
      client = null;
    }
  }
}

/**
 * Retrieve booking details by ID with customer isolation.
 * Automatically reconciles overdue bookings past their 48-hour window.
 * @param {object} params - { customerId, bookingId }
 * @returns {Promise<object>}
 */
async function getBookingDetails({ customerId, bookingId }) {
  if (!customerId || !bookingId) {
    const err = new Error('CUSTOMER_ID_AND_BOOKING_ID_REQUIRED');
    err.code = 'INVALID_PARAMETERS';
    throw err;
  }

  let booking = await bookingRepository.findBookingById(bookingId, customerId);
  if (!booking) {
    const err = new Error('Booking not found or access denied.');
    err.code = 'BOOKING_NOT_FOUND';
    throw err;
  }

  // Authoritative server-side expiration reconciliation if overdue
  const isOverdue = new Date(booking.expires_at) <= new Date();
  if (isOverdue && ['CREATED', 'CONFIRMED', 'PENDING_COLLECTION'].includes(booking.status)) {
    const bookingExpiryEngine = require('./booking-expiry');
    await bookingExpiryEngine.expireBooking(booking.id);
    const refreshed = await bookingRepository.findBookingById(bookingId, customerId);
    if (refreshed) {
      booking = refreshed;
    }
  }

  return booking;
}

/**
 * List all bookings for an authenticated customer
 * @param {object} params - { customerId, limit, offset }
 * @returns {Promise<Array>}
 */
async function listBookings({ customerId, limit, offset }) {
  if (!customerId) {
    const err = new Error('CUSTOMER_ID_REQUIRED');
    err.code = 'CUSTOMER_ID_REQUIRED';
    throw err;
  }
  return bookingRepository.listCustomerBookings(customerId, { limit, offset });
}

// Shared customer policy applies to every payment and booking state.
async function cancelBooking() {
  throw Object.assign(new Error('Orders cannot be cancelled after placement.'), {
    code: 'CUSTOMER_CANCELLATION_DISABLED', status: 403,
  });
}

/**
 * List bookings for Admin Portal with multi-field search, status filtering, and pagination
 * Traceability: ADMIN-12 Bookings Management
 * @param {object} options
 * @returns {Promise<{ bookings: Array<object>, total: number, counts: object }>}
 */
async function listAdminBookings(options) {
  return bookingRepository.listAdminBookings(options);
}

/**
 * Retrieve comprehensive booking detail for Admin Portal with 48h expiry reconciliation
 * @param {string} bookingId
 * @returns {Promise<object>}
 */
async function getAdminBookingDetail(bookingId) {
  if (!bookingId) {
    const err = new Error('Booking ID is required.');
    err.code = 'INVALID_PARAMETERS';
    err.status = 400;
    throw err;
  }

  let booking = await bookingRepository.findBookingDetailForAdmin(bookingId);
  if (!booking) {
    const err = new Error('Booking not found.');
    err.code = 'BOOKING_NOT_FOUND';
    err.status = 404;
    throw err;
  }

  // Authoritative server-side expiration reconciliation if overdue
  const isOverdue = new Date(booking.expires_at) <= new Date();
  if (isOverdue && ['CREATED', 'CONFIRMED', 'PENDING_COLLECTION'].includes(booking.status)) {
    const bookingExpiryEngine = require('./booking-expiry');
    await bookingExpiryEngine.expireBooking(booking.id);
    const refreshed = await bookingRepository.findBookingDetailForAdmin(bookingId);
    if (refreshed) {
      booking = refreshed;
    }
  }

  return booking;
}

/**
 * Admin-approved operational booking cancellation with full atomic restoration
 * Concurrency-safe, row-locking transaction that:
 * 1. Locks booking row with SELECT ... FOR UPDATE
 * 2. Re-validates current status (rejects COMPLETED, CANCELLED, EXPIRED)
 * 3. Enforces valid cancellation reason (and notes if "Other")
 * 4. Atomically releases reserved inventory to available stock
 * 5. Restores weekly subscription quantity usage if debited
 * 6. Restores monetary credit: subscription credit used + Razorpay paid amount credited as subscription credit
 * 7. Updates status to CANCELLED
 * 8. Permanently invalidates QR ticket
 * 9. Emits BOOKING_CANCELLED_BY_ADMIN domain event
 * 10. Records authoritative immutable audit log with admin actor and reason (no swallowed errors)
 * 
 * @param {object} params
 * @param {string} params.bookingId
 * @param {string} params.reason
 * @param {string} [params.cancellationNotes]
 * @param {object} [context]
 * @param {string} [context.actorId]
 * @param {string} [context.ip]
 * @returns {Promise<{ success: boolean, booking: object, restoration: object }>}
 */
async function adminCancelBooking(
  { bookingId, reason, cancellationNotes = null },
  { actorId = 'system', ip = '127.0.0.1' } = {}
) {
  if (!bookingId) {
    const err = new Error('Booking ID is required.');
    err.code = 'INVALID_PARAMETERS';
    err.status = 400;
    throw err;
  }

  const validReasons = [
    'Fish unavailable',
    'Technical issue',
    'Operational issue',
    'Other',
  ];

  if (!reason || !reason.trim()) {
    const err = new Error('Cancellation reason is required.');
    err.code = 'CANCELLATION_REASON_REQUIRED';
    err.status = 400;
    throw err;
  }

  const trimmedReason = reason.trim();
  if (!validReasons.includes(trimmedReason)) {
    const err = new Error(`Invalid cancellation reason. Allowed reasons: ${validReasons.join(', ')}`);
    err.code = 'INVALID_CANCELLATION_REASON';
    err.status = 400;
    throw err;
  }

  if (trimmedReason === 'Other' && (!cancellationNotes || cancellationNotes.trim().length < 3)) {
    const err = new Error('An explanatory note is required when "Other" cancellation reason is selected.');
    err.code = 'CANCELLATION_NOTES_REQUIRED';
    err.status = 400;
    throw err;
  }

  const pool = getPool();
  let client = await pool.connect();
  let clientError = false;

  try {
    await client.query('BEGIN');

    // 1. Concurrency-safe exclusive row lock on bookings table
    const lockRes = await client.query(
      `SELECT * FROM bookings WHERE id = $1 FOR UPDATE;`,
      [bookingId]
    );

    if (lockRes.rows.length === 0) {
      await client.query('ROLLBACK');
      const err = new Error('Booking not found.');
      err.code = 'BOOKING_NOT_FOUND';
      err.status = 404;
      throw err;
    }

    const booking = lockRes.rows[0];

    // 2. Strict state validation & idempotency checks
    if (booking.status === 'COMPLETED') {
      await client.query('ROLLBACK');
      const err = new Error('Cannot cancel a completed booking.');
      err.code = 'BOOKING_ALREADY_COMPLETED';
      err.status = 409;
      throw err;
    }

    if (booking.status === 'CANCELLED') {
      await client.query('ROLLBACK');
      const err = new Error('Booking is already cancelled.');
      err.code = 'BOOKING_ALREADY_CANCELLED';
      err.status = 409;
      throw err;
    }

    if (booking.status === 'EXPIRED') {
      await client.query('ROLLBACK');
      const err = new Error('Cannot cancel an expired booking.');
      err.code = 'BOOKING_ALREADY_EXPIRED';
      err.status = 409;
      throw err;
    }

    if (!['CREATED', 'CONFIRMED', 'PENDING_COLLECTION'].includes(booking.status)) {
      await client.query('ROLLBACK');
      const err = new Error(`Cannot cancel booking in ${booking.status} state.`);
      err.code = 'INVALID_BOOKING_STATUS';
      err.status = 400;
      throw err;
    }

    // 3. Fetch booking line items
    const itemsRes = await client.query(
      `SELECT * FROM booking_items WHERE booking_id = $1;`,
      [bookingId]
    );

    // 4. Atomically release reserved inventory back to available stock
    for (const item of booking.is_demo ? [] : itemsRes.rows) {
      await inventoryRepository.releaseInventoryAtomic(client, {
        fishId: item.fish_id,
        quantityKg: item.quantity_kg,
        bookingId: booking.id,
        bookingCode: booking.booking_code,
        reason: `ADMIN_CANCELLATION: ${trimmedReason}`,
      });
    }

    // 5. Restore weekly subscription quantity usage if debited
    const usageEntries = await subscriptionRepository.getBookingUsageLedgerEntries(client, booking.id);
    let totalWeeklyRestoredKg = 0;
    if (usageEntries && usageEntries.length > 0) {
      for (const u of usageEntries) {
        await subscriptionRepository.restoreWeeklyUsage(client, {
          subscriptionId: u.subscription_id,
          bookingId: booking.id,
          fishId: u.fish_id,
          quantityKg: u.quantity_kg,
        });
        totalWeeklyRestoredKg += parseFloat(u.quantity_kg) || 0;
      }
    } else if (booking.sub_credit_used > 0) {
      const activeSub = await subscriptionRepository.getActiveSubscription(booking.customer_id, client);
      if (activeSub) {
        for (const item of itemsRes.rows) {
          await subscriptionRepository.restoreWeeklyUsage(client, {
            subscriptionId: activeSub.subscription_id,
            bookingId: booking.id,
            fishId: item.fish_id,
            quantityKg: item.quantity_kg,
          });
          totalWeeklyRestoredKg += parseFloat(item.quantity_kg) || 0;
        }
      }
    }

    // 6. Restore monetary benefits: subscription credit used + Razorpay paid amount credited as subscription credit
    const creditRestoreResult = await subscriptionRepository.restoreCustomerBookingCredits(client, {
      customerId: booking.customer_id,
      bookingId: booking.id,
      subCreditUsed: booking.sub_credit_used,
      razorpayPaid: booking.razorpay_paid,
    });

    // 7. Transition booking status to CANCELLED
    const updated = await bookingRepository.updateBookingStatus(client, booking.id, 'CANCELLED');

    // 8. Record authoritative immutable audit log INSIDE the transaction
    // Enforces atomicity: cancellation cannot commit without its required audit record
    await auditEngine.recordAuditLog({
      actorType: 'ADMIN',
      actorId: String(actorId),
      action: 'BOOKING_CANCELLED_BY_ADMIN',
      entityType: 'BOOKING',
      entityId: booking.id,
      payload: {
        bookingCode: booking.booking_code,
        customerId: booking.customer_id,
        previousStatus: booking.status,
        newStatus: 'CANCELLED',
        reason: trimmedReason,
        notes: cancellationNotes ? cancellationNotes.trim() : null,
        subCreditRestored: booking.sub_credit_used,
        razorpayPaidRestoredAsCredit: booking.razorpay_paid,
        totalCreditRestored: creditRestoreResult?.amountRestored || ((booking.sub_credit_used || 0) + (booking.razorpay_paid || 0)),
        resultingCreditBalance: creditRestoreResult?.resultingBalance,
        weeklyQuantityRestoredKg: totalWeeklyRestoredKg,
        ip,
      },
    }, client);

    await client.query('COMMIT');
    try { client.release(); } catch (_) {}
    client = null;

    // 9. Emit domain event for real-time notification (post-commit)
    try {
      if (domainEventsEngine && domainEventsEngine.emit) {
        domainEventsEngine.emit('BOOKING_CANCELLED_BY_ADMIN', {
          bookingId: booking.id,
          bookingCode: booking.booking_code,
          customerId: booking.customer_id,
          adminId: actorId,
          reason: trimmedReason,
          notes: cancellationNotes ? cancellationNotes.trim() : null,
          timestamp: new Date().toISOString(),
        });
      }
    } catch (eventErr) {
      console.warn('[DOMAIN EVENT EMIT WARNING]', eventErr.message);
    }

    return {
      success: true,
      booking: updated,
      restoration: {
        inventoryRestored: itemsRes.rows.map((r) => ({
          fishId: r.fish_id,
          quantityKg: parseFloat(r.quantity_kg),
        })),
        subscriptionQuantityRestoredKg: totalWeeklyRestoredKg,
        subCreditRestored: parseFloat(booking.sub_credit_used || 0),
        razorpayPaidRestoredAsCredit: parseFloat(booking.razorpay_paid || 0),
        totalCreditRestored: creditRestoreResult?.amountRestored || ((booking.sub_credit_used || 0) + (booking.razorpay_paid || 0)),
        resultingCreditBalance: creditRestoreResult?.resultingBalance,
      },
    };
  } catch (err) {
    if (client) {
      try {
        await client.query('ROLLBACK');
      } catch (rbErr) {
        clientError = true;
        console.error('[ADMIN CANCEL BOOKING ROLLBACK ERROR] Rollback failed:', rbErr.message);
      }
    }
    console.error('[ADMIN CANCEL BOOKING ERROR]', err.message);
    throw err;
  } finally {
    if (client) {
      try {
        client.release(clientError ? true : undefined);
      } catch (_) {}
      client = null;
    }
  }
}

module.exports = {
  name: 'BookingEngine',
  previewCheckout,
  createBooking,
  resolveAuthoritativeBookingStore,
  getBookingDetails,
  listBookings,
  cancelBooking,
  listAdminBookings,
  getAdminBookingDetail,
  adminCancelBooking,
};
