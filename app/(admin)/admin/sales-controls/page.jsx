'use client';

import { cloneElement, useCallback, useEffect, useId, useState } from 'react';
import AdminPageHeader from '@/components/ui/AdminPageHeader';
import RefreshIcon from '@/components/ui/RefreshIcon';
import styles from './sales.module.css';

const amount = (value, onChange, options = {}) => <input type="number" min="0" step="0.01" value={value}
  onChange={e => onChange(e.target.value === '' ? '' : Number(e.target.value))} {...options} />;

function Toggle({ checked, onChange, children, disabled = false }) {
  return <label className={styles.check}><input type="checkbox" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />{children}</label>;
}

function Field({ label, children }) {
  const id = useId();
  return <label className={styles.field} htmlFor={id}><span>{label}</span>{cloneElement(children, { id })}</label>;
}

function Section({ title, copy, children, badge }) {
  return <section className={styles.panel}>
    <header className={styles.sectionHeading}>
      <h2>{title}</h2>
      {badge}
    </header>
    <p className={styles.description}>{copy}</p>
    {children}
  </section>;
}

function validNumber(value, min, max, places) {
  const scaled = value * (10 ** places);
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max &&
    Math.abs(Math.round(scaled) - scaled) < 1e-6;
}

function prepareSave(controls, saved) {
  // Modern scheduling is a separate policy; preserve every legacy slot exactly.
  const candidate = { ...controls, slots: saved.slots };
  for (const key of ['cutting', 'labour', 'threshold'])
    if (!controls[key].enabled) candidate[key] = { ...saved[key], enabled: false };

  let problem = '';
  if (!validNumber(candidate.recommendationPct, 0, 100, 2)) problem = 'Enter a recommendation discount from 0 to 100%, with up to 2 decimals.';
  else if (candidate.eligibleFishIds.length > 250) problem = 'Select no more than 250 recommended fish.';
  else if (['cutting', 'labour'].some(k => candidate[k].enabled && !validNumber(candidate[k].amount, .01, 100000, 2)))
    problem = 'Enter a fee from ₹0.01 to ₹100,000 for each charge that is on, or turn the charge off.';
  else if (candidate.threshold.enabled && (!validNumber(candidate.threshold.minimum, .01, 10000000, 2) ||
      !validNumber(candidate.threshold.discountPct, 0, 100, 2))) problem = 'Enter a valid minimum spend and a discount from 0 to 100% in Spend benefits.';
  else if (candidate.threshold.enabled && !candidate.threshold.discountPct && !candidate.threshold.freeCutting && !candidate.threshold.freeLabour)
    problem = 'Choose an extra discount or a fee waiver in Spend benefits.';

  return { candidate, problem, changed: JSON.stringify(candidate) !== JSON.stringify(saved) };
}

function hasValidHours(hours) {
  const clock = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/;
  return Boolean(hours && typeof hours.openingTime === 'string' && typeof hours.closingTime === 'string' &&
    clock.test(hours.openingTime) && clock.test(hours.closingTime) && hours.openingTime < hours.closingTime);
}

function scheduleBaseline(data) {
  const state = data?.scheduling;
  const supported = state?.supported === true;
  const configured = supported && state.configured === true;
  return {
    supported, configured,
    enabled: supported && (configured ? state.enabled === true : data.controls.slots.length > 0),
    eligibleFishIds: supported && Array.isArray(state.eligibleFishIds) ? [...state.eligibleFishIds].sort() : [],
    hours: supported ? state.hours ?? null : null,
  };
}

