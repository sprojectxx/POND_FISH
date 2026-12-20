// Synchronized with the server online cart limit; the API is authoritative.
const CART_FISH_MAX_KG = 10;
const CART_FISH_LIMIT_MESSAGE = 'You can order up to ' + CART_FISH_MAX_KG + ' kg of each fish.';

module.exports = { CART_FISH_MAX_KG, CART_FISH_LIMIT_MESSAGE };
