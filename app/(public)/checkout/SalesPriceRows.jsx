import styles from './checkout.module.css';

const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
export default function SalesPriceRows({ pricing }) {
  if (!pricing) return null;
  return <>
    {[['Cutting', pricing.cuttingFee], ['Labour', pricing.labourFee]].map(([name, value]) => value != null &&
      <div key={name} className={styles.priceRow}><dt>{name}</dt>
        <dd>{Number(value) === 0 ? <span className={styles.freeFee}>FREE · ₹0</span> : money.format(value)}</dd>
      </div>)}
    {pricing.recommendationDiscount > 0 && <div className={styles.priceRow}><dt>Extra fish discount</dt><dd>−{money.format(pricing.recommendationDiscount)}</dd></div>}
    {pricing.thresholdDiscount > 0 && <div className={styles.priceRow}><dt>Spend benefit</dt><dd>−{money.format(pricing.thresholdDiscount)}</dd></div>}
  </>;
}
