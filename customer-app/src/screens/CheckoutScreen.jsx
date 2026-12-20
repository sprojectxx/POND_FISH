/**
 * PondFish Customer Checkout & Counter Pickup Reservation Screen (CP-06)
 * Traceability: PondFish Page-by-Page UI Specification & Core Engines Spec (Sections 13, 14)
 * Server-authoritative checkout preview, genuine subscription credit/quota application,
 * inventory validation, and Razorpay checkout aligned 1:1 with backend `finalPayableAmount`.
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  StatusBar,
  Platform,
} from 'react-native';
import { api } from '../services/api';
import { CART_FISH_MAX_KG } from '../utils/cart-limit';
import { invalidateCachedSnapshot, getLastSessionSummary } from '../services/device-cache';
import { Support } from '../theme/tokens';
import OptimizedFishImage from '../components/OptimizedFishImage';
import RazorpayCheckout from 'react-native-razorpay';
import {
  buildRazorpayCheckoutOptions,
  getRazorpayErrorMessage,
  isRazorpayCancelledError,
  isRazorpayTestKey,
  resolveCustomerPrefill,
} from '../utils/razorpay-helper';

export default function CheckoutScreen({ routeParams = {}, onNavigate, onGoBack, onCartUpdated }) {
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState(null);
  const [showBreakdown, setShowBreakdown] = useState(false);

  const isMountedRef = useRef(true);
  const requestSeqRef = useRef(0);
  const abortControllerRef = useRef(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, []);

  const fetchPreview = useCallback(async () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    abortControllerRef.current = controller;

    const currentSeq = ++requestSeqRef.current;
    setLoading(true);
    setError(null);

    try {
      const res = await api.getCheckoutPreview({ signal: controller?.signal });
      if (!isMountedRef.current || currentSeq !== requestSeqRef.current) return;
      setPreview(res?.data || null);
    } catch (err) {
      if (!isMountedRef.current || currentSeq !== requestSeqRef.current) return;
      if (err?.code === 'API_ABORTED') return;
      if (['EMPTY_CART', 'QUANTITY_EXCEEDS_LIMIT'].includes(err?.code)) {
        setError(err.code);
      } else {
        setError(err.message || 'Unable to prepare checkout at this time.');
      }
    } finally {
      if (isMountedRef.current && currentSeq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    fetchPreview();
  }, [fetchPreview]);

  async function handleConfirmBooking() {
    if (!preview || submitting) return;

    if (!preview.inventory?.isAvailable) {
      Alert.alert(
        'Stock Unavailable',
        'One or more items in your cart exceed currently available inventory. Please adjust quantities in your cart.'
      );
      return;
    }

    const finalPayableAmount = Number(preview.summary?.finalPayableAmount ?? 0);
    const paymentRequired = finalPayableAmount > 0;

    if (paymentRequired && !preview.paymentGateway?.configured) {
      Alert.alert(
        'Payment Gateway Unavailable',
        `An online payment of ₹${finalPayableAmount.toFixed(2)} is required, but online payment credentials are not configured on this server.`,
        [
          { text: 'Back to Cart', onPress: () => onNavigate && onNavigate('CART') },
          { text: 'OK', style: 'cancel' },
        ]
      );
      return;
    }

    setSubmitting(true);
    try {
      let paymentVerification = null;

      if (paymentRequired) {
        const orderRes = await api.createRazorpayOrder();
        if (!isMountedRef.current) return;

        if (!orderRes?.success || !orderRes.data?.orderId) {
          Alert.alert(
            'Payment Initialization Failed',
            orderRes?.error?.message || 'Could not initiate Razorpay order.'
          );
          setSubmitting(false);
          return;
        }

        const orderData = orderRes.data;
        const customerProfile = await resolveCustomerPrefill(api);
        if (!isMountedRef.current) return;

        const isTestMode = isRazorpayTestKey(orderData.keyId);
        const razorpayOptions = buildRazorpayCheckoutOptions({
          orderData,
          description: 'PondFish Store Pickup Reservation',
          name: 'PondFish',
          amountPaise: orderData.amount,
          currency: orderData.currency || 'INR',
          themeColor: '#1E56A0',
          customerProfile,
          notes: { flow: 'BOOKING_CHECKOUT' },
        });

        let razorpayResponse;
        try {
          razorpayResponse = await RazorpayCheckout.open(razorpayOptions);
        } catch (payErr) {
          if (!isMountedRef.current) return;
          if (isRazorpayCancelledError(payErr)) {
            Alert.alert('Payment Cancelled', 'Payment was cancelled. Your booking has not been confirmed.');
          } else {
            Alert.alert(
              'Payment Failed',
              getRazorpayErrorMessage(payErr, {
                isTestMode,
                fallback: 'Payment processing failed. Please try again.',
              })
            );
          }
          setSubmitting(false);
          return;
        }

        paymentVerification = {
          orderId: razorpayResponse.razorpay_order_id || orderData.orderId,
          paymentId: razorpayResponse.razorpay_payment_id,
          signature: razorpayResponse.razorpay_signature,
          razorpayOrderId: razorpayResponse.razorpay_order_id || orderData.orderId,
          razorpayPaymentId: razorpayResponse.razorpay_payment_id,
          razorpaySignature: razorpayResponse.razorpay_signature,
        };
      }

      const res = await api.createBooking(paymentVerification);
      if (!isMountedRef.current) return;

      if (typeof getLastSessionSummary === 'function' && typeof invalidateCachedSnapshot === 'function') {
        getLastSessionSummary()
          .then((s) => {
            if (s?.id) {
              return Promise.all([
                invalidateCachedSnapshot(s.id, 'bookings'),
                invalidateCachedSnapshot(s.id, 'subscription'),
                invalidateCachedSnapshot(s.id, 'fish_catalogue'),
              ]);
            }
            return null;
          })
          .catch(() => {});
      }

      if (onCartUpdated) {
        onCartUpdated({
          items: [],
          summary: { totalItems: 0, totalQuantity: 0, totalAmount: 0, isAllBookable: true },
        });
      }

      onNavigate && onNavigate('BOOKING_CONFIRMATION', { booking: res.data, returnTo: 'BOOKING_HISTORY' });
    } catch (err) {
      if (!isMountedRef.current) return;
      if (err.code === 'INSUFFICIENT_INVENTORY') {
        Alert.alert(
          'Inventory Changed',
          'Stock changed while you were checking out. The requested quantity is no longer available.',
          [{ text: 'Return to Cart', onPress: () => onNavigate && onNavigate('CART') }]
        );
      } else if (err.code === 'QUANTITY_EXCEEDS_LIMIT') {
        Alert.alert('Quantity Limit', err.message, [{ text: 'Return to Cart', onPress: () => onNavigate?.('CART') }]);
      } else if (err.code === 'PAYMENT_GATEWAY_NOT_CONFIGURED') {
        Alert.alert('Payment Unavailable', err.message);
      } else {
        Alert.alert('Booking Notice', err.message || 'Unable to finalize booking.');
      }
    } finally {
      if (isMountedRef.current) {
        setSubmitting(false);
      }
    }
  }

  const goBack = () => {
    if (onGoBack) {
      onGoBack('CART');
      return;
    }
    const target =
      routeParams?.returnTo && routeParams.returnTo !== 'CHECKOUT' ? routeParams.returnTo : 'CART';
    if (onNavigate) onNavigate(target);
  };

  if (loading) {
    return (
      <View style={[styles.container, styles.center]}>
        <StatusBar barStyle="dark-content" backgroundColor="#F8FAFE" />
        <ActivityIndicator size="large" color="#1E56A0" />
        <Text style={styles.loadingText}>Calculating authoritative checkout...</Text>
      </View>
    );
  }

  if (error === 'EMPTY_CART') {
    return (
      <View style={[styles.container, styles.center]}>
        <StatusBar barStyle="dark-content" backgroundColor="#F8FAFE" />
        <Text style={styles.emptyEmoji}>🛒</Text>
        <Text style={styles.emptyTitle}>Your cart is empty</Text>
        <Text style={styles.emptySub}>Add fresh fish from the catalogue to proceed to checkout.</Text>
        <TouchableOpacity style={styles.primaryBtn} onPress={() => onNavigate && onNavigate('HOME')}>
          <Text style={styles.primaryBtnText}>Browse Today’s Catch</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (error === 'QUANTITY_EXCEEDS_LIMIT') {
    return (
      <View style={[styles.container, styles.center]}>
        <Text style={styles.errorTitle}>Adjust your cart weight</Text>
        <Text style={styles.errorSub} accessibilityRole="alert">You can order up to {CART_FISH_MAX_KG} kg of each fish. Reduce or remove any item above the limit.</Text>
        <TouchableOpacity style={styles.primaryBtn} accessibilityRole="button" onPress={goBack}>
          <Text style={styles.primaryBtnText}>Back to Cart</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (error || !preview) {
    return (
      <View style={[styles.container, styles.center]}>
        <StatusBar barStyle="dark-content" backgroundColor="#F8FAFE" />
        <Text style={styles.errorTitle}>Checkout Error</Text>
        <Text style={styles.errorSub}>{error || 'Unable to load checkout summary.'}</Text>
        <TouchableOpacity style={styles.primaryBtn} onPress={fetchPreview}>
          <Text style={styles.primaryBtnText}>Retry Checkout</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const { items = [], summary = {}, subscription = {}, store = null } = preview;
  const finalPayableAmount = Number(summary.finalPayableAmount ?? 0);
  const paymentRequired = finalPayableAmount > 0;
  const totalPayableText = finalPayableAmount.toFixed(2);

  const coveredItems = items.filter((i) => Number(i.subscriptionCoveredKg ?? 0) > 0);
  const totalCoveredKg = Number(
    summary.subscriptionCoveredKg ??
      coveredItems.reduce((acc, i) => acc + Number(i.subscriptionCoveredKg ?? 0), 0)
  );
  const subCreditUsed = Number(summary.subscriptionCreditUsed ?? 0);
  const extraKg = Number(
    summary.extraQuantityKg ??
      items.reduce((acc, i) => acc + Number(i.extraQuantityKg ?? 0), 0)
  );
  const basePayable = Number(summary.basePayableAmount ?? 0);

  const quotaSavings = coveredItems.reduce(
    (acc, i) =>
      acc + Number(i.subscriptionCoveredKg ?? 0) * Number(i.effectivePrice ?? i.unitPrice ?? 0),
    0
  );
  // Quota unlocks covered weight which is paid via subscription wallet credit; avoid double-counting both.
  const totalSavings = subCreditUsed > 0 ? subCreditUsed : quotaSavings;

  const remainingWeeklyKg = Number(subscription.remainingWeeklyKg ?? 0);
  const weeklyLimitKg = Number(subscription.weeklyLimitKg ?? 0);
  const weeklyPercent =
    weeklyLimitKg > 0 ? Math.min(100, Math.max(0, (remainingWeeklyKg / weeklyLimitKg) * 100)) : 0;

  const gatewayFee = Number(summary.gatewayFee ?? 0);
  const feeGst = Number(summary.feeGst ?? 0);
  const totalFee = Number(summary.totalFee ?? gatewayFee + feeGst);

  const remainingCreditBalance = Number(
    subscription.remainingCreditBalance ?? subscription.creditBalance ?? 0
  );

  return (
    <View style={styles.container}>
      <StatusBar barStyle="dark-content" backgroundColor="#F8FAFE" />

      {/* Screen App Bar */}
      <View style={styles.appBar}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={goBack}
          accessibilityRole="button"
          accessibilityLabel="Go back"
        >
          <Text style={styles.backBtnText}>←</Text>
        </TouchableOpacity>
        <View style={styles.appBarCenter}>
          <Text style={styles.appBarTitle}>Checkout</Text>
        </View>
        <View style={styles.appBarRight}>
          <TouchableOpacity
            style={styles.helpBtn}
            accessibilityRole="button"
            accessibilityLabel="Customer support"
            onPress={() =>
              Alert.alert(
                'PondFish Care',
                `Support available via WhatsApp (${Support.whatsappDisplay}).`
              )
            }
          >
            <Text style={styles.helpBtnText}>?</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.avatarBtn}
            accessibilityRole="button"
            accessibilityLabel="View profile"
            onPress={() => onNavigate && onNavigate('PROFILE', { returnTo: 'CHECKOUT' })}
          >
            <Text style={styles.avatarBtnText}>👤</Text>
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {/* Factual Store Counter Pickup Banner */}
        <View style={styles.pickupCard}>
          <View style={styles.pickupDetails}>
            <View style={styles.pickupTitleRow}>
              <Text style={styles.pickupTitle}>
                {store?.name || 'Counter Pickup Reservation'}
              </Text>
              <View style={styles.pickupBadge}>
                <Text style={styles.pickupBadgeText}>STORE PICKUP</Text>
              </View>
            </View>
            <Text style={styles.pickupSubtitle}>
              {store?.address ||
                'Stock reserved for 48 hours • Dressed fresh at counter when your QR pass is scanned'}
            </Text>
          </View>
        </View>

        {/* Subscription Savings Banner */}
        {(totalSavings > 0 || subscription.active) && (
          <View style={styles.savingsBanner}>
            <Text style={styles.savingsCheckmark}>✓</Text>
            <Text style={styles.savingsText}>
              You saved ₹{totalSavings.toFixed(2)} with your{' '}
              {subscription.planTitle || 'Subscription'} on this reservation
            </Text>
          </View>
        )}

        <View style={styles.sectionTitleRow}>
          <Text style={styles.sectionTitle}>Reserved Items ({items.length})</Text>
          <Text style={styles.coldChainTag}>COLD-CHAIN COUNTER PACKING</Text>
        </View>

        {/* Items List */}
        {items.map((item, idx) => {
          const itemKg = Number(item.quantityKg ?? item.quantity ?? 0);
          const itemCoveredKg = Number(item.subscriptionCoveredKg ?? 0);
          const itemExtraKg = Number(item.extraQuantityKg ?? Math.max(0, itemKg - itemCoveredKg));
          const isCovered = Boolean(
            subscription.active && item.isSubscriptionEligible && itemCoveredKg > 0
          );
          const isFullyCovered = isCovered && itemExtraKg <= 0;
          const weightGrams = Math.round(itemKg * 1000);
          const lineSubtotal = Number(item.subtotal ?? 0);
          const itemPayable = Number(
            item.extraAmountPayable ?? (isFullyCovered ? 0 : lineSubtotal)
          );
          const rawLineTotal = Number(item.unitPrice ?? 0) * itemKg;

          return (
            <View key={item.fishId || idx} style={styles.cartItemCard}>
              <View style={styles.itemThumbBox}>
                <OptimizedFishImage
                  uri={item.imageUrl}
                  style={styles.itemThumbImg}
                  resizeMode="cover"
                />
                <View style={styles.weightTagPill}>
                  <Text style={styles.weightTagText}>{weightGrams}g</Text>
                </View>
              </View>

              <View style={styles.itemInfoCol}>
                <View style={styles.itemBadgeRow}>
                  {isCovered ? (
                    <View style={styles.coveredBadge}>
                      <Text style={styles.coveredBadgeText}>
                        {isFullyCovered ? 'Covered by Plan' : `${itemCoveredKg} kg Quota Covered`}
                      </Text>
                    </View>
                  ) : (
                    <View style={styles.extraBadge}>
                      <Text style={styles.extraBadgeText}>Standard Item</Text>
                    </View>
                  )}
                  <Text style={styles.itemNetWeightText}>{itemKg} kg</Text>
                </View>

                <Text style={styles.itemTitleText} numberOfLines={1}>
                  {item.name}
                </Text>
                <Text style={styles.itemSubDetailText} numberOfLines={1}>
                  Net Wt: {weightGrams}g • Dressed fresh at pickup
                </Text>

                <View style={styles.itemPriceActionRow}>
                  <View style={styles.priceRowLeft}>
                    {isCovered ? (
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Text style={isFullyCovered ? styles.itemFinalPriceZero : styles.itemFinalPrice}>
                          ₹{itemPayable.toFixed(2)}
                        </Text>
                        {lineSubtotal > itemPayable && (
                          <Text style={styles.itemStrikethroughPrice}>₹{lineSubtotal.toFixed(2)}</Text>
                        )}
                        <View style={styles.quotaDeductPill}>
                          <Text style={styles.quotaDeductPillText}>
                            {isFullyCovered ? 'Quota Used' : 'Partial Quota'}
                          </Text>
                        </View>
                      </View>
                    ) : (
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Text style={styles.itemFinalPrice}>₹{lineSubtotal.toFixed(2)}</Text>
                        {Boolean(item.hasDiscount && rawLineTotal > lineSubtotal) && (
                          <Text style={styles.itemStrikethroughPrice}>₹{rawLineTotal.toFixed(2)}</Text>
                        )}
                      </View>
                    )}
                  </View>

                  <TouchableOpacity
                    style={styles.editCartChip}
                    onPress={() => onNavigate && onNavigate('CART', { returnTo: 'CHECKOUT' })}
                    accessibilityRole="button"
                  >
                    <Text style={styles.editCartChipText}>Edit</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          );
        })}

        {/* Subscription Ledger Breakdown */}
        {subscription.active && (
          <View style={styles.ledgerBreakdownCard}>
            <View style={styles.ledgerBreakdownHeader}>
              <Text style={styles.ledgerCardTitle}>
                {subscription.planTitle || 'Subscription'} Quota & Credit
              </Text>
              <View style={styles.activeMemberBadge}>
                <Text style={styles.activeMemberBadgeText}>ACTIVE</Text>
              </View>
            </View>

            <View style={styles.ledgerQuotaRow}>
              <Text style={styles.ledgerQuotaLabel}>Weekly Quota Remaining</Text>
              <Text style={styles.ledgerQuotaVal}>
                {remainingWeeklyKg.toFixed(2)} kg / {weeklyLimitKg.toFixed(2)} kg
              </Text>
            </View>
            <View style={styles.ledgerBarTrack}>
              <View style={[styles.ledgerBarFill, { width: `${weeklyPercent}%` }]} />
            </View>

            {coveredItems.length > 0 ? (
              coveredItems.map((cItem, cIdx) => {
                const covKg = Number(cItem.subscriptionCoveredKg ?? 0);
                const eff = Number(cItem.effectivePrice ?? cItem.unitPrice ?? 0);
                return (
                  <View key={`cov-${cItem.fishId || cIdx}`} style={styles.ledgerLineRow}>
                    <Text style={styles.ledgerLineLabel}>
                      {cItem.name}: {covKg} kg covered by quota
                    </Text>
                    <Text style={styles.ledgerLineSavings}>
                      ₹{(covKg * eff).toFixed(2)} covered
                    </Text>
                  </View>
                );
              })
            ) : totalCoveredKg > 0 ? (
              <View style={styles.ledgerLineRow}>
                <Text style={styles.ledgerLineLabel}>
                  Quota covered: {totalCoveredKg} kg
                </Text>
                <Text style={styles.ledgerLineSavings}>-₹{quotaSavings.toFixed(2)}</Text>
              </View>
            ) : (
              <View style={styles.ledgerLineRow}>
                <Text style={styles.ledgerLineLabel}>Active plan verified on account</Text>
                <Text style={styles.ledgerLineSavings}>Ready</Text>
              </View>
            )}

            {extraKg > 0 && (
              <View style={styles.ledgerLineRow}>
                <Text style={styles.ledgerLineLabel}>Excess weight ({extraKg} kg)</Text>
                <Text style={styles.ledgerLineVal}>₹{basePayable.toFixed(2)}</Text>
              </View>
            )}

            {subCreditUsed > 0 && (
              <View style={styles.ledgerLineRow}>
                <Text style={styles.ledgerLineLabel}>Subscription wallet credit applied</Text>
                <Text style={styles.ledgerLineDeduct}>-₹{subCreditUsed.toFixed(2)}</Text>
              </View>
            )}

            <View style={styles.netBalanceBox}>
              <Text style={styles.netBalanceLabel}>Remaining Wallet Credit:</Text>
              <Text style={styles.netBalanceVal}>₹{remainingCreditBalance.toFixed(2)}</Text>
            </View>
          </View>
        )}

        {/* Authoritative Bill Summary */}
        <View style={styles.billSummaryCard}>
          <Text style={styles.billSummaryTitle}>Bill Summary</Text>

          <View style={styles.billRow}>
            <Text style={styles.billRowLabel}>Items Total</Text>
            <Text style={styles.billRowVal}>₹{Number(summary.subtotal ?? 0).toFixed(2)}</Text>
          </View>

          {subscription.active && (subCreditUsed > 0 || quotaSavings > 0) && (
            <View style={styles.billRow}>
              <Text style={styles.billRowLabel}>
                {subCreditUsed > 0
                  ? `Subscription Wallet Credit${totalCoveredKg > 0 ? ` (${totalCoveredKg} kg quota)` : ''}`
                  : 'Subscription Quota Benefit'}
              </Text>
              <Text style={[styles.billRowVal, { color: '#0284C7' }]}>
                -₹{(subCreditUsed > 0 ? subCreditUsed : quotaSavings).toFixed(2)}
              </Text>
            </View>
          )}

          <View style={styles.billRow}>
            <Text style={styles.billRowLabel}>Counter Dressing & Cold-Chain Packing</Text>
            <Text style={styles.feeFree}>FREE</Text>
          </View>

          {paymentRequired && (
            <View style={styles.billRow}>
              <Text style={styles.billRowLabel}>
                Gateway & Taxes ({summary.gatewayFeeRatePercent ?? 2}% + GST)
              </Text>
              <Text style={styles.billRowVal}>₹{totalFee.toFixed(2)}</Text>
            </View>
          )}

          {showBreakdown && (
            <View style={styles.expandedBreakdownBox}>
              <View style={styles.billRow}>
                <Text style={styles.billRowLabel}>Base Payable After Quota/Credit</Text>
                <Text style={styles.billRowVal}>₹{basePayable.toFixed(2)}</Text>
              </View>
              <View style={styles.billRow}>
                <Text style={styles.billRowLabel}>Payment Gateway Fee</Text>
                <Text style={styles.billRowVal}>₹{gatewayFee.toFixed(2)}</Text>
              </View>
              <View style={styles.billRow}>
                <Text style={styles.billRowLabel}>GST on Gateway Fee</Text>
                <Text style={styles.billRowVal}>₹{feeGst.toFixed(2)}</Text>
              </View>
            </View>
          )}

          <View style={styles.totalPayableBox}>
            <View>
              <Text style={styles.totalPayableTitle}>Total Amount Payable</Text>
              <Text style={styles.totalPayableSubtitle}>
                {preview.isDemo ? 'Demo booking. No payment collected.' : paymentRequired ? 'Razorpay checkout total' : 'Covered by active subscription'}
              </Text>
            </View>
            <Text style={styles.totalPayableAmount}>₹{totalPayableText}</Text>
          </View>
        </View>

        <View style={styles.securityBadgeRow}>
          <Text style={styles.securityText}>
            {paymentRequired
              ? 'Secured by Razorpay Checkout • Verified Server Total'
              : preview.isDemo ? 'No charge or stock reservation' : 'Instant Counter Reservation • Zero Online Charge'}
          </Text>
        </View>
      </ScrollView>

      {/* Sticky Bottom Bar */}
      <View style={styles.stickyBottomBar}>
        <View style={styles.stickyPriceCol}>
          <Text style={styles.toPayLabel}>
            {preview.isDemo ? 'DEMO CHECKOUT' : paymentRequired ? 'TO PAY VIA RAZORPAY' : 'TOTAL PAYABLE'}
          </Text>
          <Text style={styles.stickyPriceValue}>₹{totalPayableText}</Text>
          <TouchableOpacity
            onPress={() => setShowBreakdown((prev) => !prev)}
            accessibilityRole="button"
          >
            <Text style={styles.breakdownLink}>
              {showBreakdown ? 'Hide Breakdown ⌄' : 'Detailed Breakdown ⌃'}
            </Text>
          </TouchableOpacity>
        </View>

        <TouchableOpacity
          style={[styles.payReserveBtn, submitting && styles.payReserveBtnDisabled]}
          onPress={handleConfirmBooking}
          disabled={submitting}
          accessibilityRole="button"
          activeOpacity={0.85}
        >
          {submitting ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Text style={styles.payReserveBtnText}>
              {preview.isDemo ? 'Confirm Demo Booking →' : paymentRequired ? 'Pay & Reserve Catch →' : 'Confirm Reservation →'}
            </Text>
          )}
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAFE',
  },
  center: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  loadingText: {
    marginTop: 12,
    color: '#64748B',
    fontSize: 14,
  },
  emptyEmoji: {
    fontSize: 48,
    marginBottom: 16,
  },
  emptyTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: '#0A1C33',
    marginBottom: 8,
  },
  emptySub: {
    fontSize: 14,
    color: '#64748B',
    textAlign: 'center',
    marginBottom: 20,
  },
  primaryBtn: {
    backgroundColor: '#0A1C33',
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 8,
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  errorTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#0A1C33',
    marginBottom: 8,
  },
  errorSub: {
    fontSize: 14,
    color: '#64748B',
    textAlign: 'center',
    marginBottom: 20,
  },
  appBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? 12 : 8,
    paddingBottom: 12,
    backgroundColor: '#F8FAFE',
  },
  backBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backBtnText: {
    fontSize: 22,
    fontWeight: '700',
    color: '#0A1C33',
  },
  appBarCenter: {
    flex: 1,
    paddingLeft: 8,
  },
  appBarTitle: {
    fontSize: 18,
    fontWeight: '900',
    color: '#0A1C33',
  },
  appBarRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  helpBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#EDF5FD',
    alignItems: 'center',
    justifyContent: 'center',
  },
  helpBtnText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0A1C33',
  },
  avatarBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#0A1C33',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarBtnText: {
    fontSize: 14,
    color: '#FFFFFF',
  },
  content: {
    paddingHorizontal: 16,
    paddingBottom: 110,
  },
  pickupCard: {
    backgroundColor: '#0A1C33',
    borderRadius: 16,
    padding: 14,
    marginBottom: 12,
  },
  pickupDetails: {},
  pickupTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  pickupTitle: {
    fontSize: 14.5,
    fontWeight: '800',
    color: '#FFFFFF',
    flex: 1,
  },
  pickupBadge: {
    backgroundColor: '#1E56A0',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  pickupBadgeText: {
    fontSize: 9,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  pickupSubtitle: {
    fontSize: 11.5,
    color: '#CBD5E1',
    marginTop: 4,
    lineHeight: 16,
  },
  savingsBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EBF3FC',
    borderWidth: 1,
    borderColor: '#C6DEF9',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginBottom: 14,
    gap: 8,
  },
  savingsCheckmark: {
    fontSize: 13,
    color: '#0284C7',
    fontWeight: '900',
  },
  savingsText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0A1C33',
    flex: 1,
  },
  sectionTitleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0A1C33',
  },
  coldChainTag: {
    fontSize: 9.5,
    fontWeight: '800',
    color: '#0284C7',
    letterSpacing: 0.4,
  },
  cartItemCard: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
    marginBottom: 12,
    elevation: 1,
  },
  itemThumbBox: {
    width: 68,
    height: 68,
    borderRadius: 10,
    backgroundColor: '#EDF5FD',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
    position: 'relative',
  },
  itemThumbImg: {
    width: '100%',
    height: '100%',
  },
  weightTagPill: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: '#0A1C33',
    paddingVertical: 2,
    alignItems: 'center',
  },
  weightTagText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '800',
  },
  itemInfoCol: {
    flex: 1,
  },
  itemBadgeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  coveredBadge: {
    backgroundColor: '#EDF5FD',
    borderWidth: 1,
    borderColor: '#C6DEF9',
    borderRadius: 8,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  coveredBadgeText: {
    fontSize: 9.5,
    fontWeight: '800',
    color: '#0284C7',
  },
  extraBadge: {
    backgroundColor: '#F1F5F9',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  extraBadgeText: {
    fontSize: 9.5,
    fontWeight: '700',
    color: '#475569',
  },
  itemNetWeightText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
  },
  itemTitleText: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#0A1C33',
  },
  itemSubDetailText: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 1,
  },
  itemPriceActionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 8,
  },
  priceRowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  itemFinalPriceZero: {
    fontSize: 15,
    fontWeight: '900',
    color: '#047857',
  },
  itemFinalPrice: {
    fontSize: 14,
    fontWeight: '900',
    color: '#0A1C33',
  },
  itemStrikethroughPrice: {
    fontSize: 11.5,
    color: '#94A3B8',
    textDecorationLine: 'line-through',
  },
  quotaDeductPill: {
    backgroundColor: '#EDF5FD',
    borderRadius: 6,
    paddingHorizontal: 5,
    paddingVertical: 2,
  },
  quotaDeductPillText: {
    fontSize: 9,
    fontWeight: '700',
    color: '#0284C7',
  },
  editCartChip: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  editCartChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#1E56A0',
  },
  ledgerBreakdownCard: {
    backgroundColor: '#EDF5FD',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#C6DEF9',
    padding: 14,
    marginBottom: 16,
  },
  ledgerBreakdownHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  ledgerCardTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#0A1C33',
  },
  activeMemberBadge: {
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: '#C6DEF9',
  },
  activeMemberBadgeText: {
    fontSize: 9,
    fontWeight: '900',
    color: '#0284C7',
  },
  ledgerQuotaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  ledgerQuotaLabel: {
    fontSize: 11.5,
    color: '#475569',
    fontWeight: '600',
  },
  ledgerQuotaVal: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#0A1C33',
  },
  ledgerBarTrack: {
    height: 6,
    backgroundColor: '#C6DEF9',
    borderRadius: 3,
    overflow: 'hidden',
    marginBottom: 10,
  },
  ledgerBarFill: {
    height: '100%',
    backgroundColor: '#0284C7',
    borderRadius: 3,
  },
  ledgerLineRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  ledgerLineLabel: {
    fontSize: 11.5,
    color: '#475569',
    flex: 1,
    paddingRight: 8,
  },
  ledgerLineSavings: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#0284C7',
  },
  ledgerLineVal: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#0A1C33',
  },
  ledgerLineDeduct: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#0284C7',
  },
  netBalanceBox: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#C6DEF9',
    marginTop: 4,
  },
  netBalanceLabel: {
    fontSize: 11.5,
    fontWeight: '800',
    color: '#0A1C33',
  },
  netBalanceVal: {
    fontSize: 14,
    fontWeight: '900',
    color: '#0A1C33',
  },
  billSummaryCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 16,
    marginBottom: 16,
  },
  billSummaryTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0A1C33',
    marginBottom: 12,
  },
  billRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  billRowLabel: {
    fontSize: 12,
    color: '#475569',
  },
  billRowVal: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0A1C33',
  },
  expandedBreakdownBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 10,
    marginTop: 4,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  feeFree: {
    fontSize: 11.5,
    fontWeight: '800',
    color: '#047857',
  },
  totalPayableBox: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    marginTop: 6,
  },
  totalPayableTitle: {
    fontSize: 14,
    fontWeight: '900',
    color: '#0A1C33',
  },
  totalPayableSubtitle: {
    fontSize: 10,
    color: '#64748B',
    marginTop: 2,
  },
  totalPayableAmount: {
    fontSize: 22,
    fontWeight: '900',
    color: '#0A1C33',
  },
  securityBadgeRow: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
  },
  securityText: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '600',
  },
  stickyBottomBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: Platform.OS === 'ios' ? 24 : 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    elevation: 8,
  },
  stickyPriceCol: {
    justifyContent: 'center',
  },
  toPayLabel: {
    fontSize: 9,
    fontWeight: '800',
    color: '#64748B',
    letterSpacing: 0.5,
  },
  stickyPriceValue: {
    fontSize: 20,
    fontWeight: '900',
    color: '#0A1C33',
  },
  breakdownLink: {
    fontSize: 11,
    fontWeight: '700',
    color: '#0284C7',
  },
  payReserveBtn: {
    backgroundColor: '#0A1C33',
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 170,
  },
  payReserveBtnDisabled: {
    opacity: 0.6,
  },
  payReserveBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
});
