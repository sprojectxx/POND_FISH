'use strict';

// Public quote metadata only. The pricing engine is the sole authority on eligible
// fish, the add-on discount and fees. Never use this projection in a booking key.
const nonnegative = n => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const paise = amount => Math.round((amount + Number.EPSILON) * 100);

function buildSpendProgress(controls, pricing) {
  const t = controls?.threshold;
  if (t?.enabled !== true || !nonnegative(t.minimum) || t.minimum <= 0 ||
      !nonnegative(controls.recommendationPct) || controls.recommendationPct > 100 || !pricing ||
      ![pricing.eligibleSpend, pricing.thresholdDiscount, pricing.recommendationDiscount,
        pricing.cuttingFee, pricing.labourFee].every(nonnegative)) return null;

  const cutting = t.freeCutting === true && controls.cutting?.enabled === true && controls.cutting.amount > 0;
  const labour = t.freeLabour === true && controls.labour?.enabled === true && controls.labour.amount > 0;
  const offerPct = controls.eligibleFishIds?.length ? controls.recommendationPct : 0;
  if (!offerPct && !cutting && !labour) return null; // No customer benefit to advertise.

  const remainingPaise = Math.max(0, paise(t.minimum) - paise(pricing.eligibleSpend));
  if (pricing.thresholdQualified !== (remainingPaise === 0) ||
      pricing.thresholdDiscount !== 0 || (pricing.recommendationDiscount > 0 && !pricing.thresholdQualified)) return null;

  return {
    minimum: t.minimum, eligibleSpend: pricing.eligibleSpend, remaining: remainingPaise / 100,
    discountPct: offerPct, freeCutting: cutting, freeLabour: labour,
    qualified: pricing.thresholdQualified,
    spendDiscount: pricing.thresholdDiscount, addOnDiscount: pricing.recommendationDiscount,
    cuttingWaived: cutting && pricing.thresholdQualified && pricing.cuttingFee === 0,
    labourWaived: labour && pricing.thresholdQualified && pricing.labourFee === 0,
  };
}

module.exports = { buildSpendProgress };
