const { CART_FISH_MAX_KG } = require('./cart-limit');

// Only whole requested lines are added. Never drop existing entries or silently substitute a lower weight.
function mergeReorder(current, choices) {
  if (!Array.isArray(current) || current.some(item => !item || !item.fishId ||
    !Number.isFinite(Number(item.weightKg)) || Number(item.weightKg) <= 0) ||
    new Set(current.map(item => item.fishId)).size !== current.length)
    throw new Error('Your saved cart could not be read. Nothing was changed.');
  if (!Array.isArray(choices)) throw new Error('Could not check current fish availability.');
  const items = current.map(item => ({ ...item }));
  const added = [], skipped = [];
  for (const choice of choices) {
    const { fishId, name, requestedKg, availableKg, unitPrice, basePrice, imageUrl, categoryName } = choice;
    const existing = items.find(item => item.fishId === fishId);
    const weightKg = Math.round((Number(existing?.weightKg || 0) + requestedKg) * 100) / 100;
    const skip = reason => skipped.push({ name, reason });
    if (!fishId || !choice.bookable || !Number.isFinite(unitPrice) || unitPrice < 0 ||
      !Number.isFinite(requestedKg) || requestedKg <= 0 || !Number.isFinite(availableKg) || availableKg <= 0) {
      skip('unavailable for pickup'); continue;
    }
    if (weightKg > CART_FISH_MAX_KG) { skip('would exceed the ' + CART_FISH_MAX_KG + ' kg limit in your cart'); continue; }
    if (weightKg > availableKg) { skip('not enough stock for the combined weight in your cart'); continue; }
    const item = { fishId, name, unitPrice, basePrice, categoryName, imageUrl, weightKg };
    if (existing) Object.assign(existing, item);
    else items.push(item);
    added.push({ name, quantity: requestedKg });
  }
  return { items, added, skipped };
}

module.exports = { mergeReorder };
