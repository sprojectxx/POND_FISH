const assert = require('node:assert/strict');
const test = require('node:test');
const pool = require('../../lib/db/pool');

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
