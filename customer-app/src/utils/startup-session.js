/**
 * Customer Application Startup Session Orchestrator
 * Traceability: Phase 3B.2 Splash Screen & First-Content Loading Optimization
 * 
 * Orchestrates secure session validation during application startup:
 * 1. Reads hardware-backed Android Keystore for existing credentials.
 * 2. If no credentials exist, transitions immediately to PHONE_AUTH.
 * 3. If credentials exist, validates session with backend (api.getProfile).
 * 4. On valid session, transitions to HOME (if profile complete) or PROFILE_COMPLETION.
 * 5. On HTTP 401 (expired/revoked), clears stale credentials using token identity (clearAuthTokens(stored.token)).
 *    Only transitions to PHONE_AUTH if the stored token matched and was successfully cleared.
 * 6. On network failure, preserves credentials and surfaces retry state.
 * 7. Enforces concurrency protection (isCheckingRef) and unmount protection (isMountedRef).
 */

function decodeBase64Url(str) {
  const normalized = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  if (typeof Buffer === 'function') {
    return Buffer.from(padded, 'base64').toString('utf8');
  }
  if (typeof atob === 'function') {
    return atob(padded);
  }
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < padded.length; i++) {
    const ch = padded[i];
    if (ch === '=') break;
    const val = alphabet.indexOf(ch);
    if (val === -1) continue;
    buffer = (buffer << 6) | val;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((buffer >> bits) & 0xff);
    }
  }
  return out;
}

function isJwtUnexpired(token) {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 3) return true;
  try {
    const payload = JSON.parse(decodeBase64Url(parts[1]));
    if (payload && typeof payload.exp === 'number') {
      return payload.exp * 1000 > Date.now() + 15000;
    }
    return true;
  } catch {
    return true;
  }
}

