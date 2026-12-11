'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import EmptyState from '../../components/EmptyState';
import ErrorState from '../../components/ErrorState';
import { FishIcon, Check, Truck, ShieldCheck, Clock } from '../../components/Icons';

export default function FishDetailPage() {
  const params = useParams();
  const id = params?.id;

  const [fish, setFish] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [imageError, setImageError] = useState(false);
  const [weightKg, setWeightKg] = useState(1);
  const [addedFeedback, setAddedFeedback] = useState(null);
  const [loginPromptOpen, setLoginPromptOpen] = useState(false);

  async function fetchDetails() {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/public/fish/${id}`);
      if (res.status === 404) {
        setFish(null);
        return;
      }
      if (!res.ok) {
        throw new Error('Failed to load fish details.');
      }
      const json = await res.json();
      setFish(json.data);
    } catch (err) {
      console.error('[FISH DETAIL ERROR]', err.message);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchDetails();
  }, [id]);

  const displayImage = !imageError && (fish?.imageUrl || fish?.image_url);
  const effectivePrice = fish?.pricing?.effectivePrice ?? fish?.unitPrice ?? 0;
  const basePrice = fish?.pricing?.basePrice ?? fish?.unitPrice ?? 0;
  const hasDiscount = fish?.pricing?.hasDiscount && basePrice > effectivePrice;
  const totalPrice = Math.round(effectivePrice * weightKg * 100) / 100;
  const totalSavings = hasDiscount ? Math.round((basePrice - effectivePrice) * weightKg * 100) / 100 : 0;

  const weightPresets = [0.5, 1, 1.5, 2, 3];

  const adjustWeight = (delta) => {
    setWeightKg((prev) => {
      const next = Math.round((prev + delta) * 2) / 2;
      return Math.min(10, Math.max(0.5, next));
    });
  };

  const addToCart = () => {
    if (!fish) return;
    try {
      const raw = typeof window !== 'undefined' ? localStorage.getItem('pondfish_web_cart') : null;
      const cart = raw ? JSON.parse(raw) : [];
      const existingIdx = cart.findIndex((item) => item.fishId === fish.id);
      if (existingIdx >= 0) {
        cart[existingIdx].weightKg = Math.round((Number(cart[existingIdx].weightKg || 0) + weightKg) * 2) / 2;
        cart[existingIdx].unitPrice = effectivePrice;
      } else {
        cart.push({
          fishId: fish.id,
          name: fish.name,
          teluguName: fish.telugu_name || fish.teluguName || null,
          categoryName: fish.categoryName || null,
          imageUrl: fish.imageUrl || fish.image_url || null,
          unitPrice: effectivePrice,
          basePrice,
          weightKg,
        });
      }
      localStorage.setItem('pondfish_web_cart', JSON.stringify(cart));
      window.dispatchEvent(new CustomEvent('pondfish-cart-updated', { detail: { cart } }));
      setAddedFeedback(`Added ${weightKg} kg of ${fish.name} to your cart.`);
      setTimeout(() => setAddedFeedback(null), 3500);
    } catch {
      setAddedFeedback(`Selected ${weightKg} kg of ${fish.name}.`);
    }
  };

  const handleOrderNow = () => {
    setAddedFeedback(null);
    setLoginPromptOpen(true);
  };

  useEffect(() => {
    if (!loginPromptOpen) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setLoginPromptOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [loginPromptOpen]);

  return (
    <div style={{ maxWidth: '1100px', margin: '0 auto', padding: '40px 24px 64px', width: '100%' }}>
      {/* Back Link */}
      <Link
        href="/fish"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '8px',
          fontSize: '14px',
          color: '#1e56a0',
          fontWeight: '700',
          textDecoration: 'none',
          marginBottom: '28px',
        }}
      >
        <span>&larr;</span> Back to Fish Catalogue
      </Link>

      {loading ? (
        <div style={{ padding: '80px 0', textAlign: 'center', color: '#64748b', fontSize: '15px', fontWeight: '600' }}>
          Loading variety specifications...
        </div>
      ) : error ? (
        <ErrorState message={error} onRetry={fetchDetails} />
      ) : !fish ? (
        <EmptyState
          title="Fish Variety Not Found"
          message="The requested fish variety does not exist or has been removed from today's active counter catalogue."
          actionLabel="Return to Catalogue"
          onAction={() => { window.location.href = '/fish'; }}
        />
      ) : (
        <div
          style={{
            background: '#ffffff',
            border: '1px solid #e2e8f0',
            borderRadius: '20px',
            overflow: 'hidden',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))',
            boxShadow: '0 8px 30px rgba(15, 44, 89, 0.05)',
          }}
        >
          {/* Left: Image Container */}
          <div
            style={{
              background: '#f8fafc',
              position: 'relative',
              minHeight: '380px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '32px',
              borderRight: '1px solid #f1f5f9',
            }}
          >
            {displayImage ? (
              <img
                src={displayImage}
                alt={fish.name}
                onError={() => setImageError(true)}
                style={{ width: '100%', maxHeight: '340px', objectFit: 'contain' }}
              />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px', color: '#94a3b8' }}>
                <FishIcon size={64} color="#94a3b8" />
                <span style={{ fontSize: '13px', fontWeight: '700', color: '#64748b' }}>
                  {fish.categoryName || 'Fresh Catch'}
                </span>
              </div>
            )}

            {/* Freshness Badge */}
            <div
              style={{
                position: 'absolute',
                top: '16px',
                left: '16px',
                padding: '4px 12px',
                borderRadius: '9999px',
                fontSize: '11px',
                fontWeight: '800',
                background: '#ecfdf5',
                color: '#047857',
                border: '1px solid #a7f3d0',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
              }}
            >
              <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#10b981' }} />
              <span>{fish.freshness?.label || '0–24H Fresh Catch'}</span>
            </div>
          </div>

          {/* Right: Details & Action */}
          <div style={{ padding: '40px 36px', display: 'flex', flexDirection: 'column' }}>
            {fish.categoryName && (
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: '900',
                  color: '#1e56a0',
                  textTransform: 'uppercase',
                  letterSpacing: '0.12em',
                  marginBottom: '8px',
                }}
              >
                {fish.categoryName}
              </span>
            )}

            <h1 style={{ fontSize: '32px', fontWeight: '900', color: '#0f2c59', margin: '0 0 4px 0', lineHeight: '1.2' }}>
              {fish.name}
            </h1>

            {(fish.telugu_name || fish.teluguName) && (
              <div style={{ fontSize: '14px', color: '#64748b', fontWeight: '600', marginBottom: '16px' }}>
                {fish.telugu_name || fish.teluguName}
              </div>
            )}

            {fish.description && (
              <p style={{ fontSize: '15px', color: '#425b73', lineHeight: '1.65', margin: '0 0 24px 0' }}>
                {fish.description}
              </p>
            )}

            {/* Pricing Box */}
            <div
              style={{
                background: '#f8fafc',
                border: '1px solid #e2e8f0',
                borderRadius: '12px',
                padding: '16px 20px',
                marginBottom: '24px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <div>
                <div style={{ fontSize: '11px', fontWeight: '800', color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  Live Counter Price
                </div>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: '6px', marginTop: '2px' }}>
                  <span style={{ fontSize: '30px', fontWeight: '900', color: '#1e56a0' }}>
                    ₹{effectivePrice}
                  </span>
                  <span style={{ fontSize: '13px', fontWeight: '700', color: '#64748b' }}>/ kg</span>
                </div>
              </div>

              {hasDiscount && (
                <div style={{ textAlign: 'right' }}>
                  <span style={{ fontSize: '14px', color: '#94a3b8', textDecoration: 'line-through' }}>
                    ₹{basePrice}
                  </span>
                  <div style={{ fontSize: '11px', color: '#b45309', background: '#fef3c7', padding: '2px 8px', borderRadius: '4px', fontWeight: '800', marginTop: '4px' }}>
                    {fish.pricing?.discount?.percent ? `${fish.pricing.discount.percent}% OFF` : 'SPECIAL OFFER'}
                  </div>
                </div>
              )}
            </div>

            {/* Quality Highlights */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px 20px', marginBottom: '24px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', color: '#334155' }}>
                <ShieldCheck size={16} color="#059669" />
                <span>100% Chemical-Free</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', color: '#334155' }}>
                <Truck size={16} color="#0284c7" />
                <span>Harvested Direct Today</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', color: '#334155' }}>
                <Clock size={16} color="#059669" />
                <span>Zero Overnight Holding</span>
              </div>
            </div>

            {/* Weight (kg) Selector & CTAs */}
            <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {fish.onlineBookable ? (
                <>
                  <div
                    style={{
                      background: '#f8fafc',
                      border: '1px solid #e2e8f0',
                      borderRadius: '14px',
                      padding: '16px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '12px',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                      <span style={{ fontSize: '12px', fontWeight: '800', color: '#0f2c59', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                        Select Quantity (kg)
                      </span>
                      <span style={{ fontSize: '13px', fontWeight: '800', color: '#1e56a0' }}>
                        Total: ₹{totalPrice.toLocaleString('en-IN')}
                        {totalSavings > 0 && (
                          <span style={{ marginLeft: '8px', fontSize: '11px', color: '#047857', fontWeight: '700' }}>
                            (Save ₹{totalSavings.toLocaleString('en-IN')})
                          </span>
                        )}
                      </span>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
                      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                        {weightPresets.map((preset) => {
                          const active = weightKg === preset;
                          return (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => setWeightKg(preset)}
                              style={{
                                padding: '6px 12px',
                                borderRadius: '8px',
                                border: active ? '1px solid #1e56a0' : '1px solid #cbd5e1',
                                background: active ? '#1e56a0' : '#ffffff',
                                color: active ? '#ffffff' : '#0f2c59',
                                fontSize: '12.5px',
                                fontWeight: '700',
                                cursor: 'pointer',
                                transition: 'all 0.15s ease',
                              }}
                            >
                              {preset} kg
                            </button>
                          );
                        })}
                      </div>

                      <div
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          background: '#ffffff',
                          border: '1px solid #cbd5e1',
                          borderRadius: '8px',
                          overflow: 'hidden',
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => adjustWeight(-0.5)}
                          disabled={weightKg <= 0.5}
                          aria-label="Decrease weight"
                          style={{
                            width: '32px',
                            height: '32px',
                            border: 'none',
                            background: 'transparent',
                            color: weightKg <= 0.5 ? '#94a3b8' : '#0f2c59',
                            fontSize: '16px',
                            fontWeight: '800',
                            cursor: weightKg <= 0.5 ? 'not-allowed' : 'pointer',
                          }}
                        >
                          −
                        </button>
                        <span style={{ minWidth: '54px', textAlign: 'center', fontSize: '13px', fontWeight: '800', color: '#0f2c59' }}>
                          {weightKg} kg
                        </span>
                        <button
                          type="button"
                          onClick={() => adjustWeight(0.5)}
                          disabled={weightKg >= 10}
                          aria-label="Increase weight"
                          style={{
                            width: '32px',
                            height: '32px',
                            border: 'none',
                            background: 'transparent',
                            color: weightKg >= 10 ? '#94a3b8' : '#0f2c59',
                            fontSize: '16px',
                            fontWeight: '800',
                            cursor: weightKg >= 10 ? 'not-allowed' : 'pointer',
                          }}
                        >
                          +
                        </button>
                      </div>
                    </div>
                  </div>

                  {addedFeedback && (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        padding: '10px 14px',
                        borderRadius: '10px',
                        background: '#ecfdf5',
                        border: '1px solid #a7f3d0',
                        color: '#065f46',
                        fontSize: '13px',
                        fontWeight: '700',
                      }}
                    >
                      <Check size={16} color="#059669" />
                      <span>{addedFeedback}</span>
                    </div>
                  )}

                  <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={addToCart}
                      style={{
                        flex: '1 1 160px',
                        padding: '14px 20px',
                        background: '#ffffff',
                        color: '#1e56a0',
                        border: '1.5px solid #1e56a0',
                        borderRadius: '10px',
                        fontSize: '14px',
                        fontWeight: '800',
                        cursor: 'pointer',
                      }}
                    >
                      Add to Cart
                    </button>
                    <button
                      type="button"
                      onClick={handleOrderNow}
                      style={{
                        flex: '1 1 180px',
                        padding: '14px 24px',
                        background: '#1e56a0',
                        color: '#ffffff',
                        border: 'none',
                        borderRadius: '10px',
                        fontSize: '14px',
                        fontWeight: '800',
                        cursor: 'pointer',
                        boxShadow: '0 4px 12px rgba(30, 86, 160, 0.25)',
                      }}
                    >
                      Order Now · ₹{totalPrice.toLocaleString('en-IN')}
                    </button>
                  </div>
                </>
              ) : (
                <div
                  style={{
                    flex: 1,
                    display: 'flex',
                    alignItems: 'center',
                    gap: '12px',
                    padding: '12px 18px',
                    background: '#FEF2F2',
                    border: '1px solid #FECACA',
                    borderRadius: '10px',
                    flexWrap: 'wrap',
                  }}
                >
                  <span
                    style={{
                      background: '#DC2626',
                      color: '#FFFFFF',
                      fontSize: '11px',
                      fontWeight: '800',
                      padding: '4px 10px',
                      borderRadius: '6px',
                      textTransform: 'uppercase',
                      letterSpacing: '0.04em',
                    }}
                  >
                    Out of Stock
                  </span>
                  <span style={{ fontSize: '13px', color: '#991B1B', fontWeight: '600' }}>
                    Unavailable for online pre-booking. Available for walk-in selection at store counter.
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Login Required Popup Modal */}
      {loginPromptOpen && fish && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="order-login-modal-title"
          onClick={() => setLoginPromptOpen(false)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 44, 89, 0.55)',
            backdropFilter: 'blur(3px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px',
            zIndex: 1000,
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
            }}
          >
            <button
              type="button"
              onClick={() => setLoginPromptOpen(false)}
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
            <h2 id="order-login-modal-title" style={{ fontSize: '22px', fontWeight: '900', color: '#0f2c59', margin: '0 0 8px 0' }}>
              Login to Place Your Order
            </h2>
            <p style={{ fontSize: '13.5px', color: '#475569', lineHeight: '1.55', margin: '0 0 18px 0' }}>
              Sign in with your PondFish customer account to continue ordering{' '}
              <strong>{weightKg} kg</strong> of <strong>{fish.name}</strong> (<strong>₹{totalPrice.toLocaleString('en-IN')}</strong>).
            </p>

            <div
              style={{
                background: '#f8fafc',
                border: '1px solid #e2e8f0',
                borderRadius: '12px',
                padding: '12px 14px',
                marginBottom: '20px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                fontSize: '13px',
              }}
            >
              <span style={{ color: '#475569', fontWeight: '600' }}>
                {fish.name} ({weightKg} kg)
              </span>
              <span style={{ color: '#0f2c59', fontWeight: '900' }}>
                ₹{totalPrice.toLocaleString('en-IN')}
              </span>
            </div>

            <div style={{ display: 'flex', gap: '10px' }}>
              <button
                type="button"
                onClick={() => setLoginPromptOpen(false)}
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
                type="button"
                onClick={() => setLoginPromptOpen(false)}
                style={{
                  flex: 1.4,
                  padding: '12px 18px',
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
                Continue to Login
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
