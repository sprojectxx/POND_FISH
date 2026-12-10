import React from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import OptimizedFishImage from './OptimizedFishImage';
import FreshnessBadge from './FreshnessBadge';
import { areFishCardPropsEqual } from '../utils/fish-card-comparator';
import { PlusIcon, MinusIcon } from './icons/NavIcons';

export { areFishCardPropsEqual };

/**
 * FishCard
 * 
 * Professional commerce-standard fish catalogue card:
 * Pure white card, 0-24H FRESH badge, flashy red strikethrough discount,
 * bilingual typography, mint cold-chain tag, and solid navy CTA.
 * (No heart icon, no AI gear icons).
 */
function FishCard({
  item,
  isAdding = false,
  cartQuantity = 0,
  quantityInCart = 0,
  onAddToCart,
  onPress,
  onIncrement,
  onDecrement,
}) {
  if (!item) return null;

  const qty = cartQuantity || quantityInCart || 0;
  const isPhysicalAvailable = item.physicalAvailable !== false;
  const isOnlineBookable = item.onlineBookable !== false;
  const effectivePrice = Number(item.pricing?.effectivePrice ?? item.unitPrice ?? 0);
  const originalPrice = Number(item.pricing?.basePrice ?? item.unitPrice ?? effectivePrice);
  const savings = Math.max(0, parseFloat((originalPrice - effectivePrice).toFixed(2)));
  const hasDiscount = Boolean(item.pricing?.hasDiscount && savings > 0);
  const discountPercent =
    item.pricing?.discount?.percent ??
    item.pricing?.discount?.value ??
    (originalPrice > 0 ? Math.round((savings / originalPrice) * 100) : 0);
  const discountLabel =
    discountPercent > 0
      ? `${discountPercent}% OFF`
      : item.pricing?.discount?.flatAmount
      ? `₹${Math.round(Number(item.pricing.discount.flatAmount))} OFF`
      : 'OFFER';

  const handleCardPress = () => {
    if (onPress) onPress(item);
  };

  const handleAddToCartPress = () => {
    if (onAddToCart) onAddToCart(item);
  };

  const handleIncrementPress = () => {
    if (onIncrement) {
      onIncrement(item);
    } else if (onAddToCart) {
      onAddToCart(item);
    }
  };

  const handleDecrementPress = () => {
    if (onDecrement) onDecrement(item);
  };

  return (
    <View style={styles.gridFishCard} testID={`fish-card-${item.id}`}>
      {/* Product Image Box - Pure White without gray box */}
      <TouchableOpacity
        onPress={handleCardPress}
        style={styles.gridImageBox}
        activeOpacity={0.92}
        testID={`image-touch-${item.id}`}
        accessibilityRole="imagebutton"
        accessibilityLabel={`View details for ${item.name}`}
      >
        <OptimizedFishImage
          uri={item.imageUrl}
          style={styles.gridFishImage}
          resizeMode="contain"
          testID={`fish-image-${item.id}`}
        />



        {/* Flashy Red Offer Badge (Flush Top-Left) */}
        {hasDiscount && (
          <View style={styles.offerBadge}>
            <Text style={styles.offerBadgeText}>{discountLabel}</Text>
          </View>
        )}

        {!isPhysicalAvailable ? (
          <View style={styles.outOfStockOverlay}>
            <Text style={styles.outOfStockOverlayText}>Out of Stock</Text>
          </View>
        ) : !isOnlineBookable ? (
          <View style={[styles.outOfStockOverlay, styles.inStoreOnlyOverlay]}>
            <Text style={styles.outOfStockOverlayText}>In-Store Only</Text>
          </View>
        ) : null}
      </TouchableOpacity>

      {/* Fish Title & Regional Name (Clean, No Heart Icon) */}
      <TouchableOpacity
        onPress={handleCardPress}
        activeOpacity={0.85}
        style={styles.titleContainer}
        accessibilityRole="button"
        accessibilityLabel={`Open ${item.name}`}
      >
        <Text style={styles.gridFishName} numberOfLines={1}>
          {item.name}
        </Text>
        {Boolean(item.teluguName || item.regionalName) && (
          <Text style={styles.gridRegionalName} numberOfLines={1}>
            {item.teluguName || item.regionalName}
          </Text>
        )}
      </TouchableOpacity>

      {/* Live Freshness Indicator (from backend state) */}
      <View style={styles.freshnessSlot}>
        <FreshnessBadge freshness={item.freshness} />
      </View>

      {/* Pricing & Solid Action Button */}
      <View style={styles.actionRow}>
        <View style={styles.pricingBox}>
          {/* Main Effective Price */}
          <View style={styles.priceLine}>
            <Text style={styles.priceVal}>₹{effectivePrice}</Text>
            <Text style={styles.priceUnit}> / kg</Text>
          </View>

          {/* Flashy Red Strikethrough & Green Savings Tag */}
          {hasDiscount && (
            <View style={styles.discountRow}>
              <View style={styles.strikeContainer}>
                <Text style={styles.originalPriceText}>₹{originalPrice}</Text>
                <View style={styles.redStrikeLine} />
              </View>
              <View style={styles.savingsPill}>
                <Text style={styles.savingsPillText}>Save ₹{savings}</Text>
              </View>
            </View>
          )}
        </View>

        {/* Stepper or Solid Navy Button */}
        {qty > 0 && isPhysicalAvailable && isOnlineBookable ? (
          <View style={styles.stepperContainer}>
            <TouchableOpacity
              onPress={handleDecrementPress}
              disabled={isAdding}
              style={styles.stepperBtn}
              hitSlop={{ top: 8, bottom: 8, left: 6, right: 4 }}
              accessibilityRole="button"
              accessibilityLabel={`Decrease ${item.name} quantity`}
            >
              <MinusIcon size={12} color="#0A1C33" />
            </TouchableOpacity>
            <View style={styles.stepperQtyBox}>
              <Text style={styles.stepperQtyText}>{qty}</Text>
            </View>
            <TouchableOpacity
              onPress={handleIncrementPress}
              disabled={isAdding}
              style={styles.stepperBtn}
              hitSlop={{ top: 8, bottom: 8, left: 4, right: 6 }}
              accessibilityRole="button"
              accessibilityLabel={`Increase ${item.name} quantity`}
            >
              <PlusIcon size={12} color="#0A1C33" />
            </TouchableOpacity>
          </View>
        ) : (
          <TouchableOpacity
            onPress={handleAddToCartPress}
            disabled={!isPhysicalAvailable || !isOnlineBookable || isAdding}
            style={[
              styles.gridAddBtn,
              (!isPhysicalAvailable || !isOnlineBookable) && styles.gridAddBtnDisabled,
            ]}
            hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
            accessibilityRole="button"
            accessibilityLabel={
              !isPhysicalAvailable
                ? `${item.name} out of stock`
                : !isOnlineBookable
                ? `${item.name} in-store counter only`
                : `Add ${item.name} to cart`
            }
          >
            {isAdding ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text
                style={[
                  styles.gridAddBtnText,
                  (!isPhysicalAvailable || !isOnlineBookable) && styles.gridAddBtnTextDisabled,
                ]}
              >
                {!isPhysicalAvailable ? 'Sold Out' : !isOnlineBookable ? 'In Store' : '+ ADD'}
              </Text>
            )}
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  gridFishCard: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 10,
    marginHorizontal: 4,
    marginBottom: 12,
    shadowColor: '#0A1C33',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 5,
    elevation: 2,
  },
  gridImageBox: {
    width: '100%',
    aspectRatio: 1.35,
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
    position: 'relative',
  },
  gridFishImage: {
    width: '100%',
    height: '100%',
  },
  freshBadge: {
    position: 'absolute',
    top: 4,
    left: 4,
    backgroundColor: '#0284C7',
    paddingHorizontal: 6,
    paddingVertical: 2.5,
    borderRadius: 4,
    zIndex: 2,
  },
  freshBadgeText: {
    color: '#FFFFFF',
    fontSize: 8.5,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  offerBadge: {
    position: 'absolute',
    top: 0,
    left: 0,
    backgroundColor: '#D90429',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderTopLeftRadius: 10,
    borderBottomRightRadius: 12,
    zIndex: 4,
    shadowColor: '#D90429',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 4,
  },
  offerBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: -0.2,
    textTransform: 'uppercase',
  },
  offerBadgePercent: {
    fontSize: 13.5,
    fontWeight: '900',
    letterSpacing: -0.4,
  },
  outOfStockOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(10, 28, 51, 0.65)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  inStoreOnlyOverlay: {
    backgroundColor: 'rgba(30, 64, 175, 0.65)',
  },
  outOfStockOverlayText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  titleContainer: {
    minHeight: 38,
    justifyContent: 'center',
    marginBottom: 4,
  },
  gridFishName: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F2C59',
    lineHeight: 17,
    letterSpacing: -0.2,
    textTransform: 'uppercase',
  },
  gridRegionalName: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 1,
    fontWeight: '500',
  },
  freshnessSlot: {
    minHeight: 22,
    marginBottom: 8,
    justifyContent: 'center',
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  pricingBox: {
    flexDirection: 'column',
  },
  priceLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  priceVal: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F2C59',
    letterSpacing: -0.2,
  },
  priceUnit: {
    fontSize: 10,
    fontWeight: '600',
    color: '#64748B',
  },
  discountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 2,
  },
  strikeContainer: {
    position: 'relative',
    marginRight: 6,
  },
  originalPriceText: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '600',
  },
  redStrikeLine: {
    position: 'absolute',
    top: '50%',
    left: 0,
    right: 0,
    height: 1.5,
    backgroundColor: '#DC2626',
  },
  savingsPill: {
    backgroundColor: '#E6F8F0',
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 4,
  },
  savingsPillText: {
    fontSize: 9,
    fontWeight: '800',
    color: '#0D824D',
  },
  gridAddBtn: {
    backgroundColor: '#0F294A',
    borderRadius: 10,
    paddingHorizontal: 13,
    paddingVertical: 7,
    minWidth: 60,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#0F294A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
    elevation: 2,
  },
  gridAddBtnDisabled: {
    backgroundColor: '#CBD5E1',
  },
  gridAddBtnText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: 0.3,
  },
  gridAddBtnTextDisabled: {
    color: '#64748B',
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
    minWidth: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperQtyText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#0A1C33',
  },
});

export default React.memo(FishCard, areFishCardPropsEqual);
