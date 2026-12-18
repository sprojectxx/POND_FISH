/**
 * Pure Screen-Scoped Navigation Stack Helper
 * Resolves multi-hop customer-app transitions, isolates per-screen routeParams,
 * eliminates circular returnTo loops, and unifies UI Back and Android BackHandler.
 */

const ROOT_TABS = [
  'HOME',
  'LIVE_TRACKING',
  'SCAN_BILL',
  'BOOKING_HISTORY',
  'PROFILE',
];

const RESET_STACK_SCREENS = [
  'SPLASH',
  'PHONE_AUTH',
  'OTP_VERIFY',
  'PROFILE_COMPLETION',
  'LOGOUT_IN_PROGRESS',
  'LOGOUT_FAILURE',
];

const MAX_STACK_DEPTH = 12;

function cloneParams(params) {
  if (!params || typeof params !== 'object') return {};
  return { ...params };
}

function isSameEntryIdentity(entry, targetScreen, nextParams) {
  if (!entry || entry.screen !== targetScreen) return false;
  if (targetScreen === 'FISH_DETAILS') {
    const prevFishId = entry.params?.fishId || entry.params?.fish?.id || null;
    const nextFishId = nextParams?.fishId || nextParams?.fish?.id || null;
    return Boolean(prevFishId && nextFishId && prevFishId === nextFishId);
  }
  return true;
}

/**
 * Push or resolve a screen transition onto the isolated stack.
 *
 * @param {Array<{ screen: string, params: Object }>} stack
 * @param {string} targetScreen
 * @param {Object} [rawParams={}]
 * @param {Object} [options={}]
 * @param {boolean} [options.isTabRoot=false] - Top-level bottom bar selection resets sub-stack.
 * @param {boolean} [options.replaceTop=false] - Replaces current top screen (e.g. CHECKOUT -> BOOKING_CONFIRMATION).
 * @returns {Array<{ screen: string, params: Object }>}
 */
function pushNavigationEntry(stack, targetScreen, rawParams = {}, options = {}) {
  const safeStack = Array.isArray(stack) && stack.length > 0
    ? stack.map((e) => ({ screen: e.screen, params: cloneParams(e.params) }))
    : [];
  const nextParams = cloneParams(rawParams);

  // Auth / splash / logout screens own a clean single-entry stack
  if (RESET_STACK_SCREENS.includes(targetScreen) || options.resetStack) {
    return [{ screen: targetScreen, params: nextParams }];
  }

  // Root HOME navigation resets any sub-navigation history
  if (targetScreen === 'HOME' || (options.isTabRoot && ROOT_TABS.includes(targetScreen))) {
    if (targetScreen === 'HOME') {
      return [{ screen: 'HOME', params: nextParams }];
    }
    return [
      { screen: 'HOME', params: {} },
      { screen: targetScreen, params: nextParams },
    ];
  }

  if (options.replaceTop && safeStack.length > 0) {
    const updated = safeStack.slice(0, safeStack.length - 1);
    updated.push({ screen: targetScreen, params: nextParams });
    return updated.slice(-MAX_STACK_DEPTH);
  }

  // Prevent circular Ping-Pong loops (e.g. PROFILE -> SUBSCRIPTION -> PROFILE):
  // If an identical screen (with same key item when FISH_DETAILS) is already on stack,
  // unwind back to that entry and refresh its params rather than pushing a duplicate cycle.
  const existingIdx = safeStack.findIndex((entry) =>
    isSameEntryIdentity(entry, targetScreen, nextParams)
  );
  if (existingIdx !== -1) {
    const unwound = safeStack.slice(0, existingIdx);
    unwound.push({
      screen: targetScreen,
      params: { ...safeStack[existingIdx].params, ...nextParams },
    });
    return unwound;
  }

  // Always preserve caller returnTo fallback on the new entry if omitted and top exists
  const topEntry = safeStack[safeStack.length - 1];
  if (
    topEntry &&
    topEntry.screen !== targetScreen &&
    !Object.prototype.hasOwnProperty.call(nextParams, 'returnTo')
  ) {
    nextParams.returnTo = topEntry.screen;
  }

  const nextStack = [...safeStack, { screen: targetScreen, params: nextParams }];
  if (nextStack.length > MAX_STACK_DEPTH) {
    return [nextStack[0], ...nextStack.slice(-(MAX_STACK_DEPTH - 1))];
  }
  return nextStack;
}

/**
 * Pop current top entry cleanly (for both UI back and hardware BackHandler).
 *
 * @param {Array<{ screen: string, params: Object }>} stack
 * @param {string} [fallbackScreen='HOME']
 * @returns {{ nextStack: Array<{ screen: string, params: Object }>, exitedToFallback: boolean }}
 */
function popNavigationEntry(stack, fallbackScreen = 'HOME') {
  const safeStack = Array.isArray(stack) ? stack : [];
  if (safeStack.length > 1) {
    return {
      nextStack: safeStack.slice(0, safeStack.length - 1),
      exitedToFallback: false,
    };
  }

  const top = safeStack[0];
  const explicitReturn =
    top?.params?.returnTo && top.params.returnTo !== top.screen
      ? top.params.returnTo
      : null;
  const target = explicitReturn || fallbackScreen || 'HOME';

  if (target === 'HOME') {
    return {
      nextStack: [{ screen: 'HOME', params: {} }],
      exitedToFallback: true,
    };
  }

  return {
    nextStack: [
      { screen: 'HOME', params: {} },
      { screen: target, params: {} },
    ],
    exitedToFallback: true,
  };
}

module.exports = {
  ROOT_TABS,
  RESET_STACK_SCREENS,
  pushNavigationEntry,
  popNavigationEntry,
};
