/**
 * Engine 09: Cart & Checkout Calculation Business Engine
 * Traceability: PondFish Core Business Engines Spec (Section 13) & API Spec (Section 13)
 * Persistent domain module for customer cart validation, pricing calculation,
 * and online-booking eligibility enforcement backed by PostgreSQL (customer_cart_items).
 */

const fishRepository = require('../db/repositories/fishRepository');
const discountRepository = require('../db/repositories/discountRepository');
const cartRepository = require('../db/repositories/cartRepository');
const { CART_FISH_MAX_KG, CART_FISH_LIMIT_MESSAGE } = require('../cart-limit');

/**
 * Calculates effective price after applicable active discount (reusing shared domain logic)
 */
function calculateEffectivePrice(basePrice, discounts, fishId) {
  const matched = discounts.find((d) => d.fish_id === fishId) || discounts.find((d) => !d.fish_id);

  if (!matched) {
    return {
      basePrice,
      effectivePrice: basePrice,
      hasDiscount: false,
      discount: null,
    };
  }

  let effectivePrice = basePrice;
  if (matched.discount_percent) {
    const deduction = (basePrice * matched.discount_percent) / 100;
    effectivePrice = Math.max(0, basePrice - deduction);
  } else if (matched.flat_discount_amount) {
    effectivePrice = Math.max(0, basePrice - matched.flat_discount_amount);
  }

  return {
    basePrice,
    effectivePrice: parseFloat(effectivePrice.toFixed(2)),
    hasDiscount: true,
    discount: {
      code: matched.discount_code,
      percent: matched.discount_percent,
      flatAmount: matched.flat_discount_amount,
    },
  };
}

/**
 * Validates UUID format
 */
