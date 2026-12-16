// Calendar boundaries for PondFish reporting. Kolkata has a fixed UTC+05:30 offset.
const STORE_TIME_ZONE = 'Asia/Kolkata';
const storeCalendar = new Intl.DateTimeFormat('en-GB', {
  timeZone: STORE_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
});

function storeDateKey(date) {
  const parts = Object.fromEntries(storeCalendar.formatToParts(date).map(({ type, value }) => [type, value]));
  return [parts.year, parts.month, parts.day].join('-');
}

function shiftDateKey(key, days) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key ?? '')) return null;
  const date = new Date(key + 'T00:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== key) return null;
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function storeDayStart(key) {
  if (!shiftDateKey(key, 0)) return null;
  return new Date(key + 'T00:00:00+05:30').toISOString();
}

function recentStoreDays(now = new Date()) {
  const today = storeDateKey(now);
  return Array.from({ length: 7 }, (_, i) => shiftDateKey(today, i - 6));
}

function buildSalesTrend(days, rows) {
  const byDate = new Map(rows.map((row) => [row.day, row]));
  return days.map((day) => {
    const row = byDate.get(day);
    return {
      day, online: Number(row?.online ?? 0), counter: Number(row?.counter ?? 0),
      unlinked: Number(row?.unlinked ?? 0), count: Number(row?.count ?? 0),
    };
  });
}

module.exports = { storeDayStart, shiftDateKey, recentStoreDays, buildSalesTrend };
