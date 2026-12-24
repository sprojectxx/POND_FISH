/**
 * Engine 15: Admin Aggregated Operations Dashboard Engine
 * Traceability: PondFish Core Business Engines Specification v1 (Section 15)
 * & Page-by-Page UI Specification Admin Portal (AP-02)
 */

const pool = require('../db/pool');
const { PICKUPS_DUE_SQL, UPCOMING_PICKUPS_SQL, LOW_STOCK_KG } = require('../admin-operations');
const { getOperationalExceptionCounts } = require('./exceptions');
const { storeDayStart, shiftDateKey, recentStoreDays, buildSalesTrend } = require('../dashboard-dates');

function parseDateRange(period, from, to) {
  const now = new Date();
  let startDate;
  let endDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

  switch (period) {
    case 'yesterday': {
      const y = new Date(now);
      y.setDate(now.getDate() - 1);
      startDate = new Date(y.getFullYear(), y.getMonth(), y.getDate(), 0, 0, 0, 0);
      endDate = new Date(y.getFullYear(), y.getMonth(), y.getDate(), 23, 59, 59, 999);
      break;
    }
    case 'this_week': {
      const w = new Date(now);
      w.setDate(now.getDate() - 7);
      startDate = new Date(w.getFullYear(), w.getMonth(), w.getDate(), 0, 0, 0, 0);
      break;
    }
    case 'this_month': {
      startDate = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
      break;
    }
    case 'all_time': {
      startDate = new Date(0);
      break;
    }
    case 'custom': {
      if (from) {
        const parsedFrom = new Date(from);
        if (!isNaN(parsedFrom.getTime())) {
          startDate = new Date(parsedFrom.getFullYear(), parsedFrom.getMonth(), parsedFrom.getDate(), 0, 0, 0, 0);
        }
      }
      if (to) {
        const parsedTo = new Date(to);
        if (!isNaN(parsedTo.getTime())) {
          endDate = new Date(parsedTo.getFullYear(), parsedTo.getMonth(), parsedTo.getDate(), 23, 59, 59, 999);
        }
      }
      if (!startDate) {
        startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
      }
      break;
    }
    case 'today':
    default: {
      startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
      period = 'today';
      break;
    }
  }

  return {
    period,
    startDate,
    endDate,
  };
}

