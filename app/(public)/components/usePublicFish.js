'use client';

import { useEffect, useState } from 'react';

export function usePublicFish({ initialFish, failed = false, serverLoaded = false } = {}) {
  const [fish, setFish] = useState(initialFish ?? []);
  const [loading, setLoading] = useState(!initialFish && !failed);
  const [error, setError] = useState(failed);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (serverLoaded && !attempt) return;
    const controller = new AbortController();
    setLoading(true);
    setError(false);

    async function load() {
      try {
        const response = await fetch('/api/v1/public/fish', { signal: controller.signal });
        if (!response.ok) throw new Error('Fish catalogue unavailable');
        const { data } = await response.json();
        if (!Array.isArray(data)) throw new Error('Invalid fish catalogue');
        if (!controller.signal.aborted) setFish(data);
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    load();
    return () => controller.abort();
  }, [attempt, serverLoaded]);

  return { fish, loading, error, retry: () => setAttempt((value) => value + 1) };
}

export function getFishOnOffer(fish) {
  const seen = new Set();
  return fish.filter((item) => {
    const { hasDiscount, basePrice, effectivePrice } = item.pricing ?? {};
    if (
      !item.id || seen.has(item.id) || item.physicalAvailable !== true ||
      !hasDiscount || basePrice == null || effectivePrice == null ||
      !Number.isFinite(Number(basePrice)) || !Number.isFinite(Number(effectivePrice)) ||
      Number(effectivePrice) < 0 || Number(effectivePrice) >= Number(basePrice)
    ) return false;
    seen.add(item.id);
    return true;
  });
}
