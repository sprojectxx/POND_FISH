'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useId, useState } from 'react';
import { ArrowRight, FishIcon } from './Icons';
import styles from '../fish/catalogue.module.css';

const priceFormat = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });

function AvailabilityIcon({ state }) {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {state === 'online' ? (<><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M8 3v4m8-4v4M4 10h16m-10 5h4m-2-2v4" /></>)
        : state === 'store' ? <path d="M4 10l2-5h12l2 5v2a2 2 0 0 1-4 0 2 2 0 0 1-4 0 2 2 0 0 1-4 0 2 2 0 0 1-4 0zM6 14v6h12v-6m-8 6v-4h4v4" />
        : (<><circle cx="12" cy="12" r="8.5" /><path d="M8.5 12h7" /></>)}
    </svg>
  );
}

function OfferRays() {
  return <svg width="15" height="15" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M5 7l2-5m3 7 5-4m-4 9 5-1" /></svg>;
}

export function FishAvailabilityBadge({ state }) {
  const status = state === 'out' ? 'Out of stock' : state === 'online' ? 'Book online' : 'In store only';
  return (
    <p className={styles.status} data-status={state}>
      <AvailabilityIcon state={state} />
      <span>{status}</span>
    </p>
  );
}

export default function FishCard({ fish, eager = false, priority, headingLevel = 2, featuredOffer = false }) {
  const Heading = headingLevel === 3 ? 'h3' : 'h2';
  const titleId = useId();
  const [imageError, setImageError] = useState(false);
  // An explicit priority lets home thumbnails start early without preloading every card.
  const preload = priority ?? eager;
  const loading = eager || preload ? 'eager' : 'lazy';
  const image = !imageError && (fish.imageUrl || fish.image_url);
  const [useOriginal, setUseOriginal] = useState(false);
  const optimize = !useOriginal && image && (/^\/[^/]/.test(image) ||
    /^https:\/\/(?:pondfish-cdn\.sprojectxx\.workers\.dev|[\w-]+\.(?:supabase\.co|workers\.dev))\//.test(image));
  const price = fish.pricing?.effectivePrice ?? fish.unitPrice ?? fish.price ?? 0;
  const basePrice = fish.pricing?.basePrice ?? fish.unitPrice ?? fish.price ?? 0;
  const hasDiscount = fish.pricing?.hasDiscount && basePrice > price;

  const baseAmount = Number(basePrice);
  const priceAmount = Number(price);
  const percentOff = hasDiscount && baseAmount > 0 && priceAmount >= 0
    ? Math.round((baseAmount - priceAmount) * 100 / baseAmount)
    : 0;

  const inStock = (fish.physicalAvailable ?? fish.physical_available) !== false;
  const online = (fish.onlineBookable ?? fish.online_bookable) !== false;
  const showFeaturedOffer = featuredOffer && inStock && hasDiscount && Number.isFinite(baseAmount) && Number.isFinite(priceAmount);
  const savings = showFeaturedOffer ? Math.round((baseAmount - priceAmount) * 100) / 100 : 0;
  const state = !inStock ? 'out' : online ? 'online' : 'store';

  const photo = optimize ? (
    <Image src={image} alt="" width={400} height={300} priority={preload}
      loading={preload ? undefined : loading} fetchPriority={priority ? 'high' : undefined}
      sizes="(min-width: 1260px) 285px, (min-width: 1024px) 23vw, (min-width: 640px) 31vw, 46vw"
      onError={() => setUseOriginal(true)} />
  ) : image ? (
    <img src={image} alt="" loading={loading} fetchpriority={priority ? 'high' : undefined}
      decoding="async" onError={() => setImageError(true)} />
  ) : (
    <span aria-hidden="true"><FishIcon size={38} /></span>
  );

  return (
    <article className={showFeaturedOffer ? styles.card + ' ' + styles.featuredCard : styles.card}>
      <div className={styles.cardLink}>
        <div className={styles.photo}>
          {showFeaturedOffer && <span className={styles.photoDeal}>{percentOff > 0 ? percentOff + '% off' : 'Offer'}<OfferRays /></span>}
          {/* React automatically preloads eager images outside a picture. Only the leading photo needs that hint. */}
          {eager && priority === false && image ? <picture style={{ display: 'contents' }}>{photo}</picture> : photo}
        </div>
        <div className={styles.cardBody}>
          <Heading id={titleId}>{fish.name}</Heading>
          <FishAvailabilityBadge state={state} />
          <div className={styles.cardBottom}>
            <div>
              {hasDiscount && !showFeaturedOffer && (
                <div className={styles.offerRow}>
                  <del className={styles.originalPrice}>₹{priceFormat.format(basePrice)}</del>
                  {inStock && <span className={styles.offerBadge}>{percentOff > 0 ? `${percentOff}% off` : 'Offer'}</span>}
                </div>
              )}
              <div className={showFeaturedOffer ? styles.featuredPriceRow : undefined}>
                <span><strong className={styles.price}>₹{priceFormat.format(price)}</strong><span className={styles.unit}> / kg</span></span>
                {showFeaturedOffer && <del className={styles.originalPrice}>₹{priceFormat.format(basePrice)}</del>}
              </div>
              {showFeaturedOffer && <p className={styles.savings}>Save ₹{priceFormat.format(savings)}/kg</p>}
            </div>
            <Link className={styles.arrow} href={`/fish/${fish.id}`} aria-label={'View fish details: ' + fish.name}>
              <ArrowRight size={18} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </div>
    </article>
  );
}
