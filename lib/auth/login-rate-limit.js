const { createHash } = require('node:crypto');
const db = require('../db/pool');

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_SECONDS = 300;

async function runStaffLoginAttempt(portal, identifier, verifyCredentials) {
  const key = createHash('sha256').update(JSON.stringify([portal, identifier])).digest('hex');

  return db.withTransaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key]);
    const { rows: [limit] } = await client.query(
      `SELECT GREATEST(0, CEIL(EXTRACT(EPOCH FROM locked_until - clock_timestamp())))::int AS remaining_seconds
       FROM pondfish_auth.staff_login_limits WHERE key = $1`, [key],
    );
    if (limit?.remaining_seconds > 0) {
      const remainingSeconds = limit.remaining_seconds;
      throw Object.assign(new Error(`Too many failed attempts. Please wait ${remainingSeconds} seconds and try again.`), {
        code: 'RATE_LIMIT_EXCEEDED', status: 429, remainingSeconds,
      });
    }

    const result = await verifyCredentials(client);
    if (result.valid) {
      if (limit) await client.query('DELETE FROM pondfish_auth.staff_login_limits WHERE key = $1', [key]);
      return result;
    }

    await client.query(
      `WITH failure_time AS (SELECT clock_timestamp() AS ts),
            next_failure AS (
              SELECT ts, CASE WHEN last_failed_at > ts - make_interval(secs => $3::int)
                              THEN failure_count + 1 ELSE 1 END AS count
              FROM failure_time LEFT JOIN pondfish_auth.staff_login_limits ON key = $1
            )
       INSERT INTO pondfish_auth.staff_login_limits (key, failure_count, last_failed_at, locked_until)
       SELECT $1, count, ts, CASE WHEN count >= $2::int THEN ts + make_interval(secs => $3::int) END
       FROM next_failure
       ON CONFLICT (key) DO UPDATE SET failure_count = EXCLUDED.failure_count,
           last_failed_at = EXCLUDED.last_failed_at, locked_until = EXCLUDED.locked_until`,
      [key, MAX_FAILED_ATTEMPTS, LOCKOUT_SECONDS],
    );
    return result;
  });
}

module.exports = { runStaffLoginAttempt };
