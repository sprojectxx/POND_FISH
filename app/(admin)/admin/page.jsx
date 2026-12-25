'use client';

/**
 * AP-02: Executive Operations Dashboard
 * Traceability: PondFish Master PRD v2 & Page-by-Page UI Specification Admin Portal (Section 26–37)
 * Authoritative, server-aggregated overview of operations, inventory, bookings,
 * transactions, subscriptions, live truck GPS, freshness alerts, and worker activity.
 */

import RefreshIcon from '@/components/ui/RefreshIcon';
import Link from 'next/link';
import { createAdminReadFlight } from '@/lib/admin-read-flight';
import {useAdminInitialPage} from '@/lib/admin-initial-page';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { AdminPageHeader } from '@/components/ui';
import { SalesPulse, StockWatch } from './DashboardAnalytics';
import './dashboard.css';
import { getAdminLoginUrl, isPortalSubdomain } from '@/lib/portal-routing';

import { LOW_STOCK_KG, PICKUPS_DUE } from '@/lib/admin-operations';

function QueueIcon({ type }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {type === 'pickup' && <path d="M4 10h16l-1.5 10h-13L4 10Zm3 0 4-6m6 6-4-6" />}
      {type === 'alert' && <path d="M10.2 4.8 2.5 18a1.4 1.4 0 0 0 1.2 2h16.6a1.4 1.4 0 0 0 1.2-2L13.8 4.8a2 2 0 0 0-3.6 0ZM12 9v4m0 3h.01" />}
      {type === 'stock' && <path d="M12 3 3 7.5v9l9 4.5 9-4.5v-9L12 3Zm0 9 9-4.5M12 12 3 7.5m9 4.5v9" />}
    </svg>
  );
}

function ActionCard({ title, count, detail, href, tone, icon }) {
  return (
    <Link prefetch={false} className="pf-dashboard-action" data-tone={count > 0 ? tone : undefined} href={href}>
      <span className="pf-dashboard-action-label">
        <span className="pf-dashboard-action-icon"><QueueIcon type={icon} /></span>
        {title}
        <span className="pf-dashboard-action-arrow" aria-hidden="true">&rarr;</span>
      </span>
      <strong className="pf-dashboard-action-count">{count ?? 'Unavailable'}</strong>
      <span className="pf-dashboard-action-detail">{detail}</span>
    </Link>
  );
}

function Metric({ label, value, unit }) {
  return (
    <div className="pf-dashboard-metric">
      <dt>{label}</dt>
      <dd>{value}{unit && <small> {unit}</small>}</dd>
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div className="pf-dashboard-overview" aria-busy="true" aria-label="Loading dashboard metrics">
      <div className="pf-dashboard-trio" aria-hidden="true">
        {[0, 1, 2].map((key) => <div className="pf-admin-shimmer pf-dashboard-action-skeleton" key={key} />)}
      </div>
      <div className="pf-dashboard-panels" aria-hidden="true">
        {[0, 1].map((key) => <div className="pf-admin-shimmer pf-dashboard-panel-skeleton" key={key} />)}
      </div>
    </div>
  );
}

const pickupDeadlineFormat = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
});

