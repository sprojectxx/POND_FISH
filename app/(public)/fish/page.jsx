'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import FishCard from '../components/FishCard';
import FishFilter from '../components/FishFilter';
import FishCardSkeleton from '../components/FishCardSkeleton';
import EmptyState from '../components/EmptyState';
import ErrorState from '../components/ErrorState';
import { Search, X } from '../components/Icons';
import styles from './catalogue.module.css';

function resolveCategory(value, categories) {
  const term = value.trim().toLowerCase();
  if (!term) return { id: '', query: '' };

  const exact = categories.find(({ id, slug, name }) =>
    [id, slug, name].some((field) => field?.toLowerCase() === term)
  );
  // The API already accepts a canonical slug or name. Keep its original query key
  // when the option list arrives; only a fuzzy alias needs a second lookup.
  if (exact) return { id: exact.id, query: /[%_]/.test(term) ? exact.id : term };

  const similar = categories.find(({ name, slug }) =>
    name.toLowerCase().includes(term) ||
    term.includes(name.toLowerCase()) ||
    (term.includes('freshwater') && slug === 'freshwater') ||
    ((term.includes('marine') || term.includes('sea')) && slug === 'marine') ||
    ((term.includes('shell') || term.includes('prawn')) && slug === 'shellfish')
  );
  return { id: similar?.id ?? value, query: similar?.id ?? term };
}

function CatalogueSkeleton() {
  return (
    <div className={styles.grid} aria-hidden="true">
      {Array.from({ length: 4 }, (_, index) => <FishCardSkeleton key={index} />)}
    </div>
  );
}

function FishCatalogueContent({ initialSearch, initialCategory }) {
  const searchInput = useRef(null);
  const [categories, setCategories] = useState([]);
  const [search, setSearch] = useState(initialSearch);
  const [category, setCategory] = useState(null);
  const [availability, setAvailability] = useState('');
  const [fishList, setFishList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const resolvedCategory = resolveCategory(initialCategory, categories);
  const selectedCategory = category ?? resolvedCategory.id;
  const categoryQuery = category ?? resolvedCategory.query;
  const searchTerm = search.trim();
  const previousSearch = useRef(searchTerm);
  const hasFilters = Boolean(searchTerm || selectedCategory || availability);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/v1/public/categories', { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error('Failed to load categories.');
        return response.json();
      })
      .then(({ data }) => setCategories(data || []))
      .catch((err) => {
        if (!controller.signal.aborted) console.error(err);
      });

    return () => controller.abort();
  }, [retry]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(false);

    // Delay typed searches, not the initial catalogue, a retry, or a filter change.
    const typingSearch = Boolean(searchTerm) && previousSearch.current !== searchTerm;
    previousSearch.current = searchTerm;
    const timer = setTimeout(async () => {
      const params = new URLSearchParams();
      if (searchTerm) params.set('search', searchTerm);
      if (categoryQuery) params.set('category', categoryQuery);
      if (availability) params.set('available', 'true');
      if (availability === 'online') params.set('online_bookable', 'true');

      try {
        const response = await fetch(`/api/v1/public/fish?${params}`, { signal: controller.signal });
        if (!response.ok) throw new Error('Failed to load fish catalogue.');
        const { data } = await response.json();
        if (!controller.signal.aborted) setFishList(data || []);
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, typingSearch ? 250 : 0);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchTerm, categoryQuery, availability, retry]);

  function resetFilters() {
    setSearch('');
    setCategory('');
    setAvailability('');
  }

  function refreshCatalogue() {
    setRetry((attempt) => attempt + 1);
  }

  return (
    <>
      <div className={styles.filters} role="group" aria-label="Catalogue filters">
        <div className={styles.search}>
          <span className={styles.searchIcon} aria-hidden="true"><Search size={18} /></span>
          <input
            ref={searchInput}
            type="text"
            inputMode="search"
            aria-label="Search fish"
            placeholder="Search fish"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {search && (
            <button type="button" aria-label="Clear search" onClick={() => {
              searchInput.current?.focus();
              setSearch('');
            }}>
              <X size={16} />
            </button>
          )}
        </div>
        <FishFilter label="Category" value={selectedCategory} onChange={setCategory} options={[
          { value: '', label: 'All categories' },
          ...(selectedCategory && !categories.some(({ id }) => id === selectedCategory)
            ? [{ value: selectedCategory, label: initialCategory }]
            : []),
          ...categories.filter(({ id, fish_count }) => fish_count !== 0 || id === selectedCategory)
            .map(({ id, name }) => ({ value: id, label: name })),
        ]} />
        <FishFilter label="Availability" value={availability} onChange={setAvailability} options={[
          { value: '', label: 'Any availability' },
          { value: 'stock', label: 'In stock' },
          { value: 'online', label: 'Book online' },
        ]} />
      </div>

      <div className={styles.resultsBar}>
        <p role="status">
          {loading ? 'Loading fish…' : error ? 'Catalogue unavailable' :
            `${fishList.length} fish ${fishList.length === 1 ? 'variety' : 'varieties'}`}
        </p>
        {hasFilters && <button type="button" onClick={resetFilters}>Clear filters</button>}
      </div>

      <div aria-busy={loading}>
        {loading ? <CatalogueSkeleton /> : error ? (
          <ErrorState title="Could not load the catalogue" onRetry={refreshCatalogue} />
        ) : fishList.length === 0 ? (
          <EmptyState
            title={hasFilters ? 'No matching fish' : 'No fish listed yet'}
            message={hasFilters ? 'Try a different search or clear your filters.' : 'Check back soon for the latest catalogue.'}
            actionLabel={hasFilters ? 'Clear filters' : 'Refresh catalogue'}
            onAction={hasFilters ? resetFilters : refreshCatalogue}
          />
        ) : (
          <div className={styles.grid}>
            {fishList.map((fish, index) => <FishCard key={fish.id} fish={fish} eager={index < 4} />)}
          </div>
        )}
      </div>
    </>
  );
}

function CatalogueFromUrl() {
  const params = useSearchParams();
  const initialSearch = params.get('search') || '';
  const initialCategory = params.get('category') || '';

  return (
    <FishCatalogueContent
      key={JSON.stringify([initialSearch, initialCategory])}
      initialSearch={initialSearch}
      initialCategory={initialCategory}
    />
  );
}

export default function FishCataloguePage() {
  return (
    <div className={`pf-container ${styles.catalogue}`}>
      <h1>Fish catalogue</h1>
      <Suspense fallback={<CatalogueSkeleton />}>
        <CatalogueFromUrl />
      </Suspense>
    </div>
  );
}
