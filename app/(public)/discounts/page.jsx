'use client';

import Link from 'next/link';
import FishCard from '../components/FishCard';
import ErrorState from '../components/ErrorState';
import { getFishOnOffer, usePublicFish } from '../components/usePublicFish';
import styles from '../fish/catalogue.module.css';

export default function DiscountsPage() {
  const { fish, loading, error, retry } = usePublicFish();
  const offers = getFishOnOffer(fish);

  return (
    <div className={'pf-container ' + styles.catalogue}>
      <h1>Fish on offer</h1>
      {loading ? (
        <p role="status">Loading offers…</p>
      ) : error ? (
        <ErrorState title="Could not load offers" onRetry={retry} />
      ) : offers.length === 0 ? (
        <div>
          <p>No fish are on offer right now.</p>
          <Link href="/fish">Browse the fish catalogue</Link>
        </div>
      ) : (
        <div className={styles.grid + ' ' + styles.offersGrid}>
          {offers.map((item, index) => <FishCard key={item.id} fish={item} featuredOffer eager={index < 4} />)}
        </div>
      )}
    </div>
  );
}
