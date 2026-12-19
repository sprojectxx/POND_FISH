/**
 * Screen: CP-10 — Customer Notification Center
 * Traceability: PondFish Customer Mobile App UI Specification (Section 61-65), Complete Design System (CP-05)
 * 
 * Features:
 * - Permanent in-app notification history.
 * - Category filter tabs: All, Bookings, Subscriptions, Delivery, System.
 * - Read / unread status indicators.
 * - Mark individual notification as read on press.
 * - "Mark All Read" action button in header.
 * - Deep linking to relevant app surfaces (Bookings, Subscription, Marketplace).
 * - Empty state: "You're all caught up."
 * - Pull-to-refresh support.
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  FlatList,
  RefreshControl,
  ActivityIndicator,
  StatusBar,
  Alert,
} from 'react-native';
import { colors } from '../theme/colors';
import { api } from '../services/api';
import {
  CACHE_TTLS,
  readCachedSnapshot,
  writeCachedSnapshot,
  invalidateCachedSnapshot,
  getLastSessionSummary,
} from '../services/device-cache';

const CATEGORIES = [
  { key: 'ALL', label: 'All' },
  { key: 'BOOKING', label: 'Bookings' },
  { key: 'SUBSCRIPTION', label: 'Subscriptions' },
  { key: 'DELIVERY', label: 'Delivery' },
  { key: 'SYSTEM', label: 'System' },
];

function formatNotificationMessage(message) {
  if (typeof message !== 'string') return '';
  return message.replace(
    /with\s*₹?\s*(?:undefined|null|nan)\s*credit\s*balance/gi,
    'with updated credit balance'
  );
}

export default function NotificationsScreen({ routeParams = {}, revision = 0, phoneAlerts, onNavigate, onGoBack }) {
  const focusedId = routeParams.notificationId;
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [markingAll, setMarkingAll] = useState(false);

  const isMountedRef = useRef(true);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const fetchNotifications = useCallback(async (cat = selectedCategory, isRefresh = false) => {
    const currentSeq = ++requestSeqRef.current;
    const canCache = cat === 'ALL' && !focusedId;
    const scopeId =
      canCache && typeof getLastSessionSummary === 'function'
        ? ((await getLastSessionSummary())?.id || null)
        : null;

    if (!isRefresh && canCache && scopeId && typeof readCachedSnapshot === 'function') {
      const cached = await readCachedSnapshot(scopeId, 'notifications', CACHE_TTLS.notifications);
      if (!isMountedRef.current || currentSeq !== requestSeqRef.current) return;
      if (cached?.data && Array.isArray(cached.data.notifications)) {
        setNotifications(cached.data.notifications);
        setUnreadCount(cached.data.unreadCount || 0);
        setLoading(false);
        setError(null);
        if (cached.isFresh && revision === 0) {
          return;
        }
      }
    }

    try {
      if (isMountedRef.current && currentSeq === requestSeqRef.current) {
        setError(null);
      }
      const res = await api.getNotifications({
        limit: 50,
        offset: 0,
        type: cat === 'ALL' ? null : cat,
        notificationId: cat === 'ALL' ? focusedId : null,
      });

      if (!isMountedRef.current || currentSeq !== requestSeqRef.current) {
        return;
      }

      if (res.data) {
        const items = res.data.notifications || [];
        const focused = res.data.focusedNotification;
        const merged = focused ? [focused, ...items.filter((item) => item.id !== focused.id)] : items;
        const nextUnread = res.data.unreadCount || 0;
        setNotifications(merged);
        setUnreadCount(nextUnread);
        if (canCache && scopeId && typeof writeCachedSnapshot === 'function') {
          writeCachedSnapshot(scopeId, 'notifications', {
            notifications: merged,
            unreadCount: nextUnread,
          }).catch(() => {});
        }
      }
    } catch (err) {
      if (!isMountedRef.current || currentSeq !== requestSeqRef.current) {
        return;
      }
      console.warn('[NOTIFICATIONS SCREEN ERROR]', err.message);
      setError(err.message || 'Unable to load notifications.');
    } finally {
      if (isMountedRef.current && currentSeq === requestSeqRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [selectedCategory, focusedId, revision]);

  useEffect(() => {
    fetchNotifications(selectedCategory, revision > 0);
  }, [selectedCategory, fetchNotifications, revision]);

  useEffect(() => {
    if (focusedId) setSelectedCategory('ALL');
  }, [focusedId, routeParams]);

  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    fetchNotifications(selectedCategory, true);
  }, [selectedCategory, fetchNotifications]);

  async function handleNotificationPress(item) {
    const typeUpper = (item.type || '').toUpperCase();
    const willNavigate = typeUpper === 'BOOKING' || typeUpper === 'SUBSCRIPTION' || typeUpper === 'DELIVERY';

    // Optimistically update read state in UI
    if (!item.read) {
      setNotifications((prev) =>
        prev.map((n) => (n.id === item.id ? { ...n, read: true } : n))
      );
      setUnreadCount((prev) => Math.max(prev - 1, 0));

      try {
        await api.markNotificationRead(item.id);
      } catch (e) {
        console.warn('[MARK READ FAILED]', e.message);
        if (isMountedRef.current && !willNavigate) {
          setNotifications((prev) =>
            prev.map((n) => (n.id === item.id ? { ...n, read: false } : n))
          );
          setUnreadCount((prev) => prev + 1);
        }
      }
      if (!isMountedRef.current) return;
    }

    // Documented Deep Link Routing (CP-10 Spec Section 63)
    if (typeof onNavigate === 'function') {
      const payload = item.data && typeof item.data === 'object' ? item.data : {};
      if (typeUpper === 'BOOKING') {
        if (payload.bookingId) {
          onNavigate('BOOKING_CONFIRMATION', { bookingId: payload.bookingId, returnTo: 'NOTIFICATIONS' });
        } else {
          onNavigate('BOOKING_HISTORY', { returnTo: 'NOTIFICATIONS' });
        }
      } else if (typeUpper === 'SUBSCRIPTION') {
        onNavigate('SUBSCRIPTION', { returnTo: 'NOTIFICATIONS' });
      } else if (typeUpper === 'DELIVERY') {
        onNavigate('LIVE_TRACKING', {
          journeyId: payload.journeyId || null,
          returnTo: 'NOTIFICATIONS',
        });
      }
    }
  }

  async function handleMarkAllRead() {
    if (unreadCount === 0 || markingAll) return;
    try {
      setMarkingAll(true);
      await api.markAllNotificationsRead();
      if (!isMountedRef.current) return;
      setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
      setUnreadCount(0);
      if (typeof getLastSessionSummary === 'function' && typeof invalidateCachedSnapshot === 'function') {
        getLastSessionSummary()
          .then((s) => (s?.id ? invalidateCachedSnapshot(s.id, 'notifications') : null))
          .catch(() => {});
      }
    } catch (err) {
      console.warn('[MARK ALL READ ERROR]', err.message);
      if (isMountedRef.current) {
        Alert.alert('Unable to Update', err?.message || 'Could not mark notifications as read. Please try again.');
      }
    } finally {
      if (isMountedRef.current) {
        setMarkingAll(false);
      }
    }
  }

  function getCategoryIcon(type) {
    switch ((type || '').toUpperCase()) {
      case 'BOOKING':
        return '🎫';
      case 'SUBSCRIPTION':
        return '⭐';
      case 'DELIVERY':
        return '🚚';
      case 'SYSTEM':
      default:
        return '📢';
    }
  }

  function formatTime(isoString) {
    if (!isoString) return '';
    try {
      const date = new Date(isoString);
      const now = new Date();
      const diffMs = now - date;
      const diffMins = Math.floor(diffMs / 60000);
      const diffHours = Math.floor(diffMins / 60);
      const diffDays = Math.floor(diffHours / 24);

      if (diffMins < 1) return 'Just now';
      if (diffMins < 60) return `${diffMins}m ago`;
      if (diffHours < 24) return `${diffHours}h ago`;
      if (diffDays === 1) return 'Yesterday';
      if (diffDays < 7) return `${diffDays}d ago`;

      return date.toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
      });
    } catch {
      return '';
    }
  }

  const renderNotificationCard = ({ item }) => {
    const isUnread = !item.read;
    const isFocused = Boolean(focusedId && item.id === focusedId);

    return (
      <TouchableOpacity
        style={[styles.card, isUnread && styles.cardUnread, isFocused && styles.cardFocused]}
        onPress={() => handleNotificationPress(item)}
        activeOpacity={0.7}
      >
        <View style={styles.cardHeaderRow}>
          <View style={styles.iconCircle}>
            <Text style={{ fontSize: 18 }}>{getCategoryIcon(item.type)}</Text>
          </View>
          <View style={styles.titleArea}>
            <Text style={[styles.cardTitle, isUnread && styles.cardTitleUnread]}>
              {item.title}
            </Text>
            <Text style={styles.cardTime}>{formatTime(item.created_at)}</Text>
          </View>
          {isUnread && <View style={styles.unreadDot} />}
        </View>

        <Text style={styles.cardMessage}>{formatNotificationMessage(item.message)}</Text>
      </TouchableOpacity>
    );
  };

  return (
    <View style={styles.container}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.bgMain} />

      {/* Header */}
      <View style={styles.appBar}>
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => {
            if (onGoBack) {
              onGoBack('HOME');
              return;
            }
            const target =
              routeParams?.returnTo && routeParams.returnTo !== 'NOTIFICATIONS'
                ? routeParams.returnTo
                : 'HOME';
            if (onNavigate) onNavigate(target);
          }}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel="Go back"
        >
          <Text style={styles.backButtonText}>←</Text>
        </TouchableOpacity>

        <View style={styles.headerTitleArea}>
          <Text style={styles.headerTitle}>Notifications</Text>
          {unreadCount > 0 && (
            <View style={styles.headerBadge}>
              <Text style={styles.headerBadgeText}>{unreadCount}</Text>
            </View>
          )}
        </View>

        {unreadCount > 0 ? (
          <TouchableOpacity
            style={styles.markAllButton}
            onPress={handleMarkAllRead}
            disabled={markingAll}
            activeOpacity={0.7}
          >
            {markingAll ? (
              <ActivityIndicator size="small" color={colors.accent} />
            ) : (
              <Text style={styles.markAllButtonText}>Mark read</Text>
            )}
          </TouchableOpacity>
        ) : (
          <View style={{ width: 60 }} />
        )}
      </View>

      {phoneAlerts?.registrationIssue && (
        <View style={styles.phoneAlertNotice} accessibilityLiveRegion="polite">
          <Text style={styles.phoneAlertNoticeText}>{phoneAlerts.registrationIssue.message}</Text>
          {phoneAlerts.registrationIssue.retryable && (
            <TouchableOpacity accessibilityRole="button" onPress={phoneAlerts.retry}>
              <Text style={styles.phoneAlertRetry}>Retry phone alerts</Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      {/* Category Filter Tabs */}
      <View style={styles.tabsContainer}>
        <FlatList
          data={CATEGORIES}
          horizontal
          showsHorizontalScrollIndicator={false}
          keyExtractor={(item) => item.key}
          contentContainerStyle={styles.tabsContent}
          renderItem={({ item }) => {
            const isSelected = selectedCategory === item.key;
            return (
              <TouchableOpacity
                style={[styles.tabButton, isSelected && styles.tabButtonActive]}
                onPress={() => setSelectedCategory(item.key)}
                activeOpacity={0.7}
              >
                <Text
                  style={[styles.tabButtonText, isSelected && styles.tabButtonTextActive]}
                >
                  {item.label}
                </Text>
              </TouchableOpacity>
            );
          }}
        />
      </View>

      {/* Content Area */}
      {loading ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={colors.accent} />
          <Text style={styles.loadingText}>Loading notifications...</Text>
        </View>
      ) : error ? (
        <View style={styles.centerBox}>
          <Text style={styles.errorIcon}>⚠️</Text>
          <Text style={styles.errorTitle}>Unable to load notifications</Text>
          <Text style={styles.errorMessage}>{error}</Text>
          <TouchableOpacity
            style={styles.retryButton}
            onPress={() => fetchNotifications(selectedCategory)}
            activeOpacity={0.7}
          >
            <Text style={styles.retryButtonText}>Try Again</Text>
          </TouchableOpacity>
        </View>
      ) : notifications.length === 0 ? (
        <View style={styles.centerBox}>
          <Text style={styles.emptyIcon}>🔔</Text>
          <Text style={styles.emptyTitle}>You're all caught up</Text>
          <Text style={styles.emptySubtitle}>
            {selectedCategory === 'ALL'
              ? 'No notifications yet. Important updates about your bookings and subscriptions will appear here.'
              : `No ${selectedCategory.toLowerCase()} notifications at this time.`}
          </Text>
        </View>
      ) : (
        <FlatList
          data={notifications}
          keyExtractor={(item) => item.id}
          renderItem={renderNotificationCard}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={handleRefresh}
              tintColor={colors.accent}
              colors={[colors.primary]}
            />
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  phoneAlertNotice: {
    backgroundColor: '#FFF7ED',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  phoneAlertNoticeText: {
    color: '#7C2D12',
    fontSize: 13,
  },
  phoneAlertRetry: {
    color: colors.accent,
    fontSize: 13,
    fontWeight: '700',
    marginTop: 8,
  },
  container: {
    flex: 1,
    backgroundColor: colors.bgMain,
  },
  appBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: colors.bgCard,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  backButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.bgSurface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backButtonText: {
    fontSize: 22,
    color: colors.textPrimary,
    fontWeight: '700',
  },
  headerTitleArea: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  headerBadge: {
    backgroundColor: '#2583D8',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 10,
  },
  headerBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  markAllButton: {
    minHeight: 44,
    justifyContent: 'center',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: '#EBF4FC',
  },
  markAllButtonText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1E56A0',
  },
  tabsContainer: {
    backgroundColor: colors.bgCard,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    paddingVertical: 10,
  },
  tabsContent: {
    paddingHorizontal: 16,
    gap: 8,
  },
  tabButton: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 20,
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  tabButtonActive: {
    backgroundColor: '#0D203B',
    borderColor: '#0D203B',
  },
  tabButtonText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  tabButtonTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  listContent: {
    padding: 16,
    paddingBottom: 32,
    gap: 12,
  },
  card: {
    backgroundColor: colors.bgCard,
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
  },
  cardUnread: {
    borderColor: '#2583D8',
    backgroundColor: '#EBF4FC',
  },
  cardFocused: {
    borderWidth: 2,
    borderColor: '#0284C7',
    shadowColor: '#0284C7',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.16,
    shadowRadius: 6,
    elevation: 3,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  iconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  titleArea: {
    flex: 1,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  cardTitleUnread: {
    color: '#0D203B',
    fontWeight: '800',
  },
  cardTime: {
    fontSize: 11,
    color: colors.textSecondary,
    marginTop: 2,
  },
  unreadDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#2583D8',
    marginLeft: 8,
  },
  cardMessage: {
    fontSize: 13,
    color: colors.textSecondary,
    lineHeight: 18,
    paddingLeft: 48,
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
  },
  loadingText: {
    marginTop: 12,
    fontSize: 14,
    color: colors.textMuted,
  },
  emptyIcon: {
    fontSize: 48,
    marginBottom: 12,
    opacity: 0.8,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.textPrimary,
    marginBottom: 6,
  },
  emptySubtitle: {
    fontSize: 13,
    color: colors.textMuted,
    textAlign: 'center',
    lineHeight: 18,
  },
  errorIcon: {
    fontSize: 40,
    marginBottom: 12,
  },
  errorTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 6,
  },
  errorMessage: {
    fontSize: 13,
    color: colors.textMuted,
    textAlign: 'center',
    marginBottom: 16,
  },
  retryButton: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: '#0D203B',
  },
  retryButtonText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
