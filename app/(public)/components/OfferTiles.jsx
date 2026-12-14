'use client';

import Link from 'next/link';
import FishCard from './FishCard';
import { getFishOnOffer } from './usePublicFish';
import styles from '../fish/catalogue.module.css';

const PREVIEW_LIMIT = 4;

export default function OfferTiles({ fish, loading, error }) {
  if (loading || error) return null;
  const offers = getFishOnOffer(fish);
  if (!offers.length) return null;

  return (
    <section id="featured-offers" className={styles.offersSection}>
      <div className="pf-container">
        <div className="pf-section-head">
          <div>
            <p className={'pf-eyebrow ' + styles.offerEyebrow}>TODAY&apos;S OFFERS</p>
            <h2 className="pf-section-title">Fish on offer</h2>
          </div>
          {offers.length > PREVIEW_LIMIT && <Link href="/discounts">View all fish on offer</Link>}
        </div>

        <div className={styles.grid + ' ' + styles.offersGrid}>
          {offers.slice(0, PREVIEW_LIMIT).map((item) => <FishCard key={item.id} fish={item} headingLevel={3} featuredOffer />)}
        </div>
      </div>
    </section>
  );
}