// One round trip for the eight required core queries. Positionally pair
// the two short row lists and keep scalar metrics on the first row only.
// Keeping each value as a typed PostgreSQL column preserves pg's existing
// numeric strings, Date objects and nullable fields across schema variants.
const CORE_DASHBOARD_SQL = `
  WITH
  inventory_summary AS (
    SELECT
      (SELECT COUNT(*)::int FROM fish) AS total_fish,
      (SELECT COUNT(*)::int FROM fish WHERE physical_available = true) AS available_fish,
      (SELECT COUNT(*)::int FROM fish WHERE physical_available = false) AS unavailable_fish,
      (SELECT COUNT(*)::int FROM fish f LEFT JOIN inventory i ON i.fish_id = f.id
        WHERE COALESCE(i.available_quantity, 0) < $1) AS low_stock,
      (SELECT COUNT(*)::int FROM fish WHERE freshness_state = 'GREY') AS aging_fish,
      (SELECT COUNT(*)::int FROM fish WHERE freshness_state = 'RED') AS expired_fish,
      (SELECT COALESCE(SUM(physical_quantity), 0) FROM inventory) AS total_physical_kg,
      (SELECT COALESCE(SUM(available_quantity), 0) FROM inventory) AS total_available_kg,
      (SELECT COALESCE(SUM(reserved_quantity), 0) FROM inventory) AS total_reserved_kg,
      (SELECT COALESCE(json_agg(s ORDER BY s.available, s.name, s.id), '[]'::json)
       FROM (
         SELECT f.id, f.name, GREATEST(COALESCE(i.available_quantity, 0), 0) AS available,
           GREATEST(COALESCE(i.reserved_quantity, 0), 0) AS reserved
         FROM fish f LEFT JOIN inventory i ON i.fish_id = f.id
         WHERE COALESCE(i.available_quantity, 0) < $1
         ORDER BY available, f.name, f.id
         LIMIT 5
       ) s) AS stock_watch
  ),
  booking_summary AS (
    SELECT
      COUNT(*)::int AS period_bookings,
      COUNT(*) FILTER (WHERE status = 'PENDING_COLLECTION' OR status = 'CONFIRMED')::int AS pending_collection,
      COUNT(*) FILTER (WHERE status = 'COMPLETED')::int AS completed,
      COUNT(*) FILTER (WHERE status = 'CANCELLED')::int AS cancelled,
      COUNT(*) FILTER (WHERE status = 'EXPIRED')::int AS expired,
      (SELECT COUNT(*)::int
         FROM bookings b JOIN customers c ON c.id = b.customer_id
        WHERE ${PICKUPS_DUE_SQL}) AS pickups_due_today,
      (SELECT COALESCE(json_agg(p ORDER BY p.expires_at, p.id), '[]'::json)
         FROM (
           SELECT b.id, b.booking_code, b.expires_at AT TIME ZONE 'UTC' AS expires_at, b.status
           FROM bookings b JOIN customers c ON c.id = b.customer_id
           WHERE ${UPCOMING_PICKUPS_SQL}
           ORDER BY b.expires_at, b.id
           LIMIT 3
         ) p) AS upcoming_pickups
    FROM bookings
    WHERE created_at >= $2 AND created_at <= $3
  ),
  transaction_summary AS (
    SELECT
      COUNT(*)::int AS total_transactions,
      COUNT(*) FILTER (WHERE status = 'COMPLETED')::int AS successful,
      COUNT(*) FILTER (WHERE status != 'COMPLETED')::int AS failed,
      COALESCE(SUM(CASE WHEN status = 'COMPLETED' THEN total_bill_amount ELSE 0 END), 0) AS total_bill_value,
      COALESCE(SUM(CASE WHEN status = 'COMPLETED' THEN sub_credit_used ELSE 0 END), 0) AS sub_credit_used,
      COALESCE(SUM(CASE WHEN status = 'COMPLETED' THEN final_paid_amount ELSE 0 END), 0) AS final_paid_amount
    FROM transactions
    WHERE created_at >= $4 AND created_at <= $5
  ),
  payment_methods AS (
    SELECT
      payment_method,
      COUNT(*)::int AS count,
      COALESCE(SUM(final_paid_amount), 0) AS total_amount
    FROM transactions
    WHERE status = 'COMPLETED' AND created_at >= $6 AND created_at <= $7
    GROUP BY payment_method
  ),
  subscription_summary AS (
    SELECT
      (SELECT COUNT(*)::int FROM customer_subscriptions WHERE status = 'ACTIVE' AND expires_at > NOW()) AS active_subscriptions,
      (SELECT COUNT(*)::int FROM customer_subscriptions WHERE status = 'ACTIVE' AND expires_at BETWEEN NOW() AND NOW() + INTERVAL '7 days') AS expiring_soon,
      (SELECT COALESCE(SUM(credit_balance), 0) FROM customer_subscriptions WHERE status = 'ACTIVE') AS outstanding_credit,
      (SELECT COALESCE(SUM(p.price), 0) FROM customer_subscriptions cs JOIN subscription_plans p ON cs.plan_id = p.id WHERE cs.created_at >= $8 AND cs.created_at <= $9) AS subscription_sales
  ),
  latest_truck AS (
    SELECT
      j.id AS journey_id,
      j.truck_number,
      j.driver_name,
      j.status,
      j.published_to_customer,
      j.origin,
      j.destination,
      j.fish_manifest,
      j.started_at,
      j.ended_at,
      p.latitude,
      p.longitude,
      p.speed,
      p.heading,
      p.recorded_at AS last_ping_at
    FROM gps_journeys j
    LEFT JOIN LATERAL (
      SELECT latitude, longitude, speed, heading, recorded_at
      FROM gps_positions
      WHERE journey_id = j.id
      ORDER BY recorded_at DESC
      LIMIT 1
    ) p ON true
    ORDER BY (j.status = 'LIVE') DESC NULLS LAST, j.created_at DESC
    LIMIT 1
  ),
  freshness_rows AS (
    SELECT ROW_NUMBER() OVER (ORDER BY CASE freshness_state WHEN 'RED' THEN 1 WHEN 'YELLOW' THEN 2 WHEN 'GREY' THEN 3 ELSE 4 END, updated_at DESC) AS position,
      id,
      name,
      unit_price,
      freshness_state,
      updated_at
    FROM fish
    WHERE freshness_state IN ('RED', 'YELLOW', 'GREY')
    ORDER BY position
    LIMIT 10
  ),
  worker_summary AS (
    SELECT
      (SELECT COUNT(*)::int FROM workers WHERE active = true) AS active_workers,
      (SELECT COUNT(*)::int FROM transactions WHERE created_at >= $10 AND created_at <= $11) AS orders_handled_today,
      (SELECT COUNT(*)::int FROM bookings WHERE status = 'COMPLETED' AND updated_at >= $10 AND updated_at <= $11) AS completed_bookings_today
  ),
  payment_rows AS (
    SELECT ROW_NUMBER() OVER () AS position, * FROM payment_methods
  ),
  positions AS (
    SELECT 1::bigint AS position
    UNION SELECT position FROM payment_rows
    UNION SELECT position FROM freshness_rows
  )
  SELECT pos.position, i.*, b.*, t.*, s.*, w.*, truck.*,
    pay.position IS NOT NULL AS has_payment_method,
    pay.payment_method, pay.count AS method_count, pay.total_amount AS method_total_amount,
    f.position IS NOT NULL AS has_freshness,
    f.id AS freshness_id, f.name AS freshness_name, f.unit_price AS freshness_unit_price,
    f.freshness_state, f.updated_at AS freshness_updated_at
  FROM positions pos
  LEFT JOIN inventory_summary i ON pos.position = 1
  LEFT JOIN booking_summary b ON pos.position = 1
  LEFT JOIN transaction_summary t ON pos.position = 1
  LEFT JOIN subscription_summary s ON pos.position = 1
  LEFT JOIN worker_summary w ON pos.position = 1
  LEFT JOIN latest_truck truck ON pos.position = 1
  LEFT JOIN payment_rows pay ON pos.position = pay.position
  LEFT JOIN freshness_rows f ON pos.position = f.position
  ORDER BY pos.position
`;

