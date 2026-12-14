'use client';

import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import styles from './CustomerAuthModal.module.css';
import { saveCustomerSession } from '../lib/customer-session';

/**
 * Reusable PondFish Customer Phone + OTP Sign-In Modal
 * Uses /api/v1/customer/auth/send-otp & /api/v1/customer/auth/verify-otp.
 */
export default function CustomerAuthModal({ open, ...props }) {
  return open ? <CustomerAuthDialog {...props} /> : null;
}

function CustomerAuthDialog({
  onClose,
  onSuccess,
  orderSummary = null,
}) {
  const [mounted, setMounted] = useState(false);
  const [step, setStep] = useState('phone');
  const [register, setRegister] = useState(false);
  const [pendingSession, setPendingSession] = useState(null);
  const [name, setName] = useState('');
  const [area, setArea] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [otp, setOtp] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [infoMsg, setInfoMsg] = useState(null);
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(0);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !loading) onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [loading, onClose]);

  useEffect(() => {
    if (step !== 'otp' || !resendAt) return undefined;
    const timer = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= resendAt) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [step, resendAt]);

  if (!mounted) return null;
  const remaining = Math.max(0, Math.ceil((resendAt - now) / 1000));

  const cleanMobile = mobileNumber.replace(/\D/g, '').slice(-10);
  const isValidMobile = /^[6-9]\d{9}$/.test(cleanMobile);

  const handleSendOtp = async (e) => {
    e.preventDefault();
    if (loading || (step === 'otp' && remaining > 0)) return;
    setError(null);
    setInfoMsg(null);

    if (!isValidMobile) {
      setError('Please enter a valid 10-digit Indian mobile number.');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/v1/customer/auth/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mobileNumber: cleanMobile }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        const retryAfter = Number(res.headers.get('Retry-After'));
        if (retryAfter > 0) {
          setNow(Date.now());
          setResendAt(Date.now() + retryAfter * 1000);
        }
        setError(json?.error?.message || 'Unable to send OTP. Please try again.');
        return;
      }

      setStep('otp');
      setOtp('');
      setNow(Date.now());
      setResendAt(Date.now() + (json.data.cooldownSeconds || 60) * 1000);
      const delivery = json.data.delivery;
      setInfoMsg(delivery === 'demo' ? 'Enter your demo verification code.'
        : delivery === 'local' ? 'Enter the verification code from the local server console.'
        : 'Enter the six-digit code sent to your WhatsApp.');
    } catch {
      setError('Network error while requesting OTP. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    if (loading) return;
    setError(null);

    const trimmedOtp = otp.trim();
    if (!/^\d{6}$/.test(trimmedOtp)) {
      setError('Please enter the 6-digit OTP code.');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/v1/customer/auth/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mobileNumber: cleanMobile,
          otp: trimmedOtp,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success || !json.data?.token) {
        setError(json?.error?.message || 'Verification failed. Check the code and try again.');
        return;
      }

      if (!json.data.customer) {
        setError('Could not load your account. Please try signing in again.');
        return;
      }
      if (!json.data.customer.name?.trim()) {
        // Keep the verified session private to this dialog until setup is saved.
        setPendingSession(json.data);
        setArea(json.data.customer.area || '');
        setInfoMsg(null);
        setStep('profile');
      } else {
        finishSignIn(json.data);
      }
    } catch {
      setError('Network error while verifying OTP.');
    } finally {
      setLoading(false);
    }
  };


  function finishSignIn(session) {
    saveCustomerSession(session);
    onSuccess?.(session);
    onClose?.();
  }

  async function handleSaveProfile(event) {
    event.preventDefault();
    if (loading || !pendingSession?.token) return;
    setError(null);
    const cleanName = name.trim();
    const cleanArea = area.trim();
    if (cleanName.length < 2 || (cleanArea && cleanArea.length < 2)) {
      setError(cleanName.length < 2 ? 'Enter at least two characters for your name.' : 'Enter at least two characters for your area, or leave it blank.');
      return;
    }

    setLoading(true);
    try {
      const response = await fetch('/api/v1/customer/profile', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + pendingSession.token,
        },
        body: JSON.stringify({ name: cleanName, ...(cleanArea ? { area: cleanArea } : {}) }),
      });
      if (response.status === 401) {
        setPendingSession(null);
        setResendAt(0);
        setOtp('');
        setStep('phone');
        setError('Your session expired. Verify your number again to continue.');
        return;
      }
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.success || !result.data?.name) {
        setError(result.error?.message || 'Could not save your profile. Please try again.');
        return;
      }
      finishSignIn({
        ...pendingSession,
        customer: { ...pendingSession.customer, ...result.data },
        isProfileComplete: result.data.isProfileComplete,
      });
    } catch {
      setError('Network error while saving your profile. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  return createPortal(
    <div className={styles.overlay} onClick={() => { if (!loading) onClose?.(); }}>
      <section
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="pf-customer-auth-title"
        aria-describedby="pf-customer-auth-help"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key !== 'Tab') return;
          const controls = [...e.currentTarget.querySelectorAll('button:not(:disabled), input:not(:disabled)')];
          const edge = e.shiftKey ? controls[0] : controls.at(-1);
          if (!edge || document.activeElement !== edge) return;
          e.preventDefault();
          (e.shiftKey ? controls.at(-1) : controls[0])?.focus();
        }}
      >
        <button type="button" className={styles.close} disabled={loading} onClick={() => onClose?.()} aria-label="Close login popup">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
        </button>

        <header className={styles.heading}>
          <div className={styles.eyebrow}>{step === 'profile' ? 'Almost done' : step === 'otp' ? 'Verify phone' : register ? 'New customer' : 'Customer account'}</div>
          <h2 id="pf-customer-auth-title">
            {step === 'profile' ? 'Set up your profile' : step === 'otp' ? 'Verify your number' : register ? 'Create your PondFish account' : orderSummary ? 'Sign in to place your order' : 'Sign in to PondFish'}
          </h2>
          <p id="pf-customer-auth-help">
            {step === 'otp'
              ? <><span className={styles.number}>+91 {cleanMobile}</span>{' '}<button type="button" className={styles.textButton} disabled={loading} onClick={() => {
                  setStep('phone');
                  setResendAt(0);
                  setOtp('');
                  setError(null);
                  setInfoMsg(null);
                }}>Change number</button></>
              : step === 'profile' ? 'Enter the name we should use for your pickups.'
              : register ? 'We’ll create your account after you verify your mobile number.'
              : orderSummary ? 'Use your mobile number to continue to checkout.' : 'Use your mobile number to access your bookings, plan and wallet.'}
          </p>
        </header>

        {orderSummary && (
          <div className={styles.order}>
            <span>{orderSummary.fishName} ({orderSummary.weightKg} kg)</span>
            <strong>{'\u20B9'}{Number(orderSummary.totalPrice || 0).toLocaleString('en-IN')}</strong>
          </div>
        )}

        {infoMsg && <div className={styles.info} role="status">{infoMsg}</div>}
        {error && <div className={styles.error} role="alert">{error}</div>}

        {step === 'phone' ? (
          <form className={styles.form} onSubmit={handleSendOtp}>
            <div>
              <label htmlFor="pf-customer-phone">Mobile number</label>
              <div className={styles.field}>
                <span className={styles.prefix}>+91</span>
                <input
                  key="phone"
                  id="pf-customer-phone"
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel-national"
                  maxLength={10}
                  placeholder="10-digit mobile number"
                  value={mobileNumber}
                  onChange={(e) => setMobileNumber(e.target.value.replace(/\D/g, '').slice(0, 10))}
                  autoFocus
                />
              </div>
            </div>
            <button type="submit" className={styles.primary} disabled={loading}>{loading ? 'Sending OTP…' : 'Send OTP'}</button>
            <div className={styles.mode}>
              <span>{register ? 'Already have an account?' : 'New to PondFish?'}</span>
              <button className={styles.textButton} type="button" disabled={loading} onClick={() => {
                setRegister(!register);
                setError(null);
              }}>{register ? 'Sign in' : 'Create an account'}</button>
            </div>
          </form>
        ) : step === 'otp' ? (
          <form className={styles.form} onSubmit={handleVerifyOtp}>
            <div>
              <label htmlFor="pf-customer-otp">6-digit OTP</label>
              <div className={styles.field}>
                <input
                  key="otp"
                  id="pf-customer-otp"
                  className={styles.otp}
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="000000"
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  autoFocus
                />
              </div>
            </div>
            <button type="submit" className={styles.primary} disabled={loading}>{loading ? 'Verifying…' : 'Verify & Continue'}</button>
            <div className={styles.resend}>
              {remaining > 0 ? <span>Resend in {remaining}s</span> : <button type="button" className={styles.textButton} onClick={handleSendOtp} disabled={loading}>Resend code</button>}
            </div>
          </form>
        ) : (
          <form className={styles.form} onSubmit={handleSaveProfile}>
            <div>
              <label htmlFor="pf-customer-name">Name</label>
              <div className={styles.field}>
                <input id="pf-customer-name" autoComplete="name" maxLength={100} required
                  value={name} onChange={(event) => setName(event.target.value)} autoFocus />
              </div>
            </div>
            <div>
              <label htmlFor="pf-customer-area">Area or locality (optional)</label>
              <div className={styles.field}>
                <input id="pf-customer-area" autoComplete="address-level3" maxLength={100}
                  value={area} onChange={(event) => setArea(event.target.value)} />
              </div>
            </div>
            <button type="submit" className={styles.primary} disabled={loading}>
              {loading ? 'Saving...' : 'Save and continue'}
            </button>
          </form>
        )}
      </section>
    </div>,
    document.body
  );
}
