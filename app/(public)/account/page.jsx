'use client';

import React, { useState, useEffect, useCallback, Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import CustomerAuthModal from '../components/CustomerAuthModal';
import BookingDetails, { UPCOMING_BOOKING_STATES } from './BookingDetails';
import OrderReview from './OrderReview';
import {
  getCustomerSession,
  clearCustomerSession,
  customerFetch,
} from '../lib/customer-session';

const TABS = [
  { id: 'cart', label: 'Cart & Order' },
  { id: 'bookings', label: 'Booking History' },
  { id: 'subscription', label: 'Subscription & Wallet' },
  { id: 'profile', label: 'Profile & Transactions' },
];

const WEB_CART_KEY = 'pondfish_web_cart';
const BOOKING_FILTERS = [
  ['ALL', 'All'], ['UPCOMING', 'Upcoming pickups'], ['COMPLETED', 'Completed'],
  ['CANCELLED', 'Cancelled'], ['EXPIRED', 'Expired'],
];

function AccountPageContent() {
  const searchParams = useSearchParams();
  const initialTab = searchParams?.get('tab');

  const [session, setSession] = useState(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [activeTab, setActiveTab] = useState(
    TABS.some((t) => t.id === initialTab) ? initialTab : 'bookings'
  );

  // Local web cart
  const [localCart, setLocalCart] = useState([]);

  // Account data states
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);
  const [successMsg, setSuccessMsg] = useState(null);

  const [bookings, setBookings] = useState([]);
  const [bookingFilter, setBookingFilter] = useState('ALL');
  const [expandedBookingId, setExpandedBookingId] = useState(null);

  const [subscriptionData, setSubscriptionData] = useState(null);
  const [ledger, setLedger] = useState([]);

  const [profileData, setProfileData] = useState({ name: '', area: '', age: '' });
  const [transactions, setTransactions] = useState([]);
  const [savingProfile, setSavingProfile] = useState(false);
  const [placingOrder, setPlacingOrder] = useState(false);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [review, setReview] = useState(null);
  const [cancelling, setCancelling] = useState(false);

  const selection = localCart.map((item) => ({ fishId: item.fishId, quantity: Number(item.weightKg) }));
  const selectionKey = JSON.stringify(selection);
  const activeReview = review?.selectionKey === selectionKey && review?.token === session?.token ? review : null;
  const attemptKey = `pondfish_web_checkout:${session?.customer?.id}`;

  const loadLocalCart = useCallback(() => {
    try {
      const raw = localStorage.getItem(WEB_CART_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      setLocalCart(Array.isArray(parsed) ? parsed : []);
    } catch {
      setLocalCart([]);
    }
  }, []);

  const syncSession = useCallback(() => {
    setSession(getCustomerSession());
  }, []);

  useEffect(() => {
    syncSession();
    loadLocalCart();
    window.addEventListener('pondfish-customer-auth-changed', syncSession);
    window.addEventListener('pondfish-cart-updated', loadLocalCart);
    return () => {
      window.removeEventListener('pondfish-customer-auth-changed', syncSession);
      window.removeEventListener('pondfish-cart-updated', loadLocalCart);
    };
  }, [syncSession, loadLocalCart]);

  useEffect(() => {
    if (initialTab && TABS.some((t) => t.id === initialTab)) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  const fetchAccountData = useCallback(async () => {
    const current = getCustomerSession();
    if (!current?.token) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const [bookingsRes, subRes, ledgerRes, profRes, txRes] = await Promise.all([
        customerFetch('/api/v1/customer/bookings'),
        customerFetch('/api/v1/customer/subscription'),
        customerFetch('/api/v1/customer/subscription/ledger'),
        customerFetch('/api/v1/customer/profile'),
        customerFetch('/api/v1/customer/transactions'),
      ]);

      if (bookingsRes.ok) {
        const b = bookingsRes.data?.data?.bookings ?? bookingsRes.data?.data;
        setBookings(Array.isArray(b) ? b : []);
      }
      if (subRes.ok) {
        setSubscriptionData(subRes.data?.data || null);
      }
      if (ledgerRes.ok) {
        const l = ledgerRes.data?.data?.entries ?? ledgerRes.data?.data;
        setLedger(Array.isArray(l) ? l : []);
      }
      if (profRes.ok && profRes.data?.data) {
        const p = profRes.data.data;
        setProfileData({
          name: p.name || '',
          area: p.area || '',
          age: p.age ? String(p.age) : '',
        });
      }
      if (txRes.ok) {
        const t = txRes.data?.data?.transactions ?? txRes.data?.data;
        setTransactions(Array.isArray(t) ? t : []);
      }
    } catch {
      setErrorMsg('Unable to load your account details right now.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (session?.token) {
      fetchAccountData();
    }
  }, [session?.token, fetchAccountData]);

  const updateCartWeight = (fishId, delta) => {
    const next = localCart
      .map((item) => {
        if (item.fishId !== fishId) return item;
        const nextKg = Math.round((Number(item.weightKg || 0) + delta) * 2) / 2;
        return nextKg >= 0.5 ? { ...item, weightKg: Math.min(10, nextKg) } : null;
      })
      .filter(Boolean);
    setLocalCart(next);
    try {
      localStorage.setItem(WEB_CART_KEY, JSON.stringify(next));
      window.dispatchEvent(new CustomEvent('pondfish-cart-updated', { detail: { cart: next } }));
    } catch {}
  };

  const removeCartItem = (fishId) => {
    const next = localCart.filter((item) => item.fishId !== fishId);
    setLocalCart(next);
    try {
      localStorage.setItem(WEB_CART_KEY, JSON.stringify(next));
      window.dispatchEvent(new CustomEvent('pondfish-cart-updated', { detail: { cart: next } }));
    } catch {}
  };

  const handleReviewOrder = async () => {
    if (!session?.token || localCart.length === 0 || reviewLoading || placingOrder) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setReviewLoading(true);
    try {
      const pending = JSON.parse(localStorage.getItem(attemptKey) || 'null');
      if (pending?.selection === selectionKey && pending.quote?.webQuoteKey) {
        setReview({ selectionKey, token: session.token, quote: pending.quote });
        return;
      }
      const res = await customerFetch('/api/v1/customer/bookings/preview', {
        method: 'POST',
        body: JSON.stringify({ webItems: selection }),
      });
      if (!res.ok || !res.data?.data) throw new Error(res.data?.error?.message || 'Unable to review the order.');
      setReview({ selectionKey, token: session.token, quote: res.data.data });
    } catch (err) {
      setErrorMsg(err.message || 'Unable to review the order.');
    } finally {
      setReviewLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'cart' && activeReview) document.getElementById('order-review-title')?.focus();
  }, [activeTab, activeReview]);

  const handlePlaceBooking = async () => {
    if (!session?.token) {
      setAuthModalOpen(true);
      return;
    }
    if (!activeReview?.quote.canProceedToBooking || placingOrder) return;
    setPlacingOrder(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const cartSnapshot = JSON.stringify(localCart);
      const { quote } = activeReview;
      const pendingAttempt = JSON.parse(localStorage.getItem(attemptKey) || 'null');
      const attemptId = pendingAttempt?.selection === selectionKey ? pendingAttempt.id : crypto.randomUUID();
      const { isDemo, webQuoteKey, items, summary, inventory, paymentGateway, canProceedToBooking } = quote;
      localStorage.setItem(attemptKey, JSON.stringify({ id: attemptId, selection: selectionKey, quote: {
        isDemo, webQuoteKey, items, summary, inventory, paymentGateway, canProceedToBooking,
      } }));

      const bookRes = await customerFetch('/api/v1/customer/bookings', {
        method: 'POST',
        body: JSON.stringify({ webCheckout: { attemptId, items: selection, quoteKey: webQuoteKey } }),
      });
      if (!bookRes.ok || !bookRes.data?.success) {
        const code = bookRes.data?.error?.code;
        if (['CHECKOUT_CHANGED', 'INSUFFICIENT_INVENTORY', 'FISH_UNAVAILABLE', 'PAYMENT_REQUIRED', 'PAYMENT_GATEWAY_NOT_CONFIGURED'].includes(code)) {
          if (JSON.parse(localStorage.getItem(attemptKey) || 'null')?.id === attemptId) localStorage.removeItem(attemptKey);
          setReview(null);
        }
        throw new Error(bookRes.data?.error?.message || 'Unable to place booking.');
      }

      if (localStorage.getItem(WEB_CART_KEY) === cartSnapshot) {
        localStorage.removeItem(WEB_CART_KEY);
        setLocalCart([]);
        window.dispatchEvent(new CustomEvent('pondfish-cart-updated', { detail: { cart: [] } }));
      }
      if (JSON.parse(localStorage.getItem(attemptKey) || 'null')?.id === attemptId) {
        localStorage.removeItem(attemptKey);
      }
      setSuccessMsg(isDemo ? 'Demo booking placed. No payment was collected.' : 'Booking placed successfully! View your pickup details under Booking History.');
      setReview(null);
      setBookingFilter('ALL');
      setExpandedBookingId(bookRes.data.data.id);
      setActiveTab('bookings');
      await fetchAccountData();
    } catch (err) {
      setErrorMsg(err.message || 'Order could not be placed.');
    } finally {
      setPlacingOrder(false);
    }
  };

  const handleCancelBooking = async (bookingId) => {
    if (cancelling) return;
    setCancelling(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await customerFetch(`/api/v1/customer/bookings/${encodeURIComponent(bookingId)}/cancel`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      if (!res.ok || !res.data?.success) throw new Error(res.data?.error?.message || 'Could not cancel booking.');
      setSuccessMsg('Booking cancelled.');
      await fetchAccountData();
    } catch (err) {
      setErrorMsg(err.message || 'Could not cancel booking.');
    } finally {
      setCancelling(false);
    }
  };

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    setSavingProfile(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await customerFetch('/api/v1/customer/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          name: profileData.name.trim(),
          area: profileData.area.trim(),
          age: profileData.age ? Number(profileData.age) : undefined,
        }),
      });
      if (!res.ok || !res.data?.success) {
        setErrorMsg(res.data?.error?.message || 'Failed to update profile.');
        return;
      }
      setSuccessMsg('Profile updated.');
      fetchAccountData();
    } finally {
      setSavingProfile(false);
    }
  };

  const cartTotal = localCart.reduce(
    (sum, item) => sum + Number(item.unitPrice || 0) * Number(item.weightKg || 0),
    0
  );

  const filteredBookings = bookings.filter((b) => {
    if (bookingFilter === 'ALL') return true;
    if (bookingFilter === 'UPCOMING') return UPCOMING_BOOKING_STATES.includes(b.status)
      && (!b.expires_at || new Date(b.expires_at) > new Date());
    return String(b.status || '').toUpperCase() === bookingFilter;
  });

  const activePlan = subscriptionData?.activeSubscription || subscriptionData?.subscription || null;
  const walletBalance = activePlan?.creditBalance ?? subscriptionData?.walletBalance ?? subscriptionData?.creditBalance ?? 0;

  return (
    <div className="pf-account-shell">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '20px' }}>
        <div>
          <div style={{ fontSize: '11px', fontWeight: '800', color: '#1e56a0', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
            PondFish Customer Account
          </div>
          <h1 style={{ fontSize: '24px', fontWeight: '900', color: '#0f2c59', margin: '4px 0 0 0' }}>
            {session?.customer?.name ? `Welcome, ${session.customer.name}` : 'My Account & Orders'}
          </h1>
        </div>

        {session?.token ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <Link
              href="/fish"
              style={{
                padding: '9px 16px',
                borderRadius: '8px',
                border: '1px solid #cbd5e1',
                background: '#ffffff',
                color: '#0f2c59',
                fontSize: '13px',
                fontWeight: '700',
                textDecoration: 'none',
              }}
            >
              Browse Fish
            </Link>
            <button
              type="button"
              onClick={() => {
                clearCustomerSession();
                setBookings([]);
                setSubscriptionData(null);
              }}
              style={{
                padding: '9px 16px',
                borderRadius: '8px',
                border: '1px solid #fecaca',
                background: '#fef2f2',
                color: '#dc2626',
                fontSize: '13px',
                fontWeight: '700',
                cursor: 'pointer',
              }}
            >
              Sign Out
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setAuthModalOpen(true)}
            style={{
              padding: '10px 20px',
              borderRadius: '10px',
              border: 'none',
              background: '#1e56a0',
              color: '#ffffff',
              fontSize: '13.5px',
              fontWeight: '800',
              cursor: 'pointer',
              boxShadow: '0 4px 12px rgba(30, 86, 160, 0.25)',
            }}
          >
            Sign In with Mobile OTP
          </button>
        )}
      </div>

      {/* Signed-out view */}
      {!session?.token ? (
        <div className="pf-account-two-col">
          <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '18px', padding: '28px', boxShadow: '0 4px 16px rgba(15, 44, 89, 0.04)' }}>
            <h2 style={{ fontSize: '20px', fontWeight: '800', margin: '0 0 8px 0' }}>Sign in to manage orders &amp; subscriptions</h2>
            <p style={{ fontSize: '14px', color: '#475569', lineHeight: '1.6', margin: '0 0 20px 0' }}>
              Use your PondFish mobile number to view your booking history, active subscription quota, wallet balance, and place new pickup orders.
            </p>
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              style={{
                padding: '12px 22px',
                borderRadius: '10px',
                border: 'none',
                background: '#1e56a0',
                color: '#ffffff',
                fontSize: '14px',
                fontWeight: '800',
                cursor: 'pointer',
              }}
            >
              Sign In with Mobile OTP
            </button>
          </div>

          <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '18px', padding: '28px', boxShadow: '0 4px 16px rgba(15, 44, 89, 0.04)' }}>
            <h2 style={{ fontSize: '18px', fontWeight: '800', margin: '0 0 10px 0' }}>
              Your Saved Cart ({localCart.length})
            </h2>
            {localCart.length === 0 ? (
              <p style={{ fontSize: '13.5px', color: '#64748b', margin: '0 0 16px 0' }}>
                Your cart is empty. Browse fresh daily catch and click Order Now or Add to Cart.
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '16px' }}>
                {localCart.map((item) => (
                  <div key={item.fishId} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13.5px', padding: '8px 0', borderBottom: '1px solid #f1f5f9' }}>
                    <span style={{ fontWeight: '700' }}>{item.name} ({item.weightKg} kg)</span>
                    <span style={{ fontWeight: '800', color: '#1e56a0' }}>
                      ₹{(Number(item.unitPrice || 0) * Number(item.weightKg || 0)).toLocaleString('en-IN')}
                    </span>
                  </div>
                ))}
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '14px', fontWeight: '900', paddingTop: '4px' }}>
                  <span>Estimated Total</span>
                  <span>₹{cartTotal.toLocaleString('en-IN')}</span>
                </div>
              </div>
            )}
            <Link
              href="/fish"
              style={{
                display: 'inline-flex',
                padding: '10px 16px',
                borderRadius: '8px',
                border: '1px solid #cbd5e1',
                color: '#1e56a0',
                fontSize: '13px',
                fontWeight: '700',
                textDecoration: 'none',
              }}
            >
              Browse Fresh Catch &rarr;
            </Link>
          </div>
        </div>
      ) : (
        <>
          {/* Summary KPI Row */}
          <div className="pf-account-kpi-grid">
            <div className="pf-account-kpi-card">
              <div className="pf-account-kpi-label">Active Plan</div>
              <div className="pf-account-kpi-value" style={{ color: '#0f2c59' }}>
                {activePlan ? (activePlan.planTitle || activePlan.title || 'Active Plan') : 'No Active Plan'}
              </div>
            </div>
            <div className="pf-account-kpi-card">
              <div className="pf-account-kpi-label">Wallet Balance</div>
              <div className="pf-account-kpi-value" style={{ color: '#059669' }}>
                ₹{Number(walletBalance || 0).toLocaleString('en-IN')}
              </div>
            </div>
            <div className="pf-account-kpi-card">
              <div className="pf-account-kpi-label">Total Bookings</div>
              <div className="pf-account-kpi-value" style={{ color: '#1e56a0' }}>
                {bookings.length}
              </div>
            </div>
            <div className="pf-account-kpi-card">
              <div className="pf-account-kpi-label">Cart Items</div>
              <div className="pf-account-kpi-value" style={{ color: '#0f2c59' }}>
                {localCart.length}
              </div>
            </div>
          </div>

          {/* Account Sub-Navigation Tabs */}
          <div className="pf-account-tabs">
            {TABS.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  style={{
                    padding: '8px 16px',
                    borderRadius: '8px',
                    border: 'none',
                    background: active ? '#1e56a0' : 'transparent',
                    color: active ? '#ffffff' : '#475569',
                    fontSize: '13px',
                    fontWeight: '700',
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {errorMsg && (
            <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', padding: '12px 16px', borderRadius: '10px', marginBottom: '16px', fontSize: '13px', fontWeight: '600' }}>
              {errorMsg}
            </div>
          )}

          {successMsg && (
            <div style={{ background: '#ECFDF5', border: '1px solid #A7F3D0', color: '#065F46', padding: '12px 16px', borderRadius: '10px', marginBottom: '16px', fontSize: '13px', fontWeight: '600' }}>
              {successMsg}
            </div>
          )}

          {loading ? (
            <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '36px', textAlign: 'center', color: '#64748b', fontSize: '14px', fontWeight: '600' }}>
              Loading your PondFish account...
            </div>
          ) : (
            <>
              {/* Tab 1: Cart & Order */}
              {activeTab === 'cart' && (
                <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '24px' }}>
                  {!activeReview && <h2 style={{ fontSize: '18px', fontWeight: '800', margin: '0 0 16px 0' }}>Your cart</h2>}
                  {activeReview ? (
                    <OrderReview quote={activeReview.quote} placing={placingOrder} onConfirm={handlePlaceBooking} onEdit={() => setReview(null)} />
                  ) : localCart.length === 0 ? (
                    <div style={{ padding: '24px 0', color: '#64748b', fontSize: '14px' }}>
                      Your cart is empty.{' '}
                      <Link href="/fish" style={{ color: '#1e56a0', fontWeight: '700' }}>
                        Browse fresh fish &rarr;
                      </Link>
                    </div>
                  ) : (
                    <>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginBottom: '20px' }}>
                        {localCart.map((item) => (
                          <div
                            key={item.fishId}
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              flexWrap: 'wrap',
                              gap: '12px',
                              padding: '14px 16px',
                              borderRadius: '12px',
                              border: '1px solid #e2e8f0',
                              background: '#f8fafc',
                            }}
                          >
                            <div>
                              <div style={{ fontSize: '15px', fontWeight: '800' }}>{item.name}</div>
                              <div style={{ fontSize: '12.5px', color: '#64748b' }}>₹{item.unitPrice} / kg</div>
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                              <div style={{ display: 'inline-flex', alignItems: 'center', border: '1px solid #cbd5e1', borderRadius: '8px', background: '#ffffff' }}>
                                <button type="button" onClick={() => updateCartWeight(item.fishId, -0.5)} style={{ width: '30px', height: '30px', border: 'none', background: 'transparent', fontWeight: '800', cursor: 'pointer' }}>−</button>
                                <span style={{ minWidth: '50px', textAlign: 'center', fontSize: '13px', fontWeight: '800' }}>{item.weightKg} kg</span>
                                <button type="button" onClick={() => updateCartWeight(item.fishId, 0.5)} style={{ width: '30px', height: '30px', border: 'none', background: 'transparent', fontWeight: '800', cursor: 'pointer' }}>+</button>
                              </div>
                              <span style={{ minWidth: '72px', textAlign: 'right', fontSize: '15px', fontWeight: '900', color: '#1e56a0' }}>
                                ₹{(Number(item.unitPrice || 0) * Number(item.weightKg || 0)).toLocaleString('en-IN')}
                              </span>
                              <button
                                type="button"
                                onClick={() => removeCartItem(item.fishId)}
                                style={{ background: 'none', border: 'none', color: '#dc2626', fontSize: '12.5px', fontWeight: '700', cursor: 'pointer' }}
                              >
                                Remove
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>

                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', paddingTop: '16px', borderTop: '1px solid #e2e8f0' }}>
                        <div style={{ fontSize: '16px', fontWeight: '900' }}>
                          Cart subtotal <span style={{ color: '#1e56a0' }}>₹{cartTotal.toLocaleString('en-IN')}</span>
                        </div>
                        <button
                          type="button"
                          onClick={handleReviewOrder}
                          disabled={reviewLoading || placingOrder}
                          style={{
                            padding: '12px 24px',
                            borderRadius: '10px',
                            border: 'none',
                            background: '#1e56a0',
                            color: '#ffffff',
                            fontSize: '14px',
                            fontWeight: '800',
                            cursor: reviewLoading ? 'wait' : 'pointer',
                          }}
                        >
                          {reviewLoading ? 'Loading order…' : 'Review order'}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* Tab 2: Booking History */}
              {activeTab === 'bookings' && (
                <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '24px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '16px' }}>
                    <h2 style={{ fontSize: '18px', fontWeight: '800', margin: 0 }}>Booking History &amp; Details</h2>
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                      {BOOKING_FILTERS.map(([st, label]) => (
                        <button
                          key={st}
                          type="button"
                          aria-pressed={bookingFilter === st}
                          onClick={() => setBookingFilter(st)}
                          style={{
                            padding: '6px 12px',
                            borderRadius: '8px',
                            border: bookingFilter === st ? '1px solid #1e56a0' : '1px solid #cbd5e1',
                            background: bookingFilter === st ? '#1e56a0' : '#ffffff',
                            color: bookingFilter === st ? '#ffffff' : '#475569',
                            fontSize: '12px',
                            fontWeight: '700',
                            cursor: 'pointer',
                          }}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {filteredBookings.length === 0 ? (
                    <div style={{ padding: '24px 0', color: '#64748b', fontSize: '14px' }}>
                      No bookings found for this filter.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                      {filteredBookings.map((b) => {
                        const isExpanded = expandedBookingId === b.id;
                        const statusUpper = String(b.status || '').toUpperCase();
                        return (
                          <div key={b.id} style={{ border: '1px solid #e2e8f0', borderRadius: '12px', padding: '16px', background: '#f8fafc' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                              <div>
                                <div style={{ fontSize: '14px', fontWeight: '800' }}>
                                  Booking #{b.booking_code || b.bookingCode || String(b.id).slice(0, 8)}
                                </div>
                                <div style={{ fontSize: '12px', color: '#64748b' }}>
                                  {b.created_at ? new Date(b.created_at).toLocaleString('en-IN') : ''}
                                </div>
                                {b.is_demo && <div style={{ fontSize: '12px', color: '#475569' }}>Demo · No charge</div>}
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                <span style={{ padding: '4px 10px', borderRadius: '9999px', fontSize: '11.5px', fontWeight: '800', background: '#e0f2fe', color: '#0369a1' }}>
                                  {statusUpper || 'ACTIVE'}
                                </span>
                                <span style={{ fontSize: '15px', fontWeight: '900', color: '#0f2c59' }}>
                                  ₹{Number(b.total_amount ?? b.totalAmount ?? 0).toLocaleString('en-IN')}
                                </span>
                                <button
                                  type="button"
                                  aria-expanded={isExpanded}
                                  onClick={() => setExpandedBookingId(isExpanded ? null : b.id)}
                                  style={{ background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '6px', padding: '5px 10px', fontSize: '12px', fontWeight: '700', cursor: 'pointer' }}
                                >
                                  {isExpanded ? 'Hide Details' : 'View Details'}
                                </button>
                              </div>
                            </div>

                            {isExpanded && <BookingDetails key={b.id} bookingId={b.id} onCancel={handleCancelBooking} cancelling={cancelling} />}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Tab 3: Subscription & Wallet */}
              {activeTab === 'subscription' && (
                <div className="pf-account-two-col">
                  <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '24px' }}>
                    <h2 style={{ fontSize: '18px', fontWeight: '800', margin: '0 0 12px 0' }}>Active Subscription</h2>
                    {activePlan ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '14px' }}>
                        <div style={{ fontSize: '18px', fontWeight: '900', color: '#1e56a0' }}>
                          {activePlan.planTitle || activePlan.title}
                        </div>
                        <div>Status: <strong>{activePlan.status || 'ACTIVE'}</strong></div>
                        {activePlan.expiresAt && (
                          <div>Valid Until: <strong>{new Date(activePlan.expiresAt).toLocaleDateString('en-IN')}</strong></div>
                        )}
                      </div>
                    ) : (
                      <div>
                        <p style={{ fontSize: '14px', color: '#64748b', margin: '0 0 14px 0' }}>
                          You don&apos;t have an active subscription plan yet.
                        </p>
                        <Link href="/subscriptions" style={{ color: '#1e56a0', fontWeight: '800', fontSize: '13.5px' }}>
                          Explore Subscription Plans &rarr;
                        </Link>
                      </div>
                    )}
                  </div>

                  <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '24px' }}>
                    <h2 style={{ fontSize: '18px', fontWeight: '800', margin: '0 0 12px 0' }}>Wallet &amp; Credit Ledger</h2>
                    <div style={{ fontSize: '26px', fontWeight: '900', color: '#059669', marginBottom: '12px' }}>
                      ₹{Number(walletBalance || 0).toLocaleString('en-IN')}
                    </div>
                    {ledger.length === 0 ? (
                      <p style={{ fontSize: '13.5px', color: '#64748b', margin: 0 }}>No wallet ledger activity yet.</p>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        {ledger.slice(0, 8).map((entry, idx) => (
                          <div key={entry.id || idx} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', padding: '6px 0', borderBottom: '1px solid #f1f5f9' }}>
                            <span>{entry.description || entry.entry_type || 'Wallet Entry'}</span>
                            <strong>₹{Number(entry.amount || 0).toLocaleString('en-IN')}</strong>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Tab 4: Profile & Transactions */}
              {activeTab === 'profile' && (
                <div className="pf-account-two-col">
                  <form onSubmit={handleSaveProfile} style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '24px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    <h2 style={{ fontSize: '18px', fontWeight: '800', margin: '0 0 4px 0' }}>Customer Profile</h2>
                    <div>
                      <label style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: '#475569', marginBottom: '4px' }}>Full Name</label>
                      <input
                        type="text"
                        value={profileData.name}
                        onChange={(e) => setProfileData((p) => ({ ...p, name: e.target.value }))}
                        style={{ width: '100%', boxSizing: 'border-box', padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '14px' }}
                      />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: '#475569', marginBottom: '4px' }}>Area / Neighbourhood</label>
                      <input
                        type="text"
                        value={profileData.area}
                        onChange={(e) => setProfileData((p) => ({ ...p, area: e.target.value }))}
                        style={{ width: '100%', boxSizing: 'border-box', padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '14px' }}
                      />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: '#475569', marginBottom: '4px' }}>Age</label>
                      <input
                        type="number"
                        min="18"
                        max="120"
                        value={profileData.age}
                        onChange={(e) => setProfileData((p) => ({ ...p, age: e.target.value }))}
                        style={{ width: '100%', boxSizing: 'border-box', padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '14px' }}
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={savingProfile}
                      style={{ marginTop: '6px', padding: '11px 18px', borderRadius: '10px', border: 'none', background: '#1e56a0', color: '#ffffff', fontSize: '13.5px', fontWeight: '800', cursor: 'pointer' }}
                    >
                      {savingProfile ? 'Saving...' : 'Save Profile'}
                    </button>
                  </form>

                  <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '24px' }}>
                    <h2 style={{ fontSize: '18px', fontWeight: '800', margin: '0 0 12px 0' }}>Recent Transactions</h2>
                    {transactions.length === 0 ? (
                      <p style={{ fontSize: '13.5px', color: '#64748b', margin: 0 }}>No transactions recorded yet.</p>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        {transactions.slice(0, 8).map((tx, idx) => (
                          <div key={tx.id || idx} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', padding: '8px 0', borderBottom: '1px solid #f1f5f9' }}>
                            <span>#{tx.bill_number || tx.id?.slice(0, 8)} · {tx.status || 'PAID'}</span>
                            <strong>₹{Number(tx.final_paid ?? tx.total_amount ?? 0).toLocaleString('en-IN')}</strong>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </>
      )}

      <CustomerAuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onSuccess={() => {
          syncSession();
          fetchAccountData();
        }}
      />
    </div>
  );
}

export default function AccountPage() {
  return (
    <Suspense fallback={<div style={{ padding: '48px', textAlign: 'center', color: '#64748b' }}>Loading account...</div>}>
      <AccountPageContent />
    </Suspense>
  );
}
