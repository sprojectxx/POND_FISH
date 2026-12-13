'use client';

import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { saveCustomerSession } from '../lib/customer-session';

/**
 * Reusable PondFish Customer Phone + OTP Sign-In Modal
 * Uses /api/v1/customer/auth/send-otp & /api/v1/customer/auth/verify-otp.
 */
export default function CustomerAuthModal({
  open,
  onClose,
  onSuccess,
  orderSummary = null,
}) {
  const [mounted, setMounted] = useState(false);
  const [step, setStep] = useState('phone'); // 'phone' | 'otp'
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
    if (!open) return;
    setError(null);
    setInfoMsg(null);
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !resendAt) return undefined;
    const timer = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= resendAt) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [open, resendAt]);

  if (!open || !mounted) return null;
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

      saveCustomerSession({
        token: json.data.token,
        customer: json.data.customer,
      });
      onSuccess?.(json.data);
      onClose?.();
    } catch {
      setError('Network error while verifying OTP.');
    } finally {
      setLoading(false);
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pf-customer-auth-title"
      onClick={() => onClose?.()}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(15, 44, 89, 0.55)',
        backdropFilter: 'blur(3px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '20px',
        zIndex: 10000,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '420px',
          background: '#ffffff',
          borderRadius: '18px',
          border: '1px solid #e2e8f0',
          boxShadow: '0 20px 50px rgba(15, 44, 89, 0.25)',
          padding: '28px 24px',
          position: 'relative',
          color: '#0f2c59',
        }}
      >
        <button
          type="button"
          onClick={() => onClose?.()}
          aria-label="Close login popup"
          style={{
            position: 'absolute',
            top: '16px',
            right: '16px',
            width: '32px',
            height: '32px',
            borderRadius: '8px',
            border: '1px solid #e2e8f0',
            background: '#f8fafc',
            color: '#475569',
            fontSize: '18px',
            fontWeight: '700',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          &times;
        </button>

        <div style={{ fontSize: '11px', fontWeight: '800', color: '#1e56a0', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: '6px' }}>
          Customer Sign In
        </div>
        <h2 id="pf-customer-auth-title" style={{ fontSize: '22px', fontWeight: '900', color: '#0f2c59', margin: '0 0 8px 0' }}>
          {orderSummary ? 'Login to Place Your Order' : 'Sign In to PondFish'}
        </h2>
        <p style={{ fontSize: '13.5px', color: '#475569', lineHeight: '1.55', margin: '0 0 18px 0' }}>
          {orderSummary
            ? 'Enter your mobile number to sign in and continue with your fresh catch order.'
            : 'Access your bookings, subscription plan, wallet balance, and saved cart.'}
        </p>

        {orderSummary && (
          <div
            style={{
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              borderRadius: '12px',
              padding: '12px 14px',
              marginBottom: '18px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              fontSize: '13px',
            }}
          >
            <span style={{ color: '#475569', fontWeight: '600' }}>
              {orderSummary.fishName} ({orderSummary.weightKg} kg)
            </span>
            <span style={{ color: '#0f2c59', fontWeight: '900' }}>
              ₹{Number(orderSummary.totalPrice || 0).toLocaleString('en-IN')}
            </span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            style={{
              background: '#FEF2F2',
              border: '1px solid #FECACA',
              color: '#991B1B',
              padding: '10px 12px',
              borderRadius: '10px',
              fontSize: '12.5px',
              fontWeight: '600',
              marginBottom: '14px',
            }}
          >
            {error}
          </div>
        )}

        {infoMsg && (
          <div
            style={{
              background: '#EFF6FF',
              border: '1px solid #BFDBFE',
              color: '#1E3A8A',
              padding: '10px 12px',
              borderRadius: '10px',
              fontSize: '12.5px',
              fontWeight: '600',
              marginBottom: '14px',
            }}
          >
            {infoMsg}
          </div>
        )}

        {step === 'phone' ? (
          <form onSubmit={handleSendOtp} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div>
              <label htmlFor="pf-customer-phone" style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: '#334155', marginBottom: '6px' }}>
                Mobile Number
              </label>
              <div style={{ display: 'flex', alignItems: 'center', border: '1px solid #cbd5e1', borderRadius: '10px', overflow: 'hidden', background: '#f8fafc' }}>
                <span style={{ padding: '11px 12px', fontSize: '13.5px', fontWeight: '700', color: '#475569', borderRight: '1px solid #e2e8f0', background: '#f1f5f9' }}>
                  +91
                </span>
                <input
                  id="pf-customer-phone"
                  type="tel"
                  inputMode="numeric"
                  maxLength={10}
                  placeholder="9876543210"
                  value={mobileNumber}
                  onChange={(e) => setMobileNumber(e.target.value.replace(/\D/g, '').slice(0, 10))}
                  autoFocus
                  style={{
                    flex: 1,
                    border: 'none',
                    outline: 'none',
                    padding: '11px 12px',
                    fontSize: '14px',
                    fontWeight: '600',
                    color: '#0f2c59',
                    background: 'transparent',
                  }}
                />
              </div>
            </div>

            <div style={{ display: 'flex', gap: '10px', marginTop: '4px' }}>
              <button
                type="button"
                onClick={() => onClose?.()}
                style={{
                  flex: 1,
                  padding: '12px 16px',
                  borderRadius: '10px',
                  border: '1px solid #cbd5e1',
                  background: '#ffffff',
                  color: '#0f2c59',
                  fontSize: '13.5px',
                  fontWeight: '700',
                  cursor: 'pointer',
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={loading}
                style={{
                  flex: 1.5,
                  padding: '12px 18px',
                  borderRadius: '10px',
                  border: 'none',
                  background: '#1e56a0',
                  color: '#ffffff',
                  fontSize: '13.5px',
                  fontWeight: '800',
                  cursor: loading ? 'wait' : 'pointer',
                  boxShadow: '0 4px 12px rgba(30, 86, 160, 0.25)',
                }}
              >
                {loading ? 'Sending OTP...' : 'Send OTP'}
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleVerifyOtp} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                <label htmlFor="pf-customer-otp" style={{ fontSize: '12px', fontWeight: '700', color: '#334155' }}>
                  6-Digit OTP (+91 {cleanMobile})
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setStep('phone');
                    setResendAt(0);
                    setOtp('');
                    setError(null);
                    setInfoMsg(null);
                  }}
                  style={{ background: 'none', border: 'none', color: '#1e56a0', fontSize: '12px', fontWeight: '700', cursor: 'pointer', padding: 0 }}
                >
                  Change number
                </button>
              </div>
              <input
                id="pf-customer-otp"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                placeholder="Enter 6-digit OTP"
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                autoFocus
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  border: '1px solid #cbd5e1',
                  borderRadius: '10px',
                  padding: '11px 12px',
                  fontSize: '15px',
                  fontWeight: '700',
                  letterSpacing: '0.18em',
                  color: '#0f2c59',
                  background: '#f8fafc',
                  outline: 'none',
                }}
              />
            </div>

            <button type="button" onClick={handleSendOtp} disabled={loading || remaining > 0}>
              {remaining > 0 ? 'Resend in ' + remaining + 's' : 'Request a new code'}
            </button>
            <div style={{ display: 'flex', gap: '10px', marginTop: '4px' }}>
              <button
                type="button"
                onClick={() => onClose?.()}
                style={{
                  flex: 1,
                  padding: '12px 16px',
                  borderRadius: '10px',
                  border: '1px solid #cbd5e1',
                  background: '#ffffff',
                  color: '#0f2c59',
                  fontSize: '13.5px',
                  fontWeight: '700',
                  cursor: 'pointer',
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={loading}
                style={{
                  flex: 1.5,
                  padding: '12px 18px',
                  borderRadius: '10px',
                  border: 'none',
                  background: '#1e56a0',
                  color: '#ffffff',
                  fontSize: '13.5px',
                  fontWeight: '800',
                  cursor: loading ? 'wait' : 'pointer',
                  boxShadow: '0 4px 12px rgba(30, 86, 160, 0.25)',
                }}
              >
                {loading ? 'Verifying...' : 'Verify & Continue'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>,
    document.body
  );
}
