'use client';

import Link from 'next/link';
import FishCardSkeleton from './FishCardSkeleton';
import FishCard from './FishCard';
import { getFishOnOffer } from './usePublicFish';
import styles from '../fish/catalogue.module.css';

const PREVIEW_LIMIT = 4;

export default function OfferTiles({ fish, loading, error }) {
  if (error) return null;
  const offers = getFishOnOffer(fish);
  if (!loading && !offers.length) return null;
  const preview = offers.slice(0, PREVIEW_LIMIT);
  const priorityIndex = preview.findIndex((item) => Boolean(item.imageUrl || item.image_url));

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

        <div aria-busy={loading} className={styles.grid + ' ' + styles.offersGrid}>
          {loading
            ? Array.from({ length: PREVIEW_LIMIT }, (_, index) => <FishCardSkeleton key={index} offer />)
            : preview.map((item, index) => (
              <FishCard key={item.id} fish={item} eager priority={index === priorityIndex} headingLevel={3} featuredOffer />
            ))}
        </div>
      </div>
    </section>
  );
}