function isValidUuid(id) {
  return typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

/**
 * Retrieve authoritative customer cart with live pricing and eligibility revalidation
 * Backed by persistent customer_cart_items PostgreSQL table.
 * @param {string} customerId
 * @returns {Promise<{ items: Array, summary: object }>}
 */
async function getCart(customerId) {
  if (!customerId) {
    const err = new Error('CUSTOMER_ID_REQUIRED');
    err.code = 'CUSTOMER_ID_REQUIRED';
    throw err;
  }

  return priceCartRows(await cartRepository.getCartItems(customerId), customerId);
}

function assertCartWeightLimit(items, { isWebCheckout = false, savedCart = false } = {}) {
  if (!items.some((item) => Number(item.quantity) > CART_FISH_MAX_KG)) return;
  const message = savedCart
    ? CART_FISH_LIMIT_MESSAGE + ' Reduce any item above the limit in your cart before checking out.'
    : CART_FISH_LIMIT_MESSAGE;
  throw Object.assign(new Error(message), {
    code: isWebCheckout ? 'INVALID_CART_SELECTION' : 'QUANTITY_EXCEEDS_LIMIT',
  });
}

async function quoteCartSelection(items, { isDemo = false, client = null, isWebCheckout = false } = {}) {
  const valid = Array.isArray(items) && items.length > 0 && (!isDemo || items.length <= 30) && items.every((item) =>
    isValidUuid(item?.fishId) && Number.isFinite(item.quantity) && item.quantity >= 0.01
    && Math.abs(item.quantity * 100 - Math.round(item.quantity * 100)) < 1e-8,
  );
  if (!valid || new Set(items.map((item) => item.fishId.toLowerCase())).size !== items.length) {
    throw Object.assign(new Error('Choose valid fish and quantities for the booking.'), {
      code: isDemo ? 'INVALID_DEMO_CART' : 'INVALID_CART_SELECTION',
    });
  }
  assertCartWeightLimit(items, { isWebCheckout });
  return priceCartRows(items.map((item) => ({ fish_id: item.fishId, quantity_kg: item.quantity })), null, client);
}

async function priceCartRows(cartRows, customerId, client = null) {
  const activeDiscounts = client
    ? await discountRepository.listActivePublicDiscounts(client)
    : await discountRepository.listActivePublicDiscounts().catch(() => []);

  const items = [];
  let totalQuantity = 0;
  let totalAmount = 0;
  let isAllBookable = true;

  for (const row of cartRows) {
    const fish = await fishRepository.findFishById(row.fish_id, client);

    if (!fish) {
      // Fish was deleted from database; clean up orphaned cart row
      if (!customerId) throw Object.assign(new Error('A fish in your cart is no longer available.'), { code: 'FISH_UNAVAILABLE' });
      await cartRepository.removeCartItem(customerId, row.fish_id).catch(() => {});
      continue;
    }

    const pricing = calculateEffectivePrice(fish.unit_price, activeDiscounts, fish.id);
    const quantity = Number(row.quantity_kg);
    const subtotal = parseFloat((quantity * pricing.effectivePrice).toFixed(2));
    const isAvailable = Boolean(fish.physical_available);
    const isOnlineBookable = Boolean(fish.online_bookable);

    if (!isAvailable || !isOnlineBookable) {
      isAllBookable = false;
    }

    totalQuantity += quantity;
    totalAmount += subtotal;

    items.push({
      fishId: fish.id,
      name: fish.name,
      description: fish.description,
      imageUrl: fish.image_url,
      categoryName: fish.category_name,
      quantity,
      unitPrice: fish.unit_price,
      effectivePrice: pricing.effectivePrice,
      hasDiscount: pricing.hasDiscount,
      discount: pricing.discount,
      subtotal,
      physicalAvailable: isAvailable,
      onlineBookable: isOnlineBookable,
      availabilityWarning: !isAvailable ? 'This fish is currently out of stock.' : null,
      bookingWarning: !isOnlineBookable ? 'This fish is no longer available for online booking.' : null,
      addedAt: row.created_at,
      updatedAt: row.updated_at,
    });
  }

  return {
    items,
    summary: {
      totalItems: items.length,
      totalQuantity: parseFloat(totalQuantity.toFixed(2)),
      totalAmount: parseFloat(totalAmount.toFixed(2)),
      isAllBookable,
    },
  };
}

/**
 * Add an eligible fish to the customer's cart
 * @param {object} params
 * @param {string} params.customerId
 * @param {string} params.fishId
 * @param {number} params.quantity - Quantity in kg (e.g. 1, 1.5, 2)
 * @returns {Promise<object>} Authoritative cart
 */
async function addItem({ customerId, fishId, quantity }) {
  if (!customerId) {
    const err = new Error('CUSTOMER_ID_REQUIRED');
    err.code = 'CUSTOMER_ID_REQUIRED';
    throw err;
  }

  if (!isValidUuid(fishId)) {
    const err = new Error('INVALID_FISH_ID');
    err.code = 'INVALID_FISH_ID';
    throw err;
  }

  const parsedQty = parseFloat(quantity);
  if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
    const err = new Error('INVALID_QUANTITY');
    err.code = 'INVALID_QUANTITY';
    throw err;
  }

  assertCartWeightLimit([{ quantity: parsedQty }]);

  // Verify fish directly against authoritative PostgreSQL database
  const fish = await fishRepository.findFishById(fishId);
  if (!fish) {
    const err = new Error('FISH_NOT_FOUND');
    err.code = 'FISH_NOT_FOUND';
    throw err;
  }

  // Business rule 1: Must be physically available
  if (!fish.physical_available) {
    const err = new Error('FISH_UNAVAILABLE');
    err.code = 'FISH_UNAVAILABLE';
    throw err;
  }

  // Business rule 2: Must be explicitly enabled for online booking
  if (!fish.online_bookable) {
    const err = new Error('FISH_NOT_ONLINE_BOOKABLE');
    err.code = 'FISH_NOT_ONLINE_BOOKABLE';
    throw err;
  }

  // The database checks the existing row as part of the write, so two devices
  // cannot both add against the same old quantity and exceed the limit.
  const updated = await cartRepository.addOrIncrementItem(customerId, fishId, parsedQty, CART_FISH_MAX_KG);
  if (!updated) {
    throw Object.assign(new Error(CART_FISH_LIMIT_MESSAGE), { code: 'QUANTITY_EXCEEDS_LIMIT' });
  }

  return getCart(customerId);
}

