const test = require('node:test');
const assert = require('node:assert/strict');
const { storeDayStart, shiftDateKey, recentStoreDays, buildSalesTrend } = require('../../lib/dashboard-dates');

test('store days roll over at midnight IST, independently of host timezone', () => {
  assert.equal(recentStoreDays(new Date('2026-12-16T18:29:59Z')).at(-1), '2026-12-16');
  const days = recentStoreDays(new Date('2026-12-16T18:30:00Z'));
  assert.equal(days[0], '2026-12-11');
  assert.equal(days.at(-1), '2026-12-17');
  assert.equal(storeDayStart(days.at(-1)), '2026-12-16T18:30:00.000Z');
  assert.equal(shiftDateKey('2026-12-31', 1), '2027-01-01');
  assert.equal(storeDayStart('2026-02-31'), null);
  assert.equal(storeDayStart('2026-12-16T00:00:00Z'), null);
});

test('sales series keeps days without payments and converts PostgreSQL numeric values', () => {
  assert.deepEqual(buildSalesTrend(['2026-12-16', '2026-12-17'], [
    { day: '2026-12-17', online: '24.50', counter: '10.10', unlinked: '7', count: '3' },
  ]), [
    { day: '2026-12-16', online: 0, counter: 0, unlinked: 0, count: 0 },
    { day: '2026-12-17', online: 24.50, counter: 10.10, unlinked: 7, count: 3 },
  ]);
});
