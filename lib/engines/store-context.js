'use strict';

const { getPool } = require('../db/pool');

/**
 * Safely parse a database setting value.
 * Throws STORE_CONFIG_INVALID (500) if JSON is syntactically malformed.
 * @param {string} key
 * @param {*} rawValue
 * @returns {*}
 */
function parseSettingValue(key, rawValue) {
  if (rawValue === null || rawValue === undefined) {
    return null;
  }
  if (typeof rawValue === 'object') {
    return rawValue;
  }
  if (typeof rawValue === 'string') {
    const trimmed = rawValue.trim();
    if (!trimmed) {
      return null;
    }
    // If it starts with JSON syntax indicators, parse strictly
    if (trimmed.startsWith('{') || trimmed.startsWith('[') || (trimmed.startsWith('"') && trimmed.endsWith('"'))) {
      try {
        return JSON.parse(trimmed);
      } catch (parseErr) {
        const err = new Error('Authoritative store configuration is malformed or invalid.');
        err.code = 'STORE_CONFIG_INVALID';
        err.status = 500;
        err.cause = parseErr;
        throw err;
      }
    }
    return trimmed;
  }
  return rawValue;
}

/**
 * Extract clean string store ID from parsed setting value.
 * @param {*} val
 * @returns {string|null}
 */
function extractStoreId(val) {
  if (!val) return null;
  if (typeof val === 'string') {
    const t = val.trim();
    return t || null;
  }
  if (typeof val === 'object' && !Array.isArray(val)) {
    const sid = val.storeId || val.store_id || val.id;
    if (typeof sid === 'string') {
      const t = sid.trim();
      return t || null;
    }
    if (sid !== undefined && sid !== null) {
      const t = String(sid).trim();
      return t || null;
    }
  }
  return null;
}

/**
 * Resolves and strictly validates the authoritative store assignment for booking creation.
 * Single-Store MVP Policy:
 * 1. Derives authoritative store from database settings ('active_store_id', 'store_info', 'store_destination').
 *    - 'active_store_id' is the explicit, primary authoritative setting.
 *    - In the absence of 'active_store_id', non-conflicting store ID from 'store_info' or 'store_destination' is accepted.
 *    - Contradictory store IDs between 'store_info' and 'store_destination' fail closed (STORE_CONFIG_AMBIGUOUS 500).
 * 2. Fail-closed on settings query failure or malformed JSON (STORE_CONFIG_UNAVAILABLE / STORE_CONFIG_INVALID 500).
 *    No silent fallback to process.env or hardcoded defaults.
 * 3. Enforces Single-Store isolation: In Single-Store mode, metadata (store_info, store_destination)
 *    and multi-store registry keys cannot authorize non-primary stores.
 *    Any requested store ID that does not strictly match the single configured active store is rejected (400 INVALID_STORE_ID).
 * 4. Blank, malformed, inactive, or conflicting requested store IDs are rejected with 400 INVALID_STORE_ID.
 * 5. Omitted store ID resolves to the configured authoritative store.
 *
 * @param {object} [client] - Optional transactional pg client
 * @param {string} [requestedStoreId]
 * @returns {Promise<string>} authoritative store_id
 */
async function readAuthoritativeStoreContext(client, requestedStoreId = undefined) {
  const runner = client || getPool();

  // 1. Fetch configured store identity from database settings
  let settingsRows;
  try {
    const res = await runner.query(
      "SELECT key, value FROM settings WHERE key IN ('active_store_id', 'store_info', 'store_destination', 'authorized_stores', 'store_registry', 'stores');"
    );
    settingsRows = res?.rows || [];
  } catch (err) {
    const dbErr = new Error('Authoritative store configuration is temporarily unavailable.');
    dbErr.code = 'STORE_CONFIG_UNAVAILABLE';
    dbErr.status = 500;
    dbErr.cause = err;
    throw dbErr;
  }

  let activeStoreFound = false;
  let activeStoreId = null;
  let storeInfoStoreId = null;
  let storeInfo = null;
  let storeDestStoreId = null;

  for (const r of settingsRows) {
    const parsed = parseSettingValue(r.key, r.value);

    if (r.key === 'active_store_id') {
      activeStoreFound = true;
      activeStoreId = extractStoreId(parsed);
      if (!activeStoreId) {
        const err = new Error('Authoritative store configuration is malformed or invalid.');
        err.code = 'STORE_CONFIG_INVALID';
        err.status = 500;
        throw err;
      }
    } else if (r.key === 'store_info') {
      storeInfo = r.value;
      storeInfoStoreId = extractStoreId(parsed);
    } else if (r.key === 'store_destination') {
      storeDestStoreId = extractStoreId(parsed);
    }
  }

  // 2. Resolve Single-Store authoritative active store ID
  let configuredStoreId = null;

  if (activeStoreFound) {
    // Primary authoritative key is active_store_id
    configuredStoreId = activeStoreId;
  } else if (storeInfoStoreId && storeDestStoreId) {
    // If both store_info and store_destination specify store IDs without primary active_store_id,
    // they must not contradict each other
    if (storeInfoStoreId !== storeDestStoreId) {
      const err = new Error('Authoritative store configuration is ambiguous or contradictory.');
      err.code = 'STORE_CONFIG_AMBIGUOUS';
      err.status = 500;
      throw err;
    }
    configuredStoreId = storeInfoStoreId;
  } else if (storeInfoStoreId) {
    configuredStoreId = storeInfoStoreId;
  } else if (storeDestStoreId) {
    configuredStoreId = storeDestStoreId;
  }

  // Fail closed if no authoritative store ID is configured in settings
  if (!configuredStoreId) {
    const err = new Error('Authoritative store is not configured in system settings.');
    err.code = 'STORE_NOT_CONFIGURED';
    err.status = 500;
    throw err;
  }

  // 3. Validate client-supplied storeId
  if (requestedStoreId !== undefined) {
    if (requestedStoreId === null || typeof requestedStoreId !== 'string') {
      const err = new Error('Requested store ID must be a non-empty string.');
      err.code = 'INVALID_STORE_ID';
      err.status = 400;
      throw err;
    }

    const cleanRequested = requestedStoreId.trim();
    if (!cleanRequested) {
      const err = new Error('Requested store ID cannot be blank.');
      err.code = 'INVALID_STORE_ID';
      err.status = 400;
      throw err;
    }

    // In Single-Store mode, only the single configured active store may be accepted.
    // Client cannot choose any conflicting, unauthorized, or inactive store.
    if (cleanRequested !== configuredStoreId) {
      const err = new Error(`Requested store "${cleanRequested}" is not an authorized active store.`);
      err.code = 'INVALID_STORE_ID';
      err.status = 400;
      throw err;
    }

    return { storeId: configuredStoreId, storeInfo };
  }

  // Omitted optional store ID resolves to the configured authoritative store
  return { storeId: configuredStoreId, storeInfo };
}

// Preserve the existing booking-facing contract.
async function resolveAuthoritativeBookingStore(client, requestedStoreId = undefined) {
  return (await readAuthoritativeStoreContext(client, requestedStoreId)).storeId;
}

module.exports = { readAuthoritativeStoreContext, resolveAuthoritativeBookingStore };
