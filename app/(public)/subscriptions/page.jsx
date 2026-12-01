'use client';

import Link from 'next/link';
import EmptyState from '../components/EmptyState';
import ErrorState from '../components/ErrorState';
import { Check, ArrowRight } from '../components/Icons';
import usePublicSubscriptionPlans from '../components/usePublicSubscriptionPlans';

export default function SubscriptionsPage() {
  const { plans, loading, error, retry } = usePublicSubscriptionPlans();

  return (
    <div className="pf-subs-page">
      <div className="pf-container">
        {/* 1. Page Header Section */}
        <div className="pf-subs-header">
          <h1 className="pf-subs-title">
            Fresh Catch Subscription Plans
          </h1>
          <p className="pf-subs-subtitle">
            Subscriptions convert your upfront plan fee into PondFish Store Credit to spend on daily fresh lake harvest, combined with a weekly quantity allowance to reserve prime morning catches.
          </p>
        </div>

        {/* 2. Visual Direction Callout: Store Credit Concept Banner */}
        <div className="pf-subs-banner">
          <div className="pf-subs-banner-copy">
            <div className="pf-subs-banner-eyebrow">
              Store Credit &amp; Weekly Allowance
            </div>
            <h2 className="pf-subs-banner-title">
              Upfront Plan Fees Become PondFish Store Credit
            </h2>
            <p className="pf-subs-banner-desc">
              Subscriptions convert your upfront plan fee into PondFish Store Credit to spend on daily fresh lake harvest, combined with a weekly quantity allowance to reserve prime morning catches before walk-ins open.
            </p>
          </div>
          <div className="pf-subs-banner-stats">
            <div className="pf-subs-stat-card">
              <div className="pf-subs-stat-val green">Store Credit</div>
              <div className="pf-subs-stat-lbl">Account Balance</div>
            </div>
            <div className="pf-subs-stat-card">
              <div className="pf-subs-stat-val blue">Weekly Quota</div>
              <div className="pf-subs-stat-lbl">Weight Allowance</div>
            </div>
          </div>
        </div>

        {/* 3. Subscription Plans Grid */}
        {loading ? (
          <div className="pf-subs-plans-grid">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="pf-plan-card"
                style={{ height: '480px' }}
              >
                <div>
                  <div style={{ width: '120px', height: '24px', borderRadius: '6px', background: '#e2e8f0', marginBottom: '20px' }}></div>
                  <div style={{ width: '60%', height: '36px', borderRadius: '6px', background: '#e2e8f0', marginBottom: '12px' }}></div>
                  <div style={{ width: '85%', height: '16px', borderRadius: '6px', background: '#f1f5f9', marginBottom: '28px' }}></div>
                  <div style={{ width: '100%', height: '70px', borderRadius: '12px', background: '#f1f5f9', marginBottom: '24px' }}></div>
                </div>
                <div style={{ width: '100%', height: '48px', borderRadius: '12px', background: '#e2e8f0' }}></div>
              </div>
            ))}
          </div>
        ) : error ? (
          <ErrorState
            title="Subscription Plans Unavailable"
            message={error}
            onRetry={retry}
          />
        ) : plans.length === 0 ? (
          <EmptyState
            title="No Subscription Plans Configured"
            message="Subscription plans are currently undergoing seasonal review. Please visit our Bangalore counter for walk-in fresh catch rates."
            actionLabel="Browse Fish Catalogue"
            onAction={() => window.location.href = '/#fish-availability'}
          />
        ) : (
          <div className="pf-subs-plans-grid">
            {plans.map((plan) => (
                <div key={plan.id} className="pf-plan-card">
                  <div>
                    {/* Plan Title */}
                    <h3 className="pf-plan-card-title">
                      {plan.title}
                    </h3>

                    {/* Price */}
                    <div className="pf-plan-card-pricing">
                      <span className="pf-plan-card-price">
                        ₹{plan.price.toLocaleString('en-IN')}
                      </span>
                      <span className="pf-plan-card-validity">
                        / {plan.validityDays} days validity
                      </span>
                    </div>

                    {/* Store Credit Box */}
                    <div className="pf-plan-credit-box">
                      <div className="pf-plan-credit-tag">
                        Monetary Store Credit
                      </div>
                      <div className="pf-plan-credit-amount">
                        Get ₹{plan.creditAmount.toLocaleString('en-IN')} Store Credit
                      </div>
                      <div className="pf-plan-credit-desc">
                        Full monetary balance credited to your store account to spend on fresh lake catch.
                      </div>
                    </div>

                    {/* Weekly Limits & Key Features List */}
                    <div className="pf-plan-perks">
                      <div className="pf-plan-perk-item">
                        <Check size={16} color="#159c57" style={{ marginTop: '2px', flexShrink: 0 }} />
                        <div>
                          <strong style={{ color: '#0f2c59' }}>Weekly Reservation Quota:</strong>{' '}
                          <span style={{ color: '#475569' }}>Up to <strong style={{ color: '#1e56a0' }}>{plan.weeklyQtyLimitKg} kg/week</strong> priority reserve allowance.</span>
                        </div>
                      </div>

                      <div className="pf-plan-perk-item">
                        <Check size={16} color="#159c57" style={{ marginTop: '2px', flexShrink: 0 }} />
                        <div>
                          <strong style={{ color: '#0f2c59' }}>Store Credit Balance:</strong>{' '}
                          <span style={{ color: '#475569' }}>Valid against all eligible daily fresh fish varieties at Bangalore counter.</span>
                        </div>
                      </div>

                      <div className="pf-plan-perk-item">
                        <Check size={16} color="#159c57" style={{ marginTop: '2px', flexShrink: 0 }} />
                        <div>
                          <strong style={{ color: '#0f2c59' }}>07:00 AM Morning Truck Priority:</strong>{' '}
                          <span style={{ color: '#475569' }}>Lock in peak freshness before morning walk-in rush.</span>
                        </div>
                      </div>

                      <div className="pf-plan-perk-item">
                        <Check size={16} color="#159c57" style={{ marginTop: '2px', flexShrink: 0 }} />
                        <div>
                          <strong style={{ color: '#0f2c59' }}>Validity Window:</strong>{' '}
                          <span style={{ color: '#475569' }}>Active for {plan.validityDays} days from server activation.</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  <Link href="/contact" className="pf-plan-cta-btn">
                    <span>Ask the store about this plan</span>
                    <ArrowRight size={16} />
                  </Link>
                </div>
            ))}
          </div>
        )}

        {/* 4. Educational Section: Weekly Allowance vs. Monetary Credit */}
        <div className="pf-subs-edu-card">
          <h2 className="pf-subs-edu-title">
            Understanding Your Subscription: Credit vs. Weekly Allowance
          </h2>
          <div className="pf-subs-edu-grid">
            <div className="pf-subs-edu-item">
              <h3 className="pf-subs-edu-item-heading">
                Monetary Store Credit (₹)
              </h3>
              <p className="pf-subs-edu-item-text">
                This is your stored rupee balance. When you collect or order fish, the itemized total is deducted from this credit balance. You pay zero extra unless your order exceeds this amount.
              </p>
            </div>

            <div className="pf-subs-edu-item">
              <h3 className="pf-subs-edu-item-heading">
                Weekly Allowance Quota (kg)
              </h3>
              <p className="pf-subs-edu-item-text">
                The weekly weight allowance is set by your plan and resets each week.
              </p>
            </div>

            <div className="pf-subs-edu-item">
              <h3 className="pf-subs-edu-item-heading">
                How to Subscribe
              </h3>
              <p className="pf-subs-edu-item-text">
                Contact the PondFish store to ask about subscribing. Online checkout is currently unavailable on this website.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
