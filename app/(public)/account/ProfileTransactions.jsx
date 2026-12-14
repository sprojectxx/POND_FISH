'use client';

import { useState } from 'react';
import styles from './ProfileTransactions.module.css';

const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const dateFormat = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' });

export function transactionSummary(tx) {
  const online = Boolean(tx.booking_code || tx.booking_id);
  const inStore = Boolean(tx.bill_number || tx.bill_id);
  const date = tx.created_at ? new Date(tx.created_at) : null;
  const paid = tx.final_paid_amount ?? tx.final_paid;
  const value = paid != null && paid !== '' ? Number(paid) : NaN;
  return {
    label: online ? 'Online booking' : inStore ? 'In-store purchase' : 'Purchase',
    reference: tx.booking_code || tx.bill_number || tx.transaction_number || null,
    date: date && Number.isFinite(date.getTime()) ? dateFormat.format(date) : null,
    paid: Number.isFinite(value) ? money.format(value) : null,
    status: tx.status ? String(tx.status).toLowerCase().replaceAll('_', ' ') : null,
  };
}

export default function ProfileTransactions({ profile, mobileNumber, onSave, saving, transactions, demo }) {
  const [draft, setDraft] = useState(null);
  const [showAll, setShowAll] = useState(false);

  async function submit(event) {
    event.preventDefault();
    if (!draft || saving) return;
    if (await onSave(draft)) setDraft(null);
  }

  return (
    <div className={styles.grid}>
      <section className={styles.panel} aria-labelledby="profile-heading">
        <div className={styles.heading}>
          <h2 id="profile-heading">Your profile</h2>
          {profile && !draft && <button type="button" className="pf-tab-btn" onClick={() => setDraft({ ...profile })}>Edit profile</button>}
        </div>
        {!profile ? <p>Profile details are unavailable right now.</p> : draft ? (
          <form onSubmit={submit} className={styles.form}>
            <label>Full name<input type="text" value={draft.name} autoFocus autoComplete="name" disabled={saving}
              onChange={event => setDraft(current => ({ ...current, name: event.target.value }))} /></label>
            <label>Area / neighbourhood<input type="text" value={draft.area} disabled={saving}
              onChange={event => setDraft(current => ({ ...current, area: event.target.value }))} /></label>
            <label>Age<input type="number" min="18" max="120" value={draft.age} disabled={saving}
              onChange={event => setDraft(current => ({ ...current, age: event.target.value }))} /></label>
            {mobileNumber && <p>Sign-in number: <strong>{mobileNumber}</strong> (read only)</p>}
            <div className={styles.actions}>
              <button type="submit" className="pf-btn-book" disabled={saving}>{saving ? 'Saving...' : 'Save changes'}</button>
              <button type="button" className="pf-tab-btn" disabled={saving} onClick={() => setDraft(null)}>Cancel</button>
            </div>
          </form>
        ) : (
          <dl className={styles.facts}>
            <div><dt>Full name</dt><dd>{profile.name || 'Not provided'}</dd></div>
            <div><dt>Area / neighbourhood</dt><dd>{profile.area || 'Not provided'}</dd></div>
            <div><dt>Age</dt><dd>{profile.age || 'Not provided'}</dd></div>
            {mobileNumber && <div><dt>Sign-in number</dt><dd>{mobileNumber}</dd></div>}
          </dl>
        )}
      </section>

      <section className={styles.panel} aria-labelledby="transactions-heading">
        <div className={styles.heading}><h2 id="transactions-heading">Payment history</h2></div>
        {transactions === null ? <p>Payment history is unavailable right now.</p> : transactions.length === 0 ? (
          <p>{demo ? 'No payments yet. Demo bookings don’t collect payment.' : 'No payments yet.'}</p>
        ) : (
          <>
            <ul className={styles.transactions}>
              {(showAll ? transactions : transactions.slice(0, 8)).map((tx, index) => {
                const summary = transactionSummary(tx);
                return (
                  <li key={tx.id || index}>
                    <div><strong>{summary.label}</strong>{summary.reference && <span>{summary.reference}</span>}{summary.date && <span>{summary.date}</span>}</div>
                    <div className={styles.payment}>
                      <strong>{summary.paid === null ? 'Amount unavailable' : summary.paid + ' paid'}</strong>
                      {summary.status && <span className={styles.status}>{summary.status}</span>}
                    </div>
                  </li>
                );
              })}
            </ul>
            {transactions.length > 8 && <button type="button" className="pf-tab-btn" aria-expanded={showAll}
              onClick={() => setShowAll(!showAll)}>{showAll ? 'Show fewer payments' : 'Show more payments'}</button>}
          </>
        )}
        <p>Credits and deductions appear under Subscription &amp; Wallet.</p>
      </section>
    </div>
  );
}
