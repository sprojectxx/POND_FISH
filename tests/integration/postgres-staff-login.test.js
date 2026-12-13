const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const test = require('node:test');

const databaseUrl = process.env.PONDFISH_STAFF_TEST_DATABASE_URL;

test('PostgreSQL serializes staff login attempts and clears the limit on success', { skip: !databaseUrl }, async () => {
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(new URL(databaseUrl).hostname));
  process.env.DATABASE_URL = databaseUrl;
  const db = require('../../lib/db/pool');
  const { runStaffLoginAttempt } = require('../../lib/auth/login-rate-limit');
  const identifier = randomUUID();
  const keyFor = (portal) => createHash('sha256').update(JSON.stringify([portal, identifier])).digest('hex');
  const key = keyFor('worker');
  const invalid = async () => ({ valid: false });
  const valid = async () => ({ valid: true });

  try {
    await runStaffLoginAttempt('worker', identifier, invalid);
    await runStaffLoginAttempt('worker', identifier, valid);
    assert.equal((await db.query('SELECT key FROM pondfish_auth.staff_login_limits WHERE key = $1', [key])).rowCount, 0);

    const attempts = await Promise.allSettled(
      Array.from({ length: 6 }, () => runStaffLoginAttempt('worker', identifier, invalid)),
    );
    assert.equal(attempts.filter((attempt) => attempt.status === 'fulfilled').length, 5);
    assert.equal(attempts.filter((attempt) => attempt.reason?.code === 'RATE_LIMIT_EXCEEDED').length, 1);
    await assert.rejects(() => runStaffLoginAttempt('worker', identifier, valid),
      (error) => error.status === 429 && error.remainingSeconds > 0 && error.remainingSeconds <= 300);
    assert.equal((await runStaffLoginAttempt('admin', identifier, valid)).valid, true);

    await db.query(
      `UPDATE pondfish_auth.staff_login_limits
       SET last_failed_at = CURRENT_TIMESTAMP - INTERVAL '301 seconds',
           locked_until = CURRENT_TIMESTAMP - INTERVAL '1 second' WHERE key = $1`, [key],
    );
    await runStaffLoginAttempt('worker', identifier, invalid);
    const { rows: [limit] } = await db.query(
      'SELECT failure_count, locked_until FROM pondfish_auth.staff_login_limits WHERE key = $1', [key],
    );
    assert.equal(limit.failure_count, 1);
    assert.equal(limit.locked_until, null);
  } finally {
    await db.query('DELETE FROM pondfish_auth.staff_login_limits WHERE key = ANY($1::text[])', [[key, keyFor('admin')]]);
    await db.resetPool();
  }
});
