'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { calculateManualReceipt, receiptErrors } from '@/lib/receipt';
import ReceiptCrop from './ReceiptCrop';
import { preparePhoto } from './photo';
import styles from '@/components/ui/StaffForm.module.css';

const line = () => ({ fishId: '', quantityKg: '', unitPrice: '', subtotal: '' });
const blank = () => ({ billNumber: '', date: '', time: '', items: [line()], totalKg: '', total: '' });
const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

function workerReturn(path) {
  if (path === '/worker/customers' || path === '/worker/bookings') return path;
  const uuid = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
  const priorDetail = new RegExp('^/worker/(?:transactions/' + uuid + '|bills/' + uuid + '/review)$', 'i');
  return typeof path === 'string' && priorDetail.test(path) ? path : '/worker';
}

async function request(path, body, signal) {
  const form = body instanceof FormData;
  const response = await fetch('/api/v1/worker/' + path, {
    signal, cache: 'no-store', method: body ? 'POST' : 'GET',
    headers: body && !form ? { 'Content-Type': 'application/json' } : {},
    body: !body || form ? body : JSON.stringify(body),
  });
  const result = await response.json();
  const commit = path === 'transactions/commit';
  if (commit && response.ok && (response.status === 202 || ['PENDING', 'PROCESSING'].includes(String(result.data?.status || result.status).toUpperCase()))) {
    return { pending: true };
  }
  if (!response.ok || (commit && result.success !== true)) throw new Error(result.error?.message || 'Please try again.');
  return result.data;
}

