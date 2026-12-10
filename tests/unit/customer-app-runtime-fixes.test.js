const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');

test('razorpay-helper builds prefill and test-mode preferences cleanly', async () => {
  const helper = await import('../../customer-app/src/utils/razorpay-helper.js');

  assert.equal(helper.isRazorpayTestKey('rzp_test_123456'), true);
  assert.equal(helper.isRazorpayTestKey('rzp_live_123456'), false);
  assert.equal(helper.normalizeRazorpayContact('9876543210'), '+919876543210');
  assert.equal(helper.normalizeRazorpayContact('919876543210'), '+919876543210');

  const opts = helper.buildRazorpayCheckoutOptions({
    orderData: { keyId: 'rzp_test_abc', orderId: 'order_123', amount: 71652, currency: 'INR' },
    description: 'PondFish Store Pickup Reservation',
    name: 'PondFish',
    customerProfile: { name: 'Test Device 1', mobileNumber: '9876543210' },
    notes: { flow: 'BOOKING_CHECKOUT' },
  });

  assert.equal(opts.key, 'rzp_test_abc');
  assert.equal(opts.order_id, 'order_123');
  assert.equal(opts.amount, 71652);
  assert.deepEqual(opts.prefill, { contact: '+919876543210', name: 'Test Device 1' });
  assert.deepEqual(opts.notes, { flow: 'BOOKING_CHECKOUT', payment_mode: 'test' });
  assert.deepEqual(opts.retry, { enabled: true, max_count: 3 });

  const errMsg = helper.getRazorpayErrorMessage(
    { description: 'Payment failed' },
    { isTestMode: true }
  );
  assert.match(errMsg, /success@razorpay/);
  assert.equal(helper.isRazorpayCancelledError({ code: 0 }), true);
});

test('backend notification and subscription engines populate creditBalance safely', () => {
  const subSrc = fs.readFileSync(path.join(ROOT, 'lib/engines/customer-subscription.js'), 'utf8');
  const notifSrc = fs.readFileSync(path.join(ROOT, 'lib/engines/notifications.js'), 'utf8');

  assert.match(subSrc, /creditBalance:\s*parseFloat\(/);
  assert.match(notifSrc, /payload\.creditBalance\s*\?\?\s*payload\.resultingBalance\s*\?\?\s*payload\.creditAmount/);
  assert.doesNotMatch(notifSrc, /with ₹\$\{payload\.creditBalance\}/);
});

test('customer-app screens avoid double-counted savings, ₹undefined notifications, and hardcoded / mo labels', () => {
  const checkoutSrc = fs.readFileSync(path.join(ROOT, 'customer-app/src/screens/CheckoutScreen.jsx'), 'utf8');
  const notifScreenSrc = fs.readFileSync(path.join(ROOT, 'customer-app/src/screens/NotificationsScreen.jsx'), 'utf8');
  const subScreenSrc = fs.readFileSync(path.join(ROOT, 'customer-app/src/screens/SubscriptionScreen.jsx'), 'utf8');
  const homeScreenSrc = fs.readFileSync(path.join(ROOT, 'customer-app/src/screens/HomeScreen.jsx'), 'utf8');

  assert.doesNotMatch(checkoutSrc, /const totalSavings = quotaSavings \+ subCreditUsed;/);
  assert.match(checkoutSrc, /const totalSavings = subCreditUsed > 0 \? subCreditUsed : quotaSavings;/);

  assert.match(notifScreenSrc, /formatNotificationMessage\(item\.message\)/);
  assert.match(notifScreenSrc, /with updated credit balance/);

  assert.match(subScreenSrc, /formatBillingPeriodSuffix\(plan1\.validityDays\)/);
  assert.match(subScreenSrc, /formatBillingPeriodSuffix\(plan2\.validityDays\)/);
  assert.doesNotMatch(subScreenSrc, /Next auto-renew:/);

  assert.match(homeScreenSrc, /weeklyUsedKg \?\? subData\.subscription\.weeklyClaimedKg \?\? 0/);
  assert.doesNotMatch(homeScreenSrc, /Resets in \{subData\.subscription\.daysRemaining/);
});
