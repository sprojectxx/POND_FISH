/**
 * Screen: CP-07 — Digital Pickup Pass / QR Ticket Screen
 * Traceability: PondFish Customer Mobile App UI Specification & pondfish.in Coastal Standards
 *
 * Features:
 * - Fetches full booking details via api.getBookingDetails(bookingId) when items are missing
 * - Renders the signed pickup QR from booking.qr_code_data
 * - Maps exact backend schema (`quantity_kg`, `subtotal`, `fish_image_url`, `total_amount` with `?? 0`)
 * - Stabilizes countdown interval on primitive `expiresAtMs` without recreating timers per render
 * - Zero hardcoded fake fish items, fake ₹750 fallback, or fake Indiranagar store text
 */

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  StatusBar,
  Platform,
  PixelRatio,
  ActivityIndicator,
} from 'react-native';
import { api } from '../services/api';
import { invalidateCachedSnapshot, getLastSessionSummary } from '../services/device-cache';
import OptimizedFishImage from '../components/OptimizedFishImage';
import ErrorStateView from '../components/ErrorStateView';
import { generateQrMatrix } from '../utils/qr-matrix';

function QrTicketGraphic({ value, size = 180 }) {
  const qr = useMemo(() => {
    if (typeof value !== 'string' || !value.startsWith('PFQR.')) return null;
    try {
      return generateQrMatrix(value);
    } catch {
      return null;
    }
  }, [value]);

  if (!qr) {
    return (
      <View style={[styles.qrFallbackBox, { width: size, height: size }]}>
        <Text style={styles.qrFallbackCode}>QR unavailable. Show your booking reference at the counter.</Text>
      </View>
    );
  }

  const pixelRatio = PixelRatio.get();
  // Keep four white modules on each side and align every module to physical pixels.
  const moduleSize = Math.floor(size * pixelRatio / (qr.size + 8)) / pixelRatio;
  const exactGridSize = moduleSize * qr.size;

  return (
    <View
      style={[styles.qrMatrixOuter, { width: size, height: size }]}
      testID="qr-code-matrix"
      accessible
      accessibilityRole="image"
      accessibilityLabel="Signed booking pickup QR"
    >
      <View style={{ width: exactGridSize, height: exactGridSize }}>
        {qr.modules.map((row, rIdx) => (
          <View key={rIdx} style={{ flexDirection: 'row', height: moduleSize }}>
            {row.map((dark, cIdx) => (
              <View
                key={cIdx}
                style={{
                  width: moduleSize,
                  height: moduleSize,
                  backgroundColor: dark ? '#000000' : '#FFFFFF',
                }}
              />
            ))}
          </View>
        ))}
      </View>
    </View>
  );
}

