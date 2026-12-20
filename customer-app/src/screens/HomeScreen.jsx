/**
 * Screen: CP-02 – Customer Home Dashboard & Primary Fish Catalogue
 * Traceability: PondFish Customer Mobile App UI Specification (CP-02, CP-03) & pondfish.in Standard
 *
 * Features:
 * - Clean gradient header with PondFish logo, customer area shortcut, factual subscription pill, and profile shortcut
 * - Search bar with instant catalogue filtering + Slide-up Filter/Sort bottom sheet
 * - Prioritized non-blocking data orchestration (`fetchHomeDataOrchestrated`)
 * - Live discounted offers horizontal carousel driven strictly from API pricing metadata
 * - Virtualized 2-column FlatList catalogue rendered via memoized FishCard + OptimizedFishImage
 * - Pack weight selector bottom sheet & live PostgreSQL cart synchronization owned by App shell
 */

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  FlatList,
  StatusBar,
  RefreshControl,
  Modal,
  Platform,
  Image,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { Colors } from '../theme/tokens';
import { api } from '../services/api';
import { CART_FISH_MAX_KG, CART_FISH_LIMIT_MESSAGE } from '../utils/cart-limit';
import {
  CACHE_TTLS,
  readCachedSnapshot,
  writeCachedSnapshot,
  getLastSessionSummary,
} from '../services/device-cache';
import LoadingSkeleton from '../components/LoadingSkeleton';
import EmptyStateView from '../components/EmptyStateView';
import ErrorStateView from '../components/ErrorStateView';
import FishCard from '../components/FishCard';
import OptimizedFishImage from '../components/OptimizedFishImage';
import { filterFishCatalogue } from '../utils/catalogue-filters';
import {
  SearchIcon,
  LocationPinIcon,
  CartIcon,
  MedalIcon,
  TruckIcon,
  TagIcon,
  PlusIcon,
  MinusIcon,
} from '../components/icons/NavIcons';

/**
 * Prioritized data retrieval orchestrator for HomeScreen.
 * Separated directly above HomeScreen for isolated unit/integration execution.
 *
 * 1. Priority 1: Fish catalogue unblocks visual display immediately upon arrival.
 * 2. Secondary: Categories, Subscription, Tracking, Profile load concurrently in background.
 * 3. Cart summary is owned authoritatively by App shell props (redundant getCart avoided).
 */
export async function fetchHomeDataOrchestrated({
  apiClient,
  setFishList,
  setCategories,
  setSubData,
  setTrackingData,
  setCustomer,
  setLoading,
  setRefreshing,
  setError,
  abortControllerRef,
  isMountedRef,
  requestSeqRef,
  isRefresh = false,
  existingCategories = null,
  cacheScopeId = null,
  silentRefresh = false,
}) {
  if (abortControllerRef.current) {
    abortControllerRef.current.abort();
  }
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  abortControllerRef.current = controller;

  const currentSeq = ++requestSeqRef.current;

  if (isRefresh) {
    setRefreshing(true);
  } else if (!silentRefresh) {
    setLoading(true);
    setError(null);
  }

  const signal = controller?.signal;

  const fishPromise = apiClient.getFish({}, { signal })
    .then((res) => {
      if (!isMountedRef.current || currentSeq !== requestSeqRef.current) return;
      const items = res.data || [];
      setFishList(items);
      if (cacheScopeId && typeof writeCachedSnapshot === 'function') {
        writeCachedSnapshot(cacheScopeId, 'fish_catalogue', items).catch(() => {});
      }
      setError(null);
      setLoading(false);
    })
    .catch((err) => {
      if (!isMountedRef.current || currentSeq !== requestSeqRef.current) return;
      if (err.code === 'API_ABORTED') return;
      console.error('[HOME FISH LOAD ERROR]', err.message);
      setFishList((prev) => {
        if (!prev || prev.length === 0) {
          setError(err.message || "Unable to load today's fish catalogue.");
        }
        return prev;
      });
      setLoading(false);
    });

  const hasCategories = !isRefresh && Array.isArray(existingCategories) && existingCategories.length > 0;
  const catsPromise = hasCategories
    ? Promise.resolve().then(() => {
        if (!isMountedRef.current || currentSeq !== requestSeqRef.current) return;
        setCategories(existingCategories);
      })
    : apiClient.getCategories({ signal, bypassCache: isRefresh })
        .then((res) => {
          if (!isMountedRef.current || currentSeq !== requestSeqRef.current) return;
          const cats = res.data || [];
          setCategories(cats);
          if (cacheScopeId && typeof writeCachedSnapshot === 'function') {
            writeCachedSnapshot(cacheScopeId, 'categories', cats).catch(() => {});
          }
        })
        .catch((err) => {
          if (err.code !== 'API_ABORTED') {
            console.warn('[HOME CATEGORIES NON-FATAL]', err.message);
          }
        });

  const subPromise = apiClient.getSubscription({ signal })
    .then((res) => {
      if (!isMountedRef.current || currentSeq !== requestSeqRef.current) return;
      setSubData(res.data || null);
      if (cacheScopeId && res.data && typeof writeCachedSnapshot === 'function') {
        writeCachedSnapshot(cacheScopeId, 'subscription', res.data).catch(() => {});
      }
    })
    .catch((err) => {
      if (err.code !== 'API_ABORTED') {
        console.warn('[HOME SUBSCRIPTION NON-FATAL]', err.message);
      }
    });

  const trackingPromise = apiClient.getCustomerLiveTracking({ signal })
    .then((res) => {
      if (!isMountedRef.current || currentSeq !== requestSeqRef.current) return;
      setTrackingData(res.data || null);
    })
    .catch((err) => {
      if (err.code !== 'API_ABORTED') {
        console.warn('[HOME TRACKING NON-FATAL]', err.message);
      }
    });

  const profilePromise = apiClient.getProfile(null, { signal })
    .then((res) => {
      if (!isMountedRef.current || currentSeq !== requestSeqRef.current) return;
      if (res.data) {
        setCustomer(res.data);
        if (cacheScopeId && typeof writeCachedSnapshot === 'function') {
          writeCachedSnapshot(cacheScopeId, 'profile', res.data).catch(() => {});
        }
      }
    })
    .catch((err) => {
      if (err.code !== 'API_ABORTED') {
        console.warn('[HOME PROFILE NON-FATAL]', err.message);
      }
    });

  try {
    await Promise.allSettled([fishPromise, catsPromise, subPromise, trackingPromise, profilePromise]);
  } finally {
    if (isMountedRef.current && currentSeq === requestSeqRef.current) {
      setRefreshing(false);
      setLoading(false);
    }
  }
}

