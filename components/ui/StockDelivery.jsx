'use client';

import { useCallback, useEffect, useState } from 'react';
import styles from './StaffForm.module.css';

export default function StockDelivery({ role, removal = false }) {
  const endpoint = `/api/v1/${role}/stock`;
  const [stock, setStock] = useState();
  const [amounts, setAmounts] = useState({});
  const [correction, setCorrection] = useState(false);
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(null);
  const load = useCallback(async () => {
    setError('');
    try {
      const res = await fetch(endpoint, { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error.message);
      setStock(json.data);
    } catch (e) { setError(e.message); }
  }, [endpoint]);
  useEffect(() => { load(); }, [load]);

  const adjustment = removal || correction;
  const entries = Object.entries(amounts).filter(([, kg]) => kg);
  function problem(fish, kg) {
    if (!kg) return '';
    if (!/^-?\d{1,7}(?:\.\d{1,3})?$/.test(kg) || Number(kg) === 0 || (!correction && Number(kg) < 0)) {
      return correction ? 'Check kg' : 'Enter positive kg with up to three decimals.';
    }
    if (removal && Number(kg) > Number(fish.available_quantity)) {
      return 'Only ' + Number(fish.available_quantity) + ' kg available to remove.';
    }
    return '';
  }
  const ready = entries.length > 0 && stock && (!adjustment || reason.trim()) &&
    stock.fish.every(fish => !problem(fish, amounts[fish.id]));

  async function save() {
    if (busy || !ready) return;
    setBusy(true);
    setError('');
    try {
      const items = entries.map(([fishId, kg]) => ({ fishId, kg }));
      const request = pending || { key: crypto.randomUUID(), storeId: stock.storeId, items,
        kind: removal ? 'REMOVAL' : correction ? 'ADJUSTMENT' : 'RECEIVING', reason };
      setPending(request);
      const res = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request) });
      const json = await res.json();
      if (!res.ok) {
        if (res.status < 500) setPending(null);
        throw new Error(json.error.message);
      }
      setSaved(json.data);
      setPending(null);
      setAmounts({});
      setReason('');
      setStock(null);
      await load();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  return (
    <div className={styles.page}>
      {role === 'admin' && <a href="/admin/fish">← Fish &amp; Inventory</a>}
      <h1>{removal ? 'Remove stock' : correction ? 'Correct stock' : 'Receive stock'}</h1>
      {error && <p role="alert">{error} {!stock && <button onClick={load}>Retry</button>}</p>}
      {saved && <p role="status">Saved {saved.length} stock {saved.length === 1 ? 'change' : 'changes'}. Reserved kg stayed the same.</p>}
      {!stock && !error && <p>Loading inventory…</p>}
      {stock && <div className={styles.form}>
        <strong>Store · {stock.storeId}</strong>
        {!busy && !pending && <a href={removal ? `/${role}/stock` :
          role === 'worker' ? '/worker/stock/remove' : '/admin/stock?mode=remove'}>
          {removal ? 'Receive stock' : 'Remove stock'}
        </a>}
        {role === 'admin' && !removal && <button className={styles.secondary} disabled={!!pending || busy}
          onClick={() => { setCorrection(!correction); setAmounts({}); setReason(''); setSaved(null); setError(''); }}>
          {correction ? 'Back to delivery' : 'Correct stock'}</button>}
        <p className={styles.full}>{removal ? 'Enter the kg to remove for each fish. Leave the others blank. Reserved stock is protected.' :
          correction ? 'Enter a signed change in kg. Use a minus sign to remove stock.' :
          'Enter kg for the fish received. Leave the others blank.'} Check the new on-hand quantities before saving.</p>
        {adjustment && <label className={styles.full}>{removal ? 'Reason for removal' : 'Reason for correction'}
          <input maxLength={300} value={reason} disabled={!!pending} onChange={e => setReason(e.target.value)} /></label>}
        {stock.fish.map(fish => {
          const kg = amounts[fish.id] || '';
          const issue = problem(fish, kg);
          const change = removal ? -Number(kg) : Number(kg);
          return <div key={fish.id} className={styles.row}>
            <div><strong>{fish.name}</strong>{removal && <small>Available {Number(fish.available_quantity)} kg</small>}<small>Reserved {Number(fish.reserved_quantity)} kg</small></div>
            <label>{removal ? 'Remove' : correction ? 'Change' : 'Received'} (kg)
              <input inputMode={correction ? 'text' : 'decimal'} aria-label={fish.name + ' kg'} value={kg}
                placeholder="0.000" disabled={!!pending || busy} aria-invalid={!!issue}
                onChange={e => { setSaved(null); setAmounts({ ...amounts, [fish.id]: e.target.value }); }} />
            </label>
            <div>On hand {Number(fish.physical_quantity)} kg {kg && (issue ?
              <small role="alert">{issue}</small> :
              <strong>→ {Number((Number(fish.physical_quantity) + change).toFixed(3))} kg</strong>)}</div>
          </div>;
        })}
        <button disabled={!ready || busy} onClick={save}>{busy ? 'Saving…' : pending ? 'Retry same request' :
          removal ? 'Confirm removal' : correction ? 'Confirm correction' : 'Confirm delivery'}</button>
      </div>}
    </div>
  );
}
