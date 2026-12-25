'use client';

import React, { useState, useEffect, useCallback, useRef, Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import CustomerAuthModal from '../components/CustomerAuthModal';
import PlanWallet from './PlanWallet';
import ProfileTransactions from './ProfileTransactions';
import FreshStockPreference from './FreshStockPreference';
import { BookingCard, isUpcomingPickup, sortBookings } from './BookingDetails';
import {
  getCustomerSession,
  clearCustomerSession,
  customerFetch,
} from '../lib/customer-session';

const TABS = [
  { id: 'bookings', label: 'Booking History' },
  { id: 'subscription', label: 'Subscription & Wallet' },
  { id: 'profile', label: 'Profile & Transactions' },
];

const BOOKING_FILTERS = [
  ['ALL', 'All'], ['UPCOMING', 'Upcoming pickups'], ['COMPLETED', 'Completed'],
  ['CANCELLED', 'Cancelled'], ['EXPIRED', 'Expired'],
];

function AccountPageContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const initialTab = searchParams?.get('tab');
  const initialBooking = searchParams?.get('booking');
  const redirectToCart = initialTab === 'cart';

  const [session, setSession] = useState(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [activeTab, setActiveTab] = useState(
    TABS.some((t) => t.id === initialTab) ? initialTab : 'bookings'
  );

  // Account data states
  const [details, setDetails] = useState(null);
  const token = session?.token;
  const currentDetails = details?.token === token && details?.tab === activeTab ? details : null;
  const loading = !currentDetails;
  const { subscriptionData = null, ledger = null, profileData = null, transactions = null } = currentDetails || {};
  const [errorMsg, setErrorMsg] = useState(null);
  const [successMsg, setSuccessMsg] = useState(null);

  const [bookingHistory, setBookingHistory] = useState(null);
  const [bookingRetry, setBookingRetry] = useState(0);
  const bookingHeading = useRef(null);
  const currentHistory = bookingHistory?.token === session?.token ? bookingHistory : null;
  const bookingStatus = currentHistory?.status ?? 'loading';
  const bookings = currentHistory?.items ?? [];
  const [bookingFilter, setBookingFilter] = useState('ALL');
  const [expandedBookingId, setExpandedBookingId] = useState(null);

  const [savingProfile, setSavingProfile] = useState(false);

  const syncSession = useCallback(() => {
    setSession(getCustomerSession());
  }, []);

  useEffect(() => {
    syncSession();
    window.addEventListener('pondfish-customer-auth-changed', syncSession);
    return () => {
      window.removeEventListener('pondfish-customer-auth-changed', syncSession);
    };
  }, [syncSession]);

  useEffect(() => {
    if (initialTab === 'cart') {
      router.replace('/checkout');
      return;
    }
    if (initialTab && TABS.some(tab => tab.id === initialTab)) setActiveTab(initialTab);
    if (initialTab === 'bookings' && initialBooking) {
      setBookingFilter('ALL');
      setExpandedBookingId(initialBooking);
    }
  }, [initialTab, initialBooking, router]);

  // Only load the active panel. The bookings summary still needs the plan and balance.
  useEffect(() => {
    setDetails(null);
    setErrorMsg(null);
    setSuccessMsg(null);
    if (!token || redirectToCart) return;
    const controller = new AbortController();
    const isCurrent = () => !controller.signal.aborted && getCustomerSession()?.token === token;
    const read = async (path) => {
      const res = await customerFetch(path, { signal: controller.signal });
      return res.ok ? res.data?.data ?? null : null;
    };
    const list = value => Array.isArray(value) ? value : null;

    async function loadPanel() {
      try {
        const panel = { token, tab: activeTab };
        if (activeTab === 'profile') {
          const [profile, payments] = await Promise.all([
            read('/api/v1/customer/profile'), read('/api/v1/customer/transactions'),
          ]);
          panel.profileData = profile ? {
            name: profile.name || '', area: profile.area || '', age: profile.age ? String(profile.age) : '',
          } : null;
          panel.transactions = list(payments?.transactions ?? payments);
        } else {
          const [subscriptionData, ledgerData] = await Promise.all([
            read('/api/v1/customer/subscription'),
            activeTab === 'subscription' ? read('/api/v1/customer/subscription/ledger') : null,
          ]);
          panel.subscriptionData = subscriptionData;
          panel.ledger = list(ledgerData?.entries ?? ledgerData);
        }
        if (isCurrent()) setDetails(panel);
      } catch {
        if (!isCurrent()) return;
        setDetails({ token, tab: activeTab });
        setErrorMsg('Unable to load your account details right now.');
      }
    }

    loadPanel();
    return () => controller.abort();
  }, [activeTab, token, redirectToCart]);

  useEffect(() => {
    if (!token || activeTab !== 'bookings' || redirectToCart) {
      setBookingHistory(null);
      return;
    }
    const controller = new AbortController();
    setBookingHistory(null);

    async function loadBookingHistory() {
      try {
        const res = await customerFetch('/api/v1/customer/bookings', { signal: controller.signal });
        if (controller.signal.aborted || getCustomerSession()?.token !== token) return;
        const items = res.data?.data?.bookings ?? res.data?.data;
        if (!res.ok || res.data?.success === false || !Array.isArray(items)) {
          setBookingHistory({ token, status: 'error' });
          return;
        }
        setBookingHistory({ token, status: 'ready', items });
      } catch {
        if (!controller.signal.aborted && getCustomerSession()?.token === token) {
          setBookingHistory({ token, status: 'error' });
        }
      }
    }

    loadBookingHistory();
    return () => controller.abort();
  }, [token, activeTab, redirectToCart, bookingRetry]);

  const handleSaveProfile = async (draft) => {
    if (savingProfile) return false;
    setSavingProfile(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    const input = {
      name: draft.name.trim(),
      area: draft.area.trim(),
      age: draft.age ? Number(draft.age) : undefined,
    };
    try {
      const res = await customerFetch('/api/v1/customer/profile', {
        method: 'PATCH',
        body: JSON.stringify(input),
      });
      if (getCustomerSession()?.token !== token) return false;
      if (!res.ok || !res.data?.success) {
        setErrorMsg(res.data?.error?.message || 'Failed to update profile.');
        return false;
      }
      const saved = res.data.data || input;
      setDetails(current => current?.token === token && current.tab === 'profile' ? {
        ...current,
        profileData: { name: saved.name || '', area: saved.area || '', age: saved.age ? String(saved.age) : '' },
      } : current);
      setSuccessMsg('Profile updated.');
      return true;
    } catch {
      setErrorMsg('Could not save your profile. Please try again.');
      return false;
    } finally {
      setSavingProfile(false);
    }
  };

  const bookingNow = Date.now();
  const filteredBookings = sortBookings(bookings, bookingNow).filter((b) => {
    if (bookingFilter === 'ALL') return true;
    if (bookingFilter === 'UPCOMING') return isUpcomingPickup(b, bookingNow);
    return String(b.status || '').toUpperCase() === bookingFilter;
  });

  const activePlan = subscriptionData?.activeSubscription || subscriptionData?.subscription || null;
  const walletBalance = activePlan?.creditBalance ?? subscriptionData?.walletBalance ?? subscriptionData?.creditBalance ?? 0;

  if (initialTab === 'cart') return <div className="pf-account-shell" role="status">Opening checkout...</div>;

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
                setBookingHistory(null);
                setDetails(null);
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

        </div>
      ) : (
        <>
          {/* Summary KPI Row */}
          {activeTab !== 'subscription' && activeTab !== 'profile' && (
          <div className="pf-account-kpi-grid">
            <div className="pf-account-kpi-card">
              <div className="pf-account-kpi-label">Active Plan</div>
              <div className="pf-account-kpi-value" style={{ color: '#0f2c59' }}>
                {loading ? '…' : !subscriptionData ? 'Unavailable' : activePlan ? (activePlan.planTitle || activePlan.title || 'Active Plan') : 'No Active Plan'}
              </div>
            </div>
            <div className="pf-account-kpi-card">
              <div className="pf-account-kpi-label">Wallet Balance</div>
              <div className="pf-account-kpi-value" style={{ color: '#059669' }}>
                {loading ? '…' : !subscriptionData ? 'Unavailable' : `₹${Number(walletBalance || 0).toLocaleString('en-IN')}`}
              </div>
            </div>
            <div className="pf-account-kpi-card">
              <div className="pf-account-kpi-label">Total Bookings</div>
              <div className="pf-account-kpi-value" style={{ color: '#1e56a0' }}>
                {bookingStatus === 'ready' ? bookings.length : bookingStatus === 'error' ? 'Unavailable' : '…'}
              </div>
            </div>
          </div>
          )}

          {/* Account Sub-Navigation Tabs */}
          <div className="pf-account-tabs">
            {TABS.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className="pf-account-tab"
                  aria-pressed={active}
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

          {loading && activeTab !== 'bookings' ? (
            <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '36px', textAlign: 'center', color: '#64748b', fontSize: '14px', fontWeight: '600' }}>
              Loading your PondFish account...
            </div>
          ) : (
            <>
              {/* Tab 2: Booking History */}
              {activeTab === 'bookings' && (
                <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '24px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '16px' }}>
                    <h2 ref={bookingHeading} tabIndex={-1} style={{ fontSize: '18px', fontWeight: '800', margin: 0 }}>Booking History</h2>
                    {bookingStatus === 'ready' && bookings.length > 0 && (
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
                    )}
                  </div>

                  {bookingStatus === 'loading' ? (
                    <p role="status">Loading your booking history…</p>
                  ) : bookingStatus === 'error' ? (
                    <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', padding: '16px', borderRadius: '10px' }}>
                      <p role="alert" style={{ margin: '0 0 12px' }}>
                        Could not load your booking history. Please try again.
                      </p>
                      <button type="button" className="pf-tab-btn" onClick={() => {
                        bookingHeading.current?.focus();
                        setBookingHistory(null);
                        setBookingRetry(value => value + 1);
                      }}>Retry booking history</button>
                    </div>
                  ) : filteredBookings.length === 0 ? (
                    <div role="status" style={{ padding: '24px 0', color: '#64748b', fontSize: '14px' }}>
                      {bookings.length === 0 ? 'No bookings yet.' : 'No bookings found for this filter.'}
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                      {filteredBookings.map(booking => (
                        <BookingCard
                          key={booking.id}
                          booking={booking}
                          expanded={expandedBookingId === booking.id}
                          onToggle={() => setExpandedBookingId(current => current === booking.id ? null : booking.id)}
                        />
                      ))}
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'subscription' && (
                <PlanWallet activePlan={activePlan} walletBalance={walletBalance}
                  planAvailable={subscriptionData !== null} ledger={ledger}
                  demo={Boolean(session.customer?.isDemo)} />
              )}

              {activeTab === 'profile' && (
                <>
                <FreshStockPreference key={session.token} token={session.token} demo={Boolean(session.customer?.isDemo)} />
                <ProfileTransactions profile={profileData} mobileNumber={session.customer?.mobileNumber}
                  onSave={handleSaveProfile} saving={savingProfile} transactions={transactions}
                  demo={Boolean(session.customer?.isDemo)} />
                </>
              )}
            </>
          )}
        </>
      )}

      <CustomerAuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onSuccess={syncSession}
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
