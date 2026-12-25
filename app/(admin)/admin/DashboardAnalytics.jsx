'use client';

import Link from 'next/link';

import React, { useState } from 'react';

const rupees = new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', maximumFractionDigits: 2,
});
const weights = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const dayFormat = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const channels = [
  { id: 'online', label: 'Online' },
  { id: 'counter', label: 'Counter' },
  { id: 'unlinked', label: 'Unlinked' },
];

function total(row) {
  return channels.reduce((sum, channel) => sum + row[channel.id], 0);
}

function transactionLink(day) {
  return '/admin/transactions?dateFrom=' + day + '&dateTo=' + day + '&status=COMPLETED';
}

export function SalesPulse({ days }) {
  const [selected, setSelected] = useState(null);
  const active = days?.find((day) => day.day === selected) ?? days?.at(-1);
  const collected = days?.reduce((sum, row) => sum + total(row), 0) ?? 0;
  const ceiling = Math.max(1, ...(days?.map(total) ?? []));
  const showUnlinked = days?.some((day) => day.unlinked > 0);

  return (
    <section className="pf-dashboard-panel pf-dashboard-pulse" aria-labelledby="dashboard-pulse">
      <div className="pf-dashboard-block-heading">
        <div>
          <span className="pf-dashboard-eyebrow">Sales performance</span>
          <h2 id="dashboard-pulse" className="pf-dashboard-section-heading">Sales collected</h2>
        </div>
        <span className="pf-dashboard-chip">Last 7 days · IST</span>
      </div>
      {days == null ? <p className="pf-dashboard-empty">Sales history is unavailable right now.</p> : (
        <>
          <strong className="pf-dashboard-chart-total">{rupees.format(collected)}</strong>
          <p className="pf-dashboard-chart-note">Completed transactions only. Wallet credit isn’t counted as money collected.</p>
          {collected === 0 ? (
            <div className="pf-dashboard-chart-empty">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 4v16h16M8 15v-3m4 3V8m4 7v-5" /></svg>
              <div>
                <strong>No money collected in the last 7 days.</strong>
                <p className="pf-dashboard-chart-note">Completed payments will appear here.</p>
                <Link prefetch={false} className="pf-dashboard-link" href="/admin/transactions">View transactions →</Link>
              </div>
            </div>
          ) : (
            <>
              <ul className="pf-dashboard-chart" aria-label="Daily sales. Select a day for details.">
                {days.map((day) => {
                  const label = dayFormat.format(new Date(day.day + 'T00:00:00Z'));
                  return (
                    <li key={day.day}>
                      <button type="button" aria-pressed={active?.day === day.day}
                        aria-label={label + ': ' + rupees.format(total(day))}
                        onClick={() => setSelected(day.day)}>
                        <span className="pf-dashboard-bar-track" aria-hidden="true">
                          {channels.map(({ id }) => day[id] > 0 && (
                            <span key={id} data-channel={id} style={{ height: (day[id] / ceiling * 100) + '%' }} />
                          ))}
                        </span>
                        <span>{label}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              <div className="pf-dashboard-chart-key" aria-hidden="true">
                {channels.filter(({ id }) => id !== 'unlinked' || showUnlinked).map(({ id, label }) => (
                  <span key={id}><i data-channel={id} />{label}</span>
                ))}
              </div>
              {active && (
                <div className="pf-dashboard-chart-detail">
                  <span aria-live="polite">
                    <strong>{dayFormat.format(new Date(active.day + 'T00:00:00Z'))}</strong>
                    {' · ' + rupees.format(total(active)) + ' · ' + active.count + (active.count === 1 ? ' paid transaction' : ' paid transactions')}
                  </span>
                  <Link prefetch={false} className="pf-dashboard-link" href={transactionLink(active.day)}>View day’s transactions →</Link>
                </div>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}

export function StockWatch({ items, lowThreshold, availableKg, reservedKg }) {
  const ceiling = Math.max(lowThreshold, ...(items?.map((fish) => fish.available + fish.reserved) ?? []));
  return (
    <section className="pf-dashboard-panel pf-dashboard-stock-watch" aria-labelledby="dashboard-stock">
      <div className="pf-dashboard-block-heading">
        <div>
          <span className="pf-dashboard-eyebrow">Inventory</span>
          <h2 id="dashboard-stock" className="pf-dashboard-section-heading">Stock to watch</h2>
        </div>
        <Link prefetch={false} className="pf-dashboard-link" href="/admin/fish?stock=low">View low stock →</Link>
      </div>
      <dl className="pf-dashboard-metrics">
        <div className="pf-dashboard-metric"><dt>Available</dt><dd>{weights.format(availableKg)} <small>kg</small></dd></div>
        <div className="pf-dashboard-metric"><dt>Reserved</dt><dd>{weights.format(reservedKg)} <small>kg</small></dd></div>
      </dl>
      {items == null ? <p className="pf-dashboard-empty">Stock details are unavailable right now.</p>
        : items.length === 0 ? <p className="pf-dashboard-empty">No varieties below {lowThreshold} kg available.</p>
        : <ul className="pf-dashboard-stock-list">
          {items.map((fish) => (
            <li key={fish.id}>
              <Link prefetch={false} href={'/admin/fish?search=' + encodeURIComponent(fish.name)}>
                <span className="pf-dashboard-stock-label">
                  <strong>{fish.name}</strong>
                  <span data-out={fish.available === 0}>
                    {fish.available === 0 ? 'Out of stock' : weights.format(fish.available) + ' kg available'}
                  </span>
                </span>
                <span className="pf-dashboard-stock-track" aria-hidden="true">
                  <span data-stock="available" style={{ width: (fish.available / ceiling * 100) + '%' }} />
                  <span data-stock="reserved" style={{ width: (fish.reserved / ceiling * 100) + '%' }} />
                </span>
                <small>{weights.format(fish.reserved)} kg reserved</small>
              </Link>
            </li>
          ))}
        </ul>}
    </section>
  );
}
