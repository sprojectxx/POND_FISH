import { useEffect, useState } from 'react';
import Link from 'next/link';
import { customerFetch } from '../lib/customer-session';
import { formatAmount } from './OrderReview';

export const UPCOMING_BOOKING_STATES = ['CREATED', 'CONFIRMED', 'PENDING_COLLECTION'];

const pickupDate = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata',
});

export default function BookingDetails({ bookingId, onCancel, cancelling }) {
  const [booking, setBooking] = useState(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let current = true;
    customerFetch(`/api/v1/customer/bookings/${encodeURIComponent(bookingId)}`)
      .then((res) => {
        if (!res.ok || !res.data?.data) throw new Error(res.data?.error?.message || 'Unable to load booking details.');
        if (current) setBooking(res.data.data);
      })
      .catch((err) => { if (current) setError(err.message); });
    return () => { current = false; };
  }, [bookingId, retry]);

  if (error) return <p role="alert">{error}{' '}<button type="button" onClick={() => { setError(''); setRetry(retry + 1); }}>Retry</button></p>;
  if (!booking) return <p role="status">Loading booking details…</p>;

  const expires = booking.expires_at ? new Date(booking.expires_at) : null;
  const upcoming = UPCOMING_BOOKING_STATES.includes(booking.status) && (!expires || expires > new Date());
  const rowStyle = { display: 'flex', justifyContent: 'space-between', gap: '12px' };

  return (
    <div style={{ display: 'grid', gap: '12px', paddingTop: '12px', borderTop: '1px solid #e2e8f0' }}>
      <div>Status <strong>{String(booking.status).toLowerCase().replaceAll('_', ' ')}</strong></div>
      {booking.is_demo && <p style={{ margin: 0 }}>Demo booking. No charge or stock reservation.</p>}
      {upcoming && !booking.is_demo && (
        <p style={{ margin: 0 }}>Show <strong>{booking.booking_code}</strong> at the <Link href="/contact">PondFish counter</Link>.</p>
      )}
      {expires && !Number.isNaN(expires.getTime()) && (
        <div>{upcoming ? 'Pickup by' : 'Pickup deadline'} <strong>{pickupDate.format(expires)} IST</strong></div>
      )}
      {booking.items?.length > 0 ? (
        <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: '6px' }}>
          {booking.items.map((item) => (
            <li key={item.id} style={rowStyle}>
              <span>{item.fish_name} · {Number(item.quantity_kg)} kg</span>
              <span>{formatAmount(item.subtotal)}</span>
            </li>
          ))}
        </ul>
      ) : <p style={{ margin: 0 }}>Item details are unavailable for this booking.</p>}
      <dl style={{ display: 'grid', gap: '6px', margin: 0 }}>
        <div style={rowStyle}><dt>Order value</dt><dd style={{ margin: 0 }}>{formatAmount(booking.total_amount)}</dd></div>
        <div style={rowStyle}><dt>Subscription credit used</dt><dd style={{ margin: 0 }}>{formatAmount(booking.sub_credit_used)}</dd></div>
        <div style={rowStyle}><dt>Paid online</dt><dd style={{ margin: 0 }}>{formatAmount(booking.razorpay_paid)}</dd></div>
      </dl>
      {upcoming && (
        <div><button type="button" className="pf-tab-btn" disabled={cancelling} onClick={() => onCancel(bookingId)}>{cancelling ? 'Cancelling…' : 'Cancel booking'}</button></div>
      )}
    </div>
  );
}
