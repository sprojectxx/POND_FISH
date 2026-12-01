'use client';

import { useEffect, useState } from 'react';

export default function usePublicSubscriptionPlans() {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState({ plans: [], loading: true, error: null });

  useEffect(() => {
    const controller = new AbortController();
    async function loadPlans() {
      setState({ plans: [], loading: true, error: null });
      try {
        const response = await fetch('/api/v1/public/subscriptions/plans', {
          cache: 'no-store',
          signal: controller.signal,
        });
        const payload = await response.json();
        if (!response.ok || payload.success !== true || !Array.isArray(payload.data)) {
          throw new Error('Invalid subscription plan response');
        }
        if (!controller.signal.aborted) setState({ plans: payload.data, loading: false, error: null });
      } catch {
        if (!controller.signal.aborted) {
          setState({ plans: [], loading: false, error: 'We couldn’t load the current subscription plans. Please try again.' });
        }
      }
    }

    loadPlans();
    return () => controller.abort();
  }, [attempt]);

  return { ...state, retry: () => setAttempt((previous) => previous + 1) };
}
