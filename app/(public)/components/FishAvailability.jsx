'use client';

import { useState } from 'react';
import FishCardSkeleton from './FishCardSkeleton';
import { getFishOnOffer } from './usePublicFish';
import FishCard from './FishCard';
import FishFilter from './FishFilter';
import { getFishTeluguName } from './fishTeluguNames';
import { Search, X } from './Icons';
import ErrorState from './ErrorState';
import styles from '../fish/catalogue.module.css';

// Largest initial row across responsive breakpoints. Only used without offers above it.
const EARLY_CATALOGUE_LIMIT = 4;

export default function FishAvailability({ fish, loading, error, retry }) {
  const [activeCategory, setActiveCategory] = useState('');
  const [search, setSearch] = useState('');
  const [availability, setAvailability] = useState('');
  const startCatalogueEarly = !getFishOnOffer(fish).length;
  const names = Array.from(new Set(fish.map((item) => item.categoryName || item.category_name).filter(Boolean))).sort((a, b) => a.localeCompare(b));
  const categoryOptions = [{ value: '', label: 'All categories' }, ...names.map((name) => ({ value: name, label: name }))];
  const term = search.trim().toLowerCase();
  const filteredFish = fish.filter((item) => {
    const category = item.categoryName || item.category_name;
    if (activeCategory && category !== activeCategory) return false;
    if (availability && item.physicalAvailable !== true) return false;
    if (availability === 'online' && item.onlineBookable !== true) return false;
    return !term || [item.name, item.description, category, getFishTeluguName(item)]
      .some((text) => String(text ?? '').toLowerCase().includes(term));
  });
  const firstPhoto = startCatalogueEarly && !term && !activeCategory && !availability
    ? filteredFish.slice(0, EARLY_CATALOGUE_LIMIT).findIndex((item) => Boolean(item.imageUrl || item.image_url))
    : -1;

  return (
    <section id="fish-availability" style={{ padding: '64px 0', backgroundColor: '#f4fafc', borderBottom: '1px solid #e2e8f0' }}>
      <div className="pf-container">
        <div className="pf-section-head">
          <div>
            <h2 className="pf-section-title">Fresh fish, clear prices.</h2>
          </div>
          {!loading && !error && (
            <span className="pf-carousel-badge" role="status">
              {filteredFish.length} {filteredFish.length === 1 ? 'variety' : 'varieties'} today
            </span>
          )}
        </div>
        <div className={styles.filters + ' ' + styles.homeFilter} role="group" aria-label="Homepage fish filters">
          <div className={styles.search}>
            <span className={styles.searchIcon} aria-hidden="true"><Search size={18} /></span>
            <input type="text" inputMode="search" aria-label="Search fish" placeholder="Search fish"
              value={search} onChange={(event) => setSearch(event.target.value)} />
            {search && (
              <button type="button" aria-label="Clear search" onClick={() => setSearch('')}><X size={16} /></button>
            )}
          </div>
          <FishFilter label="Category" value={activeCategory} options={categoryOptions} onChange={setActiveCategory} />
          <FishFilter label="Availability" value={availability} onChange={setAvailability} options={[
            { value: '', label: 'Any availability' },
            { value: 'stock', label: 'In stock' },
            { value: 'online', label: 'Book online' },
          ]} />
        </div>
        {loading ? (
          <div className={styles.grid} aria-label="Loading fish" aria-busy="true">
            {Array.from({ length: 4 }, (_, index) => <FishCardSkeleton key={index} />)}
          </div>
        ) : error ? (
          <ErrorState title="Could not load fish" onRetry={retry} />
        ) : filteredFish.length === 0 ? (
          <p>No fish match these filters.</p>
        ) : (
          <div className={styles.grid}>
            {filteredFish.map((item, index) => (
              <FishCard
                key={item.id}
                eager={startCatalogueEarly && index < EARLY_CATALOGUE_LIMIT}
                priority={index === firstPhoto}
                fish={item}
                headingLevel={3}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
