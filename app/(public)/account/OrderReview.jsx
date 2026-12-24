import Link from 'next/link';
import FishThumbnail from '../checkout/FishThumbnail';
import styles from '../checkout/checkout.module.css';
import SalesPriceRows from '../checkout/SalesPriceRows';

const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

export const formatAmount = (amount) => rupees.format(Number(amount ?? 0));

const rowStyle = { display: 'flex', justifyContent: 'space-between', gap: '12px' };

export default function OrderReview({ quote, placing, onConfirm, onEdit, onTestPay, tender=quote.tender||'ONLINE', onTender, confirmBlocked = false }) {
  const { summary, items, inventory, isDemo } = quote;
  const payAtPickup = tender==='PAY_AT_PICKUP';
  const paymentRequired = quote.paymentGateway.required;
  const testPayment = !isDemo && !payAtPickup && paymentRequired && quote.paymentGateway.webTestEnabled;

  return (
    <section aria-labelledby="order-review-title" style={{ display: 'grid', gap: '14px' }}>
      <h2 id="order-review-title" tabIndex={-1} style={{ fontSize: '18px', margin: 0 }}>Review pickup order</h2>
      <ul className={styles.receiptItems}>
        {items.map(item => (
          <li key={item.fishId}>
            <FishThumbnail imageUrl={item.imageUrl} />
            <div className={styles.receiptItemText}><strong>{item.name}</strong><span>{item.quantityKg} kg</span></div>
            <strong className={styles.receiptLineTotal}>{formatAmount(item.subtotal)}</strong>
          </li>
        ))}
      </ul>
      <dl style={{ display: 'grid', gap: '8px', margin: 0, paddingBlock: '12px', borderBlock: '1px solid #e2e8f0' }}>
        <div style={rowStyle}><dt>{quote.sales ? 'Fish subtotal' : 'Order value'}</dt><dd style={{ margin: 0 }}>{formatAmount(summary.subtotal)}</dd></div>
        <SalesPriceRows pricing={quote.sales?.pricing} />
        <div style={rowStyle}><dt>Subscription credit applied</dt><dd style={{ margin: 0 }}>{formatAmount(summary.subscriptionCreditUsed)}</dd></div>
        {!payAtPickup && <div style={rowStyle}><dt>{paymentRequired ? 'Estimated online payment fees' : 'Payment fees'}</dt><dd style={{ margin: 0 }}>{formatAmount(summary.totalFee)}</dd></div>}
        <div style={{ ...rowStyle, fontWeight: 800 }}><dt>{payAtPickup ? 'Amount due at pickup' : paymentRequired ? 'Total with online fees' : 'Amount due'}</dt><dd style={{ margin: 0 }}>{formatAmount(summary.finalPayableAmount)}</dd></div>
      </dl>
      {quote.sales?.pricing?.thresholdQualified && <p className={styles.benefitNote}>Your order qualifies for a spend benefit. If both discounts apply, the larger one is included above; they aren’t added together.</p>}
      {isDemo && <p style={{ margin: 0 }}>Demo booking. No payment will be collected and no stock will be reserved.</p>}
      {!isDemo && onTender && (quote.paymentGateway.payAtPickupAvailable || payAtPickup) && summary.basePayableAmount>0 &&
        <fieldset disabled={placing||confirmBlocked} style={{border:'1px solid #e2e8f0',borderRadius:'10px',padding:'12px',display:'grid',gap:'10px'}}>
          <legend>Payment method</legend>
          <label><input type="radio" name="checkout-tender" value="ONLINE" checked={!payAtPickup} onChange={()=>onTender('ONLINE')} /> Online payment</label>
          <label><input type="radio" name="checkout-tender" value="PAY_AT_PICKUP" checked={payAtPickup} onChange={()=>onTender('PAY_AT_PICKUP')} /> Pay at pickup (cash)</label>
        </fieldset>}
      {payAtPickup && <p style={{margin:0}}>Your fish will be reserved when you confirm. Pay the displayed balance in cash at the store before collection.</p>}
      {testPayment && <p style={{ margin: 0 }}>Razorpay Test Mode. No real money will be charged. Stock is held for a limited time before payment.</p>}
      {paymentRequired && !testPayment && !payAtPickup && (
        <p style={{ margin: 0 }}>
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
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px' }}>
        <button type="button" className="pf-tab-btn" disabled={placing} onClick={onEdit}>Edit cart</button>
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
    </section>
  );
}