export default function BookingConfirmationScreen({ routeParams = {}, onNavigate, onGoBack }) {
  const initialBooking = routeParams.booking || null;
  const bookingId = routeParams.bookingId || initialBooking?.id || null;

  const [booking, setBooking] = useState(initialBooking);
  const [loading, setLoading] = useState(
    Boolean(bookingId && (!initialBooking || !Array.isArray(initialBooking.items)))
  );
  const [error, setError] = useState(null);
  const [cancelling, setCancelling] = useState(false);
  const [timeLeft, setTimeLeft] = useState('');

  const isMountedRef = useRef(true);
  const requestSeqRef = useRef(0);
  const abortControllerRef = useRef(null);
  const hasSeedBookingRef = useRef(Boolean(initialBooking));
  hasSeedBookingRef.current = Boolean(booking || initialBooking);
  const expirySyncedRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, []);

  const fetchDetails = useCallback(async () => {
    if (!bookingId) {
      setLoading(false);
      return;
    }

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    abortControllerRef.current = controller;

    const currentSeq = ++requestSeqRef.current;
    if (!hasSeedBookingRef.current) {
      setLoading(true);
    }
    setError(null);

    try {
      const res = await api.getBookingDetails(bookingId, { signal: controller?.signal });
      if (!isMountedRef.current || currentSeq !== requestSeqRef.current) return;

      if (res?.data) {
        setBooking(res.data);
      } else if (!hasSeedBookingRef.current) {
        setError('Booking details could not be found.');
      }
    } catch (err) {
      if (!isMountedRef.current || currentSeq !== requestSeqRef.current) return;
      if (err?.code === 'API_ABORTED') return;
      if (!hasSeedBookingRef.current) {
        setError(err.message || 'Unable to load booking ticket.');
      }
    } finally {
      if (isMountedRef.current && currentSeq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [bookingId]);

  useEffect(() => {
    setBooking(routeParams.booking || null);
    fetchDetails();
  }, [bookingId, routeParams.booking, fetchDetails]);

  const status = booking?.status || '';
  const isCancelled = status === 'CANCELLED';
  const isCompleted = status === 'COMPLETED';
  const expiresAtMs = booking?.expires_at ? new Date(booking.expires_at).getTime() : NaN;
  const hasValidExpiry = Number.isFinite(expiresAtMs);
  const isExpired =
    status === 'EXPIRED' || (hasValidExpiry && expiresAtMs < Date.now() && !isCompleted && !isCancelled);

  // Stabilized countdown timer keyed by primitive expiresAtMs
  useEffect(() => {
    if (!hasValidExpiry || isCompleted || isCancelled || status === 'EXPIRED') {
      setTimeLeft('');
      return undefined;
    }

    function updateCountdown() {
      const diffMs = expiresAtMs - Date.now();
      if (diffMs <= 0) {
        setTimeLeft('Expired');
        if (!expirySyncedRef.current && booking?.id && status === 'RESERVED' && typeof api.processBookingExpiry === 'function') {
          expirySyncedRef.current = true;
          api.processBookingExpiry(booking.id)
            .then(() => fetchDetails())
            .catch(() => {});
        }
        return;
      }
      const totalMins = Math.floor(diffMs / 60000);
      const hours = Math.floor(totalMins / 60);
      const minutes = totalMins % 60;
      setTimeLeft(`${hours}h ${minutes}m left`);
    }

    updateCountdown();
    const interval = setInterval(updateCountdown, 15000);
    return () => clearInterval(interval);
  }, [expiresAtMs, hasValidExpiry, isCompleted, isCancelled, status, booking?.id, fetchDetails]);

  async function handleCancelBooking() {
    if (!booking?.id || cancelling) return;

    Alert.alert(
      'Cancel Reservation',
      'Are you sure you want to cancel this booking? Reserved catch will be returned to store stock, and subscription benefits will be restored.',
      [
        { text: 'Keep Booking', style: 'cancel' },
        {
          text: 'Yes, Cancel',
          style: 'destructive',
          onPress: async () => {
            if (!isMountedRef.current) return;
            setCancelling(true);
            try {
              const res = await api.cancelBooking(booking.id);
              if (!isMountedRef.current) return;
              setBooking((prev) => ({
                ...(prev || {}),
                ...(res?.data || {}),
                status: 'CANCELLED',
              }));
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
              Alert.alert('Reservation Cancelled', 'Your booking reservation has been cancelled.');
            } catch (err) {
              if (!isMountedRef.current) return;
              Alert.alert('Cancellation Error', err.message || 'Unable to cancel booking.');
            } finally {
              if (isMountedRef.current) {
                setCancelling(false);
              }
            }
          },
        },
      ]
    );
  }

  const goBack = () => {
    if (onGoBack) {
      onGoBack('BOOKING_HISTORY');
      return;
    }
    const target =
      routeParams?.returnTo && routeParams.returnTo !== 'BOOKING_CONFIRMATION'
        ? routeParams.returnTo
        : 'BOOKING_HISTORY';
    if (onNavigate) onNavigate(target);
  };

  if (loading && !booking) {
    return (
      <View style={[styles.container, styles.emptyContainer]}>
        <StatusBar barStyle="dark-content" backgroundColor="#FFFFFF" />
        <ActivityIndicator size="large" color="#1E56A0" />
        <Text style={[styles.emptySub, { marginTop: 12 }]}>Loading digital pickup pass...</Text>
      </View>
    );
  }

  if (error && !booking) {
    return (
      <View style={styles.container}>
        <StatusBar barStyle="dark-content" backgroundColor="#FFFFFF" />
        <View style={styles.header}>
          <TouchableOpacity
            style={styles.backBtn}
            onPress={goBack}
            accessibilityRole="button"
            accessibilityLabel="Go back"
          >
            <Text style={styles.backBtnText}>←</Text>
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Digital Store Pickup Pass</Text>
        </View>
        <ErrorStateView
          title="Unable to load booking pass"
          message={error}
          onRetry={fetchDetails}
        />
      </View>
    );
  }

  const hasValidBooking = Boolean(booking && (booking.id || booking.booking_code));
  if (!hasValidBooking) {
    return (
      <View style={[styles.container, styles.emptyContainer]}>
        <StatusBar barStyle="dark-content" backgroundColor="#FFFFFF" />
        <Text style={styles.emptyTitle}>No Booking Selected</Text>
        <Text style={styles.emptySub}>
          Please select an active booking from your booking history to view your pickup QR ticket.
        </Text>
        <TouchableOpacity
          style={styles.backCtaBtn}
          onPress={() => onNavigate && onNavigate('BOOKING_HISTORY')}
        >
          <Text style={styles.backCtaBtnText}>View Bookings →</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const items = Array.isArray(booking.items) ? booking.items : [];
  const bookingCode = booking.booking_code || booking.id;
  const qrPayload = booking.qr_code_data;
  const totalAmount = Number(booking.total_amount ?? 0);
  const storeLabel =
    booking.store_name ||
    (booking.store_id ? `Store Counter (${booking.store_id})` : 'PondFish Retail Counter');

  const pickupWindowText = booking.pickup_slot
    ? booking.pickup_slot
    : hasValidExpiry
    ? `Valid until ${new Date(expiresAtMs).toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
      })}, ${new Date(expiresAtMs).toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
      })}`
    : 'Counter Pickup Reservation';

  const displayStatus = isCancelled
    ? 'CANCELLED'
    : isCompleted
    ? 'COMPLETED'
    : isExpired
    ? 'EXPIRED'
    : 'READY FOR PICKUP';

  return (
    <View style={styles.container}>
      <StatusBar barStyle="dark-content" backgroundColor="#FFFFFF" />

      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={goBack}
          accessibilityRole="button"
          accessibilityLabel="Go back"
          activeOpacity={0.7}
        >
          <Text style={styles.backBtnText}>←</Text>
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>Digital Store Pickup Pass</Text>
          <Text style={styles.headerSub}>Present QR at PondFish Counter</Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.ticketCard}>
          <View style={styles.ticketTopBar}>
            <View style={{ flex: 1, paddingRight: 8 }}>
              <Text style={styles.brandTitle}>PONDFISH HARVEST PASS</Text>
              <Text style={styles.bookingNumber}>{bookingCode}</Text>
            </View>
            <View
              style={[
                styles.statusPill,
                isCancelled
                  ? styles.statusCancelled
                  : isCompleted
                  ? styles.statusCompleted
                  : isExpired
                  ? styles.statusExpired
                  : styles.statusActive,
              ]}
            >
              <Text
                style={[
                  styles.statusPillText,
                  isCancelled
                    ? styles.textCancelled
                    : isCompleted
                    ? styles.textCompleted
                    : isExpired
                    ? styles.textExpired
                    : styles.textActive,
                ]}
              >
                {displayStatus}
              </Text>
            </View>
          </View>

          <View style={styles.tearLineContainer}>
            <View style={styles.tearCircleLeft} />
            <View style={styles.dashedLine} />
            <View style={styles.tearCircleRight} />
          </View>

          {/* Real Scannable QR Code Matrix */}
          <View style={styles.qrCanvas}>
            <View style={styles.qrBox}>
              <QrTicketGraphic value={qrPayload} size={208} />
              {(isCompleted || isCancelled || isExpired) && (
                <View style={styles.redeemedOverlay}>
                  <Text style={styles.redeemedText}>
                    {isCompleted ? 'COLLECTED' : isCancelled ? 'CANCELLED' : 'EXPIRED'}
                  </Text>
                </View>
              )}
            </View>
            <Text style={styles.qrHelperText}>
              Scan QR pass at counter to verify reservation & collect fresh cuts
            </Text>
          </View>

          <View style={styles.pickupInfoBox}>
            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>STORE LOCATION</Text>
              <Text style={styles.infoVal}>{storeLabel}</Text>
              {Boolean(booking.store_address) && (
                <Text style={styles.infoSub}>{booking.store_address}</Text>
              )}
            </View>

            <View style={styles.infoRowDivider} />

            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>PICKUP VALIDITY</Text>
              <Text style={styles.infoVal}>{pickupWindowText}</Text>
              {Boolean(timeLeft) && !isCompleted && !isCancelled && !isExpired && (
                <Text style={styles.countdownText}>Window closes in {timeLeft}</Text>
              )}
            </View>
          </View>

          {/* Reserved Catch Items */}
          <View style={styles.itemsSection}>
            <Text style={styles.itemsSectionHeader}>RESERVED CATCH ITEMS</Text>
            {loading && items.length === 0 ? (
              <ActivityIndicator size="small" color="#1E56A0" style={{ marginVertical: 10 }} />
            ) : items.length === 0 ? (
              <Text style={styles.itemMeta}>
                {Number(booking.item_count ?? 0)} varieties •{' '}
                {Number(booking.total_quantity_kg ?? 0)} kg total reserved
              </Text>
            ) : (
              items.map((item, idx) => {
                const qtyKg = Number(item.quantity_kg ?? item.weight_kg ?? 0);
                const lineAmount = Number(
                  item.subtotal ?? item.price ?? Number(item.unit_price ?? 0) * qtyKg
                );
                const thumbUri = item.fish_image_url || item.image_url || item.imageUrl;

                return (
                  <View key={item.id || item.fish_id || idx} style={styles.itemRow}>
                    <View style={styles.confirmFishThumb}>
                      <OptimizedFishImage
                        uri={thumbUri}
                        style={styles.confirmFishImg}
                        resizeMode="contain"
                      />
                    </View>
                    <View style={{ flex: 1, marginLeft: 12 }}>
                      <Text style={styles.itemName}>{item.fish_name}</Text>
                      <Text style={styles.itemMeta}>
                        {qtyKg} kg{item.cutting_style ? ` • ${item.cutting_style}` : ' • Store-dressed pickup'}
                      </Text>
                    </View>
                    <Text style={styles.itemPrice}>₹{lineAmount.toFixed(2)}</Text>
                  </View>
                );
              })
            )}
          </View>

          <View style={styles.totalRow}>
            <Text style={styles.totalLabel}>Total Reservation Amount</Text>
            <Text style={styles.totalVal}>₹{totalAmount.toFixed(2)}</Text>
          </View>
        </View>

        <View style={styles.instructionsCard}>
          <Text style={styles.instructionsTitle}>Counter Pickup Instructions</Text>
          <Text style={styles.instructionStep}>
            1. Visit the PondFish store counter before your reservation window expires.
          </Text>
          <Text style={styles.instructionStep}>
            2. Present this Digital QR Pass to the counter clerk for instant verification.
          </Text>
          <Text style={styles.instructionStep}>
            3. Your catch is dressed, cleaned, and packed fresh in cold-chain storage at pickup.
          </Text>
        </View>

        {!isCompleted && !isCancelled && !isExpired && (
          <TouchableOpacity
            style={styles.cancelBtn}
            onPress={handleCancelBooking}
            disabled={cancelling}
            accessibilityRole="button"
          >
            <Text style={styles.cancelBtnText}>
              {cancelling ? 'Cancelling Reservation...' : 'Cancel Reservation'}
            </Text>
          </TouchableOpacity>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? 12 : 8,
    paddingBottom: 14,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  backBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  backBtnText: {
    color: '#0F2C59',
    fontSize: 18,
    fontWeight: '700',
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F2C59',
  },
  headerSub: {
    fontSize: 12,
    color: '#425B73',
    marginTop: 2,
    fontWeight: '500',
  },
  content: {
    padding: 16,
    paddingBottom: 40,
  },
  ticketCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    overflow: 'hidden',
    elevation: 3,
    marginBottom: 16,
  },
  ticketTopBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 18,
    backgroundColor: '#FFFFFF',
  },
  brandTitle: {
    fontSize: 10,
    fontWeight: '800',
    color: '#1E56A0',
    letterSpacing: 0.8,
  },
  bookingNumber: {
    fontSize: 18,
    fontWeight: '900',
    color: '#0F2C59',
    marginTop: 2,
  },
  statusPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
  },
  statusActive: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
  },
  textActive: {
    color: '#047857',
    fontSize: 10,
    fontWeight: '800',
  },
  statusCompleted: {
    backgroundColor: '#F1F5F9',
    borderColor: '#E2E8F0',
  },
  textCompleted: {
    color: '#475569',
    fontSize: 10,
    fontWeight: '800',
  },
  statusCancelled: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FCA5A5',
  },
  textCancelled: {
    color: '#DC2626',
    fontSize: 10,
    fontWeight: '800',
  },
  statusExpired: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
  },
  textExpired: {
    color: '#B45309',
    fontSize: 10,
    fontWeight: '800',
  },
  statusPillText: {
    fontSize: 10,
    fontWeight: '800',
  },
  tearLineContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 20,
    overflow: 'hidden',
  },
  tearCircleLeft: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    marginLeft: -10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  dashedLine: {
    flex: 1,
    height: 1,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderStyle: 'dashed',
    marginHorizontal: 4,
  },
  tearCircleRight: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    marginRight: -10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  qrCanvas: {
    alignItems: 'center',
    paddingVertical: 18,
    paddingHorizontal: 20,
    backgroundColor: '#FFFFFF',
  },
  qrBox: {
    padding: 6,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    marginBottom: 12,
  },
  qrMatrixOuter: {
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  qrFallbackBox: {
    backgroundColor: '#F8FAFC',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 12,
  },
  qrFallbackCode: {
    fontFamily: Platform.OS === 'android' ? 'monospace' : 'Courier',
    fontSize: 12,
    color: '#0F2C59',
    fontWeight: '700',
    textAlign: 'center',
  },
  redeemedOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(15, 44, 89, 0.85)',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  redeemedText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '900',
    letterSpacing: 2,
  },
  qrHelperText: {
    fontSize: 11.5,
    color: '#64748B',
    textAlign: 'center',
    maxWidth: 250,
    fontWeight: '500',
  },
  pickupInfoBox: {
    backgroundColor: '#F8FAFC',
    marginHorizontal: 16,
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 16,
  },
  infoRow: {},
  infoRowDivider: {
    height: 1,
    backgroundColor: '#E2E8F0',
    marginVertical: 10,
  },
  infoLabel: {
    fontSize: 9.5,
    fontWeight: '800',
    color: '#64748B',
    letterSpacing: 0.6,
  },
  infoVal: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#0F2C59',
    marginTop: 2,
  },
  infoSub: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
    fontWeight: '500',
  },
  countdownText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#B45309',
    marginTop: 4,
  },
  itemsSection: {
    paddingHorizontal: 16,
    marginBottom: 12,
  },
  itemsSectionHeader: {
    fontSize: 10,
    fontWeight: '800',
    color: '#64748B',
    letterSpacing: 0.6,
    marginBottom: 8,
  },
  confirmFishThumb: {
    width: 52,
    height: 52,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmFishImg: {
    width: '100%',
    height: '100%',
  },
  itemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  itemName: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F2C59',
  },
  itemMeta: {
    fontSize: 11.5,
    color: '#64748B',
    marginTop: 1,
  },
  itemPrice: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F2C59',
  },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: '#EFF6FF',
    borderTopWidth: 1,
    borderTopColor: '#DBEAFE',
  },
  totalLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F2C59',
  },
  totalVal: {
    fontSize: 17,
    fontWeight: '900',
    color: '#1E56A0',
  },
  instructionsCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 16,
  },
  instructionsTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#0F2C59',
    marginBottom: 8,
  },
  instructionStep: {
    fontSize: 12,
    lineHeight: 18,
    color: '#425B73',
    marginBottom: 6,
    fontWeight: '500',
  },
  cancelBtn: {
    alignItems: 'center',
    paddingVertical: 14,
  },
  cancelBtnText: {
    color: '#DC2626',
    fontSize: 13.5,
    fontWeight: '700',
  },
  emptyContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F2C59',
    marginBottom: 6,
  },
  emptySub: {
    fontSize: 12.5,
    color: '#64748B',
    textAlign: 'center',
    marginBottom: 18,
  },
  backCtaBtn: {
    backgroundColor: '#1E56A0',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 8,
  },
  backCtaBtnText: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '800',
  },
});
