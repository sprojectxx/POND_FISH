import Link from 'next/link';

const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

export const formatAmount = (amount) => rupees.format(Number(amount ?? 0));

const rowStyle = { display: 'flex', justifyContent: 'space-between', gap: '12px' };

export default function OrderReview({ quote, placing, onConfirm, onEdit }) {
  const { summary, items, inventory, isDemo } = quote;
  const paymentRequired = quote.paymentGateway.required;

  return (
    <section aria-labelledby="order-review-title" style={{ display: 'grid', gap: '14px' }}>
      <h2 id="order-review-title" tabIndex={-1} style={{ fontSize: '18px', margin: 0 }}>Review pickup order</h2>
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: '8px' }}>
        {items.map((item) => (
          <li key={item.fishId} style={rowStyle}>
            <span>{item.name} · {item.quantityKg} kg</span>
            <strong>{formatAmount(item.subtotal)}</strong>
          </li>
        ))}
      </ul>
      <dl style={{ display: 'grid', gap: '8px', margin: 0, paddingBlock: '12px', borderBlock: '1px solid #e2e8f0' }}>
        <div style={rowStyle}><dt>Order value</dt><dd style={{ margin: 0 }}>{formatAmount(summary.subtotal)}</dd></div>
        <div style={rowStyle}><dt>Subscription credit applied</dt><dd style={{ margin: 0 }}>{formatAmount(summary.subscriptionCreditUsed)}</dd></div>
        <div style={rowStyle}><dt>{paymentRequired ? 'Estimated online payment fees' : 'Payment fees'}</dt><dd style={{ margin: 0 }}>{formatAmount(summary.totalFee)}</dd></div>
        <div style={{ ...rowStyle, fontWeight: 800 }}><dt>{paymentRequired ? 'Total with online fees' : 'Amount due'}</dt><dd style={{ margin: 0 }}>{formatAmount(summary.finalPayableAmount)}</dd></div>
      </dl>
      {isDemo && <p style={{ margin: 0 }}>Demo booking. No payment will be collected and no stock will be reserved.</p>}
      {paymentRequired && (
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
        {quote.canProceedToBooking && (
          <button type="button" className="pf-btn-book" disabled={placing} onClick={onConfirm}>
            {placing ? 'Confirming…' : isDemo ? 'Confirm demo booking' : 'Confirm pickup'}
          </button>
        )}
      </div>
    </section>
  );
}