/**
 * Update quantity of a fish item in the customer's cart
 * @param {object} params
 * @param {string} params.customerId
 * @param {string} params.fishId
 * @param {number} params.quantity
 * @returns {Promise<object>} Authoritative cart
 */
async function updateItemQuantity({ customerId, fishId, quantity }) {
  if (!customerId) {
    const err = new Error('CUSTOMER_ID_REQUIRED');
    err.code = 'CUSTOMER_ID_REQUIRED';
    throw err;
  }

  if (!isValidUuid(fishId)) {
    const err = new Error('INVALID_FISH_ID');
    err.code = 'INVALID_FISH_ID';
    throw err;
  }

  const parsedQty = parseFloat(quantity);
  if (!Number.isFinite(parsedQty) || parsedQty < 0) {
    const err = new Error('INVALID_QUANTITY');
    err.code = 'INVALID_QUANTITY';
    throw err;
  }

  const existingItem = await cartRepository.getCartItem(customerId, fishId);
  if (!existingItem) {
    const err = new Error('CART_ITEM_NOT_FOUND');
    err.code = 'CART_ITEM_NOT_FOUND';
    throw err;
  }

  // If quantity reduced to 0, remove item from database
  if (parsedQty === 0) {
    await cartRepository.removeCartItem(customerId, fishId);
    return getCart(customerId);
  }

  assertCartWeightLimit([{ quantity: parsedQty }]);

  // Revalidate fish in database
  const fish = await fishRepository.findFishById(fishId);
  if (!fish || !fish.physical_available) {
    const err = new Error('FISH_UNAVAILABLE');
    err.code = 'FISH_UNAVAILABLE';
    throw err;
  }

  if (!fish.online_bookable) {
    const err = new Error('FISH_NOT_ONLINE_BOOKABLE');
    err.code = 'FISH_NOT_ONLINE_BOOKABLE';
    throw err;
  }

  // Persist updated quantity to PostgreSQL
  await cartRepository.updateItemQuantity(customerId, fishId, parsedQty);

  return getCart(customerId);
}

/**
 * Remove an item from the customer's cart
 * @param {object} params
 * @param {string} params.customerId
 * @param {string} params.fishId
 * @returns {Promise<object>} Authoritative cart
 */
async function removeItem({ customerId, fishId }) {
  if (!customerId) {
    const err = new Error('CUSTOMER_ID_REQUIRED');
    err.code = 'CUSTOMER_ID_REQUIRED';
    throw err;
  }

  if (!isValidUuid(fishId)) {
    const err = new Error('INVALID_FISH_ID');
    err.code = 'INVALID_FISH_ID';
    throw err;
  }

  await cartRepository.removeCartItem(customerId, fishId);

  return getCart(customerId);
}

/**
 * Clear all items from customer's cart
 * @param {string} customerId
 * @returns {Promise<object>} Empty cart
 */
async function clearCart(customerId) {
  if (!customerId) {
    const err = new Error('CUSTOMER_ID_REQUIRED');
    err.code = 'CUSTOMER_ID_REQUIRED';
    throw err;
  }

  await cartRepository.clearCart(customerId);

  return getCart(customerId);
}

module.exports = {
  name: 'CartEngine',
  calculateEffectivePrice,
  getCart,
  quoteCartSelection,
  assertCartWeightLimit,
  addItem,
  updateItemQuantity,
  removeItem,
  clearCart,
};
