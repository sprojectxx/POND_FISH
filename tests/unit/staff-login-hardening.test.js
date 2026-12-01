const assert = require('node:assert/strict');
const test = require('node:test');
const pool = require('../../lib/db/pool');
const { createLoginRateLimiter } = require('../../lib/auth/login-rate-limit');

test('Staff login cooldown applies after five failures and expires', (t) => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const limiter = createLoginRateLimiter();

  for (let count = 0; count < 5; count += 1) {
    assert.doesNotThrow(() => limiter.check('worker-one'));
    limiter.recordFailure('worker-one');
  }
  assert.throws(() => limiter.check('worker-one'), { status: 429, remainingSeconds: 300 });
  assert.doesNotThrow(() => limiter.check('worker-two'));

  now += 300000;
  limiter.recordFailure('worker-one');
  assert.doesNotThrow(() => limiter.check('worker-one'));
});

test('Legacy worker credential must be upgraded before it can authenticate', async (t) => {
  const legacyPassword = 'fixture-legacy-password';
  let rowsUpdated = 1;
  const write = t.mock.method(pool, 'query', async (_sql, params) => {
    const [hash, workerId, originalCredential] = params;
    assert.equal(workerId, 'fixture-worker');
    assert.equal(originalCredential, legacyPassword);
    assert.notEqual(hash, legacyPassword);
    assert.equal(workerRepository.verifyPassword(legacyPassword, hash), true);
    return { rowCount: rowsUpdated };
  });
  const workerRepository = require('../../lib/db/repositories/workerRepository');
  const adminRepository = require('../../lib/db/repositories/adminRepository');

  assert.equal(adminRepository.verifyPassword(legacyPassword, legacyPassword), false);
  assert.equal(workerRepository.verifyPassword(legacyPassword, legacyPassword), false);
  assert.equal(await workerRepository.upgradeLegacyPassword('fixture-worker', 'wrong-password', legacyPassword), false);
  assert.equal(write.mock.callCount(), 0);
  assert.equal(await workerRepository.upgradeLegacyPassword('fixture-worker', legacyPassword, legacyPassword), true);

  rowsUpdated = 0;
  assert.equal(await workerRepository.upgradeLegacyPassword('fixture-worker', legacyPassword, legacyPassword), false);
});
