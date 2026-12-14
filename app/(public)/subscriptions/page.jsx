'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import CustomerAuthModal from '../components/CustomerAuthModal';
import { getCustomerSession } from '../lib/customer-session';
import ErrorState from '../components/ErrorState';
import usePublicSubscriptionPlans from '../components/usePublicSubscriptionPlans';

const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2, minimumFractionDigits: 0 });
const quantity = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 });
const factsStyle = { display: 'grid', gap: '12px', margin: '20px 0 0' };
const rowStyle = { display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '4px 12px', color: '#334155' };
const valueStyle = { margin: 0, color: '#0f2c59', fontWeight: 750 };

export default function SubscriptionsPage() {
  const { plans, loading, error, retry } = usePublicSubscriptionPlans();
  const [signInOpen, setSignInOpen] = useState(false);
  const [requestedPlan, setRequestedPlan] = useState(null);
  const [showCheckoutNotice, setShowCheckoutNotice] = useState(false);
  const closeSignIn = useCallback(() => setSignInOpen(false), []);
  const handleSignIn = useCallback(() => {
    setSignInOpen(false);
    setShowCheckoutNotice(true);
  }, []);

  function handleBuy(plan) {
    setRequestedPlan(plan.id);
    const signedIn = Boolean(getCustomerSession()?.token);
    setShowCheckoutNotice(signedIn);
    if (!signedIn) setSignInOpen(true);
  }

  return (
    <div className="pf-subs-page">
      <div className="pf-container">
        <header className="pf-subs-header">
          <h1 className="pf-subs-title">Fish subscription plans</h1>
          <p className="pf-subs-subtitle">Compare weekly prices, store credit, and how much eligible fish each plan can cover.</p>
        </header>

        {loading ? (
          <p role="status">Loading subscription plans…</p>
        ) : error ? (
          <ErrorState title="Could not load subscription plans" message={error} onRetry={retry} />
        ) : plans.length === 0 ? (
          <div>
            <p>No subscription plans are available right now.</p>
            <Link href="/fish">Browse the fish catalogue</Link>
          </div>
        ) : (
          <>
            <div className="pf-subs-plans-grid">
              {plans.map((plan) => (
                <article key={plan.id} className="pf-plan-card">
                  <h2 className="pf-plan-card-title">{plan.title}</h2>
                  <div className="pf-plan-card-pricing">
                    <span className="pf-plan-card-price">{rupees.format(plan.price)}</span>
                    <span className="pf-plan-card-validity">/ week</span>
                  </div>
                  <dl style={factsStyle}>
                    <div style={rowStyle}><dt>Store credit</dt><dd style={valueStyle}>{rupees.format(plan.creditAmount)}</dd></div>
                    <div style={rowStyle}><dt>Weekly fish allowance</dt><dd style={valueStyle}>{quantity.format(plan.weeklyQtyLimitKg)} kg</dd></div>
                    <div style={rowStyle}><dt>Plan validity</dt><dd style={valueStyle}>{plan.validityDays} days</dd></div>
                  </dl>
                  <p style={{ color: '#0f2c59', fontWeight: 700, margin: '14px 0 0' }}>
                    ₹100 off the first kg of an eligible fish, once per order.
                  </p>
                  <p style={{ color: '#334155', margin: '14px 0' }}>
                    Priority booking for the 7 am fish delivery, before walk-in sales begin.
                  </p>
                  <button type="button" className="pf-plan-cta-btn" onClick={() => handleBuy(plan)}
                    aria-label={'Buy plan: ' + plan.title}>
                    Buy plan
                  </button>
                  {showCheckoutNotice && requestedPlan === plan.id && (
                    <p role="status" style={{ color: '#334155', margin: '10px 0 0' }}>
                      Online subscription checkout is not available yet. You have not been charged.
                    </p>
                  )}
                </article>
              ))}
            </div>

            <section className="pf-subs-edu-card" aria-labelledby="subscription-terms">
              <h2 id="subscription-terms" className="pf-subs-edu-title">How store credit works</h2>
              <p className="pf-subs-edu-item-text">
                Store credit is your rupee balance. Your weekly allowance is the maximum weight of eligible fish that credit can cover each week.
                You may owe a balance if you run out of credit, go over the weekly allowance, or choose fish your plan doesn’t cover.
              </p>
              <p className="pf-subs-edu-item-text" style={{ marginTop: '12px' }}>
                Online subscription checkout isn’t available yet. <Link href="/contact">Contact the store</Link> for more information.
              </p>
            </section>
          </>
        )}
      </div>
      <CustomerAuthModal open={signInOpen} onClose={closeSignIn} onSuccess={handleSignIn} />
    </div>
  );
}