function scheduleEdit(data, draft) {
  const saved = scheduleBaseline(data);
  if (!saved.supported || !draft) return { value: null, problem: '' };
  const value = { enabled: draft.enabled, eligibleFishIds: [...draft.eligibleFishIds].sort() };
  // In legacy mode, an explicit turn-off changes policy even when backend's
  // unconfigured default was false. Compare against the visible legacy state.
  if (value.enabled === saved.enabled &&
      JSON.stringify(value.eligibleFishIds) === JSON.stringify(saved.eligibleFishIds)) return { value: null, problem: '' };
  let problem = '';
  if (value.enabled && !value.eligibleFishIds.some(id => data.fish.some(f => f.id === id)))
    problem = 'Select at least one eligible fish for scheduled booking.';
  else if (value.enabled && !hasValidHours(saved.hours))
    problem = 'Save valid store opening and closing hours in Store Operations before enabling scheduled booking.';
  else if (value.eligibleFishIds.length > 250)
    problem = 'Select no more than 250 fish for scheduled booking.';
  return { value, problem };
}

function ScheduledBooking({ fish, savedWindowCount, saved, draft, onChange, saving, problem, pending }) {
  const [filter, setFilter] = useState('');
  const selection = draft ?? saved;
  const enabled = selection.enabled;
  const eligible = selection.eligibleFishIds;
  const visible = fish.filter(f => f.name.toLowerCase().includes(filter.toLowerCase()));
  const count = fish.filter(f => eligible.includes(f.id)).length;
  const legacy = saved.supported && !saved.configured && savedWindowCount > 0;

  return <Section title="Scheduled booking"
    badge={saved.supported
      ? <span className={styles.policyBadge}>{legacy ? 'Existing windows' : saved.configured ? (saved.enabled ? 'Saved: ON' : 'Saved: OFF') : 'Not configured'}</span>
      : <span className={styles.previewBadge}>UI preview only</span>}
    copy="Choose whether customers can schedule pickup in the next seven days and which fish can be booked ahead.">
    <div className={styles.switchRow}>
      <div>
        <strong>Allow scheduled booking</strong>
        <p>{legacy && !pending ? 'Existing pickup windows remain in use.' :
          enabled ? 'Allow advance pickup for eligible fish.' : 'Standard pickup only.'}</p>
      </div>
      <button type="button" role="switch" aria-checked={enabled} aria-label="Allow scheduled booking" disabled={saving}
        className={styles.switch} data-on={enabled} onClick={() => onChange({ enabled: !enabled, eligibleFishIds: eligible })}>
        <span aria-hidden="true" /><strong>{enabled ? 'ON' : 'OFF'}</strong>
      </button>
    </div>
    <div className={styles.caption}>
      <strong>Fish eligible for advance booking</strong>
      <span>{count} eligible · {fish.length - count} excluded</span>
    </div>
    <Field label="Find fish for scheduling">
      <input type="search" value={filter} onChange={e => setFilter(e.target.value)} placeholder="Search fish names" />
    </Field>
    <div className={styles.fishList}>
      {visible.map(f => {
        const included = eligible.includes(f.id);
        return <div className={styles.fishRow} key={f.id}>
          <Toggle checked={included} disabled={!enabled || saving} onChange={checked => onChange({
            enabled, eligibleFishIds: checked ? [...eligible, f.id] : eligible.filter(id => id !== f.id)
          })}>{f.name}</Toggle>
          <span className={included ? styles.eligible : styles.excluded}>{included ? 'Eligible' : 'Excluded'}</span>
        </div>;
      })}
      {!visible.length && <p className={styles.note}>No matching fish.</p>}
    </div>
    {saved.supported ? <>
      <p className={styles.note}>{hasValidHours(saved.hours)
        ? 'Pickup times follow saved store hours (' + saved.hours.openingTime + '–' + saved.hours.closingTime + ' IST).'
        : <>Store hours are missing or invalid (including overnight windows). Set opening and closing hours in <a href="/admin/settings">Store Operations</a>, then reload these controls.</>}</p>
      {legacy && <p className={styles.previewNotice}>Your {savedWindowCount} previously published pickup {savedWindowCount === 1 ? 'window remains' : 'windows remain'} in use until you save an explicit scheduling change. The list above configures the new rule, not the old windows. Existing orders keep their pickup times.</p>}
      {problem && <p className={styles.warning} role="status">{problem}</p>}
      {pending && !problem && <p className={styles.previewNotice}>Unsaved scheduling changes. Use the reason and Save controls below. Existing orders are not changed.</p>}
      <p className={styles.note}>For now, scheduled online checkout is available only for orders with no payment due. Orders requiring online payment must use standard pickup.</p>
    </> : <>
      <p className={styles.previewNotice}>Design review only. These booking choices are not saved, sent to customers, or applied by Save controls. Existing pickup rules and orders remain unchanged.</p>
      {savedWindowCount > 0 && <p className={styles.note}>{savedWindowCount} existing pickup {savedWindowCount === 1 ? 'window remains' : 'windows remain'} configured under the current booking rules.</p>}
    </>}
  </Section>;
}

