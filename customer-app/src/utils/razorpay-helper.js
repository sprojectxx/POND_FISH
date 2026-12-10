/**
 * Shared Razorpay Checkout Configuration & Test-Mode Preference Helper
 * Unifies checkout options, customer prefill, and test-account error guidance
 * across Booking Checkout, Subscription Purchase, and Physical Bill Review.
 */

const RAZORPAY_BRAND_IMAGE = 'https://pondfish.in/favicon.ico';
const PREFILL_TIMEOUT_MS = 1200;

export function isRazorpayTestKey(keyId) {
  return typeof keyId === 'string' && keyId.trim().startsWith('rzp_test_');
}

export function normalizeRazorpayContact(mobileNumber) {
  if (!mobileNumber || typeof mobileNumber !== 'string') return '';
  const digits = mobileNumber.replace(/\D/g, '');
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
  if (mobileNumber.trim().startsWith('+')) return mobileNumber.trim();
  return digits.length >= 10 ? digits : '';
}

export function buildRazorpayPrefill(profile = null) {
  if (!profile || typeof profile !== 'object') return undefined;
  const prefill = {};
  const contact = normalizeRazorpayContact(
    profile.mobileNumber || profile.mobile_number || profile.phone || ''
  );
  const name = typeof profile.name === 'string' ? profile.name.trim() : '';
  const email = typeof profile.email === 'string' ? profile.email.trim() : '';

  if (contact) prefill.contact = contact;
  if (name) prefill.name = name;
  if (email) prefill.email = email;

  return Object.keys(prefill).length > 0 ? prefill : undefined;
}

export async function resolveCustomerPrefill(apiClient, fallbackProfile = null) {
  if (fallbackProfile) {
    const direct = buildRazorpayPrefill(fallbackProfile);
    if (direct) return fallbackProfile;
  }
  if (!apiClient || typeof apiClient.getProfile !== 'function') {
    return null;
  }
  let timeoutId = null;
  try {
    const res = await Promise.race([
      apiClient.getProfile().catch(() => null),
      new Promise((resolve) => {
        timeoutId = setTimeout(() => resolve(null), PREFILL_TIMEOUT_MS);
      }),
    ]);
    return res?.data || null;
  } catch {
    return null;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

export function buildRazorpayCheckoutOptions({
  orderData = {},
  description = 'PondFish Order',
  name = 'PondFish',
  amountPaise,
  currency,
  themeColor = '#007A78',
  customerProfile = null,
  notes = {},
} = {}) {
  const keyId = orderData?.keyId || '';
  const testMode = isRazorpayTestKey(keyId);
  const prefill = buildRazorpayPrefill(customerProfile);

  const options = {
    description,
    image: RAZORPAY_BRAND_IMAGE,
    currency: currency || orderData?.currency || 'INR',
    key: keyId,
    amount: amountPaise ?? orderData?.amountPaise ?? orderData?.amount,
    name,
    order_id: orderData?.orderId,
    theme: { color: themeColor },
    retry: { enabled: true, max_count: 3 },
  };

  if (prefill) {
    options.prefill = prefill;
  }

  const mergedNotes = {
    ...notes,
    ...(testMode ? { payment_mode: 'test' } : {}),
  };
  if (Object.keys(mergedNotes).length > 0) {
    options.notes = mergedNotes;
  }

  return options;
}

export function isRazorpayCancelledError(payErr) {
  if (!payErr) return false;
  if (payErr.code === 0) return true;
  const desc = typeof payErr.description === 'string' ? payErr.description.toLowerCase() : '';
  return desc.includes('cancelled') || desc.includes('canceled');
}

export function getRazorpayErrorMessage(
  payErr,
  { isTestMode = false, fallback = 'Payment processing failed. Please try again.' } = {}
) {
  const base = payErr?.description || payErr?.message || fallback;
  if (!isTestMode) return base;
  return `${base}\n\nRazorpay Test Mode: Use Card, Netbanking, or UPI ID success@razorpay under More Options (live UPI apps like PhonePe cannot pay test orders).`;
}
