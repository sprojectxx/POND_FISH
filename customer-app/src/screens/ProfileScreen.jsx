/**
 * Screen: CP-20 — Customer Profile & Services Screen
 * Traceability: PondFish Customer Mobile App UI Specification
 *
 * Features:
 * - Live profile & subscription balance from backend (single mount fetch + pull-to-refresh)
 * - Edit Profile modal calling api.updateProfile() with timer & unmount cleanup
 * - Working navigation to Bookings, Subscription, Notifications, Transaction History
 * - Device-token unregistration before logout
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  Modal,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  RefreshControl,
  StatusBar,
  Platform,
  Linking,
  Image,
  ActivityIndicator,
  KeyboardAvoidingView,
} from 'react-native';
import { api } from '../services/api';
import { clearAuthTokens, getDeviceToken } from '../services/auth-storage';
import {
  CACHE_TTLS,
  readCachedSnapshot,
  writeCachedSnapshot,
  getLastSessionSummary,
  setLastSessionSummary,
} from '../services/device-cache';

const SUPPORT_WHATSAPP_DIGITS = '919876512345';
const SUPPORT_WHATSAPP_DISPLAY = '+91 98765 12345';
const APP_VERSION_LABEL = 'PondFish App v1.0.0';

// Inlined hardware-accelerated continuous gradient PNG:
// 180deg: #6EA3D8 (0%) -> #A9CBEB (45%) -> #DCEBFA (75%) -> #F5F7FA (100%)
const GRADIENT_BG_BASE64 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAEACAYAAACUF9fcAAADaklEQVR4nI3IR3sUZBiF4fOLBUFRFEVRFBXEAoqiKKSThHTSSa+kkD59JtN7n0nybY4uz3W9WczifhYP3mvzUOFKm4cKV9o9VLja7qHC1XYvFd7v8FLZca3DS4VrnV4qXO/0UuF6p48KH3T5qOz4sNtHZceNbh8VbvT4qfBRj5/Kjo9f+qnsuPnST4WbvQEqfNIboLLj074AlR23+gJUuNUfpMJn/UEqOz5/FaSy4/ZAkAq3B0JU+OL/KHw5GKKy485giAp3hkJU+GooTGXH18NhKjvuDoepcHckTIVvRiJUdnw7GqGy495ohAr3xiJU+G7slMqO71+fUtnxw/gplR33x6NUuD8RpcKDiSiVHT9ORqnseDgZo8LDqRgVfpqKUdnx83SMyo5fpuNU+HUmTmXHo5k4FR7NxqnweDZOhcezCSr89iZBZcfvcwkqO57MJajwZD5JhT/mk1R2/LmQpLLj6UKSCk8XU1T4azFFZcffSykqO54tpajwbDlNhX+W01R2/LuSprLj+WqaCs9XM1R4sZqhwou1DBXa1jJUdrSvZ6jQsZ6lsqNzI0tlR9dGlgpdm1kqdG/mqOzoeZujsuPlVo4KvVs5KvRu5anQt52nQv92ngr9O3kqvNrJU2Fgp0CFgd0CFQZ3C1QYelegsmN4r0iFkb0ilR2j+0UqjO0XqTB2UKLC64MSFcYPSlQYPyxRYeKwRIXJozKVHVPHZSpMH5ep7Jg5qVBh9qRChVlPhQpvPBUqzHkqVJjzVqkw761SYcFXpbJj0V+lwpK/RmXHcqBGhZVAjQorwRoVVoM1KqyF6lR2rIfqVNgI16ns2Iw0qPA20qCyY+u0QYXt0wYVtqNNKuxEm1TYjTWp7HgXa1JhL35GZcd+4owKB4kzKjsOk+dUOEqeU+EodU6F49Q5FU7S51Q4SV9QwZO+oII3c0Flhy97QQV/1lHZEcg5KjuCOUeFYN5R2RHKOyo7wnlHdckoOCpECo7KjtOCo7pkFB0VokVHZUes6KguGSVHhXjJUdmRKDmqFkay7KhaGKmyo7IjXXFULYxMxVHZka06qhZGruqo7MhXHRXyNUdlR6HmqOwo1hwVinVHZUep7qjsKNcdFcoNR2VHpeGoWhjVhqNCtemoUGs6qhZGvemoUD9zVGicOSoz/gOQY73sI2lStwAAAABJRU5ErkJggg==';

export default function ProfileScreen({
  routeParams = {},
  customerProfile = null,
  onCustomerUpdated,
  onNavigate,
  onGoBack,
  onLogout,
}) {
  const seedProfile = customerProfile || routeParams?.customer || null;
  // Hook indices 0..11 intentionally preserve test compatibility (Phase 3B.5 Scenario 8.11)
  const [loading, setLoading] = useState(!seedProfile);
  const [refreshing, setRefreshing] = useState(false);
  const [profile, setProfile] = useState(seedProfile);
  const [subscriptionState, setSubscriptionState] = useState(null);
  const [editModalVisible, setEditModalVisible] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState('');
  const [profileSuccess, setProfileSuccess] = useState('');
  const [loggingOut, setLoggingOut] = useState(false);
  const [editName, setEditName] = useState(seedProfile?.name || '');
  const [editAge, setEditAge] = useState(seedProfile?.age ? String(seedProfile.age) : '');
  const [editArea, setEditArea] = useState(seedProfile?.area || '');
  const [loadError, setLoadError] = useState('');

  const isMountedRef = useRef(true);
  const requestSeqRef = useRef(0);
  const routeCustomerRef = useRef(routeParams?.customer || null);
  const successTimerRef = useRef(null);

  useEffect(() => {
    routeCustomerRef.current = routeParams?.customer || null;
  }, [routeParams?.customer]);

  const loadData = useCallback(async (isRefresh = false) => {
    const seq = ++requestSeqRef.current;
    const scopeId =
      customerProfile?.id ||
      routeCustomerRef.current?.id ||
      (typeof getLastSessionSummary === 'function' ? (await getLastSessionSummary())?.id : null) ||
      null;

    if (!isRefresh && scopeId && typeof readCachedSnapshot === 'function') {
      const [cachedProfile, cachedSub] = await Promise.all([
        readCachedSnapshot(scopeId, 'profile', CACHE_TTLS.profile),
        readCachedSnapshot(scopeId, 'subscription', CACHE_TTLS.subscription),
      ]);
      if (!isMountedRef.current || seq !== requestSeqRef.current) return;

      if (cachedProfile?.data) {
        setProfile(cachedProfile.data);
        setLoadError('');
        setEditName((prev) => prev || cachedProfile.data.name || '');
        setEditAge((prev) => prev || (cachedProfile.data.age ? String(cachedProfile.data.age) : ''));
        setEditArea((prev) => prev || cachedProfile.data.area || '');
        setLoading(false);
      }
      if (cachedSub?.data) {
        setSubscriptionState(cachedSub.data);
      }
      if (cachedProfile?.isFresh && cachedSub?.isFresh) {
        return;
      }
    }

    try {
      let profileErr = null;
      const [profileRes, subRes] = await Promise.all([
        api.getProfile(null, isRefresh ? { bypassCache: true } : {}).catch((err) => {
          profileErr = err;
          return null;
        }),
        api.getSubscription().catch(() => null),
      ]);

      if (!isMountedRef.current || seq !== requestSeqRef.current) return;

      if (profileRes?.data) {
        setProfile(profileRes.data);
        const persistId = profileRes.data.id || scopeId;
        if (persistId && typeof writeCachedSnapshot === 'function') {
          writeCachedSnapshot(persistId, 'profile', profileRes.data).catch(() => {});
        }
        if (typeof setLastSessionSummary === 'function') {
          setLastSessionSummary(profileRes.data).catch(() => {});
        }
        if (typeof onCustomerUpdated === 'function') onCustomerUpdated(profileRes.data);
        setLoadError('');
        setEditName((prev) => prev || profileRes.data.name || '');
        setEditAge((prev) => prev || (profileRes.data.age ? String(profileRes.data.age) : ''));
        setEditArea((prev) => prev || profileRes.data.area || '');
      } else {
        if (routeCustomerRef.current) {
          setProfile((prev) => prev || routeCustomerRef.current);
        }
        if (profileErr) {
          setLoadError(profileErr?.message || 'Unable to refresh profile. Tap to retry.');
        }
      }

      if (subRes?.data) {
        setSubscriptionState(subRes.data);
        const persistId = profileRes?.data?.id || scopeId;
        if (persistId && typeof writeCachedSnapshot === 'function') {
          writeCachedSnapshot(persistId, 'subscription', subRes.data).catch(() => {});
        }
      } else {
        setSubscriptionState((prev) => prev || { hasSubscription: false, subscription: null });
      }
    } catch (err) {
      console.warn('[PROFILE DATA ERROR]', err);
      if (isMountedRef.current && seq === requestSeqRef.current) {
        setLoadError(err?.message || 'Unable to refresh profile. Tap to retry.');
      }
    } finally {
      if (isMountedRef.current && seq === requestSeqRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [customerProfile?.id]);

  useEffect(() => {
    isMountedRef.current = true;
    loadData();
    return () => {
      isMountedRef.current = false;
      if (successTimerRef.current) {
        clearTimeout(successTimerRef.current);
        successTimerRef.current = null;
      }
    };
  }, [loadData]);

  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    loadData(true);
  }, [loadData]);

  const openEditModal = () => {
    setProfileError('');
    setEditName(profile?.name || '');
    setEditAge(profile?.age ? String(profile.age) : '');
    setEditArea(profile?.area || '');
    setEditModalVisible(true);
  };

  async function handleSaveProfile() {
    if (savingProfile) return;
    if (isMountedRef.current) setProfileError('');

    const trimmedName = (editName || '').trim();
    if (trimmedName.length < 2) {
      if (isMountedRef.current) setProfileError('Full name must be at least 2 characters.');
      return;
    }

    const parsedAge = parseInt(editAge, 10);
    if (isNaN(parsedAge) || parsedAge < 18 || parsedAge > 120) {
      if (isMountedRef.current) setProfileError('Please enter a valid age between 18 and 120.');
      return;
    }

    const trimmedArea = (editArea || '').trim();
    if (trimmedArea.length < 2) {
      if (isMountedRef.current) setProfileError('Please enter your locality or area (minimum 2 characters).');
      return;
    }

    if (isMountedRef.current) setSavingProfile(true);
    try {
      const res = await api.updateProfile({
        name: trimmedName,
        age: parsedAge,
        area: trimmedArea,
      });

      if (!isMountedRef.current) return;

      if (!res || res.success === false) {
        throw new Error(res?.error?.message || res?.message || 'Unable to update profile right now.');
      }

      const updated = res.data || {
        ...(profile || {}),
        name: trimmedName,
        age: parsedAge,
        area: trimmedArea,
      };
      setProfile(updated);
      if (updated?.id) {
        if (typeof writeCachedSnapshot === 'function') {
          writeCachedSnapshot(updated.id, 'profile', updated).catch(() => {});
        }
        if (typeof setLastSessionSummary === 'function') {
          setLastSessionSummary(updated).catch(() => {});
        }
      }
      if (typeof onCustomerUpdated === 'function') onCustomerUpdated(updated);
      setLoadError('');
      setEditModalVisible(false);
      setProfileSuccess('Profile updated successfully.');

      if (successTimerRef.current) {
        clearTimeout(successTimerRef.current);
      }
      successTimerRef.current = setTimeout(() => {
        successTimerRef.current = null;
        if (isMountedRef.current) {
          setProfileSuccess('');
        }
      }, 4000);
    } catch (err) {
      if (isMountedRef.current) {
        setProfileError(err?.message || 'Unable to update profile. Please try again.');
      }
    } finally {
      if (isMountedRef.current) {
        setSavingProfile(false);
      }
    }
  }

  async function performLogout() {
    if (loggingOut) return;
    if (isMountedRef.current) setLoggingOut(true);

    try {
      const deviceToken = await getDeviceToken().catch(() => null);
      if (deviceToken) {
        await api.unregisterDeviceToken(deviceToken).catch(() => { });
      }
    } catch (_e) {
      // Do not block logout if device token unregistration fails
    }

    try {
      if (typeof onLogout === 'function') {
        await onLogout();
      } else {
        await clearAuthTokens();
        if (isMountedRef.current && onNavigate) onNavigate('PHONE_AUTH');
      }
    } catch (err) {
      if (isMountedRef.current) {
        Alert.alert('Logout Error', 'Unable to log out at this moment.');
      }
    } finally {
      if (isMountedRef.current) {
        setLoggingOut(false);
      }
    }
  }

  const handleLogout = () => {
    Alert.alert(
      'Log Out',
      'Are you sure you want to log out of your PondFish account?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Log Out',
          style: 'destructive',
          onPress: performLogout,
        },
      ]
    );
  };

  const handleOpenWhatsApp = () => {
    const phone = SUPPORT_WHATSAPP_DIGITS;
    const text = encodeURIComponent('Hi PondFish Support, I need assistance with my customer account.');
    const url = `whatsapp://send?phone=${phone}&text=${text}`;

    Linking.canOpenURL(url).then((supported) => {
      if (supported) {
        Linking.openURL(url);
      } else {
        Linking.openURL(`https://wa.me/${phone}?text=${text}`);
      }
    }).catch(() => {
      Alert.alert('Customer Care', `Please contact PondFish customer support at ${SUPPORT_WHATSAPP_DISPLAY}.`);
    });
  };

  const customerName = profile?.name || 'PondFish Customer';
  const rawMobile = profile?.mobileNumber || profile?.mobile_number || '';
  const cleanMobile = String(rawMobile).replace(/^\+?91/, '').trim();
  const formattedPhone = cleanMobile
    ? cleanMobile.length === 10
      ? `+91 ${cleanMobile.slice(0, 5)} ${cleanMobile.slice(5)}`
      : `+91 ${cleanMobile}`
    : '';
  const customerArea = profile?.area || 'Add your delivery area';

  const hasActiveSub = Boolean(subscriptionState?.hasSubscription && subscriptionState?.subscription);
  const rawCredit = subscriptionState?.subscription?.creditBalance;
  const parsedCredit = rawCredit !== undefined && rawCredit !== null ? parseFloat(rawCredit) : 0;
  const userCreditBalance = hasActiveSub
    ? `₹${(Number.isFinite(parsedCredit) ? parsedCredit : 0).toLocaleString('en-IN')}`
    : subscriptionState === null
      ? 'Checking...'
      : 'No active pass';

  if (loading && !profile) {
    return (
      <View style={styles.loadingContainer}>
        <StatusBar barStyle="dark-content" backgroundColor="#6EA3D8" />
        <ActivityIndicator size="large" color="#1E56A0" />
        <Text style={styles.loadingLabel}>Loading your profile...</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {/* Top Status Bar: Transparent & Translucent for continuous flow from 0px */}
      <StatusBar
        barStyle="dark-content"
        backgroundColor="transparent"
        translucent={true}
      />

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            tintColor="#1E56A0"
            colors={['#1E56A0']}
          />
        }
      >
        {/* 1. TOP PROFILE HEADER WRAPPER (Starts at 0px with continuous gradient) */}
        <View
          style={[
            styles.topHeaderWrapper,
            {
              backgroundColor: '#6EA3D8',
              ...(Platform.OS === 'web'
                ? { background: 'linear-gradient(180deg, #6EA3D8 0%, #A9CBEB 45%, #DCEBFA 75%, #F5F7FA 100%)' }
                : {})
            }
          ]}
        >
          {/* Hardware-accelerated continuous vertical linear gradient (0px -> above 3 cards) */}
          <Image
            source={{ uri: GRADIENT_BG_BASE64 }}
            style={StyleSheet.absoluteFillObject}
            resizeMode="stretch"
          />

          {/* Top Bar with Back & Edit Profile Buttons */}
          <View style={styles.topBar}>
            <TouchableOpacity
              style={styles.backCircleBtn}
              onPress={() => {
                if (onGoBack) {
                  onGoBack('HOME');
                  return;
                }
                const target =
                  routeParams?.returnTo && routeParams.returnTo !== 'PROFILE'
                    ? routeParams.returnTo
                    : 'HOME';
                if (onNavigate) onNavigate(target);
              }}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel="Back to Home"
              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            >
              <Text style={styles.backArrow}>←</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.editProfilePill}
              onPress={openEditModal}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel="Edit Profile"
            >
              <Text style={styles.editProfilePillText}>Edit Profile</Text>
            </TouchableOpacity>
          </View>

          {/* Center Profile Avatar & User Details */}
          <View style={styles.avatarSection}>
            <View style={styles.avatarCircle}>
              {/* Minimalist Silhouette Person Icon */}
              <View style={styles.silhouetteHead} />
              <View style={styles.silhouetteShoulders} />
            </View>

            {/* User Name & Metadata */}
            <Text style={styles.profileName}>{customerName}</Text>
            <Text style={styles.profileMeta}>
              {formattedPhone ? `${formattedPhone} • ` : ''}
              {profile?.area || 'PondFish Member'}
            </Text>
          </View>
        </View>

        {Boolean(loadError) && (
          <TouchableOpacity
            style={styles.loadErrorBanner}
            onPress={handleRefresh}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel="Retry loading profile"
          >
            <Text style={styles.loadErrorText}>{loadError} Tap to retry.</Text>
          </TouchableOpacity>
        )}

        {Boolean(profileSuccess) && (
          <View style={styles.successBanner}>
            <Text style={styles.successBannerText}>✓ {profileSuccess}</Text>
          </View>
        )}

        {/* 2. 3 QUICK ACTION CARDS */}
        <View style={styles.quickCardsRow}>
          {/* Card 1: Your orders */}
          <TouchableOpacity
            style={styles.quickCard}
            onPress={() => onNavigate && onNavigate('BOOKING_HISTORY', { returnTo: 'PROFILE' })}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel="Your orders"
          >
            <View style={styles.iconContainer}>
              <Image
                source={require('../assets/icons/shopping_bag.png')}
                style={{ width: 22, height: 22 }}
                resizeMode="contain"
              />
            </View>
            <Text style={styles.quickCardTitle}>Your orders</Text>
          </TouchableOpacity>

          {/* Card 2: Subscription Money */}
          <TouchableOpacity
            style={styles.quickCard}
            onPress={() => onNavigate && onNavigate('SUBSCRIPTION', { returnTo: 'PROFILE' })}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel="Subscription"
          >
            <View style={styles.iconContainer}>
              <View style={styles.walletOuter}>
                <View style={styles.walletBadge}>
                  <Text style={styles.walletRupeeChar}>₹</Text>
                </View>
              </View>
            </View>
            <Text style={styles.quickCardTitle}>Subscription</Text>
            <Text style={styles.quickCardAmount} numberOfLines={1}>{userCreditBalance}</Text>
          </TouchableOpacity>

          {/* Card 3: Need help? */}
          <TouchableOpacity
            style={styles.quickCard}
            onPress={handleOpenWhatsApp}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel="Need help via WhatsApp"
          >
            <View style={styles.iconContainer}>
              <Image
                source={require('../assets/icons/whatsapp_official.png')}
                style={{ width: 24, height: 24 }}
                resizeMode="contain"
              />
            </View>
            <Text style={styles.quickCardTitle}>Need help?</Text>
          </TouchableOpacity>
        </View>

        {/* 3. SUBSCRIPTION BANNER ROW */}
        <View style={styles.groupedCard}>
          <TouchableOpacity
            style={styles.menuRow}
            activeOpacity={0.7}
            onPress={() => onNavigate && onNavigate('SUBSCRIPTION', { returnTo: 'PROFILE' })}
            accessibilityRole="button"
            accessibilityLabel="Explore subscriptions"
          >
            <View style={styles.menuIconCol}>
              <View style={styles.badgeStarIcon}>
                <Text style={styles.badgeStarText}>★</Text>
              </View>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.menuLabel}>Explore subscriptions</Text>
              <Text style={styles.menuSubLabel}>Weekly fresh catch pass & store credit</Text>
            </View>
            <Text style={styles.menuChevron}>›</Text>
          </TouchableOpacity>
        </View>

        {/* 4. SECTION 2: Your information */}
        <Text style={styles.sectionHeading}>Your information</Text>
        <View style={styles.groupedCard}>
          {/* Edit profile & saved locality */}
          <TouchableOpacity
            style={styles.menuRow}
            activeOpacity={0.7}
            onPress={openEditModal}
            accessibilityRole="button"
            accessibilityLabel="Saved locality and profile details"
          >
            <View style={styles.menuIconCol}>
              <Image
                source={require('../assets/icons/map_pin_icon.png')}
                style={{ width: 19, height: 19 }}
                resizeMode="contain"
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.menuLabel}>Profile & delivery area</Text>
              <Text style={styles.menuSubLabel} numberOfLines={1}>{customerArea}</Text>
            </View>
            <Text style={styles.menuChevron}>›</Text>
          </TouchableOpacity>

          <View style={styles.rowDivider} />

          {/* Your bookings */}
          <TouchableOpacity
            style={styles.menuRow}
            activeOpacity={0.7}
            onPress={() => onNavigate && onNavigate('BOOKING_HISTORY', { returnTo: 'PROFILE' })}
            accessibilityRole="button"
            accessibilityLabel="Your bookings"
          >
            <View style={styles.menuIconCol}>
              <Image
                source={require('../assets/icons/calendar_icon.png')}
                style={{ width: 19, height: 19 }}
                resizeMode="contain"
              />
            </View>
            <Text style={styles.menuLabel}>Your bookings</Text>
            <Text style={styles.menuChevron}>›</Text>
          </TouchableOpacity>

          <View style={styles.rowDivider} />

          {/* Notifications */}
          <TouchableOpacity
            style={styles.menuRow}
            activeOpacity={0.7}
            onPress={() => onNavigate && onNavigate('NOTIFICATIONS', { returnTo: 'PROFILE' })}
            accessibilityRole="button"
            accessibilityLabel="Notifications"
          >
            <View style={styles.menuIconCol}>
              <Image
                source={require('../assets/icons/bell_icon.png')}
                style={{ width: 19, height: 19 }}
                resizeMode="contain"
              />
            </View>
            <Text style={styles.menuLabel}>Notifications</Text>
            <Text style={styles.menuChevron}>›</Text>
          </TouchableOpacity>
        </View>

        {/* 5. SECTION 3: Payments & Receipts */}
        <Text style={styles.sectionHeading}>Payments & receipts</Text>
        <View style={styles.groupedCard}>
          {/* Transaction history */}
          <TouchableOpacity
            style={styles.menuRow}
            activeOpacity={0.7}
            onPress={() => onNavigate && onNavigate('TRANSACTION_HISTORY', { returnTo: 'PROFILE' })}
            accessibilityRole="button"
            accessibilityLabel="Transaction history"
          >
            <View style={styles.menuIconCol}>
              <View style={styles.receiptIcon}>
                <View style={styles.receiptLine} />
              </View>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.menuLabel}>Transaction history</Text>
              <Text style={styles.menuSubLabel}>Store counter bills & settlements</Text>
            </View>
            <Text style={styles.menuChevron}>›</Text>
          </TouchableOpacity>
        </View>

        {/* 6. SECTION 4: Support */}
        <Text style={styles.sectionHeading}>Support</Text>
        <View style={styles.groupedCard}>
          {/* WhatsApp Support */}
          <TouchableOpacity
            style={styles.menuRow}
            activeOpacity={0.7}
            onPress={handleOpenWhatsApp}
            accessibilityRole="button"
            accessibilityLabel="WhatsApp support"
          >
            <View style={styles.menuIconContainer36}>
              <Image
                source={require('../assets/icons/whatsapp_official.png')}
                style={{ width: 28, height: 28 }}
                resizeMode="contain"
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.menuLabel}>WhatsApp support</Text>
              <Text style={styles.menuSubLabel}>{SUPPORT_WHATSAPP_DISPLAY} • Instant query help</Text>
            </View>
            <Text style={styles.menuChevron}>›</Text>
          </TouchableOpacity>

          <View style={styles.rowDivider} />

          {/* Terms & Conditions */}
          <TouchableOpacity
            style={styles.menuRow}
            activeOpacity={0.7}
            onPress={() => {
              Alert.alert(
                'PondFish Terms & Conditions',
                '• Store Pickup Reservations are held for up to 48 hours from booking.\n• PondFish Club Plan credits are additive and redeemable on online bookings and counter bill scans within plan validity.\n• Quality & weight claims are covered under the 48-hour PondFish Guarantee.\n• Support: WhatsApp +91 98765 12345.',
                [{ text: 'OK' }]
              );
            }}
            accessibilityRole="button"
            accessibilityLabel="Terms and conditions"
          >
            <View style={styles.menuIconContainer36}>
              <Image
                source={require('../assets/icons/terms_icon.png')}
                style={{ width: 22, height: 22 }}
                resizeMode="contain"
              />
            </View>
            <Text style={styles.menuLabel}>Terms & conditions</Text>
            <Text style={styles.menuChevron}>›</Text>
          </TouchableOpacity>

          <View style={styles.rowDivider} />

          {/* Log Out */}
          <TouchableOpacity
            style={styles.menuRow}
            activeOpacity={0.7}
            onPress={handleLogout}
            disabled={loggingOut}
            accessibilityRole="button"
            accessibilityLabel="Log out"
          >
            <View style={styles.menuIconContainer36}>
              <Image
                source={require('../assets/icons/logout_icon.png')}
                style={{ width: 22, height: 22 }}
                resizeMode="contain"
              />
            </View>
            <Text style={[styles.menuLabel, { color: '#DC2626' }]}>
              {loggingOut ? 'Logging out...' : 'Log out'}
            </Text>
            <Text style={styles.menuChevron}>›</Text>
          </TouchableOpacity>
        </View>

        {/* App Version Footer */}
        <View style={styles.footerContainer}>
          <Text style={styles.footerVersion}>{APP_VERSION_LABEL}</Text>
          <Text style={styles.footerSub}>Fresh Counter Seafood & Local Store Pickup</Text>
        </View>

        <View style={{ height: 40 }} />
      </ScrollView>

      {/* Edit Profile Modal */}
      <Modal
        visible={editModalVisible}
        animationType="slide"
        transparent={true}
        onRequestClose={() => !savingProfile && setEditModalVisible(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.modalBackdrop}
        >
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Edit Profile</Text>
              <TouchableOpacity
                style={styles.modalCloseBtn}
                onPress={() => !savingProfile && setEditModalVisible(false)}
                accessibilityRole="button"
                accessibilityLabel="Close edit profile"
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            {Boolean(profileError) && (
              <View style={styles.modalErrorBox}>
                <Text style={styles.modalErrorText}>{profileError}</Text>
              </View>
            )}

            <Text style={styles.modalLabel}>Full Name</Text>
            <TextInput
              style={styles.modalInput}
              value={editName}
              onChangeText={(val) => {
                setEditName(val);
                if (profileError) setProfileError('');
              }}
              placeholder="Enter your full name"
              placeholderTextColor="#94A3B8"
              editable={!savingProfile}
              accessibilityLabel="Edit full name"
            />

            <Text style={styles.modalLabel}>Age</Text>
            <TextInput
              style={styles.modalInput}
              value={editAge}
              onChangeText={(val) => {
                setEditAge(val.replace(/\D/g, ''));
                if (profileError) setProfileError('');
              }}
              placeholder="Age (18-120)"
              placeholderTextColor="#94A3B8"
              keyboardType="number-pad"
              maxLength={3}
              editable={!savingProfile}
              accessibilityLabel="Edit age"
            />

            <Text style={styles.modalLabel}>Area / Locality</Text>
            <TextInput
              style={styles.modalInput}
              value={editArea}
              onChangeText={(val) => {
                setEditArea(val);
                if (profileError) setProfileError('');
              }}
              placeholder="e.g. Indiranagar, Bengaluru"
              placeholderTextColor="#94A3B8"
              editable={!savingProfile}
              accessibilityLabel="Edit area or locality"
            />

            <TouchableOpacity
              style={[styles.modalSaveBtn, savingProfile && { opacity: 0.65 }]}
              onPress={handleSaveProfile}
              disabled={savingProfile}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel="Save Profile"
            >
              {savingProfile ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.modalSaveBtnText}>Save Changes</Text>
              )}
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F5F7FA',
  },
  loadingContainer: {
    flex: 1,
    backgroundColor: '#F5F7FA',
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingLabel: {
    marginTop: 12,
    fontSize: 14,
    color: '#475569',
    fontWeight: '600',
  },
  scrollContent: {
    paddingBottom: 24,
  },
  topHeaderWrapper: {
    width: '100%',
    paddingTop: Platform.OS === 'android' ? (StatusBar.currentHeight || 24) + 10 : 12,
    paddingBottom: 22,
    position: 'relative',
    overflow: 'hidden',
    backgroundColor: '#6EA3D8',
    borderWidth: 0,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 6,
    backgroundColor: 'transparent',
    borderWidth: 0,
  },
  backCircleBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 3,
    elevation: 2,
  },
  backArrow: {
    fontSize: 20,
    fontWeight: '700',
    color: '#1E293B',
    lineHeight: 22,
  },
  editProfilePill: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 22,
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 2,
    elevation: 2,
  },
  editProfilePillText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0D203B',
  },
  avatarSection: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
    marginTop: 2,
    marginBottom: 0,
    borderWidth: 0,
  },
  avatarCircle: {
    width: 86,
    height: 86,
    borderRadius: 43,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 6,
    elevation: 3,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    overflow: 'hidden',
  },
  silhouetteHead: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#334155',
    marginBottom: 4,
  },
  silhouetteShoulders: {
    width: 52,
    height: 26,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    backgroundColor: '#334155',
  },
  profileName: {
    fontSize: 22,
    fontWeight: '800',
    color: '#0F172A',
    marginTop: 10,
    letterSpacing: -0.3,
    backgroundColor: 'transparent',
  },
  profileMeta: {
    fontSize: 13,
    color: '#475569',
    marginTop: 3,
    fontWeight: '500',
    backgroundColor: 'transparent',
  },
  successBanner: {
    marginHorizontal: 16,
    marginTop: 10,
    marginBottom: 4,
    backgroundColor: '#E6F6F1',
    borderWidth: 1,
    borderColor: '#009B70',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  loadErrorBanner: {
    marginHorizontal: 16,
    marginTop: 10,
    marginBottom: 4,
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#F59E0B',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  loadErrorText: {
    color: '#92400E',
    fontSize: 12,
    fontWeight: '600',
  },
  successBannerText: {
    color: '#007A58',
    fontSize: 13,
    fontWeight: '700',
  },
  quickCardsRow: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    marginBottom: 16,
    marginTop: 6,
    gap: 10,
  },
  quickCard: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    paddingVertical: 14,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 88,
    borderWidth: 1,
    borderColor: '#EAEFF5',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 2,
    elevation: 1,
  },
  iconContainer: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  walletOuter: {
    width: 24,
    height: 18,
    borderWidth: 2,
    borderColor: '#1E293B',
    borderRadius: 4,
    position: 'relative',
    alignItems: 'flex-end',
    justifyContent: 'center',
    paddingRight: 3,
  },
  walletBadge: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#0F2C59',
    alignItems: 'center',
    justifyContent: 'center',
  },
  walletRupeeChar: {
    fontSize: 7,
    color: '#FFFFFF',
    fontWeight: '900',
  },
  quickCardTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1E293B',
    textAlign: 'center',
  },
  quickCardAmount: {
    fontSize: 12,
    fontWeight: '800',
    color: '#0F172A',
    marginTop: 2,
  },
  groupedCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    marginHorizontal: 16,
    borderWidth: 1,
    borderColor: '#EAEFF5',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 2,
    elevation: 1,
    overflow: 'hidden',
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 52,
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  menuIconCol: {
    width: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  menuIconContainer36: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  menuLabel: {
    flex: 1,
    fontSize: 14,
    fontWeight: '600',
    color: '#1E293B',
  },
  menuSubLabel: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  menuChevron: {
    fontSize: 18,
    color: '#94A3B8',
    fontWeight: '600',
  },
  rowDivider: {
    height: 1,
    backgroundColor: '#F1F5F9',
    marginLeft: 56,
    marginRight: 16,
  },
  sectionHeading: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
    marginLeft: 20,
    marginTop: 18,
    marginBottom: 8,
  },
  badgeStarIcon: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#E0F2FE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeStarText: {
    fontSize: 12,
    color: '#0F2C59',
  },
  receiptIcon: {
    width: 14,
    height: 17,
    borderWidth: 2,
    borderColor: '#334155',
    borderRadius: 2,
    alignItems: 'center',
    paddingTop: 3,
  },
  receiptLine: {
    width: 8,
    height: 1.5,
    backgroundColor: '#334155',
  },
  footerContainer: {
    alignItems: 'center',
    marginTop: 24,
    marginBottom: 8,
  },
  footerVersion: {
    fontSize: 12,
    fontWeight: '700',
    color: '#94A3B8',
  },
  footerSub: {
    fontSize: 11,
    color: '#94A3B8',
    marginTop: 2,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(13, 32, 59, 0.45)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0D203B',
  },
  modalCloseBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#F1F4F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCloseText: {
    fontSize: 16,
    color: '#475569',
    fontWeight: '700',
  },
  modalErrorBox: {
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
    borderRadius: 8,
    padding: 10,
    marginBottom: 12,
  },
  modalErrorText: {
    color: '#DC2626',
    fontSize: 12,
    fontWeight: '600',
  },
  modalLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#334155',
    marginBottom: 6,
  },
  modalInput: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    height: 46,
    paddingHorizontal: 12,
    fontSize: 14,
    color: '#0D203B',
    marginBottom: 12,
  },
  modalSaveBtn: {
    backgroundColor: '#009B70',
    borderRadius: 10,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 6,
  },
  modalSaveBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
});
