function canBookFish(fish) {
  return Boolean(fish.online_bookable && fish.physical_available && Number(fish.available_quantity) > 0);
}

function getStockSummary(fishList, lowStockKg) {
  return fishList.reduce((summary, fish) => {
    const available = Number(fish.available_quantity ?? 0);
    if (canBookFish(fish)) summary.online += 1;
    if (fish.physical_available && available > 0) summary.counterKg += available;
    if (available < lowStockKg) summary.lowStock += 1;
    return summary;
  }, { online: 0, counterKg: 0, lowStock: 0 });
}

function previewDiscountPrice(unitPrice, type, discountValue) {
  const price = Number(unitPrice);
  const discount = Number(discountValue);
  if (unitPrice == null || !Number.isFinite(price) || price < 0 || !Number.isFinite(discount) || discount < 1) return null;
  if (type === "PERCENTAGE" && discount <= 100) return Math.max(0, price - price * discount / 100);
  if (type === "FLAT" && discount <= 10000) return Math.max(0, price - discount);
  return null;
}

module.exports = { canBookFish, getStockSummary, previewDiscountPrice };
