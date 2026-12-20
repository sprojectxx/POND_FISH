'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

export default function OrderAlerts({ worker }) {
  const [alerts, setAlerts] = useState([]);
  useEffect(() => {
    if (!worker.storeId) return;
    const controller = new AbortController();
    let timer;
    let previous;
    const seen = new Set();

    async function poll() {
      try {
        const res = await fetch('/api/v1/worker/bookings/updates', {
          signal: controller.signal, cache: 'no-store',
        });
        if (!res.ok) return;
        const { storeId, orders } = await res.json();
        if (controller.signal.aborted || storeId !== worker.storeId) return;
        const snapshot = new Map(orders.map(o => [o.id, [o.status, o.claimed_by].join('/')]));
        const changed = previous ? [...new Set([...previous.keys(), ...snapshot.keys()])]
          .filter(id => previous.get(id) !== snapshot.get(id)) : [];
        const arrivals = orders.filter(order => previous && !seen.has(order.id));
        orders.forEach(order => seen.add(order.id));
        if (changed.length) {
          window.dispatchEvent(new CustomEvent('worker-orders', { detail: changed }));
          setAlerts(current => [...current, ...arrivals].filter(a => orders.some(o => o.id === a.id)));
        }
        previous = snapshot;
      } catch {
        // Keep the last successful snapshot across transient network failures.
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(poll, 10000);
      }
    }
    poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [worker.storeId]);

  const order = alerts[0];
  const dismiss = () => setAlerts(current => current.slice(1));
  return order ? (
    <aside role="status" className="pf-order-alert">
      <strong>New order {order.booking_code}{alerts.length > 1 && ' +' + (alerts.length - 1)}</strong>
      <Link href={`/worker/bookings/${order.id}`} onClick={dismiss}>View order</Link>
      <button type="button" onClick={dismiss}>Dismiss</button>
    </aside>
  ) : null;
}
