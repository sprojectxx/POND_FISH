'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, FishIcon } from '../components/Icons';
import styles from '../components/CustomerGuide.module.css';

export default function CategoriesPage() {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState({ status: 'loading', categories: [] });

  useEffect(() => {
    const controller = new AbortController();

    async function loadCategories() {
      try {
        const response = await fetch('/api/v1/public/categories', { signal: controller.signal });
        if (!response.ok) throw new Error('Categories unavailable');
        const { data } = await response.json();
        if (!Array.isArray(data)) throw new Error('Invalid category list');
        const categories = data.filter(({ id, name, fish_count }) => id && name && (fish_count == null || Number(fish_count) > 0));
        if (!controller.signal.aborted) setResult({ status: 'ready', categories });
      } catch {
        if (!controller.signal.aborted) setResult({ status: 'error', categories: [] });
      }
    }

    loadCategories();
    return () => controller.abort();
  }, [attempt]);

  const { status, categories } = result;

  return (
    <div className={styles.shell}>
      <header className={styles.heading}>
        <div>
          <h1>Browse by category</h1>
          <p>Choose a category to see fish, prices and availability in the catalogue.</p>
        </div>
        <Link className={styles.secondary} href="/fish">Browse all fish</Link>
      </header>
      <section aria-label="Fish categories" aria-busy={status === 'loading'}>
        {status === 'loading' ? (
          <p className={styles.notice} role="status">Loading categories…</p>
        ) : status === 'error' ? (
          <div className={styles.notice}>
            <p role="status">Couldn’t load categories.</p>
            <button type="button" className={styles.secondary} onClick={() => {
              setResult({ status: 'loading', categories: [] });
              setAttempt((previous) => previous + 1);
            }}>Try again</button>
          </div>
        ) : categories.length === 0 ? (
          <p className={styles.notice}>No categories with listed fish yet. You can still browse the full catalogue.</p>
        ) : (
          <ul className={styles.grid}>
            {categories.map((category) => (
              <li key={category.id}>
                <Link className={styles.category} href={'/fish?category=' + encodeURIComponent(category.id)}>
                  <span className={styles.icon} aria-hidden="true"><FishIcon size={22} /></span>
                  <span className={styles.categoryText}>
                    <strong>{category.name}</strong>
                    {category.fish_count != null && (
                      <span>{category.fish_count} {Number(category.fish_count) === 1 ? 'variety' : 'varieties'} listed</span>
                    )}
                  </span>
                  <span className={styles.arrow} aria-hidden="true"><ArrowRight size={18} /></span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
