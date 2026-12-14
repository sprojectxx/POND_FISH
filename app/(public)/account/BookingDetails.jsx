import { useEffect, useState } from 'react';
import Link from 'next/link';
import { customerFetch } from '../lib/customer-session';
import FishThumbnail from '../checkout/FishThumbnail';
import { formatAmount } from './OrderReview';
import styles from './BookingHistory.module.css';

export const UPCOMING_BOOKING_STATES = ['CREATED', 'CONFIRMED', 'PENDING_COLLECTION'];

const dateFormat = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata',
});

export function bookingDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function canCancelBooking(booking, now = Date.now()) {
  const expiry = bookingDate(booking.expires_at);
  return UPCOMING_BOOKING_STATES.includes(booking.status)
    && (!booking.expires_at || (expiry !== null && expiry.getTime() > now));
}

export function isUpcomingPickup(booking, now = Date.now()) {
  return !booking.is_demo && canCancelBooking(booking, now);
}

export function sortBookings(bookings, now = Date.now()) {
  return [...bookings].sort((a, b) => {
    const upcomingA = isUpcomingPickup(a, now);
    const upcomingB = isUpcomingPickup(b, now);
    if (upcomingA !== upcomingB) return Number(upcomingB) - Number(upcomingA);
    if (upcomingA) {
      const expiryA = bookingDate(a.expires_at)?.getTime() ?? Infinity;
      const expiryB = bookingDate(b.expires_at)?.getTime() ?? Infinity;
      if (expiryA !== expiryB) return expiryA < expiryB ? -1 : 1;
    }
    return (bookingDate(b.created_at)?.getTime() ?? 0) - (bookingDate(a.created_at)?.getTime() ?? 0);
  });
}

export function BookingCard({ booking, expanded, onToggle, onCancel, cancelling }) {
  const reference = booking.booking_code || booking.bookingCode || String(booking.id).slice(0, 8);
  const deadline = isUpcomingPickup(booking) ? bookingDate(booking.expires_at) : null;
  const ordered = bookingDate(booking.created_at);
  const moreItems = Math.max(0, Number(booking.item_count || 0) - 1);
  const detailsId = 'booking-details-' + booking.id;
  return (
    <article className={styles.card} aria-label={'Booking ' + reference}>
      <header className={styles.summary}>
        <div className={styles.identity}>
          {!expanded && <FishThumbnail imageUrl={booking.first_fish_image_url} />}
          <div className={styles.description}>
            <span className={styles.reference}>{reference}</span>
            {!expanded && <h3>{booking.first_fish_name || 'Fish order'}{moreItems > 0 && <span className={styles.more}> +{moreItems} more</span>}</h3>}
            {deadline ? <p>Pickup by <strong>{dateFormat.format(deadline)} IST</strong></p>
              : ordered && <p>Booked {dateFormat.format(ordered)} IST</p>}
            {booking.is_demo && <p>Demo &middot; No charge</p>}
          </div>
        </div>
        <div className={styles.actions}>
          <span className={styles.status} data-state={booking.status}>{booking.status ? booking.status.replaceAll('_', ' ').toLowerCase() : 'Status unavailable'}</span>
          {!expanded && <strong>{formatAmount(booking.total_amount ?? booking.totalAmount)}</strong>}
          <button type="button" className={styles.detailsButton} onClick={onToggle}
            aria-expanded={expanded} aria-controls={detailsId}
            aria-label={(expanded ? 'Hide details for ' : 'View details for ') + reference}>
            {expanded ? 'Hide details' : 'View details'}
          </button>
        </div>
      </header>
      <div id={detailsId} hidden={!expanded}>
        {expanded && <BookingDetails bookingId={booking.id} onCancel={onCancel} cancelling={cancelling} />}
      </div>
    </article>
  );
}

export default function BookingDetails({ bookingId, onCancel, cancelling }) {
  const [booking, setBooking] = useState(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let current = true;
    customerFetch('/api/v1/customer/bookings/' + encodeURIComponent(bookingId))
      .then(res => {
        if (!res.ok || !res.data?.data) throw new Error(res.data?.error?.message || 'Unable to load booking details.');
        if (current) setBooking(res.data.data);
      })
      .catch(err => { if (current) setError(err.message); });
    return () => { current = false; };
  }, [bookingId, retry]);

  if (error) return <p className={styles.expanded} role="alert">{error}{' '}<button type="button" onClick={() => { setError(''); setRetry(retry + 1); }}>Retry</button></p>;
  if (!booking) return <p className={styles.expanded} role="status">Loading booking details.</p>;

  return (
    <div className={styles.expanded}>
      {isUpcomingPickup(booking) && <p>Show the booking reference at the <Link href="/contact">PondFish counter</Link>.</p>}
      {booking.items?.length > 0 ? (
        <ul className={styles.items} aria-label="Items ordered">
          {booking.items.map(item => (
            <li key={item.id}>
              <FishThumbnail imageUrl={item.fish_image_url} />
              <div className={styles.description}><strong>{item.fish_name}</strong><p>{Number(item.quantity_kg).toLocaleString('en-IN')} kg</p></div>
              <strong>{formatAmount(item.subtotal)}</strong>
            </li>
          ))}
        </ul>
      ) : <p>Item details are unavailable for this booking.</p>}
      <dl className={styles.totals}>
        <div><dt>Order total</dt><dd>{formatAmount(booking.total_amount)}</dd></div>
        <div><dt>Wallet credit used</dt><dd>{formatAmount(booking.sub_credit_used)}</dd></div>
        <div><dt>Paid online</dt><dd>{formatAmount(booking.razorpay_paid)}</dd></div>
      </dl>
      {canCancelBooking(booking) && (
        <div><button type="button" className="pf-tab-btn" disabled={cancelling} onClick={() => onCancel(bookingId)}>{cancelling ? 'Cancelling...' : 'Cancel booking'}</button></div>
      )}
    </div>
  );
}
