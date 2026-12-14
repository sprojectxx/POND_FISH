'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ArrowRight } from '../components/Icons';
import styles from '../components/CustomerGuide.module.css';

const steps = [
  ['Choose your fish', 'Look for Book online in the catalogue. Select a weight on the fish page and add it to your cart.'],
  ['Review your order', 'Open your cart and proceed to checkout. Sign in with your mobile number, review your items and total, then place your order.'],
  ['Pick up at the store', 'Check Booking History for your booking reference and pickup deadline. Show the reference at the PondFish counter in Boduppal, Hyderabad.'],
];

function SelectedFishLink() {
  const searchParams = useSearchParams();
  const fishId = searchParams.get('fishId') || searchParams.get('fish_id');
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (!fishId) return;
    const controller = new AbortController();
    fetch('/api/v1/public/fish/' + encodeURIComponent(fishId), { signal: controller.signal })
      .then((response) => response.ok ? response.json() : null)
      .then((body) => {
        if (!controller.signal.aborted) setResult({ id: fishId, fish: body?.data });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ id: fishId, fish: null });
      });
    return () => controller.abort();
  }, [fishId]);

  if (!fishId) return null;
  const fish = result?.id === fishId ? result.fish : null;
  if (!fish?.name) return null;

  return (
    <Link className={styles.secondary} href={'/fish/' + encodeURIComponent(fish.id || fishId)}>
      View {fish.name} <span aria-hidden="true"><ArrowRight size={16} /></span>
    </Link>
  );
}

export default function BookingEntryPage() {
  return (
    <div className={styles.shell}>
      <header className={styles.heading}>
        <div>
          <h1>How to book fish online</h1>
          <p>Order from the website and collect your fish at the PondFish counter.</p>
        </div>
        <div className={styles.actions}>
          <Link className={styles.primary} href="/fish">Browse fish <span aria-hidden="true"><ArrowRight size={16} /></span></Link>
          <Suspense fallback={null}><SelectedFishLink /></Suspense>
        </div>
      </header>

      <ol className={styles.grid} aria-label="Booking steps">
        {steps.map(([title, description], index) => (
          <li className={styles.step} key={title}>
            <span className={styles.icon} aria-hidden="true">{index + 1}</span>
            <h2>{title}</h2>
            <p>{description}</p>
          </li>
        ))}
      </ol>

      <aside className={styles.pickup}>
        <div>
          <h2>In store only or out of stock?</h2>
          <p><strong>In store only</strong> means you can buy it at the counter, but not online. <strong>Out of stock</strong> means it isn’t available right now.</p>
        </div>
        <div className={styles.actions}>
          <Link className={styles.secondary} href="/account?tab=bookings">Booking history</Link>
          <Link className={styles.secondary} href="/contact">Store details</Link>
        </div>
      </aside>
    </div>
  );
}
