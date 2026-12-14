'use client';

import Link from 'next/link';
import { Check } from '../components/Icons';
import FishThumbnail from './FishThumbnail';
import { formatAmount } from '../account/OrderReview';
import styles from './checkout.module.css';

const pickupDate = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata',
});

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
    items,
    orderValue: booking.total_amount ?? quote.summary.subtotal,
    creditUsed: isDemo ? 0 : booking.sub_credit_used ?? quote.summary.subscriptionCreditUsed,
    payment: isDemo ? 0 : booking.razorpay_paid,
  };
}

export default function CheckoutReceipt({ receipt }) {
  const deadline = receipt.expiresAt ? new Date(receipt.expiresAt) : null;
  const showDeadline = deadline && !Number.isNaN(deadline.getTime());
  return (
    <section className={styles.panel} aria-labelledby="checkout-confirmation-title">
      <header className={styles.receiptHeading}>
        <span className={styles.successIcon} aria-hidden="true"><Check size={23} /></span>
        <div>
          <h2 id="checkout-confirmation-title" tabIndex={-1}>{receipt.isDemo ? 'Demo booking placed' : 'Order placed'}</h2>
          <p>{receipt.isDemo ? 'No payment was collected and no stock was reserved.' : 'Your order is confirmed for pickup.'}</p>
        </div>
      </header>

      <div className={styles.receiptMeta}>
        {receipt.reference && <div><span>Booking reference</span><strong>{receipt.reference}</strong></div>}
        {!receipt.isDemo && <div><span>Pickup location</span><strong>PondFish, Boduppal</strong></div>}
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
        <div><dt>Order value</dt><dd>{formatAmount(receipt.orderValue)}</dd></div>
        <div><dt>Wallet credit used</dt><dd>{formatAmount(receipt.creditUsed)}</dd></div>
        {receipt.payment != null && <div><dt>Online payment</dt><dd>{formatAmount(receipt.payment)}</dd></div>}
      </dl>
      {receipt.isDemo && <p className={styles.receiptNote}>No wallet credit used.</p>}

      <div className={styles.actions}>
        <Link href={'/account?tab=bookings&booking=' + encodeURIComponent(receipt.id)} className="pf-btn-book">{receipt.isDemo ? 'View booking details' : 'View pickup details'}</Link>
      </div>
    </section>
  );
}
