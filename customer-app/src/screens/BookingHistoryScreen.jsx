/**
 * Screen: CP-11 — Booking History Screen
 * Traceability: PondFish Customer Mobile App UI Specification & pondfish.in Coastal Standards
 *
 * Displays live store-pickup reservations from GET /api/v1/customer/bookings:
 * - Zero hardcoded mock bookings fallback on empty or error responses
 * - Distinct status badges for CONFIRMED/PENDING_COLLECTION, COMPLETED, CANCELLED, and EXPIRED
 * - Accurate item counts, total kg weights, and `total_amount` numeric coercion
 * - Direct navigation into BookingConfirmationScreen (fetching full items & QR ticket)
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
  StatusBar,
  Platform,
} from 'react-native';
import { api } from '../services/api';
import {
  CACHE_TTLS,
  readCachedSnapshot,
  writeCachedSnapshot,
  getLastSessionSummary,
} from '../services/device-cache';
import OptimizedFishImage from '../components/OptimizedFishImage';
import ErrorStateView from '../components/ErrorStateView';

function formatPickupWindow(item) {
  if (item?.pickup_slot) return item.pickup_slot;
  if (item?.expires_at) {
    const d = new Date(item.expires_at);
    if (!isNaN(d.getTime())) {
      return `Valid until ${d.toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
      })}, ${d.toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
      })}`;
    }
  }
  return 'Store Counter Pickup';
}

function getStatusStyle(status) {
  switch (status) {
    case 'CONFIRMED':
    case 'PENDING_COLLECTION':
      return { pill: styles.statusConfirmed, dot: styles.dotConfirmed, text: styles.textConfirmed };
    case 'COMPLETED':
      return { pill: styles.statusCompleted, dot: styles.dotCompleted, text: styles.textCompleted };
    case 'CANCELLED':
      return { pill: styles.statusCancelled, dot: styles.dotCancelled, text: styles.textCancelled };
    case 'EXPIRED':
      return { pill: styles.statusExpired, dot: styles.dotExpired, text: styles.textExpired };
    default:
      return { pill: styles.statusOther, dot: styles.dotOther, text: styles.textOther };
  }
}

export default function BookingHistoryScreen({ routeParams = {}, realtimeRevision = 0, onNavigate, onGoBack }) {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [bookings, setBookings] = useState([]);
  const [error, setError] = useState(null);

  const isMountedRef = useRef(true);
  const requestSeqRef = useRef(0);
  const abortControllerRef = useRef(null);
  const expirySyncRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, []);

  const fetchBookings = useCallback(async (isRefresh = false) => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    abortControllerRef.current = controller;

    const currentSeq = ++requestSeqRef.current;
    const scopeId = typeof getLastSessionSummary === 'function' ? (await getLastSessionSummary())?.id : null;

    if (!isRefresh && scopeId && typeof readCachedSnapshot === 'function') {
      const cached = await readCachedSnapshot(scopeId, 'bookings', CACHE_TTLS.bookings);
      if (!isMountedRef.current || currentSeq !== requestSeqRef.current) return;
      if (Array.isArray(cached?.data)) {
        setBookings(cached.data);
        setLoading(false);
        setError(null);
        if (cached.isFresh && realtimeRevision === 0) {
          return;
        }
      }
    }

    try {
      setError(null);
      const res = await api.getBookings({ limit: 50, offset: 0 }, { signal: controller?.signal });
      if (!isMountedRef.current || currentSeq !== requestSeqRef.current) return;

      if (res?.success === false) {
        setError(res.error?.message || 'Unable to load bookings.');
        return;
      }

      const list = Array.isArray(res?.data) ? res.data : [];
      setBookings(list);
      if (scopeId && typeof writeCachedSnapshot === 'function') {
        writeCachedSnapshot(scopeId, 'bookings', list).catch(() => {});
      }

      const hasStaleExpiredReservation = list.some(
        (b) => b && b.status === 'RESERVED' && b.expires_at && new Date(b.expires_at).getTime() <= Date.now()
      );
      if (hasStaleExpiredReservation && !expirySyncRef.current && typeof api.processBookingExpiry === 'function') {
        expirySyncRef.current = true;
        api.processBookingExpiry()
          .then(() => api.getBookings({ limit: 50, offset: 0 }, { signal: controller?.signal }))
          .then((fresh) => {
            if (isMountedRef.current && fresh?.success !== false && Array.isArray(fresh?.data)) {
              setBookings(fresh.data);
              if (scopeId && typeof writeCachedSnapshot === 'function') {
                writeCachedSnapshot(scopeId, 'bookings', fresh.data).catch(() => {});
              }
            }
          })
          .catch(() => {});
      }
    } catch (err) {
      if (!isMountedRef.current || currentSeq !== requestSeqRef.current) return;
      if (err?.code === 'API_ABORTED') return;
      setError(err.message || 'Unable to load your bookings.');
    } finally {
      if (isMountedRef.current && currentSeq === requestSeqRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [realtimeRevision]);

  useEffect(() => {
    fetchBookings(realtimeRevision > 0);
  }, [fetchBookings, realtimeRevision]);

  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    fetchBookings(true);
  }, [fetchBookings]);

  const handleSelectBooking = useCallback(
    (booking) => {
      if (onNavigate) {
        onNavigate('BOOKING_CONFIRMATION', {
          booking,
          bookingId: booking.id,
          returnTo: 'BOOKING_HISTORY',
        });
      }
    },
    [onNavigate]
  );

  const renderBookingCard = ({ item }) => {
    const upperStatus = String(item.status || '').toUpperCase();
    const isCancelled = upperStatus === 'CANCELLED';
    const isCompleted = upperStatus === 'COMPLETED';
    const isExpired = upperStatus === 'EXPIRED';
    const isInactive = isCancelled || isCompleted || isExpired;

    const statusStyle = getStatusStyle(item.status);
    const itemsList = Array.isArray(item.items) ? item.items : [];
    const mainItem = itemsList.length > 0 ? itemsList[0] : null;
    const itemCount = Number(item.item_count ?? itemsList.length ?? 0);
    const totalKg = Number(item.total_quantity_kg ?? mainItem?.quantity_kg ?? mainItem?.weight_kg ?? 0);
    const totalAmount = Number(item.total_amount ?? 0);

    const statusBoxLabel = isCancelled
      ? 'RESERVATION STATUS'
      : isCompleted
      ? 'PICKUP STATUS'
      : 'PICKUP WINDOW';
    const statusBoxValue = isCancelled
      ? 'Cancelled — No pickup active'
      : isCompleted
      ? 'Picked up at store counter'
      : isExpired
      ? 'Pickup window expired'
      : formatPickupWindow(item);
    const cardActionLabel = isInactive
      ? isCompleted
        ? 'View Receipt Details →'
        : 'View Booking Details →'
      : 'View Digital QR Pass →';

    const storeLabel =
      item.store_name ||
      (item.store_id ? `Counter: ${item.store_id}` : 'PondFish Retail Counter');

    const summaryTitle = mainItem
      ? itemsList.length > 1
        ? `${mainItem.fish_name} + ${itemsList.length - 1} more`
        : mainItem.fish_name
      : `${itemCount} ${itemCount === 1 ? 'Fish Variety' : 'Fish Varieties'} Reserved`;

    const summaryMeta = mainItem
      ? `${Number(mainItem.quantity_kg ?? mainItem.weight_kg ?? 0)} kg${
          mainItem.cutting_style ? ` • ${mainItem.cutting_style}` : ''
        }`
      : `Total reserved weight: ${totalKg.toFixed(2)} kg`;

    const thumbUri = mainItem?.fish_image_url || mainItem?.image_url || mainItem?.imageUrl || null;

    return (
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={{ flex: 1, paddingRight: 8 }}>
            <Text style={styles.storeName}>{storeLabel}</Text>
            <Text style={styles.bookingRef}>Ref: {item.booking_code || item.id}</Text>
          </View>
          <View style={[styles.statusPill, statusStyle.pill]}>
            <View style={[styles.statusDot, statusStyle.dot]} />
            <Text style={[styles.statusPillText, statusStyle.text]}>{item.status}</Text>
          </View>
        </View>

        <View style={styles.pickupSlotBox}>
          <Text style={styles.pickupSlotLabel}>{statusBoxLabel}</Text>
          <Text style={styles.pickupSlotVal}>{statusBoxValue}</Text>
        </View>

        <View style={styles.itemsSummary}>
          <View style={styles.itemRow}>
            {thumbUri ? (
              <View style={styles.fishThumbBox}>
                <OptimizedFishImage
                  uri={thumbUri}
                  style={styles.fishThumbImg}
                  resizeMode="contain"
                />
              </View>
            ) : null}
            <View style={{ flex: 1, marginLeft: thumbUri ? 12 : 0 }}>
              <Text style={styles.fishItemName}>{summaryTitle}</Text>
              <Text style={styles.fishItemMeta}>{summaryMeta}</Text>
            </View>
            <Text style={styles.itemPrice}>₹{totalAmount.toFixed(2)}</Text>
          </View>
        </View>

        <View style={styles.cardFooter}>
          <TouchableOpacity
            style={isInactive ? styles.qrPassBtnSecondary : styles.qrPassBtn}
            onPress={() => handleSelectBooking(item)}
            accessibilityRole="button"
            activeOpacity={0.85}
          >
            <Text style={isInactive ? styles.qrPassBtnSecondaryText : styles.qrPassBtnText}>
              {cardActionLabel}
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  return (
    <View style={styles.container}>
      <StatusBar barStyle="dark-content" backgroundColor="#FFFFFF" />

      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => {
            if (onGoBack) {
              onGoBack('HOME');
              return;
            }
            const target =
              routeParams?.returnTo && routeParams.returnTo !== 'BOOKING_HISTORY'
                ? routeParams.returnTo
                : 'HOME';
            if (onNavigate) onNavigate(target);
          }}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel="Go back"
        >
          <Text style={styles.backBtnText}>←</Text>
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>Your Bookings</Text>
          <Text style={styles.headerSub}>Store Pickup Reservations</Text>
        </View>
      </View>

      {loading ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color="#1E56A0" />
          <Text style={styles.loadingText}>Loading your reservations...</Text>
        </View>
      ) : error ? (
        <ErrorStateView
          title="Unable to load bookings"
          message={error}
          onRetry={fetchBookings}
        />
      ) : bookings.length === 0 ? (
        <View style={styles.centerContainer}>
          <Text style={styles.emptyTitle}>No Bookings Yet</Text>
          <Text style={styles.emptySub}>
            Reserve freshly harvested catch online and pick it up dressed and ready at the store counter.
          </Text>
          <TouchableOpacity
            style={styles.exploreBtn}
            onPress={() => onNavigate && onNavigate('HOME')}
          >
            <Text style={styles.exploreBtnText}>Explore Fresh Catches →</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          data={bookings}
          keyExtractor={(item) => String(item.id || item.booking_code)}
          renderItem={renderBookingCard}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={handleRefresh}
              tintColor="#1E56A0"
              colors={['#1E56A0']}
            />
          }
        />
      )}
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
  listContent: {
    padding: 16,
    paddingBottom: 30,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    elevation: 2,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 12,
  },
  storeName: {
    fontSize: 14.5,
    fontWeight: '800',
    color: '#0F2C59',
  },
  bookingRef: {
    fontSize: 11.5,
    color: '#64748B',
    marginTop: 2,
    fontWeight: '600',
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginRight: 6,
  },
  statusConfirmed: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
  },
  dotConfirmed: {
    backgroundColor: '#047857',
  },
  textConfirmed: {
    color: '#047857',
  },
  statusCompleted: {
    backgroundColor: '#F1F5F9',
    borderColor: '#E2E8F0',
  },
  dotCompleted: {
    backgroundColor: '#475569',
  },
  textCompleted: {
    color: '#475569',
  },
  statusCancelled: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  dotCancelled: {
    backgroundColor: '#DC2626',
  },
  textCancelled: {
    color: '#DC2626',
  },
  statusExpired: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
  },
  dotExpired: {
    backgroundColor: '#B45309',
  },
  textExpired: {
    color: '#B45309',
  },
  statusOther: {
    backgroundColor: '#EFF6FF',
    borderColor: '#BFDBFE',
  },
  dotOther: {
    backgroundColor: '#1E56A0',
  },
  textOther: {
    color: '#1E56A0',
  },
  statusPillText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  pickupSlotBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  pickupSlotLabel: {
    fontSize: 9.5,
    fontWeight: '800',
    color: '#64748B',
    letterSpacing: 0.5,
  },
  pickupSlotVal: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#0F2C59',
    marginTop: 2,
  },
  fishThumbBox: {
    width: 56,
    height: 56,
    borderRadius: 12,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fishThumbImg: {
    width: '100%',
    height: '100%',
  },
  itemsSummary: {
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    paddingTop: 10,
    marginBottom: 14,
  },
  itemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  fishItemName: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#0F2C59',
  },
  fishItemMeta: {
    fontSize: 11.5,
    color: '#64748B',
    marginTop: 2,
    fontWeight: '500',
  },
  itemPrice: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F2C59',
    marginLeft: 8,
  },
  cardFooter: {
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    paddingTop: 12,
  },
  qrPassBtn: {
    backgroundColor: '#1E56A0',
    borderRadius: 8,
    paddingVertical: 11,
    alignItems: 'center',
  },
  qrPassBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  qrPassBtnSecondary: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingVertical: 11,
    alignItems: 'center',
  },
  qrPassBtnSecondaryText: {
    color: '#334155',
    fontSize: 13,
    fontWeight: '700',
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  loadingText: {
    color: '#64748B',
    fontSize: 13,
    marginTop: 12,
    fontWeight: '500',
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F2C59',
    marginBottom: 6,
  },
  emptySub: {
    fontSize: 12.5,
    lineHeight: 18,
    color: '#64748B',
    textAlign: 'center',
    marginBottom: 18,
  },
  exploreBtn: {
    backgroundColor: '#1E56A0',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 8,
  },
  exploreBtnText: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '800',
  },
});
