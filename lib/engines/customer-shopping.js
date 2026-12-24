const { query } = require('../db/pool');
const { listActivePublicDiscounts } = require('../db/repositories/discountRepository');
const { calculateEffectivePrice } = require('./cart');
const { isValidUUID } = require('../validators/common');

function issue(status, code, message) { return Object.assign(new Error(message), { status, code }); }

// Historical quantities only; never copy yesterday's price, promotion or availability.
async function reorderOptions(customerId, bookingId, deps = { query, listActivePublicDiscounts }) {
  if (!isValidUUID(bookingId)) throw issue(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
  const { rows } = await deps.query(`
    SELECT bi.id AS item_id, bi.fish_id, bi.quantity_kg, f.name, f.unit_price, f.image_url,
           c.name AS category_name, f.physical_available, f.online_bookable, i.available_quantity
    FROM bookings b
    LEFT JOIN booking_items bi ON bi.booking_id = b.id
    LEFT JOIN fish f ON f.id = bi.fish_id
    LEFT JOIN categories c ON c.id = f.category_id
    LEFT JOIN inventory i ON i.fish_id = f.id
    WHERE b.id = $1 AND b.customer_id = $2
    ORDER BY f.name, bi.id`, [bookingId, customerId]);
  if (!rows.length) throw issue(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
  const discounts = await deps.listActivePublicDiscounts();
  return rows.filter(row => row.item_id).map(row => {
    const basePrice = row.unit_price == null ? NaN : Number(row.unit_price);
    const unitPrice = Number(calculateEffectivePrice(basePrice, discounts, row.fish_id).effectivePrice);
    const availableKg = Number(row.available_quantity);
    const bookable = row.physical_available === true && row.online_bookable === true &&
      Number.isFinite(basePrice) && basePrice >= 0 && Number.isFinite(unitPrice) && unitPrice >= 0;
    return { fishId: row.fish_id, name: row.name || 'Unavailable fish', categoryName: row.category_name,
      imageUrl: row.image_url, requestedKg: Number(row.quantity_kg), bookable,
      availableKg: bookable && Number.isFinite(availableKg) ? Math.max(0, availableKg) : 0,
      basePrice: bookable ? basePrice : null, unitPrice: bookable ? unitPrice : null };
  });
}

async function getPreference(customerId, run = query) {
  const { rows } = await run(
    'SELECT EXISTS (SELECT 1 FROM customer_fresh_stock_opt_ins WHERE customer_id = $1) AS enabled', [customerId]);
  return { enabled: rows[0].enabled };
}

async function setPreference(customerId, body, run = query) {
  if (!body || typeof body.enabled !== 'boolean' || Object.keys(body).length !== 1)
    throw issue(400, 'INVALID_PREFERENCE', 'Send only an enabled value of true or false.');
  if (body.enabled) {
    await run('INSERT INTO customer_fresh_stock_opt_ins(customer_id) VALUES ($1) ON CONFLICT (customer_id) DO NOTHING', [customerId]);
  } else {
    await run('DELETE FROM customer_fresh_stock_opt_ins WHERE customer_id = $1', [customerId]);
  }
  return { enabled: body.enabled };
}
module.exports = { issue, reorderOptions, getPreference, setPreference };