async function orchestrateStartupSession({
  getAuthTokens,
  clearAuthTokens,
  isLogoutPending,
  getLogoutPendingStatus,
  apiClient,
  onNavigate,
  setError,
  isCheckingRef,
  isMountedRef,
  getCachedProfile = null,
  saveAuthTokens = null,
  onBackgroundProfileSynced = null,
  onBackgroundSessionInvalidated = null,
}) {
  // Prevent duplicate concurrent execution
  if (isCheckingRef?.current) {
    return null;
  }
  if (isCheckingRef) {
    isCheckingRef.current = true;
  }

  // Clear previous error if mounted
  if (isMountedRef?.current && typeof setError === 'function') {
    setError(null);
  }

  try {
    // Check if an incomplete or interrupted logout tombstone exists
    let tombstoneStatus = 'ABSENT';
    let tombstoneError = null;

    if (typeof getLogoutPendingStatus === 'function') {
      try {
        const res = await getLogoutPendingStatus();
        tombstoneStatus = res?.status || (res?.present ? 'PRESENT' : 'ABSENT');
        tombstoneError = res?.error || null;
      } catch (err) {
        tombstoneStatus = 'UNKNOWN';
        tombstoneError = err;
      }
    } else if (typeof isLogoutPending === 'function') {
      try {
        const pending = await isLogoutPending();
        tombstoneStatus = pending ? 'PRESENT' : 'ABSENT';
      } catch (err) {
        tombstoneStatus = 'UNKNOWN';
        tombstoneError = err;
      }
    }

    // Invariant: If secure storage cannot establish whether an interrupted logout exists,
    // startup must route to locked LOGOUT_FAILURE and NEVER restore the session or route to PHONE_AUTH
    if (tombstoneStatus === 'UNKNOWN') {
      console.error('[STARTUP] Cannot establish logout tombstone state; routing to locked failure', tombstoneError);
      if (isMountedRef?.current && typeof onNavigate === 'function') {
        onNavigate('LOGOUT_FAILURE', {
          error: 'Secure storage error: Cannot determine session state. Please retry logout or restart.',
        });
      }
      return { destination: 'LOGOUT_FAILURE', storageError: tombstoneError };
    }

    if (tombstoneStatus === 'PRESENT') {
      try {
        let didClear = false;
        if (typeof clearAuthTokens === 'function') {
          didClear = await clearAuthTokens();
        }
        if (didClear) {
          if (isMountedRef?.current && typeof onNavigate === 'function') {
            onNavigate('PHONE_AUTH');
          }
          return { destination: 'PHONE_AUTH', cleared: true };
        }
      } catch (storageErr) {
        console.error('[STARTUP] Interrupted logout recovery failed to clear Keystore', storageErr);
        if (isMountedRef?.current && typeof onNavigate === 'function') {
          onNavigate('LOGOUT_FAILURE', { error: 'Previous logout could not clear stored credentials. Please retry.' });
        }
        return { destination: 'LOGOUT_FAILURE', storageError: storageErr };
      }
    }

    // 1. Read hardware-backed Android Keystore
    let stored = null;
    try {
      stored = await getAuthTokens();
    } catch (storageErr) {
      console.error('[STARTUP] Secure storage error reading credentials', storageErr);
      if (isMountedRef?.current && typeof onNavigate === 'function') {
        onNavigate('LOGOUT_FAILURE', { error: 'Secure storage error: Unable to verify stored session.' });
      }
      return { destination: 'LOGOUT_FAILURE', storageError: storageErr };
    }

    // Check mount state after async Keystore read
    if (isMountedRef && !isMountedRef.current) {
      return null;
    }

    if (!stored || !stored.token) {
      // No existing session -> transition to phone authentication
      if (isMountedRef?.current && typeof onNavigate === 'function') {
        onNavigate('PHONE_AUTH');
      }
      return { destination: 'PHONE_AUTH' };
    }

    // Optimistic startup path when caller supplies a cached customer summary and JWT is unexpired:
    // Enter HOME immediately and validate/refresh silently in background without blocking on splash.
    if (typeof getCachedProfile === 'function' && isJwtUnexpired(stored.token)) {
      const cachedProfile = await Promise.resolve(getCachedProfile()).catch(() => null);
      if (isMountedRef && !isMountedRef.current) {
        return null;
      }
      if (cachedProfile && cachedProfile.id && cachedProfile.isProfileComplete) {
        if (typeof onNavigate === 'function') {
          onNavigate('HOME', { customer: cachedProfile, token: stored.token, __fromCache: true });
        }
        if (isCheckingRef) {
          isCheckingRef.current = false;
        }

        // Silent background validation: keeps session alive offline; only logs out on confirmed 401
        Promise.resolve()
          .then(() => apiClient.getProfile(stored.token, { skipUnauthorizedHandler: true }))
          .then((response) => {
            if (response?.data && typeof onBackgroundProfileSynced === 'function') {
              onBackgroundProfileSynced(response.data);
            }
          })
          .catch(async (bgErr) => {
            if (bgErr?.status === 401) {
              if (stored.refreshToken && typeof apiClient?.refreshSession === 'function') {
                try {
                  const refRes = await apiClient.refreshSession(stored.refreshToken, { skipUnauthorizedHandler: true });
                  if (refRes?.success && refRes?.data?.token) {
                    if (typeof saveAuthTokens === 'function') {
                      await saveAuthTokens(refRes.data.token, refRes.data.refreshToken || stored.refreshToken).catch(() => {});
                    }
                    if (typeof onBackgroundProfileSynced === 'function' && refRes.data.customer) {
                      onBackgroundProfileSynced(refRes.data.customer);
                    }
                    return;
                  }
                } catch (_) {}
              }
              try {
                const didClear = typeof clearAuthTokens === 'function' ? await clearAuthTokens(stored.token) : false;
                if (didClear && typeof onBackgroundSessionInvalidated === 'function') {
                  onBackgroundSessionInvalidated(stored.token);
                }
              } catch (_) {}
            }
          });

        return { destination: 'HOME', customer: cachedProfile, token: stored.token, optimistic: true };
      }
    }

    // 2. Validate session with PondFish backend
    // Pass skipUnauthorizedHandler: true so startup orchestrator has single ownership
    // of 401 session clearance, preventing duplicate handling with global unauthorized callback.
    try {
      const response = await apiClient.getProfile(stored.token, { skipUnauthorizedHandler: true });
      const customer = response?.data;

      // Check mount state after async API call
      if (isMountedRef && !isMountedRef.current) {
        return null;
      }

      if (customer && customer.isProfileComplete) {
        if (isMountedRef?.current && typeof onNavigate === 'function') {
          onNavigate('HOME', { customer, token: stored.token });
        }
        return { destination: 'HOME', customer, token: stored.token };
      } else {
        if (isMountedRef?.current && typeof onNavigate === 'function') {
          onNavigate('PROFILE_COMPLETION', { customer, token: stored.token });
        }
        return { destination: 'PROFILE_COMPLETION', customer, token: stored.token };
      }
    } catch (apiErr) {
      // Check mount state after async error
      if (isMountedRef && !isMountedRef.current) {
        return null;
      }

      if (apiErr?.status === 401) {
        // Token expired or revoked -> clear stale session safely verifying token identity
        try {
          let didClear = false;
          if (typeof clearAuthTokens === 'function') {
            didClear = await clearAuthTokens(stored.token);
          }

          // Check component mounted state after awaited storage operation
          if (isMountedRef && !isMountedRef.current) {
            return null;
          }

          if (didClear) {
            // Rejected token was verified and safely cleared -> navigate to phone authentication
            if (isMountedRef?.current && typeof onNavigate === 'function') {
              onNavigate('PHONE_AUTH');
            }
            return { destination: 'PHONE_AUTH', cleared: true };
          } else {
            // Stored token changed or no longer matches -> abort stale clearance, do not navigate to PHONE_AUTH
            console.warn('[STARTUP SESSION] Aborted 401 session clear: stored token changed');
            const errorMsg = 'Your session has changed. Please try again.';
            if (isMountedRef?.current && typeof setError === 'function') {
              setError(errorMsg);
            }
            if (isCheckingRef) {
              isCheckingRef.current = false;
            }
            return { error: errorMsg, cleared: false, aborted: true };
          }
        } catch (storageErr) {
          // Explicitly handle storage clearance exception without silently navigating to PHONE_AUTH
          console.error('[STARTUP STORAGE ERROR]', storageErr);
          if (isMountedRef && !isMountedRef.current) {
            return null;
          }
          const errorMsg = 'Unable to reset session. Please try again.';
          if (isMountedRef?.current && typeof setError === 'function') {
            setError(errorMsg);
          }
          if (isCheckingRef) {
            isCheckingRef.current = false;
          }
          return { error: errorMsg, storageError: storageErr };
        }
      } else {
        // Network / transient backend error: preserve credentials and surface retry state
        console.warn('[STARTUP SESSION] Validation failed due to network/server error; preserving session for retry');
        const networkErrorMsg = 'Unable to connect to PondFish. Please check your internet connection and try again.';
        if (isMountedRef?.current && typeof setError === 'function') {
          setError(networkErrorMsg);
        }
        if (isCheckingRef) {
          isCheckingRef.current = false;
        }
        return { error: networkErrorMsg, isNetwork: true };
      }
    }
  } catch (e) {
    console.error('[SPLASH ERROR]', e);
    const errorMsg = 'We couldn’t start PondFish.';
    if (isMountedRef?.current && typeof setError === 'function') {
      setError(errorMsg);
    }
    if (isCheckingRef) {
      isCheckingRef.current = false;
    }
    return { error: errorMsg, exception: e };
  }
}

module.exports = {
  orchestrateStartupSession,
  isJwtUnexpired,
};
