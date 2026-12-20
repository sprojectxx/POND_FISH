'use client';

import { useState } from 'react';
import styles from './StaffForm.module.css';

export default function OrderAssignment({ order, admin = false, onChange }) {
  const [options, setOptions] = useState(null);
  const [targetId, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const endpoint = `/api/v1/${admin ? 'admin' : 'worker'}/bookings/${order.id}/assignment`;

  async function submit(action) {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(endpoint, action ? {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, targetId, expectedOwner: order.claimed_by }),
      } : {});
      const result = await res.json();
      if (!res.ok) throw new Error(result.error?.message || 'Assignment failed.');
      if (action) await onChange();
      else setOptions(result.data);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.form}>
      <strong>{order.claimed_by ? 'Claimed by ' + (order.claimed_name || order.claimed_by) : 'Unclaimed order'}</strong>
      {!admin && !order.claimed_by && <button disabled={busy} onClick={() => submit('claim')}>Claim order</button>}
      {(admin || order.mine) && (!options ? (
        <button disabled={busy} onClick={() => submit()}>{admin ? 'Reassign order' : 'Hand off order'}</button>
      ) : options.length ? (
        <>
          <select aria-label="Assign to" value={targetId} onChange={e => setTarget(e.target.value)}>
            <option value="">Choose a worker</option>
            {options.map(worker => <option key={worker.id} value={worker.id}>{worker.name} · {worker.id.slice(-4)}</option>)}
          </select>
          <button disabled={busy || !targetId} onClick={() => submit(admin ? 'reassign' : 'handoff')}>Confirm assignment</button>
        </>
      ) : <span>No other workers assigned to this store.</span>)}
      {error && <div role="alert">{error} <button onClick={onChange}>Reload order</button></div>}
    </div>
  );
}
