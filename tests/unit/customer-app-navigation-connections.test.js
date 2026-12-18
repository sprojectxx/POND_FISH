const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  pushNavigationEntry,
  popNavigationEntry,
} = require('../../customer-app/src/utils/navigation-stack');

const ROOT = path.resolve(__dirname, '../..');

test('Phase 1: navigation-stack eliminates circular PROFILE <-> SUBSCRIPTION loop', () => {
  let stack = [{ screen: 'HOME', params: {} }];
  stack = pushNavigationEntry(stack, 'PROFILE', {});
  stack = pushNavigationEntry(stack, 'SUBSCRIPTION', {});
  assert.deepEqual(
    stack.map((e) => e.screen),
    ['HOME', 'PROFILE', 'SUBSCRIPTION']
  );

  // Opening PROFILE from SUBSCRIPTION unwinds back to PROFILE instead of pushing a duplicate loop
  stack = pushNavigationEntry(stack, 'PROFILE', {});
  assert.deepEqual(
    stack.map((e) => e.screen),
    ['HOME', 'PROFILE']
  );

  const popped = popNavigationEntry(stack, 'HOME');
  assert.deepEqual(
    popped.nextStack.map((e) => e.screen),
    ['HOME']
  );
});

test('Phase 1: navigation-stack preserves multi-hop caller context and isolates params', () => {
  let stack = [{ screen: 'HOME', params: { customer: { id: 'c1', name: 'Old' }, token: 'tok' } }];

  // Home -> BillReview
  stack = pushNavigationEntry(stack, 'SCAN_BILL', {});
  stack = pushNavigationEntry(stack, 'BILL_REVIEW', {
    scanId: 'scan_99',
    capturedImageUri: 'file:///receipt.jpg',
  });

  // BillReview -> Subscription does not leak scanId into Subscription
  stack = pushNavigationEntry(stack, 'SUBSCRIPTION', { planHint: 'type2' });
  const subTop = stack[stack.length - 1];
  assert.equal(subTop.screen, 'SUBSCRIPTION');
  assert.equal(subTop.params.scanId, undefined);
  assert.equal(subTop.params.customer, undefined);

  // Back from Subscription restores BillReview with exact preserved scanId & capturedImageUri
  const backToReview = popNavigationEntry(stack, 'HOME');
  const reviewTop = backToReview.nextStack[backToReview.nextStack.length - 1];
  assert.equal(reviewTop.screen, 'BILL_REVIEW');
  assert.equal(reviewTop.params.scanId, 'scan_99');
  assert.equal(reviewTop.params.capturedImageUri, 'file:///receipt.jpg');
});

test('Phase 1: Notifications -> LiveTracking pops cleanly back to Notifications and matches UI/HW Back', () => {
  let stack = [{ screen: 'HOME', params: {} }];
  stack = pushNavigationEntry(stack, 'NOTIFICATIONS', {});
  stack = pushNavigationEntry(stack, 'LIVE_TRACKING', { returnTo: 'NOTIFICATIONS' });

  const popped = popNavigationEntry(stack, 'HOME');
  assert.equal(popped.nextStack[popped.nextStack.length - 1].screen, 'NOTIFICATIONS');

  // Direct notification launch without returnTo falls back consistently to HOME
  const directStack = [{ screen: 'NOTIFICATIONS', params: { notificationId: 'n-1' } }];
  const directPopped = popNavigationEntry(directStack, 'HOME');
  assert.equal(directPopped.nextStack[directPopped.nextStack.length - 1].screen, 'HOME');
});

test('Phase 1: screens wire onGoBack and no longer hardcode Notifications->PROFILE or LiveTracking->HOME on back', () => {
  const notifSrc = fs.readFileSync(path.join(ROOT, 'customer-app/src/screens/NotificationsScreen.jsx'), 'utf8');
  const liveSrc = fs.readFileSync(path.join(ROOT, 'customer-app/src/screens/LiveTrackingScreen.jsx'), 'utf8');
  const billRevSrc = fs.readFileSync(path.join(ROOT, 'customer-app/src/screens/BillReviewScreen.jsx'), 'utf8');
  const homeSrc = fs.readFileSync(path.join(ROOT, 'customer-app/src/screens/HomeScreen.jsx'), 'utf8');

  assert.match(notifSrc, /onGoBack\('HOME'\)/);
  assert.doesNotMatch(notifSrc, /\?\s*routeParams\.returnTo\s*:\s*'PROFILE'/);
  assert.match(liveSrc, /onPress=\{goBack\}/);
  assert.match(billRevSrc, /'SUBSCRIPTION',\s*\{\s*returnTo:\s*'BILL_REVIEW'\s*\}/);
  assert.match(homeSrc, /effectiveCustomer/);
});
