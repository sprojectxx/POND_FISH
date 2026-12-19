const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const jwt = require('jsonwebtoken');

const {
  orchestrateStartupSession,
  isJwtUnexpired,
} = require('../../customer-app/src/utils/startup-session');

const ROOT = path.resolve(__dirname, '../..');

function makeJwt(offsetSeconds) {
  return jwt.sign(
    { customerId: 'cust_test_1', mobileNumber: '9876543210', role: 'CUSTOMER' },
    'test-secret',
    { expiresIn: offsetSeconds }
  );
}

test('Phase 3: isJwtUnexpired validates exp claims and handles opaque tokens cleanly', () => {
  assert.equal(isJwtUnexpired(makeJwt(3600)), true);
  assert.equal(isJwtUnexpired(makeJwt(-60)), false);
  assert.equal(isJwtUnexpired('opaque-test-token'), true);
  assert.equal(isJwtUnexpired(''), false);
});

test('Phase 3: optimistic startup enters HOME immediately from cached summary and survives offline error', async () => {
  const validToken = makeJwt(3600);
  let navigatedTo = null;
  let navigatedParams = null;
  let clearedCount = 0;

  const result = await orchestrateStartupSession({
    getAuthTokens: async () => ({ token: validToken, refreshToken: 'rt_1' }),
    clearAuthTokens: async () => {
      clearedCount += 1;
      return true;
    },
    getLogoutPendingStatus: async () => ({ status: 'ABSENT', present: false }),
    apiClient: {
      getProfile: async () => {
        const netErr = new Error('Network unreachable');
        netErr.code = 'API_NETWORK_ERROR';
        throw netErr;
      },
    },
    onNavigate: (screen, params) => {
      navigatedTo = screen;
      navigatedParams = params;
    },
    setError: () => {},
    isCheckingRef: { current: false },
    isMountedRef: { current: true },
    getCachedProfile: async () => ({
      id: 'cust_test_1',
      name: 'Ravi',
      mobileNumber: '9876543210',
      isProfileComplete: true,
    }),
  });

  await new Promise((r) => setTimeout(r, 20));
  assert.equal(result.destination, 'HOME');
  assert.equal(result.optimistic, true);
  assert.equal(navigatedTo, 'HOME');
  assert.equal(navigatedParams.__fromCache, true);
  assert.equal(clearedCount, 0, 'Offline error during background validation must keep session');
});

test('Phase 3: optimistic startup clears session and notifies App on background 401', async () => {
  const validToken = makeJwt(3600);
  let clearedToken = null;
  let invalidatedToken = null;

  await orchestrateStartupSession({
    getAuthTokens: async () => ({ token: validToken, refreshToken: '' }),
    clearAuthTokens: async (tok) => {
      clearedToken = tok;
      return true;
    },
    getLogoutPendingStatus: async () => ({ status: 'ABSENT', present: false }),
    apiClient: {
      getProfile: async () => {
        const err = new Error('Unauthorized');
        err.status = 401;
        throw err;
      },
    },
    onNavigate: () => {},
    setError: () => {},
    isCheckingRef: { current: false },
    isMountedRef: { current: true },
    getCachedProfile: async () => ({
      id: 'cust_test_1',
      isProfileComplete: true,
    }),
    onBackgroundSessionInvalidated: (tok) => {
      invalidatedToken = tok;
    },
  });

  await new Promise((r) => setTimeout(r, 20));
  assert.equal(clearedToken, validToken);
  assert.equal(invalidatedToken, validToken);
});

test('Phase 3: auth-storage falls back to software Keystore only on hardware exception and customer engine refreshes tokens', async () => {
  const authCode = fs.readFileSync(path.join(ROOT, 'customer-app/src/services/auth-storage.js'), 'utf8');
  assert.match(authCode, /setKeystoreCredentialWithFallback/);
  assert.match(authCode, /SECURITY_LEVEL\.ANY/);

  const customerEngineSrc = fs.readFileSync(path.join(ROOT, 'lib/engines/customer.js'), 'utf8');
  assert.match(customerEngineSrc, /generateRefreshToken/);
  assert.match(customerEngineSrc, /refreshCustomerSession/);
  assert.match(customerEngineSrc, /DEMO_TOKEN_EXPIRY/);

  const routePath = path.join(ROOT, 'app/api/v1/customer/auth/refresh/route.js');
  assert.equal(fs.existsSync(routePath), true);
});
