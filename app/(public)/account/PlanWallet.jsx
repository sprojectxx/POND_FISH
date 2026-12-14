'use client';

import { useState } from 'react';
import Link from 'next/link';
import styles from './PlanWallet.module.css';

const money = new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2,
});
const weight = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const dateFormat = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' });

const activityLabels = {
  PURCHASE: 'Subscription credit added',
  DEBIT_BOOKING: 'Credit used for a booking',
  DEBIT_BILL: 'Credit used in store',
  CREDIT_REFUND: 'Credit returned',
  ADJUSTMENT: 'Wallet adjustment',
};

function amount(value) {
  if (value == null || (typeof value === 'string' && !value.trim())) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function formatDate(value) {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) ? dateFormat.format(date) : null;
}

export function formatWalletActivity(entry) {
  const type = String(entry.type || entry.entry_type || '').toUpperCase();
  const value = amount(entry.amount);
  const delta = value == null ? null : type === 'DEBIT_BOOKING' || type === 'DEBIT_BILL'
    ? -Math.abs(value) : type === 'PURCHASE' || type === 'CREDIT_REFUND' ? Math.abs(value) : value;
  return {
    label: entry.description || activityLabels[type] || 'Wallet entry',
    date: formatDate(entry.createdAt ?? entry.created_at),
    delta,
    labelAmount: delta == null ? 'Amount unavailable' : (delta < 0 ? '−' : delta > 0 ? '+' : '') + money.format(Math.abs(delta)),
  };
}

export default function PlanWallet({ activePlan, walletBalance, ledger, planAvailable, demo }) {
  const [showAll, setShowAll] = useState(false);
  const expiry = formatDate(activePlan?.expiresAt);
  const status = activePlan?.status ? String(activePlan.status).replaceAll('_', ' ').toLowerCase() : null;
  const limit = amount(activePlan?.weeklyLimitKg);
  const used = amount(activePlan?.weeklyUsedKg);
  const remaining = amount(activePlan?.weeklyRemainingKg ?? activePlan?.remainingWeeklyKg);
  const hasAllowance = limit !== null && used !== null && remaining !== null && limit > 0 && used >= 0 && remaining >= 0;
  const availableCredit = planAvailable ? amount(walletBalance) : null;

  return (
    <div className={styles.grid}>
      <section className={styles.panel} aria-labelledby="account-plan-title">
        <h2 id="account-plan-title">Your plan</h2>
        {!planAvailable ? <p>Plan details are unavailable right now.</p> : activePlan ? (
          <>
            <div className={styles.planTitle}>
              <h3>{activePlan.planTitle || activePlan.title || 'Subscription plan'}</h3>
              {status && <span className={styles.badge} data-active={status === 'active'}>{status}</span>}
            </div>
            {expiry && <p>Valid until <strong>{expiry}</strong></p>}
            {hasAllowance && (
              <div className={styles.allowance}>
                <h3>Weekly fish allowance</h3>
                <p><strong>{weight.format(remaining)} kg left</strong> <span>of {weight.format(limit)} kg</span></p>
                <p>{weight.format(used)} kg used this week</p>
                <progress aria-label="Weekly fish allowance used" max={limit} value={Math.min(used, limit)} />
              </div>
            )}
          </>
        ) : (
          <>
            <p>You don&apos;t have an active plan.</p>
            <Link href="/subscriptions">Explore subscription plans &rarr;</Link>
          </>
        )}
      </section>

      <section className={styles.panel} aria-labelledby="account-wallet-title">
        <h2 id="account-wallet-title">Your wallet</h2>
        <div className={styles.balance}>
          <span>Available credit</span>
          <strong>{availableCredit === null ? 'Unavailable' : money.format(availableCredit)}</strong>
        </div>
        <p>Credit applies to eligible fish at checkout.</p>
        {demo && <p className={styles.demo}>Demo orders don&apos;t use wallet credit.</p>}

        <div className={styles.activity}>
          <h3>Wallet activity</h3>
          {ledger === null ? <p>Wallet activity is unavailable right now.</p> : ledger.length === 0 ? <p>No wallet activity yet.</p> : (
            <>
              <ul className={styles.rows}>
                {(showAll ? ledger : ledger.slice(0, 8)).map((entry, index) => {
                  const activity = formatWalletActivity(entry);
                  return (
                    <li key={entry.id || index}>
                      <div><strong>{activity.label}</strong>{activity.date && <span>{activity.date}</span>}</div>
                      <strong data-credit={activity.delta > 0}>{activity.labelAmount}</strong>
                    </li>
                  );
                })}
              </ul>
              {ledger.length > 8 && <button className="pf-tab-btn" type="button" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>{showAll ? 'Show fewer entries' : 'Show more activity'}</button>}
            </>
          )}
        </div>
      </section>
    </div>
  );
}