async function getDashboardMetrics({ period = 'today', from = null, to = null } = {}) {
  const { period: resolvedPeriod, startDate, endDate } = parseDateRange(period, from, to);

  const corePromise = pool.query(CORE_DASHBOARD_SQL, [
    LOW_STOCK_KG,
    startDate, endDate, // bookings
    startDate, endDate, // transactions
    startDate, endDate, // payment methods
    startDate, endDate, // subscriptions
    startDate, endDate, // worker activity
  ]);

  // Preserve independent partial-failure handling: unavailable is not zero.
  const alertCountsPromise = getOperationalExceptionCounts()
    .catch((error) => {
      console.error('[Dashboard] Order alerts unavailable:', error.message);
      return { order_alerts: null, urgent_order_alerts: null };
    });

  // Fixed seven-day trend, independent of the selected reporting period.
  const salesDays = recentStoreDays();
  const salesTrendPromise = pool.query(`
    WITH completed AS (
      SELECT
        CASE WHEN pg_typeof(created_at) = 'timestamp without time zone'::regtype
          THEN ((created_at::timestamp AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata')::date
          ELSE (created_at::timestamptz AT TIME ZONE 'Asia/Kolkata')::date
        END AS store_day,
        CASE WHEN booking_id IS NOT NULL THEN 'online'
             WHEN bill_id IS NOT NULL OR worker_id IS NOT NULL THEN 'counter'
             ELSE 'unlinked' END AS channel,
        final_paid_amount
      FROM transactions
      WHERE status = 'COMPLETED'
        AND final_paid_amount > 0
        AND created_at >= $1 AND created_at < $2
    )
    SELECT to_char(store_day, 'YYYY-MM-DD') AS day, COUNT(*)::int AS count,
      COALESCE(SUM(final_paid_amount) FILTER (WHERE channel = 'online'), 0) AS online,
      COALESCE(SUM(final_paid_amount) FILTER (WHERE channel = 'counter'), 0) AS counter,
      COALESCE(SUM(final_paid_amount) FILTER (WHERE channel = 'unlinked'), 0) AS unlinked
    FROM completed
    GROUP BY store_day
  `, [storeDayStart(salesDays[0]), storeDayStart(shiftDateKey(salesDays.at(-1), 1))])
    .then(({ rows }) => buildSalesTrend(salesDays, rows))
    .catch((error) => {
      console.error('[Dashboard] Sales trend unavailable:', error.message);
      return null;
    });

  const [core, salesTrend, alertCounts] = await Promise.all([
    corePromise, salesTrendPromise, alertCountsPromise,
  ]);
  const row = core.rows[0] || {};
  const invRow = row;
  const bookRow = row;
  const txRow = row;
  const subRow = row;
  const workerRow = row;
  const truckData = row.journey_id == null ? null : row;
  const paymentMethods = core.rows.filter((r) => r.has_payment_method).map((r) => ({
    payment_method: r.payment_method, count: r.method_count, total_amount: r.method_total_amount,
  }));
  const freshnessAlerts = core.rows.filter((r) => r.has_freshness).map((r) => ({
    id: r.freshness_id, name: r.freshness_name, unit_price: r.freshness_unit_price,
    freshness_state: r.freshness_state, updated_at: r.freshness_updated_at,
  }));

  return {
    dateRange: {
      period: resolvedPeriod,
      startDate: startDate.toISOString(),
      endDate: endDate.toISOString(),
    },
    operations: {
      pickups_due_today: bookRow.pickups_due_today ?? 0,
      upcoming_pickups: bookRow.upcoming_pickups || [],
      ...alertCounts,
    },
    inventory: {
      stock_watch: (invRow.stock_watch ?? []).map((fish) => ({
        ...fish, available: Number(fish.available), reserved: Number(fish.reserved),
      })),
      total_fish: invRow.total_fish || 0,
      available_fish: invRow.available_fish || 0,
      unavailable_fish: invRow.unavailable_fish || 0,
      low_stock: invRow.low_stock || 0,
      aging_fish: invRow.aging_fish || 0,
      expired_fish: invRow.expired_fish || 0,
      total_physical_kg: parseFloat(invRow.total_physical_kg || 0),
      total_available_kg: parseFloat(invRow.total_available_kg || 0),
      total_reserved_kg: parseFloat(invRow.total_reserved_kg || 0),
    },
    bookings: {
      period_bookings: bookRow.period_bookings || 0,
      pending_collection: bookRow.pending_collection || 0,
      completed: bookRow.completed || 0,
      cancelled: bookRow.cancelled || 0,
      expired: bookRow.expired || 0,
    },
    transactions: {
      sales_trend: salesTrend,
      total_transactions: txRow.total_transactions || 0,
      successful: txRow.successful || 0,
      failed: txRow.failed || 0,
      total_bill_value: parseFloat(txRow.total_bill_value || 0),
      sub_credit_used: parseFloat(txRow.sub_credit_used || 0),
      final_paid_amount: parseFloat(txRow.final_paid_amount || 0),
      payment_methods: paymentMethods,
    },
    subscriptions: {
      active_subscriptions: subRow.active_subscriptions || 0,
      expiring_soon: subRow.expiring_soon || 0,
      outstanding_credit: parseFloat(subRow.outstanding_credit || 0),
      subscription_sales: parseFloat(subRow.subscription_sales || 0),
    },
    truck: truckData ? {
      journey_id: truckData.journey_id,
      truck_number: truckData.truck_number,
      driver_name: truckData.driver_name,
      status: truckData.status,
      published_to_customer: truckData.published_to_customer,
      origin: truckData.origin,
      destination: truckData.destination,
      fish_manifest: truckData.fish_manifest || [],
      started_at: truckData.started_at,
      ended_at: truckData.ended_at,
      latest_position: truckData.latitude ? {
        latitude: truckData.latitude,
        longitude: truckData.longitude,
        speed: truckData.speed,
        heading: truckData.heading,
        last_ping_at: truckData.last_ping_at,
      } : null,
    } : {
      status: 'IDLE',
      truck_number: null,
      driver_name: null,
      latest_position: null,
    },
    freshness_alerts: freshnessAlerts,
    workers: {
      active_workers: workerRow.active_workers || 0,
      orders_handled: workerRow.orders_handled_today || 0,
      completed_bookings: workerRow.completed_bookings_today || 0,
    },
  };
}

module.exports = {
  name: 'AdminDashboardEngine',
  getDashboardMetrics,
  parseDateRange,
};
