// Use integer grams and paise. Never infer the weight basis from an image.
function units(value, digits) {
  const text = String(value);
  if (!(digits === 3 ? /^\d{1,6}(?:\.\d{1,3})?$/ : /^\d{1,7}(?:\.\d{1,2})?$/).test(text)) return null;
  return Math.round(Number(text) * 10 ** digits) || null;
}

function linePaise(grams, paisePerKg) {
  if (!grams || !paisePerKg || !Number.isSafeInteger(grams * paisePerKg)) return null;
  return Math.round(grams * paisePerKg / 1000) || null;
}

// Manual entry uses the same integer arithmetic as server-side validation.
function calculateManualReceipt(receipt, fish) {
  let totalGrams = 0;
  let totalPaise = 0;
  const items = receipt.items.map(line => {
    const product = fish.find(item => item.id === line.fishId);
    const grams = units(line.quantityKg, 3);
    const price = units(product?.unit_price, 2);
    const subtotal = linePaise(grams, price);
    if (subtotal !== null) { totalGrams += grams; totalPaise += subtotal; }
    return { ...line, unitPrice: price === null ? '' : (price / 100).toFixed(2),
      subtotal: subtotal === null ? '' : (subtotal / 100).toFixed(2) };
  });
  return { ...receipt, items, totalKg: totalGrams ? String(totalGrams / 1000) : '',
    total: totalPaise ? (totalPaise / 100).toFixed(2) : '' };
}

function receiptErrors(receipt, fish) {
  const errors = {};
  if (typeof receipt.billNumber !== 'string' || !/^[a-z0-9][a-z0-9_/-]{0,63}$/i.test(receipt.billNumber)) {
    errors.billNumber = 'Check the printed bill ID.';
  }
  const date = new Date(receipt.date + 'T00:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== receipt.date) errors.date = 'Check the date.';
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(receipt.time)) errors.time = 'Check the time.';
  if (!Array.isArray(receipt.items) || !receipt.items.length || receipt.items.length > 100) {
    errors.items = 'Enter 1 to 100 fish lines.';
    return errors;
  }
  let grams = 0;
  let amount = 0;
  receipt.items.forEach((line, i) => {
    const match = fish.find(f => f.id === line?.fishId);
    const weight = units(line?.quantityKg, 3);
    const price = units(line?.unitPrice, 2);
    const subtotal = units(line?.subtotal, 2);
    if (!match) errors[i + 'fishId'] = 'Select a catalogue fish.';
    if (!weight) errors[i + 'quantityKg'] = 'Enter positive kg with up to three decimals.';
    if (!price || price !== units(match?.unit_price, 2)) errors[i + 'unitPrice'] = 'Check the price against the catalogue.';
    if (!subtotal || subtotal !== linePaise(weight, price)) {
      errors[i + 'subtotal'] = 'Check kg × price against the line total.';
    }
    grams += weight;
    amount += subtotal;
  });
  if (grams !== units(receipt.totalKg, 3)) errors.totalKg = 'Total kg must match the lines.';
  if (amount !== units(receipt.total, 2)) errors.total = 'Bill total must match the lines.';
  return errors;
}

module.exports = { calculateManualReceipt, receiptErrors };
