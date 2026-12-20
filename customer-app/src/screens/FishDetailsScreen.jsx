/**
 * Screen: CP-04 – Fish Details
 * Traceability: PondFish Customer Mobile App UI Specification (CP-04) & pondfish.in Standard
 *
 * Authoritative single-fish detail view backed by `/api/v1/customer/fish/{id}`:
 * - Clean white hero image via OptimizedFishImage & factual FreshnessBadge
 * - Honest discount, savings, physical availability & online-booking status
 * - Net Weight & Portion selector computing exact kg quantity for `/api/v1/customer/cart/items`
 * - Factual counter preparation note (or species cut options when configured by backend)
 * - Live Similar Catches carousel sourced from catalogue API
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  StatusBar,
  ActivityIndicator,
  Alert,
  Platform,
  TextInput,
} from 'react-native';
import { api } from '../services/api';
import { CART_FISH_MAX_KG, CART_FISH_LIMIT_MESSAGE } from '../utils/cart-limit';
import OptimizedFishImage from '../components/OptimizedFishImage';
import FreshnessBadge from '../components/FreshnessBadge';
import CartBadgeButton from '../components/CartBadgeButton';
import ErrorStateView from '../components/ErrorStateView';
import { PlusIcon, MinusIcon } from '../components/icons/NavIcons';

const WEIGHT_OPTIONS = [
  { id: '1', weight: 1, label: '1 kg', serves: 'Serves 3-4', isPopular: true },
  { id: '1.5', weight: 1.5, label: '1.5 kg', serves: 'Serves 5-6' },
  { id: '2', weight: 2, label: '2 kg', serves: 'Family Pack' },
  { id: 'custom', weight: null, label: 'Custom', serves: 'Enter kg' },
];

function BackArrowIcon({ size = 18, color = '#FFFFFF' }) {
  return (
    <View style={{ width: size, height: size, justifyContent: 'center', alignItems: 'center' }}>
      <View
        style={{
          position: 'absolute',
          width: size * 0.65,
          height: 2,
          backgroundColor: color,
          borderRadius: 1,
          left: size * 0.18,
        }}
      />
      <View
        style={{
          position: 'absolute',
          width: size * 0.4,
          height: size * 0.4,
          borderLeftWidth: 2,
          borderTopWidth: 2,
          borderColor: color,
          transform: [{ rotate: '-45deg' }],
          left: size * 0.16,
          borderRadius: 1,
        }}
      />
    </View>
  );
}

export default function FishDetailsScreen({
  routeParams = {},
  onNavigate,
  onGoBack,
  cartCount = 0,
  onCartUpdated,
}) {
  const fishId = routeParams.fishId || routeParams.fish?.id || null;
  const initialFish = routeParams.fish || null;

  const [fish, setFish] = useState(initialFish);
  const [similarCatches, setSimilarCatches] = useState([]);
  const [loading, setLoading] = useState(!initialFish && Boolean(fishId));
  const [error, setError] = useState(null);
  const [addingToCart, setAddingToCart] = useState(false);
  const [quickAddingId, setQuickAddingId] = useState(null);
  const [quantity, setQuantity] = useState(1);

  const [selectedCut, setSelectedCut] = useState(null);
  const [selectedWeightMode, setSelectedWeightMode] = useState('1');
  const [customWeightInput, setCustomWeightInput] = useState('');

  const isMountedRef = useRef(true);
  const requestSeqRef = useRef(0);
  const abortControllerRef = useRef(null);
  const initialFishRef = useRef(initialFish);
  initialFishRef.current = initialFish;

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
    const seedFish = initialFishRef.current;
    if (!fishId) {
      if (!seedFish) {
        setError('Fish record not specified.');
        setLoading(false);
      }
      return;
    }

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    abortControllerRef.current = controller;

    const currentSeq = ++requestSeqRef.current;
    if (!seedFish) {
      setLoading(true);
    }
    setError(null);

    const signal = controller?.signal;

    try {
      const res = await api.getFishDetails(fishId, { signal });
      if (!isMountedRef.current || currentSeq !== requestSeqRef.current) return;

      if (res?.data) {
        setFish(res.data);
        if (Array.isArray(res.data.cutStyles) && res.data.cutStyles.length > 0) {
          setSelectedCut(res.data.cutStyles[0].id || res.data.cutStyles[0].name);
        }
      } else if (!seedFish) {
        setError('Fish record not found in live catalogue.');
      }
    } catch (err) {
      if (!isMountedRef.current || currentSeq !== requestSeqRef.current) return;
      if (err.code === 'API_ABORTED') return;
      if (!seedFish) {
        setError(err.message || 'Unable to load fish details.');
      }
    } finally {
      if (isMountedRef.current && currentSeq === requestSeqRef.current) {
        setLoading(false);
      }
    }

    // Fetch live similar catches concurrently (non-fatal)
    try {
      const catRes = await api.getFish({}, { signal });
      if (!isMountedRef.current || currentSeq !== requestSeqRef.current) return;
      if (Array.isArray(catRes?.data)) {
        setSimilarCatches(catRes.data.filter((f) => f && f.id !== fishId).slice(0, 8));
      }
    } catch (_) {
      // Non-fatal similar catches failure
    }
  }, [fishId]);

  // Reset form selections & re-fetch when target fish changes
  useEffect(() => {
    const seedFish = initialFishRef.current;
    setFish(seedFish);
    setSelectedWeightMode('1');
    setCustomWeightInput('');
    setQuantity(1);
    setError(null);
    if (Array.isArray(seedFish?.cutStyles) && seedFish.cutStyles.length > 0) {
      setSelectedCut(seedFish.cutStyles[0].id || seedFish.cutStyles[0].name);
    } else {
      setSelectedCut(null);
    }
    fetchDetails();
  }, [fishId, fetchDetails]);

  const goBack = useCallback(() => {
    if (onGoBack) {
      onGoBack('HOME');
      return;
    }
    const returnTarget =
      routeParams?.returnTo && routeParams.returnTo !== 'FISH_DETAILS'
        ? routeParams.returnTo
        : 'HOME';
    if (onNavigate) {
      onNavigate(returnTarget);
    }
  }, [onGoBack, onNavigate, routeParams?.returnTo]);

  if (loading && !fish) {
    return (
      <View style={styles.container}>
        <StatusBar barStyle="light-content" backgroundColor="#0A1C33" />
        <View style={styles.appBar}>
          <TouchableOpacity
            style={styles.backBtn}
            onPress={goBack}
            accessibilityRole="button"
            accessibilityLabel="Go back"
          >
            <BackArrowIcon size={18} color="#FFFFFF" />
          </TouchableOpacity>
          <CartBadgeButton count={cartCount} onPress={() => onNavigate && onNavigate('CART', { returnTo: 'FISH_DETAILS' })} />
        </View>
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color="#1E56A0" />
          <Text style={styles.loadingText}>Loading fresh catch details...</Text>
        </View>
      </View>
    );
  }

  if (error || !fish) {
    return (
      <View style={styles.container}>
        <StatusBar barStyle="light-content" backgroundColor="#0A1C33" />
        <View style={styles.appBar}>
          <TouchableOpacity
            style={styles.backBtn}
            onPress={goBack}
            accessibilityRole="button"
            accessibilityLabel="Go back"
          >
            <BackArrowIcon size={18} color="#FFFFFF" />
          </TouchableOpacity>
          <CartBadgeButton count={cartCount} onPress={() => onNavigate && onNavigate('CART', { returnTo: 'FISH_DETAILS' })} />
        </View>
        <ErrorStateView
          title="Unable to load fish details"
          message={error || 'This catch is currently unavailable.'}
          onRetry={fetchDetails}
        />
      </View>
    );
  }

  // Weight & pricing calculations (aligned directly with /api/v1/customer/cart/items `quantity` in kg)
  let activeWeightKg = 1;
  if (selectedWeightMode === 'custom') {
    const parsed = parseFloat(customWeightInput);
    activeWeightKg = !Number.isFinite(parsed) || parsed <= 0 ? 0 : parsed;
  } else if (selectedWeightMode === '1.5') {
    activeWeightKg = 1.5;
  } else if (selectedWeightMode === '2') {
    activeWeightKg = 2;
  }

  const effectiveBasePrice = Number(fish.pricing?.effectivePrice ?? fish.unitPrice ?? 0);
  const originalBasePrice = Number(fish.pricing?.basePrice ?? fish.unitPrice ?? effectiveBasePrice);
  const savingsAmount = Math.max(0, parseFloat((originalBasePrice - effectiveBasePrice).toFixed(2)));
  const hasOffer = Boolean(fish.pricing?.hasDiscount && savingsAmount > 0);
  const discountPct =
    fish.pricing?.discount?.percent ??
    (originalBasePrice > 0 ? Math.round((savingsAmount / originalBasePrice) * 100) : 0);
  const offerLabel =
    discountPct > 0
      ? `${discountPct}% OFF`
      : fish.pricing?.discount?.flatAmount
      ? `₹${Math.round(Number(fish.pricing.discount.flatAmount))} OFF`
      : 'OFFER';

  const requestedWeightKg = activeWeightKg * quantity;
  const totalWeightKg = parseFloat(requestedWeightKg.toFixed(2));
  const isAboveLimit = requestedWeightKg > CART_FISH_MAX_KG;
  const totalPrice = parseFloat((effectiveBasePrice * totalWeightKg).toFixed(2));

  const isOutOfStock = fish.physicalAvailable === false;
  const isOnlineBookable = fish.onlineBookable !== false;
  const isOrderable = !isOutOfStock && isOnlineBookable && totalWeightKg > 0 && !isAboveLimit;

  const statusPillLabel = isOutOfStock
    ? 'Out of Stock'
    : !isOnlineBookable
    ? 'In-Store Counter Only'
    : null;

  const configuredCuts = Array.isArray(fish.cutStyles) && fish.cutStyles.length > 0 ? fish.cutStyles : null;

  const handleQuickAddSimilar = async (item) => {
    if (!item || item.physicalAvailable === false) {
      Alert.alert('Out of Stock', `${item?.name || 'This fish'} is currently out of stock.`);
      return;
    }
    if (item.onlineBookable === false) {
      Alert.alert('In-Store Counter Only', `${item.name} is available for physical counter purchase only.`);
      return;
    }

    setQuickAddingId(item.id);
    try {
      const res = await api.addToCart({
        fishId: item.id,
        quantity: 1,
      });
      if (!isMountedRef.current) return;
      if (onCartUpdated && res?.data) {
        onCartUpdated(res.data);
      }
      Alert.alert('Added to Cart', `${item.name} (1 kg) added to your basket!`);
    } catch (err) {
      if (!isMountedRef.current) return;
      let msg = err.message || 'Unable to add item to cart.';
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
        setQuickAddingId(null);
      }
    }
  };

  const handleAddToCart = async () => {
    if (isOutOfStock) {
      Alert.alert('Out of Stock', `${fish.name} is currently out of stock.`);
      return;
    }
    if (!isOnlineBookable) {
      Alert.alert('In-Store Counter Only', `${fish.name} is available at our physical store counter only.`);
      return;
    }
    if (totalWeightKg <= 0) {
      Alert.alert('Invalid Weight', 'Please enter a valid weight greater than 0 kg.');
      return;
    }
    if (isAboveLimit) {
      Alert.alert('Quantity Limit', CART_FISH_LIMIT_MESSAGE);
      return;
    }

    setAddingToCart(true);
    try {
      const res = await api.addToCart({
        fishId: fish.id,
        quantity: totalWeightKg,
      });
      if (!isMountedRef.current) return;

      if (onCartUpdated && res?.data) {
        onCartUpdated(res.data);
      }

      Alert.alert(
        'Added to Cart',
        `${fish.name} (${totalWeightKg} kg) added to basket!`,
        [
          { text: 'Keep Browsing', style: 'cancel' },
          { text: 'View Cart', onPress: () => onNavigate && onNavigate('CART', { returnTo: 'FISH_DETAILS' }) },
        ]
      );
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
        setAddingToCart(false);
      }
    }
  };

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor="#0A1C33" />

      {/* TOP APP BAR */}
      <View style={styles.appBar}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={goBack}
          accessibilityRole="button"
          accessibilityLabel="Go back"
          activeOpacity={0.75}
        >
          <BackArrowIcon size={18} color="#FFFFFF" />
        </TouchableOpacity>
        <Text style={styles.appBarTitle} numberOfLines={1}>
          {fish.name}
        </Text>
        <CartBadgeButton count={cartCount} onPress={() => onNavigate && onNavigate('CART')} />
      </View>

      {/* SCROLLABLE DETAILS CONTENT */}
      <ScrollView
        style={styles.scrollBody}
        contentContainerStyle={styles.scrollContentContainer}
        showsVerticalScrollIndicator={false}
      >
        {/* 1. PRODUCT HERO CARD */}
        <View style={styles.heroCard}>
          <View style={styles.heroImageStage}>
            <OptimizedFishImage
              uri={fish.imageUrl}
              style={styles.heroImage}
              resizeMode="contain"
            />

            {hasOffer && (
              <View style={styles.cornerRibbon}>
                <Text style={styles.cornerRibbonText}>{offerLabel}</Text>
              </View>
            )}

            {Boolean(statusPillLabel) && (
              <View style={[styles.stockPill, isOutOfStock && styles.stockPillOut]}>
                <Text style={[styles.stockPillText, isOutOfStock && styles.stockPillTextOut]}>
                  {statusPillLabel}
                </Text>
              </View>
            )}
          </View>

          <View style={styles.heroInfoSection}>
            <View style={styles.badgeMetaRow}>
              <FreshnessBadge freshness={fish.freshness} />
              {Boolean(fish.categoryName) && (
                <Text style={styles.categoryChipText}>{fish.categoryName}</Text>
              )}
            </View>

            <Text style={styles.fishTitle}>{fish.name}</Text>
            {Boolean(fish.teluguName || fish.regionalName) && (
              <Text style={styles.fishRegionalName}>{fish.teluguName || fish.regionalName}</Text>
            )}

            {Boolean(fish.description) && (
              <Text style={styles.fishDesc}>{fish.description}</Text>
            )}

            <View style={styles.priceRow}>
              <Text style={styles.mainPriceVal}>₹{effectiveBasePrice}</Text>
              <Text style={styles.mainPriceUnit}>/kg</Text>
              {hasOffer && (
                <Text style={styles.originalPriceVal}>₹{originalBasePrice}</Text>
              )}
              {hasOffer && savingsAmount > 0 && (
                <View style={styles.savePill}>
                  <Text style={styles.savePillText}>Save ₹{savingsAmount}</Text>
                </View>
              )}
            </View>
          </View>
        </View>

        {/* 2. SPECIES CUTS (ONLY WHEN BACKED) OR FACTUAL COUNTER PREPARATION NOTE */}
        {configuredCuts ? (
          <View style={styles.sectionCard}>
            <Text style={styles.sectionHeading}>Choose Cut Style</Text>
            <Text style={styles.sectionSub}>Available dressing options for this species</Text>
            <View style={styles.cutGrid}>
              {configuredCuts.map((cut) => {
                const cutId = cut.id || cut.name;
                const isSelected = selectedCut === cutId;
                return (
                  <TouchableOpacity
                    key={cutId}
                    style={[styles.cutCard, isSelected && styles.cutCardSelected]}
                    onPress={() => setSelectedCut(cutId)}
                    activeOpacity={0.85}
                  >
                    <View style={styles.cutHeader}>
                      <Text style={[styles.cutName, isSelected && styles.cutNameSelected]}>
                        {cut.name}
                      </Text>
                      {isSelected && <View style={styles.cutCheckDot} />}
                    </View>
                    {Boolean(cut.desc || cut.description) && (
                      <Text style={styles.cutDesc}>{cut.desc || cut.description}</Text>
                    )}
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        ) : (
          <View style={styles.prepNoteCard}>
            <Text style={styles.sectionHeading}>Counter Preparation</Text>
            <Text style={styles.prepNoteText}>
              Custom descaling, cleaning, and preferred cut dressing are prepared fresh free of charge at the store counter when you pick up your booking.
            </Text>
          </View>
        )}

        {/* 3. NET WEIGHT & PORTION SELECTOR */}
        <View style={styles.sectionCard}>
          <Text style={styles.sectionHeading}>Select Pack Weight</Text>
          <Text style={styles.sectionSub}>Pack weight × count. {CART_FISH_LIMIT_MESSAGE}</Text>

          <View style={styles.detailWeightGrid}>
            {WEIGHT_OPTIONS.map((opt) => {
              const isSelected = selectedWeightMode === opt.id;
              const optPrice = opt.weight ? Math.round(effectiveBasePrice * opt.weight) : null;
              return (
                <TouchableOpacity
                  key={opt.id}
                  style={[styles.detailWeightCard, isSelected && styles.detailWeightCardSelected]}
                  onPress={() => setSelectedWeightMode(opt.id)}
                  activeOpacity={0.85}
                >
                  {opt.isPopular && (
                    <View style={styles.popularBadge}>
                      <Text style={styles.popularBadgeText}>MOST POPULAR</Text>
                    </View>
                  )}
                  <Text style={[styles.packLabel, isSelected && styles.packLabelSelected]}>
                    {opt.label}
                  </Text>
                  <Text style={styles.packServes}>{opt.serves}</Text>
                  <Text style={[styles.packPrice, isSelected && styles.packPriceSelected]}>
                    {optPrice !== null ? `₹${optPrice}` : `₹${effectiveBasePrice}/kg`}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {selectedWeightMode === 'custom' && (
            <View style={styles.customWeightBox}>
              <Text style={styles.customWeightLabel}>Custom Weight in kg:</Text>
              <View style={styles.customInputRow}>
                <TextInput
                  style={styles.customWeightInput}
                  placeholder="e.g. 0.5, 1.25, 2.5"
                  placeholderTextColor="#94A3B8"
                  keyboardType="decimal-pad"
                  value={customWeightInput}
                  onChangeText={setCustomWeightInput}
                />
                <View style={styles.kgSuffixBox}>
                  <Text style={styles.kgSuffixText}>kg</Text>
                </View>
              </View>
            </View>
          )}
        </View>

        {/* 4. LIVE SIMILAR CATCHES CAROUSEL */}
        {similarCatches.length > 0 && (
          <View style={styles.similarSection}>
            <Text style={styles.similarHeading}>More Fresh Catches</Text>
            <Text style={styles.similarSub}>Live arrivals from today's counter catalogue</Text>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.similarList}
            >
              {similarCatches.map((item) => {
                const simPrice = Number(item.pricing?.effectivePrice ?? item.unitPrice ?? 0);
                const simAvailable = item.physicalAvailable !== false && item.onlineBookable !== false;
                const isBusy = quickAddingId === item.id;
                return (
                  <TouchableOpacity
                    key={item.id}
                    style={styles.similarCard}
                    onPress={() =>
                      onNavigate &&
                      onNavigate('FISH_DETAILS', {
                        fishId: item.id,
                        fish: item,
                        returnTo: routeParams?.returnTo || 'HOME',
                      })
                    }
                    activeOpacity={0.85}
                  >
                    <View style={styles.similarImageBox}>
                      <OptimizedFishImage
                        uri={item.imageUrl}
                        style={styles.similarImage}
                        resizeMode="contain"
                      />
                    </View>
                    <Text style={styles.similarTitle} numberOfLines={1}>
                      {item.name}
                    </Text>
                    {Boolean(item.categoryName) && (
                      <Text style={styles.similarCategory} numberOfLines={1}>
                        {item.categoryName}
                      </Text>
                    )}
                    <View style={styles.similarBottomRow}>
                      <View style={styles.similarPriceCol}>
                        <Text style={styles.similarPriceVal}>₹{simPrice}</Text>
                        <Text style={styles.similarPriceUnit}>/kg</Text>
                      </View>
                      <TouchableOpacity
                        style={[styles.similarAddBtn, !simAvailable && styles.similarAddBtnDisabled]}
                        onPress={(e) => {
                          e.stopPropagation?.();
                          handleQuickAddSimilar(item);
                        }}
                        disabled={!simAvailable || isBusy}
                        activeOpacity={0.8}
                      >
                        <Text style={styles.similarAddBtnText}>
                          {isBusy ? '...' : item.physicalAvailable === false ? 'Sold Out' : !simAvailable ? 'Store' : '+ ADD'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        )}
      </ScrollView>

      {/* 5. STICKY BOTTOM ACTION BAR */}
      <View style={styles.bottomBar}>
        <View style={styles.bottomPriceBox}>
          <Text style={styles.bottomPriceLabel}>Total ({totalWeightKg} kg)</Text>
          <View style={styles.bottomPriceLine}>
            <Text style={styles.bottomPriceVal}>₹{totalPrice.toFixed(0)}</Text>
          </View>
        </View>

        <View style={styles.stepperContainer}>
          <TouchableOpacity
            style={styles.stepperBtn}
            onPress={() => setQuantity((q) => Math.max(1, q - 1))}
            disabled={quantity <= 1}
            accessibilityRole="button"
            accessibilityLabel="Decrease pack count"
          >
            <MinusIcon size={14} color="#0A1C33" />
          </TouchableOpacity>
          <View style={styles.stepperValBox}>
            <Text style={styles.stepperValText}>{quantity}</Text>
          </View>
          <TouchableOpacity
            style={styles.stepperBtn}
            onPress={() => setQuantity((q) => q + 1)}
            accessibilityRole="button"
            accessibilityLabel="Increase pack count"
          >
            <PlusIcon size={14} color="#0A1C33" />
          </TouchableOpacity>
        </View>

        <TouchableOpacity
          style={[
            styles.addToCartBtn,
            !isOrderable && { backgroundColor: '#94A3B8' },
          ]}
          onPress={handleAddToCart}
          disabled={addingToCart || !isOrderable}
          activeOpacity={0.88}
          accessibilityRole="button"
        >
          {addingToCart ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text style={styles.addToCartBtnText}>
              {isOutOfStock
                ? 'Out of Stock'
                : !isOnlineBookable
                ? 'In-Store Only'
                : isAboveLimit
                ? 'Max ' + CART_FISH_MAX_KG + ' kg per fish'
                : 'Add to Basket'}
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
    backgroundColor: '#F8FAFC',
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  loadingText: {
    marginTop: 12,
    fontSize: 13.5,
    color: '#64748B',
    fontWeight: '600',
  },
  appBar: {
    backgroundColor: '#0A1C33',
    paddingTop: Platform.OS === 'android' ? 12 : 8,
    paddingBottom: 12,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  backBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  appBarTitle: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
  scrollBody: {
    flex: 1,
  },
  scrollContentContainer: {
    paddingBottom: 92,
  },
  heroCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    borderRadius: 20,
    overflow: 'hidden',
    margin: 16,
    elevation: 3,
  },
  heroImageStage: {
    position: 'relative',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 20,
    paddingTop: 28,
    paddingBottom: 20,
    alignItems: 'center',
    justifyContent: 'center',
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    height: 200,
  },
  heroImage: {
    width: '90%',
    height: 170,
  },
  cornerRibbon: {
    position: 'absolute',
    top: 0,
    left: 0,
    backgroundColor: '#D90429',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderBottomRightRadius: 14,
  },
  cornerRibbonText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 12,
    letterSpacing: 0.3,
  },
  stockPill: {
    position: 'absolute',
    bottom: 10,
    right: 12,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  stockPillText: {
    color: '#1E40AF',
    fontSize: 11,
    fontWeight: '700',
  },
  stockPillOut: {
    backgroundColor: '#FEE2E2',
    borderColor: '#FECACA',
  },
  stockPillTextOut: {
    color: '#DC2626',
    fontWeight: '800',
  },
  heroInfoSection: {
    paddingHorizontal: 18,
    paddingVertical: 16,
    backgroundColor: '#FFFFFF',
  },
  badgeMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  categoryChipText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#475569',
  },
  fishTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: '#0A1C33',
    letterSpacing: 0.2,
  },
  fishRegionalName: {
    fontSize: 14,
    color: '#64748B',
    marginTop: 2,
    fontWeight: '600',
  },
  fishDesc: {
    fontSize: 13,
    color: '#475569',
    lineHeight: 19,
    marginTop: 6,
    marginBottom: 12,
  },
  priceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    paddingTop: 12,
  },
  mainPriceVal: {
    fontSize: 24,
    fontWeight: '800',
    color: '#0A1C33',
  },
  mainPriceUnit: {
    fontSize: 14,
    color: '#64748B',
    fontWeight: '600',
    marginLeft: 3,
    marginRight: 10,
  },
  originalPriceVal: {
    fontSize: 15,
    color: '#94A3B8',
    textDecorationLine: 'line-through',
    marginRight: 10,
    fontWeight: '600',
  },
  savePill: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
  },
  savePillText: {
    color: '#15803D',
    fontWeight: '700',
    fontSize: 12,
  },
  sectionCard: {
    backgroundColor: '#FFFFFF',
    marginHorizontal: 16,
    marginBottom: 12,
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  prepNoteCard: {
    backgroundColor: '#EFF6FF',
    marginHorizontal: 16,
    marginBottom: 12,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  prepNoteText: {
    fontSize: 12.5,
    color: '#1E3A8A',
    lineHeight: 18,
    marginTop: 4,
  },
  sectionHeading: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0A1C33',
    marginBottom: 2,
  },
  sectionSub: {
    fontSize: 11.5,
    color: '#64748B',
    marginBottom: 12,
  },
  cutGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
  },
  cutCard: {
    width: '48.5%',
    backgroundColor: '#F8FAFC',
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    padding: 10,
    marginBottom: 10,
  },
  cutCardSelected: {
    borderColor: '#0284C7',
    backgroundColor: '#F0F9FF',
  },
  cutHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  cutName: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0A1C33',
  },
  cutNameSelected: {
    color: '#0284C7',
    fontWeight: '800',
  },
  cutCheckDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#0284C7',
  },
  cutDesc: {
    fontSize: 10.5,
    color: '#64748B',
    lineHeight: 14,
  },
  detailWeightGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 10,
    marginBottom: 6,
  },
  detailWeightCard: {
    width: '48%',
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    padding: 12,
    alignItems: 'flex-start',
    position: 'relative',
  },
  detailWeightCardSelected: {
    backgroundColor: '#F0F9FF',
    borderColor: '#0284C7',
  },
  popularBadge: {
    position: 'absolute',
    top: -8,
    right: 8,
    backgroundColor: '#1E56A0',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  popularBadgeText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '800',
  },
  customWeightBox: {
    marginTop: 10,
    backgroundColor: '#F1F5F9',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  customWeightLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#334155',
    marginBottom: 6,
  },
  customInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: '#0284C7',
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
  kgSuffixBox: {
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderLeftWidth: 1,
    borderLeftColor: '#DBEAFE',
  },
  kgSuffixText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0284C7',
  },
  packLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0A1C33',
  },
  packLabelSelected: {
    color: '#0284C7',
    fontWeight: '800',
  },
  packServes: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
    marginBottom: 6,
  },
  packPrice: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0A1C33',
  },
  packPriceSelected: {
    color: '#0284C7',
  },
  similarSection: {
    marginTop: 12,
    marginBottom: 4,
  },
  similarHeading: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0A1C33',
    paddingHorizontal: 16,
  },
  similarSub: {
    fontSize: 11.5,
    color: '#64748B',
    marginTop: 1,
    marginBottom: 12,
    paddingHorizontal: 16,
  },
  similarList: {
    paddingHorizontal: 16,
    paddingBottom: 4,
  },
  similarCard: {
    width: 155,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    padding: 10,
    marginRight: 12,
    elevation: 2,
  },
  similarImageBox: {
    width: '100%',
    height: 95,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 8,
    marginBottom: 8,
  },
  similarImage: {
    width: '90%',
    height: 75,
  },
  similarTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0A1C33',
  },
  similarCategory: {
    fontSize: 10.5,
    color: '#64748B',
    marginTop: 1,
  },
  similarBottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  similarPriceCol: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  similarPriceVal: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
  },
  similarPriceUnit: {
    fontSize: 11,
    color: '#64748B',
    marginLeft: 2,
  },
  similarAddBtn: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
  },
  similarAddBtnDisabled: {
    backgroundColor: '#F1F5F9',
    borderColor: '#E2E8F0',
  },
  similarAddBtnText: {
    color: '#1B4E8C',
    fontWeight: '800',
    fontSize: 11,
  },
  bottomBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: '#FFFFFF',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: '#EEF2F6',
    elevation: 8,
  },
  bottomPriceBox: {
    flex: 1,
  },
  bottomPriceLabel: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '600',
  },
  bottomPriceLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  bottomPriceVal: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0A1C33',
  },
  stepperContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F1F5F9',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    marginRight: 12,
    height: 40,
  },
  stepperBtn: {
    paddingHorizontal: 12,
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperValBox: {
    minWidth: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperValText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0A1C33',
  },
  addToCartBtn: {
    backgroundColor: '#0A1C33',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 10,
    minWidth: 120,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addToCartBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
});
