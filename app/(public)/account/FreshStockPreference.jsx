import { useEffect, useRef, useState } from 'react';
import { customerFetch, getCustomerSession } from '../lib/customer-session';
import styles from './BookingHistory.module.css';

const path = '/api/v1/customer/preferences/fresh-stock';
export default function FreshStockPreference({ token, demo }) {
  const [enabled, setEnabled] = useState(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const pending = useRef(null);
  useEffect(() => {
    if (!token || demo) return;
    const controller = new AbortController();
    const valid = () => !controller.signal.aborted && getCustomerSession()?.token === token;
    setError(''); setMessage(''); setEnabled(null);
    customerFetch(path, { signal: controller.signal, cache: 'no-store' }).then(res => {
      if (!valid()) return;
      if (!res.ok || typeof res.data?.data?.enabled !== 'boolean') throw new Error('Could not load your preference.');
      setEnabled(res.data.data.enabled);
    }).catch(err => { if (valid()) setError(err.message); });
    return () => { controller.abort(); pending.current?.abort(); };
  }, [token, demo, retry]);
  async function change() {
    if (pending.current || enabled === null || demo || getCustomerSession()?.token !== token) return;
    const controller = new AbortController();
    const valid = () => !controller.signal.aborted && getCustomerSession()?.token === token;
    pending.current = controller;
    setSaving(true); setError(''); setMessage('');
    try {
      const res = await customerFetch(path, { method: 'PUT', signal: controller.signal,
        body: JSON.stringify({ enabled: !enabled }) });
      if (!valid()) return;
      if (!res.ok || res.data?.data?.enabled !== !enabled) throw new Error(res.data?.error?.message || 'Could not confirm the change.');
      setEnabled(res.data.data.enabled);
      setMessage(res.data.data.enabled ? 'Your opt-in was saved.' : 'Your opt-out was saved.');
    } catch { if (valid()) { setEnabled(null); setError('Could not confirm your preference. Reload to see its current status.'); } }
    finally { if (valid()) setSaving(false); pending.current = null; }
  }
  return <section className={styles.preference} aria-labelledby="fresh-stock-heading">
    <h3 id="fresh-stock-heading">Fresh-stock alerts</h3>
    <p>Save your preference for future fresh-stock alerts. Notifications are not being sent yet.</p>
    {demo ? <p>Preferences are unavailable on a shared demo account.</p> : <>
      {enabled !== null && <button className={styles.detailsButton} type="button" role="switch"
        aria-label="Fresh-stock alerts" aria-checked={enabled} disabled={saving} onClick={change}>
        {saving ? 'Saving…' : enabled ? 'On · Turn off' : 'Off · Turn on'}</button>}
      {enabled === null && !error && <p role="status">Loading your preference…</p>}
      {message && <p role="status">{message}</p>}
      {error && <div role="alert">{error}{' '}<button className={styles.detailsButton} type="button" onClick={() => setRetry(n => n + 1)}>Reload preference</button></div>}
    </>}
  </section>;
}