export default function HomeScreen({
  routeParams = {},
  customerProfile = null,
  onCustomerUpdated,
  onNavigate,
  cartCount = 0,
  cartSummary: passedCartSummary = null,
  onCartUpdated,
}) {
  const initialCustomer = customerProfile || routeParams?.customer || {};
  const [customer, setCustomer] = useState(initialCustomer);
  const [fishList, setFishList] = useState([]);
  const [categories, setCategories] = useState([]);
  const categoriesRef = useRef(categories);
  categoriesRef.current = categories;
  const [subData, setSubData] = useState(null);
  const [trackingData, setTrackingData] = useState(null);
  const [cartSummary, setCartSummary] = useState(passedCartSummary);
  const [cartQuantities, setCartQuantities] = useState({});

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);

  // Search, Filter & Sort state
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState(null);
  const [availabilityFilter, setAvailabilityFilter] = useState('ALL');
  const [filterSort, setFilterSort] = useState('DEFAULT');
  const [filterModalVisible, setFilterModalVisible] = useState(false);

  // Pack Weight Selector Modal state
  const [packModalVisible, setPackModalVisible] = useState(false);
  const [packModalFish, setPackModalFish] = useState(null);
  const [selectedWeightMode, setSelectedWeightMode] = useState('1');
  const [customWeightInput, setCustomWeightInput] = useState('');

  // Favorites & Cart mutation state
  const [favorites, setFavorites] = useState({});
  const [addingFishId, setAddingFishId] = useState(null);

  // Lifecycle & cancellation refs
  const abortControllerRef = useRef(null);
  const isMountedRef = useRef(true);
  const requestSeqRef = useRef(0);

  // Sync authoritative cart summary & per-item quantities from App shell
  useEffect(() => {
    if (passedCartSummary) {
      setCartSummary(passedCartSummary);
      if (Array.isArray(passedCartSummary.items)) {
        const nextMap = {};
        for (const row of passedCartSummary.items) {
          if (row?.fishId) {
            nextMap[row.fishId] = Number(row.quantity || 0);
          }
        }
        setCartQuantities(nextMap);
      }
    }
  }, [passedCartSummary]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, []);

  const handleProfileSynced = useCallback((nextCust) => {
    setCustomer(nextCust);
    if (onCustomerUpdated && nextCust && typeof nextCust === 'object') {
      onCustomerUpdated(nextCust);
    }
  }, [onCustomerUpdated]);

  const loadAllData = useCallback(async (isRefresh = false) => {
    const scopeId =
      customerProfile?.id ||
      routeParams?.customer?.id ||
      (typeof getLastSessionSummary === 'function' ? (await getLastSessionSummary())?.id : null) ||
      null;

    let hasCachedFish = false;
    if (!isRefresh && scopeId && typeof readCachedSnapshot === 'function') {
      const [cachedFish, cachedCats, cachedSub, cachedProf] = await Promise.all([
        readCachedSnapshot(scopeId, 'fish_catalogue', CACHE_TTLS.fish_catalogue),
        readCachedSnapshot(scopeId, 'categories', CACHE_TTLS.categories),
        readCachedSnapshot(scopeId, 'subscription', CACHE_TTLS.subscription),
        readCachedSnapshot(scopeId, 'profile', CACHE_TTLS.profile),
      ]);
      if (!isMountedRef.current) return null;

      if (Array.isArray(cachedFish?.data) && cachedFish.data.length > 0) {
        hasCachedFish = true;
        setFishList(cachedFish.data);
        setLoading(false);
        setError(null);
      }
      if (Array.isArray(cachedCats?.data) && cachedCats.data.length > 0) {
        setCategories(cachedCats.data);
      }
      if (cachedSub?.data) {
        setSubData(cachedSub.data);
      }
      if (cachedProf?.data) {
        handleProfileSynced(cachedProf.data);
      }
      if (cachedFish?.isFresh && hasCachedFish && cachedSub?.isFresh) {
        return null;
      }
    }

    return fetchHomeDataOrchestrated({
      apiClient: api,
      setFishList,
      setCategories,
      setSubData,
      setTrackingData,
      setCustomer: handleProfileSynced,
      setLoading,
      setRefreshing,
      setError,
      abortControllerRef,
      isMountedRef,
      requestSeqRef,
      isRefresh,
      existingCategories: categoriesRef.current,
      cacheScopeId: scopeId,
      silentRefresh: hasCachedFish,
    });
  }, [handleProfileSynced, customerProfile?.id, routeParams?.customer?.id]);

  useEffect(() => {
    loadAllData();
  }, [loadAllData]);

  const handleRefresh = useCallback(() => {
    loadAllData(true);
  }, [loadAllData]);

  const syncCartState = useCallback((cartData, fallbackMapUpdater = null) => {
    if (cartData?.summary) {
      setCartSummary(cartData.summary);
    }
    if (Array.isArray(cartData?.items)) {
      const nextMap = {};
      for (const row of cartData.items) {
        if (row?.fishId) {
          nextMap[row.fishId] = Number(row.quantity || 0);
        }
      }
      setCartQuantities(nextMap);
    } else if (fallbackMapUpdater) {
      setCartQuantities(fallbackMapUpdater);
    }
    if (onCartUpdated && cartData) {
      onCartUpdated(cartData);
    }
  }, [onCartUpdated]);

  const toggleFavorite = useCallback((id) => {
    setFavorites((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  // Open pack selector sheet after validating eligibility
  const handleAddToCart = useCallback((item) => {
    if (!item) return;
    if (item.physicalAvailable === false) {
      Alert.alert('Out of Stock', `${item.name} is currently out of stock.`);
      return;
    }
    if (item.onlineBookable === false) {
      Alert.alert(
        'In-Store Counter Only',
        `${item.name} is available for physical store counter purchase only. Online booking is currently disabled.`
      );
      return;
    }
    setPackModalFish(item);
    setSelectedWeightMode('1');
    setCustomWeightInput('');
    setPackModalVisible(true);
  }, []);

  const handleConfirmPackAdd = useCallback(async (weightKg) => {
    if (weightKg > CART_FISH_MAX_KG) {
      Alert.alert('Quantity Limit', CART_FISH_LIMIT_MESSAGE);
      return;
    }
    if (!packModalFish || !Number.isFinite(weightKg) || weightKg <= 0) {
      Alert.alert('Invalid Weight', 'Please enter a valid weight greater than 0 kg.');
      return;
    }

    const itemId = packModalFish.fishId || packModalFish.id;
    setAddingFishId(itemId);

    try {
      const result = await api.addToCart({
        fishId: itemId,
        quantity: parseFloat(Number(weightKg).toFixed(2)),
      });
      if (!isMountedRef.current) return;

      syncCartState(result.data, (prev) => ({
        ...prev,
        [itemId]: parseFloat(((prev[itemId] || 0) + weightKg).toFixed(2)),
      }));
      setPackModalVisible(false);
    } catch (err) {
      if (!isMountedRef.current) return;
      let msg = err.message || 'Could not add fish to cart.';
      if (err.code === 'FISH_NOT_ONLINE_BOOKABLE') {
        msg = 'Online booking is unavailable for this fish. In-store purchase only.';
      } else if (err.code === 'FISH_UNAVAILABLE') {
        msg = 'This fish is currently out of stock.';
      } else if (err.code === 'QUANTITY_EXCEEDS_LIMIT') {
        msg = CART_FISH_LIMIT_MESSAGE;
      }
      Alert.alert('Unable to Add', msg);
    } finally {
      if (isMountedRef.current) {
        setAddingFishId(null);
      }
    }
  }, [packModalFish, syncCartState]);

  const handleIncrement = useCallback(async (item) => {
    const itemId = item.fishId || item.id;
    const currentQty = Number(cartQuantities[itemId] || 0);
    const nextQty = parseFloat((currentQty + 1).toFixed(2));
    if (nextQty > CART_FISH_MAX_KG) {
      Alert.alert('Limit Reached', CART_FISH_LIMIT_MESSAGE);
      return;
    }

    setAddingFishId(itemId);
    try {
      const result = await api.updateCartQuantity({
        fishId: itemId,
        quantity: nextQty,
      });
      if (!isMountedRef.current) return;
      syncCartState(result.data, (prev) => ({ ...prev, [itemId]: nextQty }));
    } catch (err) {
      if (!isMountedRef.current) return;
      Alert.alert('Cart Update Failed', err.message || 'Unable to increase quantity.');
    } finally {
      if (isMountedRef.current) setAddingFishId(null);
    }
  }, [cartQuantities, syncCartState]);

  const handleDecrement = useCallback(async (item) => {
    const itemId = item.fishId || item.id;
    const currentQty = Number(cartQuantities[itemId] || 0);
    if (currentQty - 1 > CART_FISH_MAX_KG) {
      Alert.alert('Quantity Limit', CART_FISH_LIMIT_MESSAGE + ' Open your cart to reduce this item.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'View Cart', onPress: () => onNavigate?.('CART', { returnTo: 'HOME' }) },
      ]);
      return;
    }
    setAddingFishId(itemId);

    try {
      if (currentQty <= 1) {
        const result = await api.removeFromCart(itemId);
        if (!isMountedRef.current) return;
        syncCartState(result.data, (prev) => {
          const next = { ...prev };
          delete next[itemId];
          return next;
        });
      } else {
        const nextQty = parseFloat((currentQty - 1).toFixed(2));
        const result = await api.updateCartQuantity({
          fishId: itemId,
          quantity: nextQty,
        });
        if (!isMountedRef.current) return;
        syncCartState(result.data, (prev) => ({ ...prev, [itemId]: nextQty }));
      }
    } catch (err) {
      if (!isMountedRef.current) return;
      Alert.alert('Cart Update Failed', err.message || 'Unable to update quantity.');
    } finally {
      if (isMountedRef.current) setAddingFishId(null);
    }
  }, [cartQuantities, onNavigate, syncCartState]);

  const handleNavigateDetails = useCallback((item) => {
    if (onNavigate && item) {
      onNavigate('FISH_DETAILS', {
        fishId: item.fishId || item.id,
        fish: item,
        returnTo: 'HOME',
      });
    }
  }, [onNavigate]);

  const keyExtractor = useCallback((item) => String(item.id || item._id || item.name), []);

  // Prefer latest shell-synced customerProfile so ProfileScreen edits reflect immediately on HomeScreen
  const effectiveCustomer =
    customerProfile && typeof customerProfile === 'object'
      ? { ...(customer || {}), ...customerProfile }
      : customer;

  // Derive location label honestly from profile fields (no hardcoded fallback location)
  const customerArea =
    effectiveCustomer?.area ||
    effectiveCustomer?.address?.area ||
    effectiveCustomer?.address?.street ||
    effectiveCustomer?.address?.formatted ||
    (typeof effectiveCustomer?.address === 'string' ? effectiveCustomer.address : null) ||
    effectiveCustomer?.selectedAddress ||
    routeParams?.selectedAddress ||
    null;

  const displayLocation = customerArea ? String(customerArea).trim() : 'Set Area';
  const avatarInitial =
    effectiveCustomer?.name && String(effectiveCustomer.name).trim()
      ? String(effectiveCustomer.name).trim().charAt(0).toUpperCase()
      : 'U';

  const hasActiveSub = Boolean(subData?.hasSubscription && subData?.subscription);
  const subCreditBalance = Number(subData?.subscription?.creditBalance ?? 0);

  // Discounted catches strictly from live backend pricing metadata
  const discountedFish = useMemo(() => {
    return fishList.filter((f) => f?.pricing && f.pricing.hasDiscount);
  }, [fishList]);

  // Filtered and optionally sorted fish catalogue via production helper
  const filteredFishes = useMemo(() => {
    const filtered = filterFishCatalogue(fishList, {
      categoryId: selectedCategoryId,
      availability: availabilityFilter,
      searchQuery,
    });

    if (filterSort === 'PRICE_LOW') {
      return [...filtered].sort(
        (a, b) =>
          Number(a.pricing?.effectivePrice ?? a.unitPrice ?? 0) -
          Number(b.pricing?.effectivePrice ?? b.unitPrice ?? 0)
      );
    }
    if (filterSort === 'PRICE_HIGH') {
      return [...filtered].sort(
        (a, b) =>
          Number(b.pricing?.effectivePrice ?? b.unitPrice ?? 0) -
          Number(a.pricing?.effectivePrice ?? a.unitPrice ?? 0)
      );
    }
    return filtered;
  }, [fishList, selectedCategoryId, availabilityFilter, searchQuery, filterSort]);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (selectedCategoryId) count++;
    if (availabilityFilter !== 'ALL') count++;
    if (filterSort !== 'DEFAULT') count++;
    return count;
  }, [selectedCategoryId, availabilityFilter, filterSort]);

  const resetAllFilters = useCallback(() => {
    setSearchQuery('');
    setSelectedCategoryId(null);
    setAvailabilityFilter('ALL');
    setFilterSort('DEFAULT');
  }, []);

  const renderEmptyState = useCallback(() => {
    if (searchQuery.trim()) {
      return (
        <EmptyStateView
          emoji="🔍"
          title="No Matching Fish"
          message={`No fish found matching "${searchQuery}". Try a different search term.`}
          actionLabel="Clear Search"
          onAction={() => setSearchQuery('')}
        />
      );
    }

    if (selectedCategoryId || availabilityFilter !== 'ALL') {
      return (
        <EmptyStateView
          emoji="🏷"
          title="No Matching Catch"
          message="No fishes currently match the selected category or availability filter."
          actionLabel="Reset Filters"
          onAction={resetAllFilters}
        />
      );
    }

    return (
      <EmptyStateView
        emoji="🎣"
        title="No Fresh Fish Available Today"
        message="Morning catch delivery has not replenished counter stock yet. Pull down or tap refresh."
        actionLabel="Refresh Catalogue"
        onAction={loadAllData}
      />
    );
  }, [searchQuery, selectedCategoryId, availabilityFilter, resetAllFilters, loadAllData]);

  const renderFishItem = useCallback(({ item }) => {
    return (
      <FishCard
        item={item}
        isFav={Boolean(favorites[item.id])}
        isAdding={addingFishId === item.id}
        cartQuantity={cartQuantities[item.id] || 0}
        quantityInCart={cartQuantities[item.id] || 0}
        onToggleFav={toggleFavorite}
        onAddToCart={handleAddToCart}
        onPress={handleNavigateDetails}
        onIncrement={handleIncrement}
        onDecrement={handleDecrement}
      />
    );
  }, [
    favorites,
    addingFishId,
    cartQuantities,
    toggleFavorite,
    handleAddToCart,
    handleNavigateDetails,
    handleIncrement,
    handleDecrement,
  ]);

  const renderListHeader = useMemo(() => {
    return (
      <View>
        <DashboardBanners
          subData={subData}
          trackingData={trackingData}
          onNavigate={onNavigate}
        />
        <FlashSaleCarousel
          discountedFish={discountedFish}
          favorites={favorites}
          addingFishId={addingFishId}
          cartQuantities={cartQuantities}
          onToggleFav={toggleFavorite}
          onAddToCart={handleAddToCart}
          onIncrement={handleIncrement}
          onDecrement={handleDecrement}
          onNavigate={handleNavigateDetails}
        />
        <PreviouslyBoughtCarousel
          items={[]}
          favorites={favorites}
          cartQuantities={cartQuantities}
          onToggleFav={toggleFavorite}
          onAddToCart={handleAddToCart}
          onIncrement={handleIncrement}
          onDecrement={handleDecrement}
          onNavigate={handleNavigateDetails}
        />
        <CatalogueHeaderControls
          categories={categories}
          selectedCategoryId={selectedCategoryId}
          onSelectCategory={setSelectedCategoryId}
          availabilityFilter={availabilityFilter}
          onSelectAvailability={setAvailabilityFilter}
          totalCount={filteredFishes.length}
          activeFilterCount={activeFilterCount}
          onOpenFilterModal={() => setFilterModalVisible(true)}
        />
      </View>
    );
  }, [
    subData,
    trackingData,
    onNavigate,
    discountedFish,
    favorites,
    addingFishId,
    cartQuantities,
    toggleFavorite,
    handleAddToCart,
    handleIncrement,
    handleDecrement,
    handleNavigateDetails,
    categories,
    selectedCategoryId,
    availabilityFilter,
    filteredFishes.length,
    activeFilterCount,
  ]);

  const renderEmptyComponent = useMemo(() => {
    if (loading) {
      return <LoadingSkeleton count={4} />;
    }
    if (error) {
      return (
        <ErrorStateView
          title="Unable to load today's fish."
          message={error}
          onRetry={loadAllData}
        />
      );
    }
    return renderEmptyState();
  }, [loading, error, loadAllData, renderEmptyState]);

  const renderFooter = useMemo(() => {
    if (loading || error || filteredFishes.length === 0) {
      return <View style={styles.footerSpacing} />;
    }
    return (
      <View style={styles.footerContainer}>
        {Boolean(selectedCategoryId) && (
          <TouchableOpacity
            style={styles.showMoreBtn}
            onPress={() => setSelectedCategoryId(null)}
            activeOpacity={0.85}
            accessibilityRole="button"
          >
            <Text style={styles.showMoreBtnText}>View All Fishes</Text>
          </TouchableOpacity>
        )}
        <View style={styles.footerSpacing} />
      </View>
    );
  }, [loading, error, filteredFishes.length, selectedCategoryId]);

  const totalCartItems = cartSummary?.totalItems ?? cartCount ?? 0;
  const totalCartAmount = useMemo(() => {
    if (typeof cartSummary?.totalAmount === 'number') {
      return cartSummary.totalAmount;
    }
    return Object.entries(cartQuantities).reduce((sum, [id, qty]) => {
      const fish = fishList.find((f) => f.id === id);
      const effectivePrice = Number(fish?.pricing?.effectivePrice ?? fish?.unitPrice ?? 0);
      return sum + effectivePrice * Number(qty || 0);
    }, 0);
  }, [cartSummary?.totalAmount, cartQuantities, fishList]);

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor="#164682" />

      {/* 1. GRADIENT HEADER WITH LOGO, LOCATION, SUBSCRIPTION PILL & SEARCH */}
      <View style={styles.gradientHeaderWrapper}>
        <Image
          source={require('../assets/home_gradient.png')}
          style={StyleSheet.absoluteFillObject}
          resizeMode="stretch"
        />

        <View style={styles.headerTransparent}>
          <View style={styles.brandRow}>
            <View style={styles.headerLogoCard}>
              <Image
                source={require('../assets/logo.png')}
                style={styles.headerLogoImage}
                resizeMode="contain"
              />
            </View>
            <TouchableOpacity
              style={styles.locationPill}
              onPress={() => onNavigate && onNavigate('PROFILE', { returnTo: 'HOME' })}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel={`Delivery or pickup area: ${displayLocation}`}
            >
              <LocationPinIcon size={12} color="#FFFFFF" />
              <Text style={styles.locationPillText} numberOfLines={1}>
                {displayLocation}
              </Text>
            </TouchableOpacity>
          </View>

          <View style={styles.headerRightActions}>
            <TouchableOpacity
              style={hasActiveSub ? styles.balancePill : styles.savePill}
              onPress={() => onNavigate && onNavigate('SUBSCRIPTION', { returnTo: 'HOME' })}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel={hasActiveSub ? `Wallet balance ₹${subCreditBalance}` : 'View PondFish Club Pass'}
            >
              <Text style={hasActiveSub ? styles.balancePillText : styles.savePillText}>
                {hasActiveSub ? `₹${subCreditBalance.toFixed(0)}` : 'Save 20%'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.profileBtn}
              onPress={() => onNavigate && onNavigate('PROFILE', { returnTo: 'HOME' })}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel="View Profile"
            >
              <Text style={styles.profileBtnText}>{avatarInitial}</Text>
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.searchWrapperTransparent}>
          <View style={styles.searchBox}>
            <SearchIcon size={18} color="#1E56A0" />
            <TextInput
              style={styles.searchInput}
              placeholder='Search "pomfret, rohu, prawns"...'
              placeholderTextColor="#64748B"
              value={searchQuery}
              onChangeText={setSearchQuery}
              returnKeyType="search"
              autoCorrect={false}
              accessibilityLabel="Search fish catalogue"
            />
            {Boolean(searchQuery) && (
              <TouchableOpacity
                onPress={() => setSearchQuery('')}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityRole="button"
                accessibilityLabel="Clear search"
              >
                <Text style={styles.clearSearchText}>✕</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      </View>

      {/* 2. VIRTUALIZED 2-COLUMN FISH CATALOGUE */}
      <FlatList
        data={loading || error ? [] : filteredFishes}
        keyExtractor={keyExtractor}
        numColumns={2}
        columnWrapperStyle={filteredFishes.length > 0 ? styles.gridRow : undefined}
        contentContainerStyle={styles.scrollBody}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            tintColor="#1E56A0"
            colors={['#1E56A0']}
          />
        }
        ListHeaderComponent={renderListHeader}
        ListEmptyComponent={renderEmptyComponent}
        ListFooterComponent={renderFooter}
        renderItem={renderFishItem}
        initialNumToRender={6}
        maxToRenderPerBatch={6}
        windowSize={5}
        removeClippedSubviews={Platform.OS === 'android'}
      />

      {/* 3. PERSISTENT STICKY CART BAR (No duplicate overlapping FAB) */}
      {totalCartItems > 0 && (
        <View style={styles.stickyCartBar}>
          <View style={styles.stickyCartInfo}>
            <View style={styles.stickyCartIconBox}>
              <CartIcon size={18} color="#FFFFFF" />
            </View>
            <View>
              <Text style={styles.stickyCartTitle}>
                {totalCartItems} {totalCartItems === 1 ? 'item' : 'items'} • ₹{Number(totalCartAmount || 0).toFixed(0)}
              </Text>
              <Text style={styles.stickyCartSubtitle}>
                Dressed & prepared fresh at counter
              </Text>
            </View>
          </View>
          <TouchableOpacity
            style={styles.stickyCartCta}
            onPress={() => onNavigate && onNavigate('CART')}
            activeOpacity={0.88}
            accessibilityRole="button"
            accessibilityLabel={`View basket with ${totalCartItems} items`}
          >
            <Text style={styles.stickyCartCtaText}>View Basket →</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* 4. FILTER & SORT BOTTOM SHEET MODAL */}
      <Modal
        visible={filterModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setFilterModalVisible(false)}
      >
        <TouchableOpacity
          style={styles.modalOverlay}
          activeOpacity={1}
          onPress={() => setFilterModalVisible(false)}
        >
          <TouchableOpacity
            style={styles.modalContent}
            activeOpacity={1}
            onPress={(e) => e.stopPropagation()}
          >
            <View style={styles.modalHandle} />
            <View style={styles.modalHeaderRow}>
              <Text style={styles.modalTitle}>Filter & Sort Catches</Text>
              <TouchableOpacity onPress={resetAllFilters} accessibilityRole="button">
                <Text style={styles.modalResetText}>Reset All</Text>
              </TouchableOpacity>
            </View>

            <Text style={styles.filterSectionTitle}>Category</Text>
            <View style={styles.filterChipRow}>
              <TouchableOpacity
                style={[styles.filterChip, selectedCategoryId === null && styles.filterChipActive]}
                onPress={() => setSelectedCategoryId(null)}
              >
                <Text style={[styles.filterChipText, selectedCategoryId === null && styles.filterChipTextActive]}>
                  All Fish
                </Text>
              </TouchableOpacity>
              {categories.map((cat) => {
                const isSelected = selectedCategoryId === cat.id;
                return (
                  <TouchableOpacity
                    key={cat.id}
                    style={[styles.filterChip, isSelected && styles.filterChipActive]}
                    onPress={() => setSelectedCategoryId(isSelected ? null : cat.id)}
                  >
                    <Text style={[styles.filterChipText, isSelected && styles.filterChipTextActive]}>
                      {cat.name}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={styles.filterSectionTitle}>Availability</Text>
            <View style={styles.filterChipRow}>
              {[
                { label: 'All Catches', val: 'ALL' },
                { label: 'Online Bookable', val: 'BOOKABLE' },
                { label: 'In-Store Only', val: 'IN_STORE' },
                { label: 'Discount Offers', val: 'DISCOUNT' },
              ].map((chip) => (
                <TouchableOpacity
                  key={chip.val}
                  style={[styles.filterChip, availabilityFilter === chip.val && styles.filterChipActive]}
                  onPress={() => setAvailabilityFilter(chip.val)}
                >
                  <Text
                    style={[
                      styles.filterChipText,
                      availabilityFilter === chip.val && styles.filterChipTextActive,
                    ]}
                  >
                    {chip.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={styles.filterSectionTitle}>Sort By</Text>
            <View style={styles.filterChipRow}>
              {[
                { label: 'Default', val: 'DEFAULT' },
                { label: 'Price: Low to High', val: 'PRICE_LOW' },
                { label: 'Price: High to Low', val: 'PRICE_HIGH' },
              ].map((chip) => (
                <TouchableOpacity
                  key={chip.val}
                  style={[styles.filterChip, filterSort === chip.val && styles.filterChipActive]}
                  onPress={() => setFilterSort(chip.val)}
                >
                  <Text
                    style={[
                      styles.filterChipText,
                      filterSort === chip.val && styles.filterChipTextActive,
                    ]}
                  >
                    {chip.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <TouchableOpacity
              style={styles.modalApplyBtn}
              onPress={() => setFilterModalVisible(false)}
              accessibilityRole="button"
            >
              <Text style={styles.modalApplyBtnText}>Apply Filters</Text>
            </TouchableOpacity>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>

      {/* 5. QUANTITY & PACK SELECTOR BOTTOM SHEET */}
      <Modal
        visible={packModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setPackModalVisible(false)}
      >
        <TouchableOpacity
          style={styles.modalBackdrop}
          activeOpacity={1}
          onPress={() => setPackModalVisible(false)}
        >
          <TouchableOpacity
            style={styles.packModalContainer}
            activeOpacity={1}
            onPress={(e) => e.stopPropagation()}
          >
            <View style={styles.modalHandle} />

            {packModalFish && (() => {
              const effectivePrice = Number(packModalFish.pricing?.effectivePrice ?? packModalFish.unitPrice ?? 0);
              const hasOffer = Boolean(packModalFish.pricing?.hasDiscount);
              const originalRate = hasOffer
                ? Number(packModalFish.pricing?.basePrice ?? effectivePrice)
                : effectivePrice;

              const weightPresets = [
                { id: '1', weight: 1, label: '1 kg', serves: 'Serves 3-4', isPopular: true },
                { id: '1.5', weight: 1.5, label: '1.5 kg', serves: 'Serves 5-6' },
                { id: '2', weight: 2, label: '2 kg', serves: 'Family Pack' },
                { id: 'custom', weight: null, label: 'Custom', serves: 'Enter kg' },
              ];

              let activeWeightKg = 1;
              if (selectedWeightMode === 'custom') {
                const parsed = parseFloat(customWeightInput);
                activeWeightKg = !Number.isFinite(parsed) || parsed <= 0 ? 0 : parsed;
              } else if (selectedWeightMode === '1.5') {
                activeWeightKg = 1.5;
              } else if (selectedWeightMode === '2') {
                activeWeightKg = 2;
              }

              const totalPrice = Math.round(effectivePrice * activeWeightKg);
              const isValidWeight = activeWeightKg > 0 && activeWeightKg <= CART_FISH_MAX_KG;
              const isBusy = addingFishId === (packModalFish.fishId || packModalFish.id);
              const ctaText = isValidWeight
                ? `Add to Cart (${activeWeightKg} kg) • ₹${totalPrice}`
                : activeWeightKg > CART_FISH_MAX_KG
                ? 'Max ' + CART_FISH_MAX_KG + ' kg per fish'
                : 'Enter Weight in kg';

              return (
                <View>
                  <View style={styles.packHeaderRow}>
                    <OptimizedFishImage
                      uri={packModalFish.imageUrl}
                      style={styles.packThumbImage}
                      resizeMode="contain"
                    />
                    <View style={styles.packHeaderText}>
                      <Text style={styles.packFishName} numberOfLines={1}>
                        {packModalFish.name}
                      </Text>
                      {Boolean(packModalFish.teluguName) && (
                        <Text style={styles.packFishTelugu}>{packModalFish.teluguName}</Text>
                      )}
                      <Text style={styles.packBaseRate}>
                        ₹{effectivePrice} / 1 kg net
                      </Text>
                    </View>
                    <TouchableOpacity
                      onPress={() => setPackModalVisible(false)}
                      style={styles.modalCloseBtn}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      accessibilityRole="button"
                      accessibilityLabel="Close weight selector"
                    >
                      <Text style={styles.modalCloseBtnText}>✕</Text>
                    </TouchableOpacity>
                  </View>

                  <Text style={styles.packSectionLabel}>SELECT WEIGHT</Text>

                  <View style={styles.weightGrid}>
                    {weightPresets.map((opt) => {
                      const isSelected = selectedWeightMode === opt.id;
                      const optPrice = opt.weight ? Math.round(effectivePrice * opt.weight) : null;
                      const optOrigPrice =
                        opt.weight && hasOffer && originalRate > effectivePrice
                          ? Math.round(originalRate * opt.weight)
                          : null;

                      return (
                        <TouchableOpacity
                          key={opt.id}
                          style={[styles.weightCard, isSelected && styles.weightCardActive]}
                          onPress={() => setSelectedWeightMode(opt.id)}
                          activeOpacity={0.8}
                        >
                          {opt.isPopular && (
                            <View style={styles.popularBadge}>
                              <Text style={styles.popularBadgeText}>MOST POPULAR</Text>
                            </View>
                          )}
                          <Text style={[styles.weightCardLabel, isSelected && styles.weightCardLabelActive]}>
                            {opt.label}
                          </Text>
                          <Text style={styles.weightCardServes}>{opt.serves}</Text>
                          <View style={styles.weightPriceRow}>
                            {optPrice !== null ? (
                              <>
                                <Text style={[styles.weightCardPrice, isSelected && styles.weightCardPriceActive]}>
                                  ₹{optPrice}
                                </Text>
                                {optOrigPrice !== null && (
                                  <Text style={styles.weightCardOriginalPrice}>₹{optOrigPrice}</Text>
                                )}
                              </>
                            ) : (
                              <Text style={[styles.weightCardPrice, isSelected && styles.weightCardPriceActive]}>
                                ₹{effectivePrice}/kg
                              </Text>
                            )}
                          </View>
                        </TouchableOpacity>
                      );
                    })}
                  </View>

                  {selectedWeightMode === 'custom' && (
                    <View style={styles.customWeightContainer}>
                      <Text style={styles.customWeightPrompt}>Custom Weight in kg:</Text>
                      <View style={styles.customInputWrapper}>
                        <TextInput
                          style={styles.customWeightInput}
                          placeholder="e.g. 0.5, 1.25, 2.5"
                          placeholderTextColor="#94A3B8"
                          keyboardType="decimal-pad"
                          value={customWeightInput}
                          onChangeText={setCustomWeightInput}
                          autoFocus
                        />
                        <View style={styles.kgSuffixBadge}>
                          <Text style={styles.kgSuffixText}>kg</Text>
                        </View>
                      </View>
                    </View>
                  )}

                  <TouchableOpacity
                    style={[
                      styles.fullWidthAddCta,
                      (!isValidWeight || isBusy) && styles.fullWidthAddCtaDisabled,
                    ]}
                    onPress={() => handleConfirmPackAdd(activeWeightKg)}
                    disabled={!isValidWeight || isBusy}
                    activeOpacity={0.88}
                    accessibilityRole="button"
                  >
                    {isBusy ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <Text style={styles.fullWidthAddCtaText}>{ctaText}</Text>
                    )}
                  </TouchableOpacity>
                </View>
              );
            })()}
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>
    </View>
  );
}

/**
 * Compact factual subscription quota & active harbor replenishment banners.
 * Rendered only when verified API state exists.
 */
const DashboardBanners = React.memo(function DashboardBanners({ subData, trackingData, onNavigate }) {
  const hasSub = Boolean(subData?.hasSubscription && subData.subscription);
  const hasTracking = Boolean(trackingData?.active && trackingData?.truckNumber);

  if (!hasSub && !hasTracking) {
    return null;
  }

  return (
    <View style={styles.bannersWrapper}>
      {hasSub && (
        <TouchableOpacity
          style={styles.quotaBanner}
          onPress={() => onNavigate && onNavigate('SUBSCRIPTION', { returnTo: 'HOME' })}
          activeOpacity={0.88}
          accessibilityRole="button"
          accessibilityLabel="View subscription quota"
        >
          <View style={styles.quotaMedalCircle}>
            <MedalIcon size={16} color={Colors.warning} />
          </View>
          <View style={{ flex: 1, paddingHorizontal: 8 }}>
            <Text style={styles.quotaTitle}>
              {subData.subscription.planTitle || 'Club Member'}: {subData.subscription.weeklyRemainingKg ?? 0} kg quota remaining
            </Text>
            <Text style={styles.quotaSubtitle}>
              {subData.subscription.weeklyUsedKg ?? subData.subscription.weeklyClaimedKg ?? 0} kg claimed • {subData.subscription.daysRemaining ?? '—'} days plan left
            </Text>
          </View>
          <View style={styles.rechargeBtn}>
            <Text style={styles.rechargeBtnText}>Manage</Text>
          </View>
        </TouchableOpacity>
      )}

      {hasTracking && (
        <TouchableOpacity
          style={styles.liveTruckCard}
          onPress={() =>
            onNavigate &&
            onNavigate('LIVE_TRACKING', {
              journeyId: trackingData.journeyId || trackingData.id || null,
              returnTo: 'HOME',
            })
          }
          activeOpacity={0.9}
          accessibilityRole="button"
        >
          <View style={styles.truckCardTopRow}>
            <View style={styles.truckLiveBadge}>
              <View style={styles.greenPulseDot} />
              <TruckIcon size={14} color="#FFFFFF" />
              <Text style={styles.truckLiveText}>
                Fresh Catch Supply #{trackingData.truckNumber}
              </Text>
            </View>
            <View style={styles.etaPill}>
              <Text style={styles.etaPillText}>En Route</Text>
            </View>
          </View>

          <View style={styles.truckCardMidRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.truckFarmTitle}>
                {trackingData.origin?.name
                  ? `Departed ${trackingData.origin.name}`
                  : 'Harbor replenishment en route'}
              </Text>
              <Text style={styles.truckDestSubtitle}>
                Destination: {trackingData.destination?.name || 'Retail Store Counter'}
              </Text>
            </View>
            <View style={styles.trackLiveBtn}>
              <Text style={styles.trackLiveBtnText}>Track Supply →</Text>
            </View>
          </View>
        </TouchableOpacity>
      )}
    </View>
  );
});

/**
 * Live Offers carousel driven exclusively by real discounted items returned from `/api/v1/customer/fish`.
 */
const FlashSaleCarousel = React.memo(function FlashSaleCarousel({
  discountedFish,
  addingFishId,
  cartQuantities = {},
  onAddToCart,
  onIncrement,
  onDecrement,
  onNavigate,
}) {
  if (!discountedFish || discountedFish.length === 0) return null;

  return (
    <View style={styles.offersSection}>
      <View style={styles.offersSectionHeader}>
        <View style={styles.flashHeaderLeft}>
          <View style={styles.flashIconCircle}>
            <TagIcon size={14} color="#D90429" />
          </View>
          <Text style={styles.offersSectionTitle}>Today's Special Offers</Text>
        </View>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.offersScrollList}
      >
        {discountedFish.map((item) => {
          const effectivePrice = Number(item.pricing?.effectivePrice ?? item.unitPrice ?? 0);
          const originalPrice = Number(item.pricing?.basePrice ?? item.unitPrice ?? effectivePrice);
          const savings = Math.max(0, parseFloat((originalPrice - effectivePrice).toFixed(2)));
          const discountPercent =
            item.pricing?.discount?.percent ??
            (originalPrice > 0 ? Math.round((savings / originalPrice) * 100) : 0);
          const discountLabel =
            discountPercent > 0
              ? `${discountPercent}% OFF`
              : item.pricing?.discount?.flatAmount
              ? `₹${Math.round(Number(item.pricing.discount.flatAmount))} OFF`
              : 'OFFER';

          const qty = cartQuantities[item.id] || 0;
          const isAvailable = item.physicalAvailable !== false && item.onlineBookable !== false;
          const isBusy = addingFishId === item.id;

          return (
            <View key={item.id} style={styles.offerCardVertical}>
              <View style={styles.offerDiscountBadge}>
                <Text style={styles.offerDiscountBadgeText}>{discountLabel}</Text>
              </View>

              <TouchableOpacity
                onPress={() => onNavigate(item)}
                style={styles.offerImageBox}
                activeOpacity={0.9}
              >
                <OptimizedFishImage
                  uri={item.imageUrl}
                  style={styles.offerFishImage}
                  resizeMode="contain"
                />
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => onNavigate(item)}
                activeOpacity={0.85}
                style={styles.offerTitleBox}
              >
                <Text style={styles.offerFishName} numberOfLines={1}>{item.name}</Text>
                {Boolean(item.categoryName) && (
                  <Text style={styles.offerFishCategory} numberOfLines={1}>{item.categoryName}</Text>
                )}
              </TouchableOpacity>

              <View style={styles.offerActionRow}>
                <View style={styles.offerPriceBlock}>
                  {savings > 0 && (
                    <View style={styles.offerStrikeRow}>
                      <View style={styles.offerStrikeBox}>
                        <Text style={styles.offerStrikeText}>₹{originalPrice}</Text>
                        <View style={styles.offerRedLine} />
                      </View>
                      <View style={styles.offerSavePill}>
                        <Text style={styles.offerSavePillText}>Save ₹{savings}</Text>
                      </View>
                    </View>
                  )}

                  <View style={styles.offerPriceLine}>
                    <Text style={styles.offerPriceVal}>₹{effectivePrice}</Text>
                    <Text style={styles.offerPriceUnit}>/kg</Text>
                  </View>
                </View>

                {qty > 0 && isAvailable ? (
                  <View style={styles.stepperContainer}>
                    <TouchableOpacity
                      onPress={() => onDecrement(item)}
                      disabled={isBusy}
                      style={styles.stepperBtn}
                      hitSlop={{ top: 8, bottom: 8, left: 6, right: 4 }}
                      accessibilityRole="button"
                    >
                      <MinusIcon size={12} color="#0F2C59" />
                    </TouchableOpacity>
                    <View style={styles.stepperQtyBox}>
                      <Text style={styles.stepperQtyText}>{qty}</Text>
                    </View>
                    <TouchableOpacity
                      onPress={() => onIncrement(item)}
                      disabled={isBusy}
                      style={styles.stepperBtn}
                      hitSlop={{ top: 8, bottom: 8, left: 4, right: 6 }}
                      accessibilityRole="button"
                    >
                      <PlusIcon size={12} color="#0F2C59" />
                    </TouchableOpacity>
                  </View>
                ) : (
                  <TouchableOpacity
                    style={[styles.offerAddBtn, !isAvailable && styles.offerAddBtnDisabled]}
                    onPress={() => onAddToCart(item)}
                    disabled={!isAvailable || isBusy}
                    activeOpacity={0.85}
                    accessibilityRole="button"
                  >
                    <Text style={styles.offerAddBtnText}>
                      {item.physicalAvailable === false ? 'Sold Out' : item.onlineBookable === false ? 'In Store' : '+ ADD'}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
});

/**
 * Renders verified previous purchases when supplied by customer order history; hidden otherwise.
 */
const PreviouslyBoughtCarousel = React.memo(function PreviouslyBoughtCarousel({
  items = [],
  addingFishId,
  cartQuantities = {},
  onAddToCart,
  onIncrement,
  onDecrement,
  onNavigate,
}) {
  if (!Array.isArray(items) || items.length === 0) return null;

  return (
    <View style={styles.offersSection}>
      <View style={styles.offersSectionHeader}>
        <Text style={styles.offersSectionTitle}>Order Again</Text>
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.offersScrollList}
      >
        {items.map((item) => {
          const qty = cartQuantities[item.id] || 0;
          const isAvailable = item.physicalAvailable !== false && item.onlineBookable !== false;
          const isBusy = addingFishId === item.id;
          return (
            <View key={`prev-${item.id}`} style={styles.offerCardVertical}>
              <TouchableOpacity onPress={() => onNavigate(item)} style={styles.offerImageBox}>
                <OptimizedFishImage uri={item.imageUrl} style={styles.offerFishImage} resizeMode="contain" />
              </TouchableOpacity>
              <Text style={styles.offerFishName} numberOfLines={1}>{item.name}</Text>
              <View style={styles.offerActionRow}>
                <Text style={styles.offerPriceVal}>
                  ₹{Number(item.pricing?.effectivePrice ?? item.unitPrice ?? 0)}
                </Text>
                {qty > 0 && isAvailable ? (
                  <View style={styles.stepperContainer}>
                    <TouchableOpacity onPress={() => onDecrement(item)} disabled={isBusy} style={styles.stepperBtn}>
                      <MinusIcon size={12} color="#0F2C59" />
                    </TouchableOpacity>
                    <View style={styles.stepperQtyBox}>
                      <Text style={styles.stepperQtyText}>{qty}</Text>
                    </View>
                    <TouchableOpacity onPress={() => onIncrement(item)} disabled={isBusy} style={styles.stepperBtn}>
                      <PlusIcon size={12} color="#0F2C59" />
                    </TouchableOpacity>
                  </View>
                ) : (
                  <TouchableOpacity
                    style={[styles.offerAddBtn, !isAvailable && styles.offerAddBtnDisabled]}
                    onPress={() => onAddToCart(item)}
                    disabled={!isAvailable || isBusy}
                  >
                    <Text style={styles.offerAddBtnText}>+ ADD</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
});

/**
 * Catalogue Header Controls: live API category pills + filter sheet trigger.
 */
const CatalogueHeaderControls = React.memo(function CatalogueHeaderControls({
  categories = [],
  selectedCategoryId,
  onSelectCategory,
  availabilityFilter,
  onSelectAvailability,
  totalCount = 0,
  activeFilterCount = 0,
  onOpenFilterModal,
}) {
  const availabilityTabs = [
    { key: 'ALL', label: 'All Catch' },
    { key: 'BOOKABLE', label: 'Online Bookable' },
    { key: 'IN_STORE', label: 'In-Store Only' },
    { key: 'DISCOUNT', label: 'Offers' },
  ];

  return (
    <View style={styles.catalogueControlsWrap}>
      {categories.length > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.categoryPillsRow}
        >
          <TouchableOpacity
            style={[styles.categoryPill, selectedCategoryId === null && styles.categoryPillActive]}
            onPress={() => onSelectCategory(null)}
            activeOpacity={0.8}
          >
            <Text style={[styles.categoryPillText, selectedCategoryId === null && styles.categoryPillTextActive]}>
              All Fish
            </Text>
          </TouchableOpacity>
          {categories.map((cat) => {
            const active = selectedCategoryId === cat.id;
            return (
              <TouchableOpacity
                key={cat.id}
                style={[styles.categoryPill, active && styles.categoryPillActive]}
                onPress={() => onSelectCategory(active ? null : cat.id)}
                activeOpacity={0.8}
              >
                <Text style={[styles.categoryPillText, active && styles.categoryPillTextActive]}>
                  {cat.name}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      )}

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.availabilityPillsRow}
      >
        {availabilityTabs.map((tab) => {
          const active = availabilityFilter === tab.key;
          return (
            <TouchableOpacity
              key={tab.key}
              style={[styles.availPill, active && styles.availPillActive]}
              onPress={() => onSelectAvailability(tab.key)}
              activeOpacity={0.8}
            >
              <Text style={[styles.availPillText, active && styles.availPillTextActive]}>
                {tab.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      <View style={styles.catalogueHeaderBar}>
        <Text style={styles.catalogueHeaderTitle}>
          Daily Fresh Harvest ({totalCount})
        </Text>

        <TouchableOpacity
          style={[styles.filterToggleBtn, activeFilterCount > 0 && styles.filterToggleBtnActive]}
          onPress={onOpenFilterModal}
          activeOpacity={0.85}
          accessibilityRole="button"
        >
          <Text
            style={[
              styles.filterToggleBtnText,
              activeFilterCount > 0 && styles.filterToggleBtnTextActive,
            ]}
          >
            Filter
          </Text>
          {activeFilterCount > 0 && (
            <View style={styles.filterBadgeCircle}>
              <Text style={styles.filterBadgeText}>{activeFilterCount}</Text>
            </View>
          )}
        </TouchableOpacity>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  gradientHeaderWrapper: {
    position: 'relative',
    backgroundColor: '#164682',
    overflow: 'hidden',
  },
  headerTransparent: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? 10 : 6,
    paddingBottom: 6,
    backgroundColor: 'transparent',
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 8,
  },
  headerLogoCard: {
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    marginRight: 8,
    elevation: 2,
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerLogoImage: {
    width: 66,
    height: 32,
  },
  locationPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.32)',
    maxWidth: 140,
  },
  locationPillText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#FFFFFF',
    marginLeft: 4,
  },
  headerRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  balancePill: {
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 16,
    marginRight: 8,
    elevation: 2,
  },
  balancePillText: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#1E56A0',
  },
  savePill: {
    backgroundColor: '#059669',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 16,
    marginRight: 8,
  },
  savePillText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  profileBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 2,
  },
  profileBtnText: {
    color: '#1E56A0',
    fontWeight: '800',
    fontSize: 13,
  },
  searchWrapperTransparent: {
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 14,
    backgroundColor: 'transparent',
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 44,
    elevation: 3,
  },
  searchInput: {
    flex: 1,
    marginLeft: 8,
    fontSize: 13,
    color: '#0F2C59',
  },
  clearSearchText: {
    fontSize: 14,
    color: '#64748B',
    paddingHorizontal: 6,
  },
  scrollBody: {
    paddingBottom: 96,
  },
  gridRow: {
    paddingHorizontal: 8,
    justifyContent: 'space-between',
  },
  bannersWrapper: {
    paddingHorizontal: 14,
    paddingTop: 12,
    gap: 8,
  },
  quotaBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 12,
    padding: 10,
  },
  quotaMedalCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#FEF3C7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  quotaTitle: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#0F2C59',
  },
  quotaSubtitle: {
    fontSize: 11,
    color: '#475569',
    marginTop: 1,
  },
  rechargeBtn: {
    backgroundColor: '#1E56A0',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  rechargeBtnText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  liveTruckCard: {
    backgroundColor: '#0A1C33',
    borderRadius: 14,
    padding: 12,
  },
  truckCardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  truckLiveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  greenPulseDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#10B981',
  },
  truckLiveText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  etaPill: {
    backgroundColor: '#065F46',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  etaPillText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '700',
  },
  truckCardMidRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  truckFarmTitle: {
    color: '#E2E8F0',
    fontSize: 12.5,
    fontWeight: '700',
  },
  truckDestSubtitle: {
    color: '#94A3B8',
    fontSize: 11,
    marginTop: 2,
  },
  trackLiveBtn: {
    backgroundColor: '#0284C7',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  trackLiveBtnText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  offersSection: {
    marginTop: 14,
    marginBottom: 4,
  },
  offersSectionHeader: {
    paddingHorizontal: 14,
    marginBottom: 8,
  },
  flashHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  flashIconCircle: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: '#FEE2E2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  offersSectionTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F2C59',
  },
  offersScrollList: {
    paddingHorizontal: 12,
    paddingBottom: 6,
  },
  offerCardVertical: {
    width: 176,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: '#F59E0B',
    padding: 10,
    paddingTop: 14,
    marginHorizontal: 4,
    elevation: 3,
    position: 'relative',
    overflow: 'hidden',
  },
  offerDiscountBadge: {
    position: 'absolute',
    top: 0,
    left: 0,
    backgroundColor: '#D90429',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderBottomRightRadius: 12,
    zIndex: 10,
  },
  offerDiscountBadgeText: {
    color: '#FFFFFF',
    fontSize: 10.5,
    fontWeight: '800',
  },
  offerImageBox: {
    width: '100%',
    aspectRatio: 1.35,
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  offerFishImage: {
    width: '100%',
    height: '100%',
  },
  offerTitleBox: {
    minHeight: 34,
    justifyContent: 'center',
    marginBottom: 6,
  },
  offerFishName: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#0F2C59',
  },
  offerFishCategory: {
    fontSize: 10.5,
    color: '#64748B',
    marginTop: 1,
    fontWeight: '500',
  },
  offerActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  offerPriceBlock: {
    flexDirection: 'column',
  },
  offerStrikeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 2,
  },
  offerStrikeBox: {
    position: 'relative',
    marginRight: 5,
  },
  offerStrikeText: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '700',
  },
  offerRedLine: {
    position: 'absolute',
    top: '50%',
    left: 0,
    right: 0,
    height: 1.5,
    backgroundColor: '#DC2626',
  },
  offerSavePill: {
    backgroundColor: '#E6F8F0',
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 3,
  },
  offerSavePillText: {
    fontSize: 9.5,
    fontWeight: '800',
    color: '#0D824D',
  },
  offerPriceLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  offerPriceVal: {
    fontSize: 15,
    fontWeight: '900',
    color: '#0F2C59',
  },
  offerPriceUnit: {
    fontSize: 10,
    fontWeight: '700',
    color: '#64748B',
  },
  offerAddBtn: {
    backgroundColor: '#0F2C59',
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    minWidth: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
  offerAddBtnDisabled: {
    backgroundColor: '#94A3B8',
  },
  offerAddBtnText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  stepperContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F1F5F9',
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    height: 28,
  },
  stepperBtn: {
    paddingHorizontal: 6,
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperQtyBox: {
    minWidth: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperQtyText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#0F2C59',
  },
  catalogueControlsWrap: {
    marginTop: 10,
  },
  categoryPillsRow: {
    paddingHorizontal: 14,
    paddingBottom: 8,
    gap: 8,
  },
  categoryPill: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 18,
  },
  categoryPillActive: {
    backgroundColor: '#1E56A0',
    borderColor: '#1E56A0',
  },
  categoryPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#334155',
  },
  categoryPillTextActive: {
    color: '#FFFFFF',
  },
  availabilityPillsRow: {
    paddingHorizontal: 14,
    paddingBottom: 6,
    gap: 8,
  },
  availPill: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 14,
  },
  availPillActive: {
    backgroundColor: '#0A1C33',
  },
  availPillText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#475569',
  },
  availPillTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  catalogueHeaderBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 14,
    marginTop: 6,
    marginBottom: 10,
  },
  catalogueHeaderTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F2C59',
  },
  filterToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
  },
  filterToggleBtnActive: {
    borderColor: '#1E56A0',
    backgroundColor: '#EFF6FF',
  },
  filterToggleBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#0F2C59',
  },
  filterToggleBtnTextActive: {
    color: '#1E56A0',
  },
  filterBadgeCircle: {
    backgroundColor: '#1E56A0',
    width: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 6,
  },
  filterBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '800',
  },
  footerContainer: {
    paddingHorizontal: 16,
    paddingTop: 8,
    alignItems: 'center',
  },
  showMoreBtn: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 10,
    marginBottom: 8,
  },
  showMoreBtnText: {
    color: '#1E56A0',
    fontSize: 13,
    fontWeight: '700',
  },
  footerSpacing: {
    height: 24,
  },
  stickyCartBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: '#0A1C33',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
  },
  stickyCartInfo: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  stickyCartIconBox: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#0284C7',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  stickyCartTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  stickyCartSubtitle: {
    fontSize: 11,
    color: '#CBD5E1',
    marginTop: 1,
  },
  stickyCartCta: {
    backgroundColor: '#047857',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 8,
  },
  stickyCartCtaText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '800',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(10, 28, 51, 0.45)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: Platform.OS === 'android' ? 24 : 36,
  },
  modalHandle: {
    width: 40,
    height: 4,
    backgroundColor: '#CBD5E1',
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: 14,
  },
  modalHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0A1C33',
  },
  modalResetText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#DC2626',
  },
  filterSectionTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#475569',
    marginTop: 8,
    marginBottom: 8,
  },
  filterChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginBottom: 10,
  },
  filterChip: {
    backgroundColor: '#F1F5F9',
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingVertical: 7,
    marginRight: 8,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  filterChipActive: {
    backgroundColor: '#0A1C33',
    borderColor: '#0A1C33',
  },
  filterChipText: {
    fontSize: 12,
    color: '#475569',
    fontWeight: '600',
  },
  filterChipTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  modalApplyBtn: {
    backgroundColor: '#0A1C33',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 12,
  },
  modalApplyBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.6)',
    justifyContent: 'flex-end',
  },
  packModalContainer: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    paddingBottom: Platform.OS === 'android' ? 24 : 34,
  },
  packHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
  },
  packThumbImage: {
    width: 64,
    height: 64,
    borderRadius: 12,
    backgroundColor: '#F8FAFC',
    marginRight: 14,
  },
  packHeaderText: {
    flex: 1,
  },
  packFishName: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F2C59',
  },
  packFishTelugu: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
    fontWeight: '500',
  },
  packBaseRate: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#1E56A0',
    marginTop: 3,
  },
  modalCloseBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCloseBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#475569',
  },
  packSectionLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: '#64748B',
    letterSpacing: 0.5,
    marginBottom: 12,
  },
  weightGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 10,
    marginBottom: 14,
  },
  weightCard: {
    width: '48%',
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 12,
    backgroundColor: '#F8FAFC',
    position: 'relative',
    alignItems: 'flex-start',
  },
  weightCardActive: {
    borderColor: '#1B4E8C',
    backgroundColor: '#EFF6FF',
  },
  popularBadge: {
    position: 'absolute',
    top: -9,
    right: 8,
    backgroundColor: '#1B4E8C',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 10,
  },
  popularBadgeText: {
    color: '#FFFFFF',
    fontSize: 8,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  weightCardLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: '#1E293B',
    marginBottom: 2,
    marginTop: 2,
  },
  weightCardLabelActive: {
    color: '#1B4E8C',
  },
  weightCardServes: {
    fontSize: 11,
    color: '#64748B',
    marginBottom: 6,
  },
  weightPriceRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
  },
  weightCardPrice: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
  },
  weightCardPriceActive: {
    color: '#1B4E8C',
  },
  weightCardOriginalPrice: {
    fontSize: 11.5,
    color: '#94A3B8',
    textDecorationLine: 'line-through',
  },
  customWeightContainer: {
    marginBottom: 16,
    backgroundColor: '#F1F5F9',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  customWeightPrompt: {
    fontSize: 12,
    fontWeight: '700',
    color: '#334155',
    marginBottom: 6,
  },
  customInputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: '#1B4E8C',
    overflow: 'hidden',
  },
  customWeightInput: {
    flex: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
  },
  kgSuffixBadge: {
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderLeftWidth: 1,
    borderLeftColor: '#DBEAFE',
  },
  kgSuffixText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#1B4E8C',
  },
  fullWidthAddCta: {
    width: '100%',
    backgroundColor: '#1E56A0',
    borderRadius: 14,
    paddingVertical: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fullWidthAddCtaDisabled: {
    backgroundColor: '#94A3B8',
  },
  fullWidthAddCtaText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
});
