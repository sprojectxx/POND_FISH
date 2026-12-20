// Online customer carts only, per fish ID. Counter sales and inventory have separate rules.
const CART_FISH_MAX_KG = 10;
const CART_FISH_LIMIT_MESSAGE = 'You can order up to ' + CART_FISH_MAX_KG + ' kg of each fish.';

module.exports = { CART_FISH_MAX_KG, CART_FISH_LIMIT_MESSAGE };
