import { useEffect, useRef, useState } from 'react';
import { customerFetch, getCustomerSession } from '../lib/customer-session';
import { mergeReorder } from '../../../lib/reorder-cart';
import styles from './BookingHistory.module.css';

export default function ReorderAction({ bookingId }) {
  const pending = useRef(null);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => () => pending.current?.abort(), []);

  async function reorder() {
    if (pending.current || report?.added?.length) return;
    const token = getCustomerSession()?.token;
    if (!token) { setError('Sign in again to use Order again.'); return; }
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true); setReport(null); setError('');
    try {
      const response = await customerFetch('/api/v1/customer/bookings/' + encodeURIComponent(bookingId) + '/reorder',
        { signal: controller.signal, cache: 'no-store' });
      if (controller.signal.aborted || getCustomerSession()?.token !== token) return;
      if (!response.ok) throw new Error(response.data?.error?.message || 'Could not check current fish availability.');
      // Read immediately before writing, after network I/O: keep edits made while the quote was in flight.
      let current;
      try { current = JSON.parse(localStorage.getItem('pondfish_web_cart') ?? '[]'); }
      catch { throw new Error('Your saved cart could not be read. Nothing was changed.'); }
      const result = mergeReorder(current, response.data?.data);
      if (result.added.length) {
        localStorage.setItem('pondfish_web_cart', JSON.stringify(result.items));
        window.dispatchEvent(new CustomEvent('pondfish-cart-updated', { detail: { cart: result.items } }));
      }
      setReport(result);
    } catch (err) {
      if (!controller.signal.aborted && getCustomerSession()?.token === token)
        setError(err.message || 'Could not add these fish to your cart.');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      pending.current = null;
    }
  }

  return <div className={styles.reorder}>
    <button type="button" className={styles.detailsButton} onClick={reorder}
      disabled={busy || Boolean(report?.added.length)}>{busy ? 'Checking stock…' : report?.added.length ? 'Added to cart' : 'Order again'}</button>
    {report && <div role="status">
      <p>{report.added.length ? 'Added at current prices: ' + report.added.map(line => line.quantity + ' kg ' + line.name).join(', ') + '. No order has been placed.' : 'Nothing was added to your cart.'}</p>
      {report.skipped.map((line, index) => <p key={index}>{line.name}: {line.reason}.</p>)}
      {report.added.length > 0 && <button type="button" className={styles.detailsButton}
        onClick={() => window.dispatchEvent(new Event('pondfish-open-cart'))}>View and edit cart</button>}
    </div>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
