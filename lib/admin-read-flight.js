// Pending reads belong to one mounted component, never a shared session cache.
// A settled response is always discarded, so refresh re-authorizes on the server.
function createAdminReadFlight(fetchImpl = (...args) => fetch(...args)) {
  const pending = new Map();
  function read(url) {
    if (typeof url !== 'string' || !url.startsWith('/api/v1/admin/') || url.includes('\\')) {
      throw new Error('Only same-origin admin GET requests can be shared');
    }
    const existing = pending.get(url);
    if (existing) return existing.promise;
    const controller = new AbortController();
    const entry = { controller, promise: null };
    entry.promise = Promise.resolve()
      .then(() => fetchImpl(url, {
        method: 'GET', credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
        headers: { 'Cache-Control': 'no-cache, no-store, must-revalidate' },
      }))
      .then(async response => ({
        status: response.status, ok: response.ok,
        body: await response.json().catch(() => null),
      }))
      .finally(() => {
        if (pending.get(url) === entry) pending.delete(url);
      });
    pending.set(url, entry);
    return entry.promise;
  }
  function reset() {
    for (const entry of pending.values()) entry.controller.abort();
    pending.clear();
  }
  return { read, reset };
}

// Signal other tabs after a cookie-changing login/logout; keep no user
// metadata, token or access-control state in localStorage.
const ADMIN_SESSION_REVISION_KEY = 'pondfish_admin_session_revision';

function announceAdminSessionChange() {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem('pondfish_admin_user');
    window.localStorage.setItem(ADMIN_SESSION_REVISION_KEY,
      Date.now().toString(36) + '-' + Math.random().toString(36).slice(2));
  } catch {
    // Cookie-backed auth remains authoritative if browser storage is disabled.
  }
}

module.exports = { createAdminReadFlight, ADMIN_SESSION_REVISION_KEY, announceAdminSessionChange };
