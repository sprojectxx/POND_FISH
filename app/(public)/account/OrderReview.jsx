import Link from 'next/link';
import FishThumbnail from '../checkout/FishThumbnail';
import styles from '../checkout/checkout.module.css';
import SalesPriceRows from '../checkout/SalesPriceRows';

const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

export const formatAmount = (amount) => rupees.format(Number(amount ?? 0));

export function OrderReviewItems({ items, placing, onEdit }) {
  return (
    <>
      <div className={styles.itemsHeading}>
        <h2 id="order-review-title" tabIndex={-1}>Review pickup order</h2>
        <button type="button" className="pf-tab-btn" disabled={placing} onClick={onEdit}>Edit cart</button>
      </div>
      <ul className={styles.receiptItems}>
        {items.map(item => (
          <li key={item.fishId}>
            <FishThumbnail imageUrl={item.imageUrl} />
            <div className={styles.receiptItemText}><strong>{item.name}</strong><span>{item.quantityKg} kg</span></div>
            <strong className={styles.receiptLineTotal}>{formatAmount(item.subtotal)}</strong>
          </li>
        ))}
      </ul>
    </>
  );
}

export default function OrderReviewSummary({ quote, placing, onConfirm, onTestPay, tender=quote.tender||'ONLINE', onTender, confirmBlocked = false }) {
  const { summary, items, inventory, isDemo } = quote;
  const payAtPickup = tender==='PAY_AT_PICKUP';
  const paymentRequired = quote.paymentGateway.required;
  const testPayment = !isDemo && !payAtPickup && paymentRequired && quote.paymentGateway.webTestEnabled;

  return (
    <>
      <dl className={styles.summaryTotals}>
        <div className={styles.priceRow}><dt>{quote.sales ? 'Fish subtotal' : 'Order value'}</dt><dd>{formatAmount(summary.subtotal)}</dd></div>
        <SalesPriceRows pricing={quote.sales?.pricing} />
        <div className={styles.priceRow}><dt>Subscription credit applied</dt><dd>{formatAmount(summary.subscriptionCreditUsed)}</dd></div>
        {!payAtPickup && <div className={styles.priceRow}><dt>{paymentRequired ? 'Estimated online payment fees' : 'Payment fees'}</dt><dd>{formatAmount(summary.totalFee)}</dd></div>}
        <div className={styles.priceRow + ' ' + styles.amountDue}><dt>{payAtPickup ? 'Amount due at pickup' : paymentRequired ? 'Total with online fees' : 'Amount due'}</dt><dd>{formatAmount(summary.finalPayableAmount)}</dd></div>
      </dl>
      {quote.sales?.pricing?.thresholdQualified && <p className={styles.benefitNote}>Your order meets the eligible spending target. Any extra-fish discount and qualifying fee waivers are included above.</p>}
      {isDemo && <p>Demo booking. No payment will be collected and no stock will be reserved.</p>}
      {!isDemo && onTender && (quote.paymentGateway.payAtPickupAvailable || payAtPickup) && summary.basePayableAmount>0 &&
        <fieldset disabled={placing||confirmBlocked} style={{border:'1px solid #e2e8f0',borderRadius:'10px',padding:'12px',display:'grid',gap:'10px'}}>
          <legend>Payment method</legend>
          <label><input type="radio" name="checkout-tender" value="ONLINE" checked={!payAtPickup} onChange={()=>onTender('ONLINE')} /> Online payment</label>
          <label><input type="radio" name="checkout-tender" value="PAY_AT_PICKUP" checked={payAtPickup} onChange={()=>onTender('PAY_AT_PICKUP')} /> Pay at pickup (cash)</label>
        </fieldset>}
      {payAtPickup && <p style={{margin:0}}>Your fish will be reserved when you confirm. Pay the displayed balance in cash at the store before collection.</p>}
      {testPayment && <p>Razorpay Test Mode. No real money will be charged. Stock is held for a limited time before payment.</p>}
      {paymentRequired && !testPayment && !payAtPickup && (
        <p>
          Online payment is currently unavailable on the website. {formatAmount(summary.basePayableAmount)} remains before online fees.{' '}
          <Link href="/contact">Contact the store for pickup options</Link>.
        </p>
      )}
      {!inventory.isAvailable && (
        <ul style={{ margin: 0, paddingInlineStart: '20px', color: '#991b1b' }}>
          {inventory.issues.map((issue, index) => (
            <li key={`${issue.fishId}-${index}`}>
              {issue.fishName ? '' : `${items.find((item) => item.fishId === issue.fishId)?.name || 'Fish'}: `}{issue.message}
            </li>
          ))}
        </ul>
      )}
      <div className={styles.summaryActions}>
        {testPayment && inventory.isAvailable && !confirmBlocked && (
          <button type="button" className="pf-btn-book" disabled={placing} onClick={onTestPay}>
            {placing ? 'Checking payment...' : 'Pay with Razorpay (test)'}
          </button>
        )}
        {confirmBlocked && quote.canProceedToBooking && <span>Check the pending test payment before placing another order.</span>}
        {quote.canProceedToBooking && !confirmBlocked && (
          <button type="button" className="pf-btn-book" disabled={placing} onClick={onConfirm}>
            {placing ? 'Confirming…' : isDemo ? 'Confirm demo booking' : payAtPickup ? 'Place order, pay at pickup' : 'Confirm pickup'}
          </button>
        )}
      </div>
    </>
  );
}
