/**
 * On-Device Persistent Stale-While-Revalidate Cache Service
 *
 * Persists non-transactional display snapshots (fish catalogue, categories, profile summary,
 * active subscription pass, booking history, and inbox notifications) on the user's device
 * scoped strictly by customerId. Wiped completely on logout or 401 session invalidation.
 *
 * Never caches authoritative checkout quotes, cart prices, Razorpay orders, or QR secrets.
 */

const CACHE_PREFIX = '@pondfish:cache:v1:';
const SESSION_SUMMARY_KEY = '@pondfish:session:v1:summary';
const MAX_SERIALIZED_BYTES = 512 * 1024; // 512 KB per snapshot safety ceiling

const CACHE_TTLS = {
  categories: 15 * 60 * 1000,    // 15 minutes
  fish_catalogue: 3 * 60 * 1000, // 3 minutes
  profile: 5 * 60 * 1000,        // 5 minutes
  subscription: 2 * 60 * 1000,   // 2 minutes
  bookings: 90 * 1000,           // 90 seconds
  notifications: 90 * 1000,      // 90 seconds
};

const memoryFallbackStore = new Map();

function resolveAsyncStorage() {
  try {
    const RN = require('react-native');
    const isMobileRuntime =
      (RN?.Platform?.OS === 'android' || RN?.Platform?.OS === 'ios') &&
      Boolean(RN?.NativeModules?.RNCAsyncStorage || RN?.NativeModules?.AsyncSQLiteDBStorage || RN?.NativeModules?.PlatformConstants);
    if (isMobileRuntime) {
      const mod = require('@react-native-async-storage/async-storage');
      const storage = mod?.default || mod;
      if (
        storage &&
        typeof storage.getItem === 'function' &&
        typeof storage.setItem === 'function' &&
        typeof storage.removeItem === 'function'
      ) {
        return storage;
      }
    }
  } catch (_) {
    // Fallback below in unit tests
  }
  return {
    async getItem(key) {
      return memoryFallbackStore.has(key) ? memoryFallbackStore.get(key) : null;
    },
    async setItem(key, value) {
      memoryFallbackStore.set(key, String(value));
    },
    async removeItem(key) {
      memoryFallbackStore.delete(key);
    },
    async getAllKeys() {
      return Array.from(memoryFallbackStore.keys());
    },
    async multiRemove(keys) {
      for (const k of keys || []) memoryFallbackStore.delete(k);
    },
  };
}

function buildSnapshotKey(customerId, resource) {
  const scope = customerId ? String(customerId).trim() : 'shared';
  const name = String(resource || 'unknown').trim();
  return `${CACHE_PREFIX}${scope}:${name}`;
}

async function readCachedSnapshot(customerId, resource, ttlMs = 0) {
  try {
    const storage = resolveAsyncStorage();
    const raw = await storage.getItem(buildSnapshotKey(customerId, resource));
    if (!raw || typeof raw !== 'string') return null;

    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !('data' in parsed)) return null;

    const fetchedAt = Number(parsed.fetchedAt || 0);
    const effectiveTtl = typeof ttlMs === 'number' && ttlMs > 0 ? ttlMs : CACHE_TTLS[resource] || 0;
    const isFresh = effectiveTtl > 0 && fetchedAt > 0 && (Date.now() - fetchedAt) < effectiveTtl;

    return {
      data: parsed.data,
      fetchedAt,
      isFresh,
    };
  } catch (_) {
    return null;
  }
}

async function writeCachedSnapshot(customerId, resource, data) {
  if (data === undefined || data === null) return false;
  try {
    const serialized = JSON.stringify({
      fetchedAt: Date.now(),
      data,
    });
    if (serialized.length > MAX_SERIALIZED_BYTES) {
      return false;
    }
    const storage = resolveAsyncStorage();
    await storage.setItem(buildSnapshotKey(customerId, resource), serialized);
    return true;
  } catch (_) {
    return false;
  }
}

async function invalidateCachedSnapshot(customerId, resource) {
  try {
    const storage = resolveAsyncStorage();
    await storage.removeItem(buildSnapshotKey(customerId, resource));
    return true;
  } catch (_) {
    return false;
  }
}

async function clearCustomerDeviceCache(customerId = null) {
  try {
    const storage = resolveAsyncStorage();
    const targetPrefix = customerId ? `${CACHE_PREFIX}${String(customerId).trim()}:` : CACHE_PREFIX;

    if (typeof storage.getAllKeys === 'function') {
      const keys = await storage.getAllKeys();
      const matching = (keys || []).filter(
        (k) => typeof k === 'string' && (k.startsWith(targetPrefix) || (!customerId && k === SESSION_SUMMARY_KEY))
      );
      if (matching.length > 0) {
        if (typeof storage.multiRemove === 'function') {
          await storage.multiRemove(matching);
        } else {
          await Promise.all(matching.map((k) => storage.removeItem(k)));
        }
      }
    }
    if (!customerId) {
      await storage.removeItem(SESSION_SUMMARY_KEY);
    }
    return true;
  } catch (_) {
    return false;
  }
}

async function setLastSessionSummary(customer) {
  if (!customer || typeof customer !== 'object' || !customer.id) return false;
  try {
    const storage = resolveAsyncStorage();
    const summary = {
      id: customer.id,
      name: customer.name || null,
      mobileNumber: customer.mobileNumber || customer.mobile_number || null,
      age: customer.age ?? null,
      area: customer.area || null,
      isProfileComplete: Boolean(customer.isProfileComplete),
      savedAt: Date.now(),
    };
    await storage.setItem(SESSION_SUMMARY_KEY, JSON.stringify(summary));
    return true;
  } catch (_) {
    return false;
  }
}

async function getLastSessionSummary() {
  try {
    const storage = resolveAsyncStorage();
    const raw = await storage.getItem(SESSION_SUMMARY_KEY);
    if (!raw || typeof raw !== 'string') return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && parsed.id ? parsed : null;
  } catch (_) {
    return null;
  }
}

async function clearLastSessionSummary() {
  try {
    const storage = resolveAsyncStorage();
    await storage.removeItem(SESSION_SUMMARY_KEY);
    return true;
  } catch (_) {
    return false;
  }
}

module.exports = {
  CACHE_PREFIX,
  SESSION_SUMMARY_KEY,
  CACHE_TTLS,
  buildSnapshotKey,
  readCachedSnapshot,
  writeCachedSnapshot,
  invalidateCachedSnapshot,
  clearCustomerDeviceCache,
  setLastSessionSummary,
  getLastSessionSummary,
  clearLastSessionSummary,
};