export default function SalesControls() {
  const [data, setData] = useState(null), [controls, setControls] = useState(null), [reason, setReason] = useState('');
  const [scheduleDraft, setScheduleDraft] = useState(null);
  const [busy, setBusy] = useState(true), [error, setError] = useState(''), [notice, setNotice] = useState(''), [filter, setFilter] = useState('');
  const endpoint = '/api/v1/admin/sales-controls';
  const load = useCallback(async () => {
    setBusy(true); setError(''); setNotice('');
    try {
      const r = await fetch(endpoint, { cache: 'no-store', credentials: 'same-origin' }), j = await r.json();
      if (!r.ok || !j.success) throw new Error(j.error?.message || 'Could not load controls.');
      setData(j.data); setControls(j.data.controls); setReason(''); setScheduleDraft(null);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const set = (key, value) => setControls(old => ({ ...old, [key]: value }));
  const nested = (key, field, v) => setControls(old => ({ ...old, [key]: { ...old[key], [field]: v } }));
  const edit = controls ? prepareSave(controls, data.controls) : null;
  const schedule = data ? scheduleEdit(data, scheduleDraft) : { value: null, problem: '' };
  const reasonOK = reason.trim().length >= 5 && reason.length <= 300;
  const dirty = Boolean(edit?.changed || schedule.value);
  const ready = !busy && dirty && !edit?.problem && !schedule.problem && reasonOK;
  const hint = edit?.problem || schedule.problem || (!dirty ? 'No changes to save.' :
    !reasonOK ? 'Add a reason of at least 5 characters to enable Save controls.' : 'Ready to save your changes.');

  async function save(e) {
    e.preventDefault();
    if (!ready) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const payload = { controls: edit.candidate, reason: reason.trim() };
      if (schedule.value) payload.scheduling = schedule.value;
      const r = await fetch(endpoint, { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const j = await r.json();
      if (!r.ok || !j.success) throw new Error(j.error?.message || 'Could not save controls.');
      setControls(j.data.controls); setData(old => ({ ...old, controls: j.data.controls, scheduling: j.data.scheduling ?? old.scheduling })); setReason('');
      if (schedule.value || (j.data.scheduling?.supported === true && !data.scheduling?.supported)) setScheduleDraft(null);
      setNotice('Changes saved for new website checkouts.');
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  return <div className={'pf-admin-page-shell ' + styles.page}>
    <AdminPageHeader title="Sales Controls" subtitle="Manage website checkout offers, fees and spending benefits."
      actions={<button type="button" onClick={load} disabled={busy} className="pf-admin-btn pf-admin-btn-secondary pf-admin-btn-refresh">
        <RefreshIcon size={14} /> {busy ? 'Loading...' : 'Reload saved controls'}
      </button>} />

    {error && <p className={styles.error} role="alert">{error}</p>}
    {notice && <p className={styles.success} role="status">{notice}</p>}
    {!controls ? <section className={styles.panel}>{busy ? <p role="status">Loading sales controls...</p> :
      <button type="button" className="pf-admin-btn pf-admin-btn-secondary" onClick={load}>Retry</button>}</section> : <>
      <div className={styles.meta}>
        <span>Store: <strong>{data.storeId}</strong></span><span>Revision {data.controls.version}</span>
        <span>New website checkouts only</span>
      </div>

      <form noValidate onSubmit={save} className={styles.form}>
        <fieldset disabled={busy}>
          <div className={styles.layout}>
            <div className={styles.commercial}>
            <Section title="Recommended fish" copy="Offer one additional in-stock fish at checkout. Normal cart additions and existing fish discounts do not receive this offer.">
              <Field label="Discount on the added fish (%)">{amount(controls.recommendationPct, v => set('recommendationPct', v), { max: 100 })}</Field>
              <div className={styles.caption}><strong>Eligible fish</strong><span>{controls.eligibleFishIds.length} selected</span></div>
              <Field label="Find fish"><input type="search" value={filter} onChange={e => setFilter(e.target.value)} placeholder="Search fish names" /></Field>
              <div className={styles.fishList}>
                {data.fish.filter(f => f.name.toLowerCase().includes(filter.toLowerCase())).map(f =>
                  <Toggle key={f.id} checked={controls.eligibleFishIds.includes(f.id)} onChange={checked => set('eligibleFishIds', checked ? [...controls.eligibleFishIds, f.id] : controls.eligibleFishIds.filter(id => id !== f.id))}>{f.name}</Toggle>)}
                {!data.fish.some(f => f.name.toLowerCase().includes(filter.toLowerCase())) && <p className={styles.note}>No matching fish.</p>}
              </div>
            </Section>
            <Section title="Cutting and labour" copy="Set flat charges per website order. Turn a charge off to display it as free at checkout.">
              <div className={styles.feeGrid}>{['cutting', 'labour'].map(key => <div className={styles.box} key={key}>
                <Toggle checked={controls[key].enabled} onChange={v => nested(key, 'enabled', v)}>Charge for {key}</Toggle>
                {controls[key].enabled ? <Field label="Per order (₹)">{amount(controls[key].amount, v => nested(key, 'amount', v), { min: .01, max: 100000 })}</Field> :
                  <strong className={styles.offer}>FREE · ₹0</strong>}
              </div>)}</div>
            </Section>
            <Section title="Spend benefits" copy="Reward customers when their eligible fish subtotal reaches a minimum amount. Subscription-covered and already-discounted fish do not count.">
              <Toggle checked={controls.threshold.enabled} onChange={v => nested('threshold', 'enabled', v)}>Enable a spend benefit</Toggle>
              {controls.threshold.enabled && <>
                <div className={styles.feeGrid}>
                  <Field label="Minimum eligible spend (₹)">{amount(controls.threshold.minimum, v => nested('threshold', 'minimum', v), { min: .01, max: 10000000 })}</Field>
                  <Field label="Extra discount (%)">{amount(controls.threshold.discountPct, v => nested('threshold', 'discountPct', v), { max: 100 })}</Field>
                </div>
                <Toggle checked={controls.threshold.freeCutting} onChange={v => nested('threshold', 'freeCutting', v)}>Waive cutting fee</Toggle>
                <Toggle checked={controls.threshold.freeLabour} onChange={v => nested('threshold', 'freeLabour', v)}>Waive labour fee</Toggle>
              </>}
              <p className={styles.note}>The larger of the two discounts applies, not both. Eligible fee waivers still apply.</p>
            </Section>
            </div>
            <aside className={styles.preview}>
              <ScheduledBooking fish={data.fish} savedWindowCount={data.controls.slots.length}
                saved={scheduleBaseline(data)} draft={scheduleDraft} onChange={setScheduleDraft}
                saving={busy} problem={schedule.problem} pending={Boolean(schedule.value)} />
            </aside>
          </div>
          <section className={styles.save}>
            <Field label="Reason for change"><input placeholder="For the store audit log" minLength={5} maxLength={300} value={reason} onChange={e => setReason(e.target.value)} /></Field>
            <p id="sales-save-help" aria-live="polite" className={styles.note}>{hint}</p>
            <button type="submit" className="pf-admin-btn pf-admin-btn-primary" aria-describedby="sales-save-help" disabled={!ready}>
              {busy ? 'Saving...' : 'Save controls'}
            </button>
          </section>
        </fieldset>
      </form>
    </>}
  </div>;
}
