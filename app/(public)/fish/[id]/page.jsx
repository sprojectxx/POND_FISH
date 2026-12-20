'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { CART_FISH_MAX_KG, CART_FISH_LIMIT_MESSAGE } from '../../../../lib/cart-limit';
import { useParams } from 'next/navigation';
import EmptyState from '../../components/EmptyState';
import ErrorState from '../../components/ErrorState';
import { FishIcon } from '../../components/Icons';
import { FishAvailabilityBadge } from '../../components/FishCard';
import styles from './detail.module.css';

const priceFormat = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

export default function FishDetailPage() {
  const { id } = useParams() ?? {};
  const [fish, setFish] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [imageError, setImageError] = useState(false);
  const [weightKg, setWeightKg] = useState(1);
  const [addedWeight, setAddedWeight] = useState(null);
  const [cartError, setCartError] = useState('');

  async function fetchDetails() {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/v1/public/fish/' + id);
      if (res.status === 404) {
        setFish(null);
        return;
      }
      if (!res.ok) throw new Error('Failed to load fish details.');
      const json = await res.json();
      setFish(json.data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setImageError(false);
    setWeightKg(1);
    setAddedWeight(null);
    setCartError('');
    fetchDetails();
  }, [id]);

  const displayImage = !imageError && (fish?.imageUrl || fish?.image_url);
  const effectivePrice = fish?.pricing?.effectivePrice ?? fish?.unitPrice ?? 0;
  const basePrice = fish?.pricing?.basePrice ?? fish?.unitPrice ?? 0;
  const hasDiscount = fish?.pricing?.hasDiscount && Number(basePrice) > Number(effectivePrice);
  const discountPercent = hasDiscount ? Math.round((1 - effectivePrice / basePrice) * 100) : 0;
  const totalPrice = Math.round(effectivePrice * weightKg * 100) / 100;
  const totalSavings = hasDiscount ? Math.round((basePrice - effectivePrice) * weightKg * 100) / 100 : 0;
  const inStock = (fish?.physicalAvailable ?? fish?.physical_available) !== false;
  const bookOnline = inStock && Boolean(fish?.onlineBookable ?? fish?.online_bookable);
  const availability = !inStock ? 'out' : bookOnline ? 'online' : 'store';

  const adjustWeight = (delta) => {
    setCartError('');
    setWeightKg((prev) => Math.min(CART_FISH_MAX_KG, Math.max(0.5, prev + delta)));
  };

  function addToCart() {
    if (!bookOnline || !fish) return;
    setAddedWeight(null);
    try {
      const raw = localStorage.getItem('pondfish_web_cart');
      const cart = raw ? JSON.parse(raw) : [];
      const existing = cart.find((item) => item.fishId === fish.id);
      const combinedWeight = Number((Number(existing?.weightKg ?? 0) + weightKg).toFixed(2));
      if (!Number.isFinite(combinedWeight)) throw new Error('Invalid saved cart weight');
      if (combinedWeight > CART_FISH_MAX_KG) {
        setCartError(CART_FISH_LIMIT_MESSAGE + (existing ? ' You already have ' + existing.weightKg + ' kg in your cart.' : ''));
        return;
      }
      if (existing) {
        existing.weightKg = combinedWeight;
        existing.unitPrice = effectivePrice;
      } else {
        cart.push({
          fishId: fish.id,
          name: fish.name,
          teluguName: fish.telugu_name || fish.teluguName || null,
          categoryName: fish.categoryName || null,
          imageUrl: fish.imageUrl || fish.image_url || null,
          unitPrice: effectivePrice,
          basePrice,
          weightKg,
        });
      }
      localStorage.setItem('pondfish_web_cart', JSON.stringify(cart));
      window.dispatchEvent(new CustomEvent('pondfish-cart-updated', { detail: { cart } }));
      setCartError('');
      setAddedWeight(weightKg);
    } catch {
      setCartError('Could not add to cart. Please try again.');
    }
  }

  return (
    <div className={styles.page}>
      <nav aria-label="Breadcrumb" className={styles.breadcrumb}>
        <ol>
          <li><Link href="/fish">Fish Catalogue</Link></li>
          <li>
            <span aria-hidden="true" className={styles.separator}>/</span>
            <span aria-current="page">{!loading && !error && fish ? fish.name : 'Fish details'}</span>
          </li>
        </ol>
      </nav>

      {loading ? (
        <p className={styles.loading} role="status">Loading fish details...</p>
      ) : error ? (
        <ErrorState message={error} onRetry={fetchDetails} />
      ) : !fish ? (
        <EmptyState
          title="Fish not found"
          message="This fish may no longer be listed in the catalogue."
          actionLabel="Return to Catalogue"
          onAction={() => { window.location.href = '/fish'; }}
        />
      ) : (
        <article className={styles.product}>
          <div className={styles.photo}>
            {displayImage ? (
              <img src={displayImage} alt={fish.name} onError={() => setImageError(true)} />
            ) : (
              <div className={styles.placeholder}>
                <span aria-hidden="true"><FishIcon size={56} /></span>
                <span>Photo unavailable</span>
              </div>
            )}
          </div>

          <div className={styles.details}>
            <h1>{fish.name}</h1>
            <FishAvailabilityBadge state={availability} />

            <div className={styles.priceRow}>
              <span><strong>{priceFormat.format(effectivePrice)}</strong> / kg</span>
              {hasDiscount && (
                <>
                  <del>{priceFormat.format(basePrice)}</del>
                  {inStock && (
                    <span className={styles.offer}>{discountPercent > 0 ? discountPercent + '% off' : 'Special offer'}</span>
                  )}
                </>
              )}
            </div>
            {fish.description && <p className={styles.description}>{fish.description}</p>}

            {bookOnline ? (
              <div className={styles.purchase}>
                <div className={styles.quantity}>
                  <strong id="fish-weight-label">Weight</strong>
                  <div className={styles.stepper} role="group" aria-labelledby="fish-weight-label">
                    <button type="button" onClick={() => adjustWeight(-0.5)} disabled={weightKg <= 0.5} aria-label="Decrease weight by 0.5 kg">&minus;</button>
                    <span aria-live="polite">{weightKg} kg</span>
                    <button type="button" onClick={() => adjustWeight(0.5)} disabled={weightKg >= CART_FISH_MAX_KG} aria-label="Increase weight by 0.5 kg">+</button>
                  </div>
                  <span className={styles.limit}>Maximum {CART_FISH_MAX_KG} kg per fish.</span>
                </div>

                <div className={styles.purchaseRow}>
                  <div className={styles.total}>
                    <span>Total for {weightKg} kg</span>
                    <strong>{priceFormat.format(totalPrice)}</strong>
                    {totalSavings > 0 && <span className={styles.savings}>Save {priceFormat.format(totalSavings)}</span>}
                  </div>
                  <button type="button" className={styles.addButton} onClick={addToCart}>Add to cart</button>
                </div>

                {cartError && <p className={styles.error} role="alert">{cartError}</p>}
                {addedWeight !== null && (
                  <div className={styles.feedback}>
                    <span role="status">{addedWeight} kg added to your cart.</span>
                    <button type="button" onClick={() => window.dispatchEvent(new Event('pondfish-open-cart'))}>View cart &rarr;</button>
                  </div>
                )}
              </div>
            ) : (
              <p className={styles.unavailable}>
                {inStock ? <>Available for walk-in pickup only. <Link href="/contact">Get store directions</Link>.</> : <>Check the <Link href="/fish">Fish Catalogue</Link> for what is available today.</>}
              </p>
            )}
          </div>
        </article>
      )}
    </div>
  );
}
