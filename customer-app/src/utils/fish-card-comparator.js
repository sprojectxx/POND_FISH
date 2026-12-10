/**
 * FishCard Custom Equality Comparator
 * 
 * Determines whether a memoized FishCard should re-render based on shallow equality
 * of callbacks, active selection states, cart quantities, and relevant item data fields.
 */
function areFishCardPropsEqual(prevProps, nextProps) {
  if (prevProps.isFav !== nextProps.isFav) return false;
  if (prevProps.isAdding !== nextProps.isAdding) return false;
  if (prevProps.cartQuantity !== nextProps.cartQuantity) return false;
  if (prevProps.quantityInCart !== nextProps.quantityInCart) return false;
  if (prevProps.onToggleFav !== nextProps.onToggleFav) return false;
  if (prevProps.onAddToCart !== nextProps.onAddToCart) return false;
  if (prevProps.onPress !== nextProps.onPress) return false;
  if (prevProps.onIncrement !== nextProps.onIncrement) return false;
  if (prevProps.onDecrement !== nextProps.onDecrement) return false;
  if (prevProps.onUpdateQuantity !== nextProps.onUpdateQuantity) return false;

  const prevItem = prevProps.item;
  const nextItem = nextProps.item;
  if (prevItem === nextItem) return true;
  if (!prevItem || !nextItem) return false;

  return (
    prevItem.id === nextItem.id &&
    prevItem.name === nextItem.name &&
    prevItem.teluguName === nextItem.teluguName &&
    prevItem.regionalName === nextItem.regionalName &&
    prevItem.imageUrl === nextItem.imageUrl &&
    prevItem.unitPrice === nextItem.unitPrice &&
    prevItem.physicalAvailable === nextItem.physicalAvailable &&
    prevItem.onlineBookable === nextItem.onlineBookable &&
    prevItem.categoryName === nextItem.categoryName &&
    prevItem.ratingCount === nextItem.ratingCount &&
    prevItem.freshness?.state === nextItem.freshness?.state &&
    prevItem.freshness?.label === nextItem.freshness?.label &&
    prevItem.pricing?.basePrice === nextItem.pricing?.basePrice &&
    prevItem.pricing?.effectivePrice === nextItem.pricing?.effectivePrice &&
    prevItem.pricing?.hasDiscount === nextItem.pricing?.hasDiscount &&
    prevItem.pricing?.discount?.percent === nextItem.pricing?.discount?.percent &&
    prevItem.pricing?.discount?.flatAmount === nextItem.pricing?.discount?.flatAmount &&
    prevItem.pricing?.discount?.value === nextItem.pricing?.discount?.value
  );
}

module.exports = {
  areFishCardPropsEqual,
};