function CounterSale() {
  const params = useSearchParams();
  const router = useRouter();
  const returnTo = workerReturn(params.get('returnTo'));
  const [stock, setStock] = useState();
  const [customer, setCustomer] = useState(null);
  const [walkIn, setWalkIn] = useState(!params.get('customerId'));
  const [phone, setPhone] = useState('');
  const [walkInPhone, setWalkInPhone] = useState('');
  const selectedId = params.get('customerId');
  const [name, setName] = useState('');
  const [draft, setDraft] = useState(blank);
  const [scanned, setScanned] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [source, setSource] = useState(null);
  const [corners, setCorners] = useState(null);
  const [cropping, setCropping] = useState(false);
  const [photo, setPhoto] = useState('');
  const [warnings, setWarnings] = useState([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [quote, setQuote] = useState(null);
  const [sale, setSale] = useState(null);
  const [pending, setPending] = useState(false);
  const submission = useRef('idle');
  const scan = useRef(null);
  const file = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    request('stock', null, controller.signal).then(setStock).catch(err => {
      if (!controller.signal.aborted) setError(err.message);
    });
    return () => { controller.abort(); scan.current?.abort(); };
  }, []);
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo); }, [photo]);
  useEffect(() => {
    if (!sale) return;
    const redirect = setTimeout(() => router.replace(returnTo), 1800);
    return () => clearTimeout(redirect);
  }, [sale, router, returnTo]);

  useEffect(() => {
    if (!selectedId) return;
    const controller = new AbortController();
    setCustomer(null);
    setPhone('');
    setWalkIn(false);
    setBusy('Finding selected customer.');
    request('customers?id=' + encodeURIComponent(selectedId), null, controller.signal)
      .then(row => { if (!controller.signal.aborted) { setCustomer(row); setPhone((row.mobile_number || '').replace(/\D/g,'').slice(-10)); } })
      .catch(e => { if (!controller.signal.aborted) setError(e.message); })
      .finally(() => { if (!controller.signal.aborted) setBusy(''); });
    return () => controller.abort();
  }, [selectedId]);

  async function lookup() {
    setBusy('Looking up customer…');
    setError('');
    try {
      const rows = await request('customers?phone=' + encodeURIComponent(phone));
      const match = rows.find(row => row.mobile_number.slice(-10) === phone);
      if (!match) throw new Error('No match. Check the number or choose walk-in.');
      setCustomer(match);
    } catch (e) { setError(e.message); }
    finally { setBusy(''); }
  }

  function enterManually() {
    scan.current?.abort();
    setBusy('');
    setScanned(false);
    setCropping(false);
    setWarnings([]);
    setError('');
    setDraft(blank());
    setAttempted(false);
  }

  async function capture(image, selected) {
    if (!image) return;
    const controller = new AbortController();
    scan.current = controller;
    setBusy('Reading receipt…');
    setError('');
    setWarnings([]);
    setAttempted(false);
    setSource(image);
    setCorners(selected || null);
    setCropping(false);
    setScanned(false);
    setDraft(blank());
    setPhoto('');
    try {
      const { jpeg, corners } = await preparePhoto(image, selected);
      if (controller.signal.aborted) return;
      if (!jpeg) {
        setCropping(true);
        return;
      }
      setCorners(corners);
      setPhoto(URL.createObjectURL(jpeg));
      const body = new FormData();
      body.append('photo', jpeg, 'receipt.jpg');
      const { warnings, confidence, ...receipt } = await request('bills/read', body, controller.signal);
      if (controller.signal.aborted) return;
      if (!receipt.items.length && !receipt.billNumber && !receipt.date && !receipt.total && !receipt.totalKg) {
        setWarnings(['No bill details found. Adjust the crop, retake the photo or enter the sale below.']);
        return;
      }
      setScanned(true);
      if (!receipt.items.length) receipt.items = [line()];
      setDraft(receipt);
      setWarnings([...(confidence < 0.85 ? ['Low confidence. Check every field against the photo.'] : []), ...warnings]);
    } catch {
      if (!controller.signal.aborted) setWarnings(['Could not read the receipt. Enter it below or retake the photo.']);
    } finally {
      if (!controller.signal.aborted) setBusy('');
    }
  }

  const catalogue = stock?.fish || [];
  const receipt = scanned ? draft : calculateManualReceipt(draft, catalogue);
  const errors = receiptErrors(receipt, catalogue);
  const hasErrors = Object.keys(errors).length > 0;
  const data = { customerId: walkIn ? null : customer?.id,
    receipt: { ...receipt, walkIn, ...(walkIn && walkInPhone ? { walkInPhone } : {}), name: walkIn ? name : '', storeId: stock?.storeId } };

  async function submit() {
    if (busy || submission.current !== 'idle') return;
    submission.current = 'request';
    setBusy(quote ? 'Recording sale…' : 'Checking totals…');
    setError('');
    try {
      if (quote) {
        const transaction = await request('transactions/commit', { ...data, quote, confirmed: true, paymentMethod: 'CASH' });
        if (transaction?.pending) {
          submission.current = 'pending';
          setPending(true);
          return;
        }
        if (!transaction || typeof transaction !== 'object') throw new Error('Could not confirm the sale. Check transactions before trying again.');
        submission.current = 'recorded';
        setSale(transaction);
      } else {
        setQuote(await request('bills/preview', data));
      }
    } catch (e) { setError(e.message); }
    finally {
      if (submission.current === 'request') submission.current = 'idle';
      setBusy('');
    }
  }

  function review() {
    setAttempted(true);
    if (!hasErrors) submit();
  }

  function field(key, title, type = 'text', index = null) {
    const target = index === null ? draft : draft.items[index];
    const value = target[key] ?? '';
    const error = errors[index === null ? key : index + key];
    const showError = Boolean(error && (attempted || value !== ''));
    const warningId = 'receipt-error-' + (index === null ? key : index + '-' + key);
    return <label>{title}
      <input type={type} inputMode={['quantityKg','unitPrice','subtotal','totalKg','total'].includes(key) ? 'decimal' : undefined}
        value={value} aria-label={title} aria-invalid={showError || undefined} aria-describedby={showError ? warningId : undefined}
        onChange={e => update(index, { [key]: e.target.value })} />
      {showError && <small id={warningId}>{error}</small>}
    </label>;
  }

  function update(index, changes) {
    setError('');
    setDraft(index === null ? { ...draft, ...changes } : {
      ...draft, items: draft.items.map((item, i) => i === index ? { ...item, ...changes } : item),
    });
  }

  if (sale) return <div className={styles.page} role="status" aria-live="polite">
    <h1>Sale recorded</h1>
    {(sale.transaction_number || sale.transactionNumber) && <p>Transaction reference: {sale.transaction_number || sale.transactionNumber}</p>}
    <p>Returning to the worker portal&hellip;</p>
  </div>;

  return <div className={styles.page}>
    <Link href="/worker">← Dashboard</Link>
    <h1>New counter sale</h1>
    {!stock ? <p role="status">{error || 'Loading store prices…'} {error && <button onClick={() => window.location.reload()}>Retry</button>}</p> : <>
      <fieldset disabled={!!quote || !!busy} style={{ padding: 0, margin: 0, border: 0, minWidth: 0 }}>
        <div className={styles.form}>
          <button type="button" aria-pressed={walkIn} className={!walkIn ? styles.secondary : ''}
            onClick={() => { setWalkIn(true); setError(''); }}>Walk-in</button>
          <button type="button" aria-pressed={!walkIn} className={walkIn ? styles.secondary : ''}
            onClick={() => { setWalkIn(false); setError(''); }}>Existing customer</button>
          {!walkIn && <>
            <label>Mobile number<input type="tel" value={phone} maxLength={10}
              onChange={e => { setPhone(e.target.value); setCustomer(null); }} /></label>
            <button disabled={!/^\d{10}$/.test(phone)} onClick={lookup}>Find customer</button>
            {customer && <strong>{customer.name} · {customer.mobile_number}</strong>}
          </>}
        </div>

        <div className={styles.form}>
          <div className={styles.full}>
            <h2>Photograph the whole receipt</h2>
            Keep all four corners in view. Use a plain background and avoid glare.
          </div>
          <input ref={file} type="file" accept="image/*" capture="environment" hidden
            onChange={e => { capture(e.target.files[0]); e.target.value = ''; }} />
          <button onClick={() => file.current.click()}>{source ? 'Retake photo' : 'Take photo'}</button>
          {source && !cropping && !busy && <button className={styles.secondary} onClick={() => setCropping(true)}>Adjust crop</button>}
          {cropping && photo && <button className={styles.secondary} onClick={() => setCropping(false)}>Cancel crop</button>}
          {(cropping || scanned) && <button className={styles.secondary} onClick={enterManually}>Start over manually</button>}
          {cropping ? <ReceiptCrop image={source} corners={corners} onRead={points => capture(source, points)} /> : <>
            {photo && <a className={styles.full} href={photo} target="_blank" rel="noreferrer">
              <img src={photo} alt="Straightened receipt. Open to enlarge." />
            </a>}
            {scanned && <strong className={styles.full}>Check the photo against every line, including any missing items.</strong>}
            {scanned && (errors.total || errors.totalKg) && <span className={styles.check} role="status">
              {!draft.total || !draft.totalKg
                ? 'Enter the missing printed total or weight.'
                : 'Check for missing lines. The printed totals and fish lines disagree.'}
            </span>}
            {warnings.map(message => <span role="status" key={message} className={styles.check}>{message}</span>)}
          </>}
        </div>
        <div className={styles.form} style={cropping ? { display: 'none' } : undefined}>
          <h2 className={styles.full}>{scanned ? 'Check the printed bill' : 'Enter counter sale'}</h2>
          {field('billNumber', 'Bill ID')}
          {field('date', 'Bill date', 'date')}
          {field('time', 'Bill time', 'time')}
          <p className={styles.full}>{scanned
            ? 'Compare the printed weights and amounts with the receipt. Catalogue rates are shown below each fish.'
            : 'Choose each fish and enter the exact weight. Prices and totals are calculated from the catalogue.'}
            {' '}These kg will be deducted from stock. If the weight basis is unclear, check with the manager.</p>
          {draft.items.map((item, i) => {
            const match = catalogue.find(f => f.id === item.fishId);
            const showFishError = !!errors[i + 'fishId'] && (attempted || Boolean(item.fishId || item.uncertain));
            const computed = receipt.items[i];
            const cannotPrice = !scanned && match && item.quantityKg && !errors[i + 'quantityKg'] && !computed.subtotal;
            return <div key={i} className={styles.row + ' ' + styles.saleRow}>
              <label>Fish
                <select aria-label={'Fish ' + (i + 1)} value={item.fishId} className={item.uncertain ? styles.check : ''}
                  aria-invalid={showFishError || undefined} onChange={e => update(i, { fishId: e.target.value, uncertain: false })}>
                  <option value="">Choose fish</option>
                  {catalogue.map(f => <option value={f.id} key={f.id}>{f.name}</option>)}
                </select>
                {match && <small>{currency.format(Number(match.unit_price))}/kg &middot; {Number(match.available_quantity)} kg available</small>}
                {scanned && item.printedName && <small>Printed: {item.printedName}</small>}
                {showFishError && <small>{errors[i + 'fishId']}</small>}
              </label>
              {field('quantityKg', 'Weight (kg)', 'text', i)}
              {scanned ? <>
                {field('unitPrice', 'Printed price per kg', 'text', i)}
                {field('subtotal', 'Printed line total', 'text', i)}
              </> : <div className={styles.valueField}>
                <span>Line total</span>
                <output className={styles.calculated} aria-label={'Line total for fish ' + (i + 1)} aria-live="off">
                  {computed.subtotal ? currency.format(Number(computed.subtotal)) : '\u2014'}
                </output>
                {cannotPrice && <small>Check the selected price and weight; the total must be at least one paise.</small>}
              </div>}
              {draft.items.length > 1 && <button className={styles.secondary} onClick={() =>
                update(null, { items: draft.items.filter((_, n) => n !== i) })}>Remove</button>}
            </div>;
          })}
          <button className={styles.secondary} onClick={() => update(null, { items: [...draft.items, line()] })}>Add fish</button>
          <div className={styles.row + ' ' + styles.saleRow}>{scanned ? <>
            {field('totalKg', 'Printed total kg')}{field('total', 'Printed bill total')}
          </> : <>
            <div className={styles.valueField}><span>Total weight</span>
              <output className={styles.calculated} aria-label="Total weight">{receipt.totalKg ? receipt.totalKg + ' kg' : '\u2014'}</output>
            </div>
            <div className={styles.valueField}><span>Bill total</span>
              <output className={styles.calculated} aria-label="Bill total">{receipt.total ? currency.format(Number(receipt.total)) : '\u2014'}</output>
            </div>
          </>}</div>
          {walkIn && <>
            <label>Name (optional)<input maxLength={60} value={name} onChange={e => setName(e.target.value)} /></label>
            <label>Walk-in mobile (optional)<input type="tel" inputMode="numeric" maxLength={10} value={walkInPhone}
              aria-invalid={!!walkInPhone && !/^\d{10}$/.test(walkInPhone)}
              onChange={e => setWalkInPhone(e.target.value)} />
              {walkInPhone && !/^\d{10}$/.test(walkInPhone) && <small>Enter 10 digits or leave this blank.</small>}
            </label>
          </>}
          <button disabled={(!walkIn && !customer) || (walkIn && !!walkInPhone && !/^\d{10}$/.test(walkInPhone))} onClick={review}>Review payment</button>
          {attempted && hasErrors && <p className={styles.full} role="alert">Check the highlighted fields before reviewing payment.</p>}
        </div>
      </fieldset>
      {busy && <div role="status">{busy} {busy === 'Reading receipt…' &&
        <button onClick={enterManually}>Enter manually</button>}</div>}
      {quote && <div className={styles.form}>
        <h2 className={styles.full}>Bill {draft.billNumber} · {walkIn ? name || 'Walk-in' : customer.name}</h2>
        <span className={styles.full}>{receipt.totalKg} kg · ₹{quote.total} bill · ₹{quote.credit} wallet · ₹{quote.fees.toFixed(2)} gateway fee and GST</span>
        <strong>Cash due ₹{quote.due.toFixed(2)}</strong>
        {pending && <p className={styles.full} role="status">Sale is still pending. Check transactions before trying again.</p>}
        <button disabled={!!busy || pending} className={styles.secondary} onClick={() => { setQuote(null); setError(''); }}>Edit</button>
        <button disabled={!!busy || pending} onClick={submit}>{quote.due ? 'Confirm cash received and record sale' : 'Confirm wallet sale'}</button>
      </div>}
      {error && <p role="alert">{error}</p>}
    </>}
  </div>;
}

export default function WorkerBillCapturePage() {
  return <Suspense fallback={<p>Loading counter…</p>}><CounterSale /></Suspense>;
}
