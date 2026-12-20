const { receiptErrors } = require('../receipt');
const { activeStore } = require('./stock-delivery');
const { calculateSubscriptionCoverage } = require('./customer-subscription');
const { calculatePaymentFees } = require('./payment');
const { isBillNumberAlreadyProcessed } = require('../db/repositories/billRepository');

function reject(message, status = 400) {
  throw Object.assign(new Error(message), { code: 'INVALID_RECEIPT', status });
}

async function reviewReceipt(client, { receipt, customerId, workerId, workerStoreId, lockForSale = false }) {
  const store = await activeStore(client, { id: workerId, storeId: workerStoreId, type: 'WORKER' });
  if (store !== receipt?.storeId) reject('Store changed. Reload the counter.', 403);
  if (customerId) {
    const customer = await client.query('SELECT id FROM customers WHERE id=$1 FOR SHARE', [customerId]);
    if (!customer.rowCount || receipt.walkIn) reject('Choose an existing customer or a walk-in.');
  } else if (receipt.walkIn !== true || typeof receipt.name !== 'string' || receipt.name.length > 60) {
    reject('Select a customer or a walk-in.');
  }
  // Walk-in contact is optional sale metadata, not an account identifier.
  const phone = receipt.walkInPhone ?? '';
  if (typeof phone !== 'string' || (phone !== '' && (customerId || !/^\d{10}$/.test(phone)))) {
    reject('Enter a 10-digit walk-in mobile number or leave it empty.');
  }
  if (!Array.isArray(receipt.items) || !receipt.items.length || receipt.items.length > 100) reject('Check fish lines.');
  const { rows: fish } = await client.query(
    'SELECT id, name, unit_price FROM fish WHERE id = ANY($1::uuid[]) ORDER BY id FOR SHARE',
    [receipt.items.map(item => item?.fishId)]);
  const errors = receiptErrors(receipt, fish);
  if (Object.keys(errors).length) reject(Object.values(errors)[0]);
  const billNumber = receipt.billNumber.toUpperCase();
  if (await isBillNumberAlreadyProcessed(billNumber, null, client)) reject('Bill already processed.', 409);

  const items = receipt.items.map(line => {
    const product = fish.find(f => f.id === line.fishId);
    return { fishId: product.id, fishName: product.name, quantity: Number(line.quantityKg),
      quantityKg: Number(line.quantityKg), unitPrice: Number(product.unit_price), subtotal: Number(line.subtotal) };
  });
  const gross = Number(receipt.total);
  const coverage = customerId ? await calculateSubscriptionCoverage({ client, customerId, cartItems: items, lockForSale }) :
    { hasActiveSubscription: false, extraPayableAmount: gross, subCreditUsed: 0, coveredQuantityKg: 0 };
  // Retain existing linked POS fee calculation. Walk-ins only record the printed cash amount.
  const fees = customerId ? calculatePaymentFees(coverage.extraPayableAmount) :
    { gatewayFee: 0, feeGst: 0, finalPayable: gross };
  const quote = { total: gross, credit: coverage.subCreditUsed, fees: fees.gatewayFee + fees.feeGst,
    due: fees.finalPayable };
  const metadata = { date: receipt.date, time: receipt.time, totalKg: Number(receipt.totalKg),
    fees: quote.fees, ...(phone ? { walkInPhone: phone } : {}), walkInName: customerId ? null : receipt.name.trim() || null };
  return { billNumber, items, coverage, fees, quote, metadata };
}

module.exports = { reviewReceipt, reject };
