'use client';

import Link from 'next/link';
import { Check } from '../components/Icons';
import FishThumbnail from './FishThumbnail';
import { formatAmount } from '../account/OrderReview';
import styles from './checkout.module.css';
import { pickupLabel } from '@/components/ui/PickupSummary';
import SalesPriceRows from './SalesPriceRows';

const pickupDate = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata',
});

// Display only frozen tender data and authoritative booking lifecycle. A
// confirmed cash booking is NOT a payment receipt. Never derive its balance
// from the order total, current prices, or a zero Razorpay payment.
export function cashPickupSummary(booking, now = Date.now()) {
  const snapshot = booking.sales_snapshot;
  if (booking.is_demo || snapshot?.tender !== 'PAY_AT_PICKUP') return null;
  const raw = snapshot.balanceDue;
  const value = typeof raw === 'number' || (typeof raw === 'string' && /^\d+(?:\.\d{1,2})?$/.test(raw)) ? Number(raw) : NaN;
  const amount = Number.isFinite(value) && value >= 0 ? value : null;
  const expiry = booking.expires_at ? Date.parse(booking.expires_at) : null;
  const active = ['CONFIRMED', 'PENDING_COLLECTION'].includes(booking.status) &&
    (expiry === null || (Number.isFinite(expiry) && expiry > now));
  if (booking.status === 'COMPLETED') {
    return { state: 'collected', amount, label: amount === 0 ? 'No cash payment required' : 'Cash collected' };
  }
  if (active) return { state: 'due', amount, label: 'Cash due at pickup' };
  return { state: 'closed', amount: null, label: 'Cash at pickup' };
}

export function CashAmount({ cash }) {
  if (!cash || cash.state === 'closed') return null;
  return cash.amount == null ? 'Amount unavailable' : formatAmount(cash.amount);
}

export function makeReceipt(booking, quote, cart) {
  const isDemo = booking.is_demo ?? quote.isDemo;
  const photos = new Map(cart.map(item => [item.fishId, item.imageUrl]));
  const items = booking.items?.length ? booking.items.map(item => ({
    key: item.id || item.fish_id,
    name: item.fish_name,
    imageUrl: item.fish_image_url || photos.get(item.fish_id),
    weight: item.quantity_kg,
    total: item.subtotal,
  })) : quote.items.map(item => ({
    key: item.fishId,
    name: item.name,
    imageUrl: item.imageUrl || photos.get(item.fishId),
    weight: item.quantityKg,
    total: item.subtotal,
  }));

  return {
    id: booking.id,
    reference: booking.booking_code,
    expiresAt: booking.expires_at,
    isDemo,
    cash: isDemo ? null : cashPickupSummary(booking),
    pickup: pickupLabel(booking.sales_snapshot, booking.pickup_at),
    pricing: booking.sales_snapshot?.pricing,
    fishSubtotal: booking.sales_snapshot?.subtotal,
    gatewayFee: booking.sales_snapshot?.gatewayFee,
    feeGst: booking.sales_snapshot?.feeGst,
    items,
    orderValue: booking.total_amount ?? quote.summary.subtotal,
    creditUsed: isDemo ? 0 : booking.sub_credit_used ?? quote.summary.subscriptionCreditUsed,
    payment: isDemo ? 0 : booking.razorpay_paid,
    pickupBalance: booking.sales_snapshot?.tender==='PAY_AT_PICKUP'?booking.sales_snapshot.balanceDue:null,
  };
}

export default function CheckoutReceipt({ receipt }) {
  const deadline = receipt.expiresAt ? new Date(receipt.expiresAt) : null;
  const showDeadline = deadline && !Number.isNaN(deadline.getTime());
  const cash = receipt.cash;
  const heading = receipt.isDemo ? 'Demo booking placed' : cash ? (cash.state === 'collected' ? 'Order collected' : cash.state === 'due' ? 'Booking confirmed' : 'Booking closed') : 'Order placed';
  return (
    <section className={styles.panel} aria-labelledby="checkout-confirmation-title">
      <header className={styles.receiptHeading}>
        <span className={styles.successIcon} aria-hidden="true"><Check size={23} /></span>
        <div>
          <h2 id="checkout-confirmation-title" tabIndex={-1}>{heading}</h2>
          <p>{receipt.isDemo ? 'No payment was collected and no stock was reserved.' : cash?.state === 'due' ? 'Your order is booked. Pay in cash when you collect it.' : cash?.state === 'collected' ? 'Your order has been collected.' : cash?.state === 'closed' ? 'This cash-at-pickup booking is no longer awaiting collection.' : 'Your order is confirmed for pickup.'}</p>
        </div>
      </header>

      <div className={styles.receiptMeta}>
        {receipt.reference && <div><span>Booking reference</span><strong>{receipt.reference}</strong></div>}
        {!receipt.isDemo && <div><span>Pickup location</span><strong>PondFish, Boduppal</strong></div>}
        {receipt.pickup && <div><span>Scheduled pickup</span><strong>{receipt.pickup}</strong></div>}
        {!receipt.isDemo && showDeadline && <div><span>Pickup by</span><strong>{pickupDate.format(deadline)} IST</strong></div>}
      </div>

      <h3 className={styles.receiptSectionTitle}>Items ordered</h3>
      <ul className={styles.receiptItems}>
        {receipt.items.map(item => (
          <li key={item.key}>
            <FishThumbnail imageUrl={item.imageUrl} />
            <div className={styles.receiptItemText}><strong>{item.name}</strong><span>{Number(item.weight).toLocaleString('en-IN')} kg</span></div>
            <strong className={styles.receiptLineTotal}>{formatAmount(item.total)}</strong>
          </li>
        ))}
      </ul>

      <dl className={styles.receiptTotals}>
        {receipt.fishSubtotal != null && <div><dt>Fish subtotal</dt><dd>{formatAmount(receipt.fishSubtotal)}</dd></div>}
        <SalesPriceRows pricing={receipt.pricing} />
        <div><dt>{cash ? 'Order total' : receipt.pricing ? 'Order total before payment fees' : 'Order value'}</dt><dd>{formatAmount(receipt.orderValue)}</dd></div>
        <div><dt>Wallet credit used</dt><dd>{formatAmount(receipt.creditUsed)}</dd></div>
        {!cash && (Number(receipt.gatewayFee) + Number(receipt.feeGst)) > 0 && <div><dt>Payment fees incl. GST</dt><dd>{formatAmount(Number(receipt.gatewayFee) + Number(receipt.feeGst))}</dd></div>}
        {cash ? (cash.state === 'closed' ? <div><dt>Payment method</dt><dd>Cash at pickup</dd></div> :
          <div style={cash.state === 'due' ? { color: '#92400e', fontWeight: 800 } : undefined}><dt>{cash.label}</dt><dd><CashAmount cash={cash} /></dd></div>) :
          receipt.payment != null && <div><dt>Online payment</dt><dd>{formatAmount(receipt.payment)}</dd></div>}
      </dl>
      {receipt.isDemo && <p className={styles.receiptNote}>No wallet credit used.</p>}
      {cash?.state === 'due' && <p className={styles.receiptNote}>Cash only at pickup. No online payment was collected.</p>}

      <div className={styles.actions}>
        <Link href={'/account?tab=bookings&booking=' + encodeURIComponent(receipt.id)} className="pf-btn-book">{receipt.isDemo ? 'View booking details' : 'View pickup details'}</Link>
      </div>
    </section>
  );
}
