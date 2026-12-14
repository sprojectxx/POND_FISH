'use client';

import React from 'react';
import Link from 'next/link';
import { ArrowRight } from './Icons';
import ErrorState from './ErrorState';
import usePublicSubscriptionPlans from './usePublicSubscriptionPlans';

export default function SubscriptionSection() {
  const { plans, loading, error, retry } = usePublicSubscriptionPlans();

  return (
    <section id="subscription-plans" style={{ padding: '70px 0', backgroundColor: '#ffffff', borderBottom: '1px solid #e2e8f0' }}>
      <div className="pf-container">
        <div className="pf-section-head">
          <div>
            <h2 className="pf-section-title">Fresh fish subscription plans</h2>
          </div>
        </div>

        {loading && <p role="status">Loading subscription plans…</p>}
        {error && <ErrorState title="Subscription Plans Unavailable" message={error} onRetry={retry} />}
        {!loading && !error && plans.length === 0 && <p>No subscription plans are available right now.</p>}
        <div className="pf-subs-grid">
          {plans.map((plan) => (
            <div key={plan.id} className="pf-sub-card">
              <div style={{ marginBottom: '16px' }}>
                <h3 style={{ fontSize: '20px', fontWeight: '800', color: '#0f2c59', marginBottom: '6px' }}>
                  {plan.title}
                </h3>
              </div>

              <div style={{ marginBottom: '20px', paddingBottom: '16px', borderBottom: '1px solid #f1f5f9' }}>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: '4px' }}>
                  <span style={{ fontSize: '32px', fontWeight: '900', color: '#1e56a0' }}>₹{plan.price.toLocaleString('en-IN')}</span>
                  <span style={{ fontSize: '12px', fontWeight: '700', color: '#64748b' }}>/ week</span>
                </div>
                <div style={{
                  display: 'inline-block',
                  marginTop: '8px',
                  backgroundColor: '#e8f1f5',
                  color: '#1e56a0',
                  borderRadius: '9999px',
                  padding: '3px 10px',
                  fontSize: '11px',
                  fontWeight: '800'
                }}>
                  {plan.weeklyQtyLimitKg} kg/week
                </div>
              </div>

              <p style={{ color: '#334155', fontSize: '13px', marginBottom: '24px', flex: 1 }}>
                ₹{plan.creditAmount.toLocaleString('en-IN')} store credit
              </p>

              <p style={{ color: '#334155', fontSize: '13px', fontWeight: '700', marginBottom: '8px' }}>
                ₹100 off the first kg of an eligible fish, once per order.
              </p>
              <p style={{ color: '#334155', fontSize: '13px', marginBottom: '16px' }}>
                Priority booking for the 7 am fish delivery, before walk-in sales begin.
              </p>

              <Link
                href="/subscriptions"
                className="pf-btn-primary"
                style={{
                  width: '100%',
                  justifyContent: 'center',
                  borderRadius: '12px',
                  backgroundColor: '#0f2c59',
                  textAlign: 'center'
                }}
              >
                <span>View Subscription Plans</span>
                <ArrowRight size={14} />
              </Link>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
