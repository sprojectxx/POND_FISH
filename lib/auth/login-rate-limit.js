const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_WINDOW_MS = 5 * 60 * 1000;

function createLoginRateLimiter() {
  const attempts = new Map();
  let nextCleanupAt = 0;

  return {
    check(identifier) {
      const remainingMs = (attempts.get(identifier)?.lockedUntil || 0) - Date.now();
      if (remainingMs <= 0) return;

      const remainingSeconds = Math.ceil(remainingMs / 1000);
      const error = new Error(`Too many failed attempts. Please wait ${remainingSeconds} seconds and try again.`);
      error.code = 'RATE_LIMIT_EXCEEDED';
      error.status = 429;
      error.remainingSeconds = remainingSeconds;
      throw error;
    },
    recordFailure(identifier) {
      if (!identifier) return;
      const now = Date.now();
      if (now >= nextCleanupAt) {
        for (const [key, entry] of attempts) {
          if (now - entry.lastAttempt >= LOCKOUT_WINDOW_MS) attempts.delete(key);
        }
        nextCleanupAt = now + LOCKOUT_WINDOW_MS;
      }
      const previous = attempts.get(identifier);
      const count = previous && now - previous.lastAttempt < LOCKOUT_WINDOW_MS ? previous.count + 1 : 1;
      attempts.set(identifier, {
        count,
        lastAttempt: now,
        lockedUntil: count >= MAX_FAILED_ATTEMPTS ? now + LOCKOUT_WINDOW_MS : 0,
      });
    },
    reset(identifier) {
      attempts.delete(identifier);
    },
  };
}

module.exports = { createLoginRateLimiter };