function UpcomingPickups({ pickups }) {
  return (
    <section className="pf-dashboard-panel pf-dashboard-upcoming" aria-labelledby="dashboard-upcoming">
      <div className="pf-dashboard-block-heading">
        <h2 id="dashboard-upcoming" className="pf-dashboard-section-heading">Upcoming pickups</h2>
        <Link prefetch={false} className="pf-dashboard-link" href="/admin/bookings">View bookings <span aria-hidden="true">&rarr;</span></Link>
      </div>
      {pickups.length === 0 ? (
        <p className="pf-dashboard-pickup-empty">No upcoming pickups.</p>
      ) : (
        <ul className="pf-dashboard-pickup-list">
          {pickups.map((pickup) => (
            <li key={pickup.id}>
              <Link prefetch={false} className="pf-dashboard-pickup-row" href={`/admin/bookings?search=${encodeURIComponent(pickup.booking_code)}`}>
                <strong>{pickup.booking_code}</strong>
                <time dateTime={pickup.expires_at}>{pickupDeadlineFormat.format(new Date(pickup.expires_at))} IST</time>
                <span className="pf-dashboard-chip">
                  {pickup.status === 'CONFIRMED' ? 'Confirmed' : 'Awaiting collection'}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function AdminDashboardPage() {
  const initial=useAdminInitialPage('overview');
  const [metrics, setMetrics] = useState(()=>initial?.ok?initial.data:null);
  const avoidInitialGet=useRef(Boolean(initial));
  const latestRequest = useRef(0);
  const metricReads = useRef(null);
  if (!metricReads.current) metricReads.current = createAdminReadFlight();
  const [period, setPeriod] = useState('today');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [loading, setLoading] = useState(!initial);
  const [error, setError] = useState(()=>initial&&!initial.ok?initial.error:null);
  const [dropdownOpen, setDropdownOpen] = useState(false);

  const PERIOD_LABELS = {
    today: 'Today',
    yesterday: 'Yesterday',
    this_week: 'This Week',
    this_month: 'This Month',
    all_time: 'All Time',
    custom: 'Custom Range',
  };

  const fetchMetrics = useCallback(async (selectedPeriod, fromVal, toVal) => {
    const requestId = ++latestRequest.current;
    try {
      setLoading(true);
      setError(null);

      let url = `/api/v1/admin/dashboard?period=${encodeURIComponent(selectedPeriod)}`;
      if (selectedPeriod === 'custom') {
        if (fromVal) url += `&from=${encodeURIComponent(fromVal)}`;
        if (toVal) url += `&to=${encodeURIComponent(toVal)}`;
      }

      const res = await metricReads.current.read(url);
      if (requestId !== latestRequest.current) return;

      if (res.status === 401) {
        const isSub = isPortalSubdomain('admin');
        const dest = isSub ? '/' : '/admin';
        window.location.href = getAdminLoginUrl(`redirect=${encodeURIComponent(dest)}`);
        return;
      }

      const json = res.body || {};
      if (!res.ok || !json.success) {
        throw new Error(json.error?.message || 'Failed to load dashboard metrics');
      }

      if (requestId === latestRequest.current) setMetrics(json.data);
    } catch (err) {
      if (requestId !== latestRequest.current) return;
      console.error('[Dashboard Error]:', err);
      setError(err.message || 'Unable to load dashboard metrics.');
    } finally {
      if (requestId === latestRequest.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    // A freshly authorized bootstrap covers only the default Today period.
    // Manual refresh, back navigation and all filter changes still fetch.
    if(avoidInitialGet.current&&period==='today') return;
    avoidInitialGet.current=false;
    fetchMetrics(period, customFrom, customTo);
    return () => { ++latestRequest.current; };
  }, [period, fetchMetrics]);

  const handlePeriodChange = (newPeriod) => {
    setPeriod(newPeriod);
  };

  const handleApplyCustom = (e) => {
    e.preventDefault();
    if (period === 'custom') {
      fetchMetrics('custom', customFrom, customTo);
    }
  };

  const formatCurrency = (val) => {
    const num = Number(val) || 0;
    return `₹${num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };

  return (
    <div className="pf-admin-page-shell">
      <AdminPageHeader
        title="Dashboard"
        subtitle="Store activity, sales and stock at a glance"
        variant="dashboard"
        actions={
          <>
            <div style={{ position: 'relative' }}>
              <button
                onClick={() => setDropdownOpen(!dropdownOpen)}
                className="pf-admin-btn pf-admin-btn-secondary"
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#1E56A0" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="4" width="18" height="18" rx="2" ry="2"/>
                  <line x1="16" y1="2" x2="16" y2="6"/>
                  <line x1="8" y1="2" x2="8" y2="6"/>
                  <line x1="3" y1="10" x2="21" y2="10"/>
                </svg>
                <span>{PERIOD_LABELS[period] || 'Filter Period'}</span>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#64748B" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="6 9 12 15 18 9"/>
                </svg>
              </button>

            {dropdownOpen && (
              <div
                style={{
                  position: 'absolute',
                  top: 'calc(100% + 6px)',
                  right: 0,
                  width: '220px',
                  background: '#FFFFFF',
                  borderRadius: '10px',
                  border: '1px solid #CBD5E1',
                  boxShadow: '0 10px 25px rgba(15, 44, 89, 0.12)',
                  zIndex: 50,
                  padding: '6px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '2px',
                }}
              >
                {[
                  { id: 'today', label: 'Today' },
                  { id: 'yesterday', label: 'Yesterday' },
                  { id: 'this_week', label: 'This Week' },
                  { id: 'this_month', label: 'This Month' },
                  { id: 'all_time', label: 'All Time' },
                  { id: 'custom', label: 'Custom Range' },
                ].map((item) => {
                  const isSelected = period === item.id;
                  return (
                    <button
                      key={item.id}
                      onClick={() => {
                        handlePeriodChange(item.id);
                        if (item.id !== 'custom') setDropdownOpen(false);
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '8px 12px',
                        background: isSelected ? '#EFF6FF' : 'transparent',
                        color: isSelected ? '#1E56A0' : '#334155',
                        border: 'none',
                        borderRadius: '6px',
                        fontSize: '13px',
                        fontWeight: isSelected ? '700' : '500',
                        textAlign: 'left',
                        cursor: 'pointer',
                        transition: 'background 0.1s ease',
                      }}
                    >
                      <span>{item.label}</span>
                      {isSelected && (
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#1E56A0" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                      )}
                    </button>
                  );
                })}

                {period === 'custom' && (
                  <form
                    onSubmit={(e) => {
                      handleApplyCustom(e);
                      setDropdownOpen(false);
                    }}
                    style={{
                      marginTop: '6px',
                      paddingTop: '8px',
                      borderTop: '1px solid #E2E8F0',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '8px',
                    }}
                  >
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                      <span style={{ fontSize: '11px', color: '#64748B', fontWeight: '600' }}>From:</span>
                      <input
                        type="date"
                        value={customFrom}
                        onChange={(e) => setCustomFrom(e.target.value)}
                        style={{
                          background: '#F8FAFC',
                          color: '#0F2C59',
                          border: '1px solid #CBD5E1',
                          borderRadius: '6px',
                          padding: '6px 8px',
                          fontSize: '12px',
                        }}
                      />
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                      <span style={{ fontSize: '11px', color: '#64748B', fontWeight: '600' }}>To:</span>
                      <input
                        type="date"
                        value={customTo}
                        onChange={(e) => setCustomTo(e.target.value)}
                        style={{
                          background: '#F8FAFC',
                          color: '#0F2C59',
                          border: '1px solid #CBD5E1',
                          borderRadius: '6px',
                          padding: '6px 8px',
                          fontSize: '12px',
                        }}
                      />
                    </div>
                    <button
                      type="submit"
                      style={{
                        background: '#1E56A0',
                        color: '#FFFFFF',
                        border: 'none',
                        borderRadius: '6px',
                        padding: '7px 12px',
                        fontSize: '12px',
                        fontWeight: '700',
                        cursor: 'pointer',
                        marginTop: '2px',
                      }}
                    >
                      Apply Range
                    </button>
                  </form>
                )}
              </div>
            )}
          </div>

            <button
              onClick={() => fetchMetrics(period, customFrom, customTo)}
              title="Refresh Metrics"
              className="pf-admin-btn pf-admin-btn-secondary"
              style={{ padding: '0 12px', color: '#1E56A0' }}
            >
              <RefreshIcon style={{
                  transition: 'transform 0.3s ease',
                  transform: loading ? 'rotate(180deg)' : 'none',
                }} />
            </button>
          </>
        }
      />

      {/* Error Banner */}
      {error && (
        <div role="alert" style={{ background: '#FEF2F2', border: '1px solid #FEE2E2', borderRadius: '10px', padding: '14px 20px', marginBottom: '24px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <span style={{ fontWeight: '700', color: '#DC2626' }}>{metrics ? 'Could not refresh. Showing the last loaded numbers. ' : 'Could not load the dashboard. '}</span>
            <span style={{ color: '#DC2626' }}>{error}</span>
          </div>
          <button
            onClick={() => fetchMetrics(period, customFrom, customTo)}
            style={{ background: '#DC2626', color: '#FFF', border: 'none', padding: '6px 14px', borderRadius: '6px', cursor: 'pointer', fontSize: '13px', fontWeight: 'bold' }}
          >
            Retry
          </button>
        </div>
      )}

      {/* Subtle Top Progress Bar during background refresh */}
      {loading && metrics && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            height: '3px',
            background: '#E2E8F0',
            overflow: 'hidden',
            zIndex: 9999,
          }}
        >
          <div
            className="pf-animate-indeterminate"
            style={{
              width: '40%',
              height: '100%',
              background: 'linear-gradient(90deg, #1E56A0, #38BDF8, #1E56A0)',
              borderRadius: '2px',
            }}
          />
        </div>
      )}

      {loading && !metrics && <DashboardSkeleton />}

      {metrics && (
        <div className="pf-dashboard-overview pf-dashboard-command">
          <section className="pf-dashboard-hero" aria-labelledby="dashboard-overview">
            <div className="pf-dashboard-hero-content">
              <div className="pf-dashboard-hero-copy">
                <span className="pf-dashboard-kicker">PondFish Admin</span>
                <h2 id="dashboard-overview" className="pf-dashboard-hero-title">Store overview</h2>
                <p>Pickups, sales and stock in one place.</p>
              </div>
              <div className="pf-dashboard-block-heading">
                <h3 className="pf-dashboard-section-heading">Needs attention</h3>
                {metrics.truck.status === 'LIVE' && (
                  <Link prefetch={false} className="pf-dashboard-chip pf-dashboard-chip-live" href="/admin/journeys">
                    <span aria-hidden="true" /> Truck live · View tracking
                  </Link>
                )}
              </div>
              <div className="pf-dashboard-trio">
                <ActionCard icon="pickup" title="Pickups due today" count={metrics.operations?.pickups_due_today}
                  detail="Due by end of day (IST)" tone="blue" href={`/admin/bookings?status=${PICKUPS_DUE}`} />
                <ActionCard icon="alert" title="Order alerts" count={metrics.operations?.order_alerts}
                  detail={metrics.operations?.order_alerts == null ? 'Open the alerts page to check' :
                    metrics.operations?.urgent_order_alerts > 0 ? `${metrics.operations.urgent_order_alerts} urgent` :
                      'Review operational exceptions'}
                  tone={metrics.operations?.urgent_order_alerts > 0 ? 'red' : 'amber'} href="/admin/exceptions" />
                <ActionCard icon="stock" title="Low stock" count={metrics.inventory.low_stock}
                  detail={`Varieties with under ${LOW_STOCK_KG} kg available`} tone="amber" href="/admin/fish?stock=low" />
              </div>
            </div>
          </section>

          <div className="pf-dashboard-primary">
            <div className="pf-dashboard-primary-aside">
              <SalesPulse days={metrics.transactions.sales_trend} />
            </div>
            <div className="pf-dashboard-primary-aside">
              <StockWatch items={metrics.inventory.stock_watch} lowThreshold={LOW_STOCK_KG}
                availableKg={metrics.inventory.total_available_kg} reservedKg={metrics.inventory.total_reserved_kg} />
              <UpcomingPickups pickups={metrics.operations?.upcoming_pickups ?? []} />
            </div>
          </div>

          <div className="pf-dashboard-panels pf-dashboard-summary">
            <section className="pf-dashboard-panel" aria-labelledby="dashboard-sales">
              <div className="pf-dashboard-block-heading">
                <h2 id="dashboard-sales" className="pf-dashboard-section-heading">Bookings &amp; sales</h2>
                <span className="pf-dashboard-chip">{PERIOD_LABELS[metrics.dateRange?.period] || 'Selected period'}</span>
              </div>
              <dl className="pf-dashboard-metrics">
                <Metric label="Bookings placed" value={metrics.bookings.period_bookings} />
                <Metric label="Pickups completed" value={metrics.workers.completed_bookings} />
                <Metric label="Amount collected" value={formatCurrency(metrics.transactions.final_paid_amount)} />
              </dl>
              <div className="pf-dashboard-chips">
                <Link prefetch={false} className="pf-dashboard-link" href="/admin/bookings">View bookings <span aria-hidden="true">&rarr;</span></Link>
                <Link prefetch={false} className="pf-dashboard-link" href="/admin/transactions">View transactions <span aria-hidden="true">&rarr;</span></Link>
              </div>
            </section>
            <section className="pf-dashboard-panel" aria-labelledby="dashboard-store">
              <div className="pf-dashboard-block-heading">
                <h2 id="dashboard-store" className="pf-dashboard-section-heading">Store snapshot</h2>
                <span className="pf-dashboard-chip">Current status</span>
              </div>
              <dl className="pf-dashboard-metrics">
                <Metric label="Active subscriptions" value={metrics.subscriptions.active_subscriptions} />
                <Metric label="Expiring in 7 days" value={metrics.subscriptions.expiring_soon} />
                <Metric label="Enabled staff accounts" value={metrics.workers.active_workers} />
              </dl>
              <div className="pf-dashboard-chips">
                <Link prefetch={false} className="pf-dashboard-link" href="/admin/subscriptions">Subscriptions →</Link>
                <Link prefetch={false} className="pf-dashboard-link" href="/admin/workers">Staff accounts →</Link>
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
