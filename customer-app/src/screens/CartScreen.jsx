/**
 * Screen: CP-05 — Customer Cart
 * Traceability: PondFish Customer Mobile App UI Specification (Section 32-33)
 * Authoritative cart view with item listing, quantity stepper, item removal,
 * empty state, order summary calculation, backend revalidation, and checkout eligibility enforcement.
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  FlatList,
  StyleSheet,
  StatusBar,
  RefreshControl,
  ActivityIndicator,
  Alert,
  Platform,
} from 'react-native';
import { api } from '../services/api';
import { CART_FISH_MAX_KG, CART_FISH_LIMIT_MESSAGE } from '../utils/cart-limit';
import OptimizedFishImage from '../components/OptimizedFishImage';
import EmptyStateView from '../components/EmptyStateView';
import ErrorStateView from '../components/ErrorStateView';

export default function CartScreen({ routeParams = {}, onNavigate, onGoBack, onCartUpdated }) {
  const [cart, setCart] = useState({
    items: [],
    summary: { totalItems: 0, totalQuantity: 0, totalAmount: 0, isAllBookable: true },
  });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [updatingItemId, setUpdatingItemId] = useState(null);
  const [error, setError] = useState(null);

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

  // Authoritative server-side cart retrieval
  const fetchCart = useCallback(async () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    abortControllerRef.current = controller;

    const currentSeq = ++requestSeqRef.current;
    try {
      if (isMountedRef.current && currentSeq === requestSeqRef.current) {
        setError(null);
      }
      const res = await api.getCart({ signal: controller?.signal });

      if (!isMountedRef.current || currentSeq !== requestSeqRef.current) {
        return;
      }

      const cartData = res?.data || {
        items: [],
        summary: { totalItems: 0, totalQuantity: 0, totalAmount: 0, isAllBookable: true },
      };
      setCart(cartData);
      if (onCartUpdated) {
        onCartUpdated(cartData);
      }
    } catch (err) {
      if (!isMountedRef.current || currentSeq !== requestSeqRef.current) {
        return;
      }
      if (err?.code === 'API_ABORTED') return;
      console.error('[CART FETCH ERROR]', err.message);
      setError(err.message || 'Unable to load your cart.');
    } finally {
      if (isMountedRef.current && currentSeq === requestSeqRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [onCartUpdated]);

  useEffect(() => {
    fetchCart();
  }, [fetchCart]);

  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    fetchCart();
  }, [fetchCart]);

  // Stepper mutation with range bounds, mount guard, and rollback on failure
  async function handleUpdateQty(item, delta) {
    if (updatingItemId) return;

    const currentQty = Number(item.quantity || 0);
    const nextQty = parseFloat((currentQty + delta).toFixed(2));

    if (nextQty > CART_FISH_MAX_KG) {
      Alert.alert('Quantity Limit', CART_FISH_LIMIT_MESSAGE);
      return;
    }

    if (nextQty <= 0) {
      Alert.alert(
        'Remove Item',
        `Remove ${item.name} from your cart?`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Remove',
            style: 'destructive',
            onPress: () => handleRemoveItem(item.fishId),
          },
        ]
      );
      return;
    }

    const previousCart = cart;
    setUpdatingItemId(item.fishId);

    try {
      const res = await api.updateCartQuantity({ fishId: item.fishId, quantity: nextQty });
      if (!isMountedRef.current) return;
      const cartData = res?.data || {
        items: [],
        summary: { totalItems: 0, totalQuantity: 0, totalAmount: 0, isAllBookable: true },
      };
      setCart(cartData);
      if (onCartUpdated) {
        onCartUpdated(cartData);
      }
    } catch (err) {
      if (!isMountedRef.current) return;
      console.error('[UPDATE CART ERROR]', err.message);
      setCart(previousCart);
      Alert.alert('Update Failed', err.message || 'Could not update item quantity.');
    } finally {
      if (isMountedRef.current) {
        setUpdatingItemId(null);
      }
    }
  }

  // Authoritative item removal with mount guard and state rollback
  async function handleRemoveItem(fishId) {
    if (updatingItemId) return;

    const previousCart = cart;
    setUpdatingItemId(fishId);

    try {
      const res = await api.removeFromCart(fishId);
      if (!isMountedRef.current) return;
      const cartData = res?.data || {
        items: [],
        summary: { totalItems: 0, totalQuantity: 0, totalAmount: 0, isAllBookable: true },
      };
      setCart(cartData);
      if (onCartUpdated) {
        onCartUpdated(cartData);
      }
    } catch (err) {
      if (!isMountedRef.current) return;
      console.error('[REMOVE CART ERROR]', err.message);
      setCart(previousCart);
      Alert.alert('Removal Failed', err.message || 'Could not remove item from cart.');
    } finally {
      if (isMountedRef.current) {
        setUpdatingItemId(null);
      }
    }
  }

  function handleClearCart() {
    if (updatingItemId || loading) return;

    Alert.alert(
      'Clear Cart',
      'Are you sure you want to remove all items from your cart?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear All',
          style: 'destructive',
          onPress: async () => {
            if (!isMountedRef.current) return;
            setLoading(true);
            try {
              const res = await api.clearCart();
              if (!isMountedRef.current) return;
              const cartData = res?.data || {
                items: [],
                summary: { totalItems: 0, totalQuantity: 0, totalAmount: 0, isAllBookable: true },
              };
              setCart(cartData);
              if (onCartUpdated) {
                onCartUpdated(cartData);
              }
            } catch (err) {
              if (!isMountedRef.current) return;
              console.error('[CLEAR CART ERROR]', err.message);
              Alert.alert('Clear Cart Failed', err.message || 'Could not clear cart.');
            } finally {
              if (isMountedRef.current) {
                setLoading(false);
              }
            }
          },
        },
      ]
    );
  }

  const cartItems = Array.isArray(cart?.items) ? cart.items : [];
  const hasIneligibleItems = cartItems.some(
    (item) => !item.physicalAvailable || !item.onlineBookable
  );
  const hasOverweightItems = cartItems.some((item) => Number(item.quantity) > CART_FISH_MAX_KG);
  const isCheckoutEligible =
    cartItems.length > 0 && !hasOverweightItems && !hasIneligibleItems && cart.summary?.isAllBookable !== false;

  const goBack = () => {
    if (onGoBack) {
      onGoBack('HOME');
      return;
    }
    const target =
      routeParams?.returnTo && routeParams.returnTo !== 'CART' ? routeParams.returnTo : 'HOME';
    if (onNavigate) onNavigate(target);
  };

  function renderCartItem({ item }) {
    const isBusy = updatingItemId === item.fishId;
    const isMutatingAny = Boolean(updatingItemId);
    const hasWarning = Boolean(item.availabilityWarning || item.bookingWarning);
    const isOverweight = Number(item.quantity) > CART_FISH_MAX_KG;
    const effectivePrice = Number(item.effectivePrice ?? item.unitPrice ?? 0);
    const basePrice = Number(item.unitPrice ?? effectivePrice);
    const subtotal = Number(item.subtotal ?? effectivePrice * Number(item.quantity || 0));

    return (
      <View style={styles.itemCard}>
        <View style={styles.itemTopRow}>
          <TouchableOpacity
            style={styles.itemThumb}
            onPress={() =>
              onNavigate &&
              onNavigate('FISH_DETAILS', { fishId: item.fishId, returnTo: 'CART' })
            }
            activeOpacity={0.85}
          >
            <OptimizedFishImage
              uri={item.imageUrl}
              style={styles.thumbImage}
              resizeMode="cover"
            />
          </TouchableOpacity>

          <View style={styles.itemInfo}>
            <Text style={styles.itemCategory}>{item.categoryName || 'Daily Catch'}</Text>
            <Text style={styles.itemName} numberOfLines={1}>
              {item.name}
            </Text>
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6, marginTop: 2 }}>
              <Text style={styles.itemPrice}>₹{effectivePrice.toFixed(0)}/kg</Text>
              {Boolean(item.hasDiscount && basePrice > effectivePrice) && (
                <Text style={styles.itemCrossedPrice}>₹{basePrice.toFixed(0)}</Text>
              )}
            </View>
          </View>

          <TouchableOpacity
            style={styles.removeButton}
            onPress={() => {
              Alert.alert(
                'Remove Item',
                `Remove ${item.name} from your cart?`,
                [
                  { text: 'Cancel', style: 'cancel' },
                  {
                    text: 'Remove',
                    style: 'destructive',
                    onPress: () => handleRemoveItem(item.fishId),
                  },
                ]
              );
            }}
            disabled={isMutatingAny}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityRole="button"
            accessibilityLabel={`Remove ${item.name}`}
            activeOpacity={0.7}
          >
            <Text style={styles.removeButtonText}>✕</Text>
          </TouchableOpacity>
        </View>

        {hasWarning && (
          <View style={styles.warningBanner}>
            <Text style={styles.warningBannerText}>
              {item.availabilityWarning || item.bookingWarning}
            </Text>
          </View>
        )}

        {isOverweight && (
          <View style={styles.warningBanner}>
            <Text style={styles.warningBannerText}>{CART_FISH_LIMIT_MESSAGE} Reduce this item or remove it to check out.</Text>
            {!hasWarning && (
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={'Set ' + item.name + ' to ' + CART_FISH_MAX_KG + ' kg'}
                disabled={isMutatingAny}
                onPress={() => handleUpdateQty(item, CART_FISH_MAX_KG - Number(item.quantity))}
                style={{ paddingVertical: 10 }}
              >
                <Text style={[styles.warningBannerText, { textDecorationLine: 'underline', fontWeight: '700' }]}>Set to {CART_FISH_MAX_KG} kg</Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        <View style={styles.itemFooter}>
          <View style={styles.stepperBox}>
            <TouchableOpacity
              style={styles.stepBtn}
              onPress={() => handleUpdateQty(item, -0.5)}
              disabled={isMutatingAny || isOverweight}
              accessibilityRole="button"
              accessibilityLabel={`Decrease ${item.name} quantity`}
              activeOpacity={0.7}
            >
              <Text style={styles.stepBtnText}>−</Text>
            </TouchableOpacity>

            <View style={styles.stepValueBox}>
              {isBusy ? (
                <ActivityIndicator size="small" color="#1E56A0" />
              ) : (
                <Text style={styles.stepValueText}>{item.quantity} kg</Text>
              )}
            </View>

            <TouchableOpacity
              style={styles.stepBtn}
              onPress={() => handleUpdateQty(item, 0.5)}
              disabled={isMutatingAny || isOverweight}
              accessibilityRole="button"
              accessibilityLabel={`Increase ${item.name} quantity`}
              activeOpacity={0.7}
            >
              <Text style={styles.stepBtnText}>+</Text>
            </TouchableOpacity>
          </View>

          <View style={{ alignItems: 'flex-end' }}>
            <Text style={styles.subtotalLabel}>Item Subtotal</Text>
            <Text style={styles.subtotalValue}>₹{subtotal.toFixed(2)}</Text>
          </View>
        </View>
      </View>
    );
  }

  function renderSummary() {
    const { totalItems = 0, totalQuantity = 0, totalAmount = 0 } = cart.summary || {};

    return (
      <View style={styles.summaryCard}>
        <Text style={styles.summaryTitle}>Order Summary</Text>

        <View style={styles.summaryRow}>
          <Text style={styles.summaryLabel}>Total Items</Text>
          <Text style={styles.summaryValue}>{totalItems} varieties</Text>
        </View>

        <View style={styles.summaryRow}>
          <Text style={styles.summaryLabel}>Total Net Weight</Text>
          <Text style={styles.summaryValue}>{Number(totalQuantity).toFixed(2)} kg</Text>
        </View>

        <View style={styles.summaryRow}>
          <Text style={styles.summaryLabel}>Cold-Chain Counter Packing</Text>
          <Text style={[styles.summaryValue, { color: '#047857' }]}>Free</Text>
        </View>

        <View style={[styles.summaryRow, styles.totalRow]}>
          <Text style={styles.totalLabel}>Estimated Total</Text>
          <Text style={styles.totalValue}>₹{Number(totalAmount).toFixed(2)}</Text>
        </View>

        <View style={styles.authoritativeNote}>
          <Text style={styles.authoritativeNoteText}>
            {CART_FISH_LIMIT_MESSAGE} Final prices and benefits are calculated at checkout.
          </Text>
        </View>

        {hasIneligibleItems && (
          <View style={styles.ineligibleBanner}>
            <Text style={styles.ineligibleBannerTitle}>Ineligible Items for Online Reservation</Text>
            <Text style={styles.ineligibleBannerText}>
              One or more items in your cart are currently out of stock or available for in-store counter pickup only. Please remove them to continue.
            </Text>
          </View>
        )}

        <TouchableOpacity
          style={[
            styles.checkoutButton,
            !isCheckoutEligible && styles.checkoutButtonDisabled,
          ]}
          onPress={() => {
            if (hasOverweightItems) {
              Alert.alert('Quantity Limit', CART_FISH_LIMIT_MESSAGE + ' Reduce or remove any item above the limit.');
              return;
            }
            if (!isCheckoutEligible) {
              Alert.alert(
                'Ineligible Items',
                'Please remove out-of-stock or counter-only items from your cart before proceeding to checkout.'
              );
              return;
            }
            onNavigate && onNavigate('CHECKOUT', { returnTo: 'CART' });
          }}
          disabled={Boolean(updatingItemId)}
          accessibilityRole="button"
          activeOpacity={0.85}
        >
          <Text style={styles.checkoutButtonText}>
            {isCheckoutEligible
              ? 'Review & Proceed to Booking →'
              : hasOverweightItems
              ? 'Adjust weight to check out'
              : 'Remove Ineligible Items to Checkout'}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.continueButton}
          onPress={() => onNavigate && onNavigate('HOME')}
          accessibilityRole="button"
          activeOpacity={0.7}
        >
          <Text style={styles.continueButtonText}>← Add More Fresh Catch</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <StatusBar barStyle="dark-content" backgroundColor="#FFFFFF" />

      <View style={styles.appBar}>
        <View style={styles.appBarLeft}>
          <TouchableOpacity
            style={styles.backButton}
            onPress={goBack}
            accessibilityRole="button"
            accessibilityLabel="Go back"
            activeOpacity={0.7}
          >
            <Text style={styles.backButtonText}>←</Text>
          </TouchableOpacity>
          <View>
            <Text style={styles.appBarTitle}>Your Cart</Text>
            <Text style={styles.appBarSubtitle}>
              {cartItems.length} {cartItems.length === 1 ? 'item' : 'items'} in basket
            </Text>
          </View>
        </View>

        {cartItems.length > 0 && (
          <TouchableOpacity
            style={styles.clearBtn}
            onPress={handleClearCart}
            disabled={Boolean(updatingItemId)}
            accessibilityRole="button"
          >
            <Text style={styles.clearBtnText}>Clear All</Text>
          </TouchableOpacity>
        )}
      </View>

      {loading ? (
        <View style={[styles.container, styles.center]}>
          <ActivityIndicator size="large" color="#1E56A0" />
          <Text style={styles.loadingText}>Validating cart with server...</Text>
        </View>
      ) : error ? (
        <ErrorStateView title="Unable to load cart" message={error} onRetry={fetchCart} />
      ) : cartItems.length === 0 ? (
        <EmptyStateView
          emoji="🛒"
          title="Your cart is empty"
          message="Explore today’s fresh harvest and reserve fish for store pickup."
          actionLabel="Browse Today’s Catch"
          onAction={() => onNavigate && onNavigate('HOME')}
        />
      ) : (
        <FlatList
          data={cartItems}
          keyExtractor={(item) => String(item.fishId || item.id)}
          renderItem={renderCartItem}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          ListFooterComponent={renderSummary}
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
  center: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  loadingText: {
    marginTop: 12,
    color: '#475569',
    fontSize: 13,
    fontWeight: '600',
  },
  appBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? 12 : 8,
    paddingBottom: 12,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  appBarLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  backButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  backButtonText: {
    fontSize: 20,
    color: '#0F2C59',
    fontWeight: '700',
  },
  appBarTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F2C59',
  },
  appBarSubtitle: {
    fontSize: 12,
    color: '#475569',
    marginTop: 1,
  },
  clearBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  clearBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#DC2626',
  },
  listContent: {
    padding: 16,
    paddingBottom: 40,
  },
  itemCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 14,
    marginBottom: 12,
    elevation: 1,
  },
  itemTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  itemThumb: {
    width: 58,
    height: 58,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbImage: {
    width: '100%',
    height: '100%',
  },
  itemInfo: {
    flex: 1,
  },
  itemCategory: {
    fontSize: 10,
    fontWeight: '700',
    color: '#1E56A0',
    textTransform: 'uppercase',
  },
  itemName: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F2C59',
  },
  itemPrice: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#334155',
  },
  itemCrossedPrice: {
    fontSize: 11.5,
    color: '#94A3B8',
    textDecorationLine: 'line-through',
  },
  removeButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  removeButtonText: {
    fontSize: 14,
    color: '#475569',
    fontWeight: '700',
  },
  warningBanner: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FDE68A',
    padding: 8,
    borderRadius: 8,
    marginTop: 10,
  },
  warningBannerText: {
    fontSize: 11.5,
    color: '#92400E',
    fontWeight: '600',
  },
  itemFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  stepperBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    overflow: 'hidden',
  },
  stepBtn: {
    width: 40,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBtnText: {
    fontSize: 18,
    color: '#0F2C59',
    fontWeight: '700',
  },
  stepValueBox: {
    paddingHorizontal: 12,
    minWidth: 64,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepValueText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F2C59',
  },
  subtotalLabel: {
    fontSize: 10,
    color: '#64748B',
    marginBottom: 2,
  },
  subtotalValue: {
    fontSize: 16,
    fontWeight: '900',
    color: '#1E56A0',
  },
  summaryCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    padding: 16,
    marginTop: 8,
    elevation: 1,
  },
  summaryTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F2C59',
    marginBottom: 14,
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  summaryLabel: {
    fontSize: 13,
    color: '#475569',
  },
  summaryValue: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F2C59',
  },
  totalRow: {
    marginTop: 6,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    marginBottom: 14,
  },
  totalLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F2C59',
  },
  totalValue: {
    fontSize: 22,
    fontWeight: '900',
    color: '#047857',
  },
  authoritativeNote: {
    backgroundColor: '#F1F5F9',
    padding: 10,
    borderRadius: 8,
    marginBottom: 14,
  },
  authoritativeNoteText: {
    fontSize: 11.5,
    color: '#475569',
    lineHeight: 16,
  },
  ineligibleBanner: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 10,
    padding: 12,
    marginBottom: 14,
  },
  ineligibleBannerTitle: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#DC2626',
    marginBottom: 4,
  },
  ineligibleBannerText: {
    fontSize: 11.5,
    color: '#991B1B',
    lineHeight: 16,
  },
  checkoutButton: {
    backgroundColor: '#047857',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  checkoutButtonDisabled: {
    backgroundColor: '#94A3B8',
  },
  checkoutButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  continueButton: {
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  continueButtonText: {
    color: '#1E56A0',
    fontSize: 13.5,
    fontWeight: '700',
  },
});
