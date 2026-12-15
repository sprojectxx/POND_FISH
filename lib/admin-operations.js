// Shared admin dashboard and drill-down definitions.
const PICKUPS_DUE = 'PICKUPS_DUE';
const LOW_STOCK_KG = 10;
const BOOKING_ACTIVE_STATUSES = ['CREATED', 'CONFIRMED', 'PENDING_COLLECTION'];
const OVERDUE_BOOKINGS_SQL = `
  (b.status IN ('CREATED', 'CONFIRMED', 'PENDING_COLLECTION')
   AND b.expires_at IS NOT NULL AND b.expires_at < (NOW() AT TIME ZONE 'UTC'))
`;

function bookingDisplayStatus(booking, now = Date.now()) {
  if (!booking) return null;
  return BOOKING_ACTIVE_STATUSES.includes(booking.status) && booking.expires_at &&
    new Date(booking.expires_at).getTime() < now ? 'OVERDUE' : booking.status;
}

const UPCOMING_PICKUPS_SQL = `
  b.status IN ('CONFIRMED', 'PENDING_COLLECTION')
  AND b.is_demo IS NOT TRUE
  AND b.expires_at >= NOW()
`;

// Use the end of the store's local day, regardless of the selected report period.
const PICKUPS_DUE_SQL = `
  ${UPCOMING_PICKUPS_SQL}
  AND b.expires_at < (
    (date_trunc('day', NOW() AT TIME ZONE 'Asia/Kolkata') + INTERVAL '1 day')
    AT TIME ZONE 'Asia/Kolkata'
  )
`;

module.exports = { PICKUPS_DUE, PICKUPS_DUE_SQL, UPCOMING_PICKUPS_SQL, LOW_STOCK_KG, BOOKING_ACTIVE_STATUSES, OVERDUE_BOOKINGS_SQL, bookingDisplayStatus };
