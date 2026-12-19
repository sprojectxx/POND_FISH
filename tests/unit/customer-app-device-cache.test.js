const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  CACHE_TTLS,
  buildSnapshotKey,
  readCachedSnapshot,
  writeCachedSnapshot,
  invalidateCachedSnapshot,
  clearCustomerDeviceCache,
  setLastSessionSummary,
  getLastSessionSummary,
  clearLastSessionSummary,
} = require('../../customer-app/src/services/device-cache');

const ROOT = path.resolve(__dirname, '../..');

test('Phase 2: device-cache stores per-customer snapshots, honors TTLs, and clears cleanly on logout', async () => {
  await clearCustomerDeviceCache();

  const custA = 'cust_cache_a';
  const custB = 'cust_cache_b';

  assert.equal(buildSnapshotKey(custA, 'fish_catalogue'), '@pondfish:cache:v1:cust_cache_a:fish_catalogue');

  const okA = await writeCachedSnapshot(custA, 'fish_catalogue', [{ id: 'f1', name: 'Rohu' }]);
  const okB = await writeCachedSnapshot(custB, 'fish_catalogue', [{ id: 'f2', name: 'Katla' }]);
  assert.equal(okA, true);
  assert.equal(okB, true);

  const readA = await readCachedSnapshot(custA, 'fish_catalogue', CACHE_TTLS.fish_catalogue);
  const readB = await readCachedSnapshot(custB, 'fish_catalogue', CACHE_TTLS.fish_catalogue);
  assert.deepEqual(readA.data, [{ id: 'f1', name: 'Rohu' }]);
  assert.deepEqual(readB.data, [{ id: 'f2', name: 'Katla' }]);
  assert.equal(readA.isFresh, true);

  // Scoped invalidation for custA does not erase custB
  await invalidateCachedSnapshot(custA, 'fish_catalogue');
  assert.equal(await readCachedSnapshot(custA, 'fish_catalogue'), null);
  assert.deepEqual((await readCachedSnapshot(custB, 'fish_catalogue')).data, [{ id: 'f2', name: 'Katla' }]);

  // Session summary persistence & global logout wipe
  await setLastSessionSummary({
    id: custB,
    name: 'PondFish Customer',
    mobileNumber: '9876543210',
    age: 30,
    area: 'Indiranagar',
    isProfileComplete: true,
  });
  const summary = await getLastSessionSummary();
  assert.equal(summary.id, custB);
  assert.equal(summary.isProfileComplete, true);

  await clearCustomerDeviceCache();
  assert.equal(await readCachedSnapshot(custB, 'fish_catalogue'), null);
  assert.equal(await getLastSessionSummary(), null);

  await clearLastSessionSummary();
});

test('Phase 2: screens hydrate cached snapshots and preserve ProfileScreen hook slots', () => {
  const homeSrc = fs.readFileSync(path.join(ROOT, 'customer-app/src/screens/HomeScreen.jsx'), 'utf8');
  const profileSrc = fs.readFileSync(path.join(ROOT, 'customer-app/src/screens/ProfileScreen.jsx'), 'utf8');
  const bookingsSrc = fs.readFileSync(path.join(ROOT, 'customer-app/src/screens/BookingHistoryScreen.jsx'), 'utf8');
  const subSrc = fs.readFileSync(path.join(ROOT, 'customer-app/src/screens/SubscriptionScreen.jsx'), 'utf8');
  const notifSrc = fs.readFileSync(path.join(ROOT, 'customer-app/src/screens/NotificationsScreen.jsx'), 'utf8');
  const appSrc = fs.readFileSync(path.join(ROOT, 'customer-app/App.jsx'), 'utf8');

  assert.match(homeSrc, /readCachedSnapshot/);
  assert.match(homeSrc, /writeCachedSnapshot/);
  assert.match(profileSrc, /readCachedSnapshot/);
  assert.match(bookingsSrc, /readCachedSnapshot/);
  assert.match(subSrc, /readCachedSnapshot/);
  assert.match(notifSrc, /readCachedSnapshot/);
  assert.match(appSrc, /clearCustomerDeviceCache/);
  assert.match(appSrc, /PERSISTENT_TAB_SCREENS/);
});
