'use client';

const TOKEN_KEY = 'pondfish_customer_token';
const USER_KEY = 'pondfish_customer_user';

export function getCustomerSession() {
  if (typeof window === 'undefined') return null;
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    const rawUser = localStorage.getItem(USER_KEY);
    if (!token) return null;
    return {
      token,
      customer: rawUser ? JSON.parse(rawUser) : null,
    };
  } catch {
    return null;
  }
}

export function saveCustomerSession({ token, customer }) {
  if (typeof window === 'undefined') return;
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    if (customer) localStorage.setItem(USER_KEY, JSON.stringify(customer));
    window.dispatchEvent(new CustomEvent('pondfish-customer-auth-changed', { detail: { token, customer } }));
  } catch {}
}

export function clearCustomerSession() {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    window.dispatchEvent(new CustomEvent('pondfish-customer-auth-changed', { detail: null }));
  } catch {}
}

export async function customerFetch(path, options = {}) {
  const session = getCustomerSession();
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };
  if (session?.token) {
    headers.Authorization = `Bearer ${session.token}`;
  }

  const res = await fetch(path, {
    ...options,
    headers,
  });

  if (res.status === 401) {
    clearCustomerSession();
  }

  const json = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data: json };
}
