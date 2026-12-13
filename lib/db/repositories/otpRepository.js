const crypto = require('crypto');
const { withTransaction, query } = require('../pool');

const WINDOW_MS = 10 * 60 * 1000;
const COOLDOWN_MS = 60 * 1000;
const EXPIRY_MS = 5 * 60 * 1000;

async function lockLimit(client, key, now) {
  await client.query(
    'INSERT INTO pondfish_auth.otp_limits (key, started_at) VALUES ($1, $2) ON CONFLICT DO NOTHING',
    [key, now],
  );
  const { rows: [row] } = await client.query(
    'SELECT * FROM pondfish_auth.otp_limits WHERE key = $1 FOR UPDATE', [key],
  );
  if (now - row.started_at >= WINDOW_MS) {
    return { key, started_at: now, attempts: 0, last_attempt_at: row.last_attempt_at };
  }
  return row;
}

async function recordAttempt(client, limit, now) {
  await client.query(
    'UPDATE pondfish_auth.otp_limits SET started_at = $2, attempts = $3, last_attempt_at = $4 WHERE key = $1',
    [limit.key, limit.started_at, limit.attempts + 1, now],
  );
}

function limited(now, until) {
  return { code: 'OTP_RATE_LIMITED', retryAfterSeconds: Math.max(1, Math.ceil((until - now) / 1000)) };
}

async function issueOtp({ mobileNumber, source, otpHash }) {
  return withTransaction(async (client) => {
    const { rows: [{ now }] } = await client.query('SELECT transaction_timestamp() AS now');
    const bySource = await lockLimit(client, `send:source:${source}`, now);
    const byMobile = await lockLimit(client, `send:mobile:${mobileNumber}`, now);
    if (bySource.attempts >= 30) return limited(now, +bySource.started_at + WINDOW_MS);
    await recordAttempt(client, bySource, now);
    if (byMobile.attempts >= 5) return limited(now, +byMobile.started_at + WINDOW_MS);
    if (byMobile.last_attempt_at && now - byMobile.last_attempt_at < COOLDOWN_MS) {
      return { ...limited(now, +byMobile.last_attempt_at + COOLDOWN_MS), code: 'OTP_COOLDOWN_ACTIVE' };
    }
    await recordAttempt(client, byMobile, now);
    const challengeId = crypto.randomUUID();
    await client.query(
      `INSERT INTO pondfish_auth.customer_otps (mobile_number, challenge_id, otp_hash, expires_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (mobile_number) DO UPDATE SET
         challenge_id = EXCLUDED.challenge_id, otp_hash = EXCLUDED.otp_hash, expires_at = EXCLUDED.expires_at`,
      [mobileNumber, challengeId, otpHash, new Date(+now + EXPIRY_MS)],
    );
    return { challengeId, cooldownSeconds: COOLDOWN_MS / 1000, expiresInSeconds: EXPIRY_MS / 1000 };
  });
}

async function discardOtp(mobileNumber, challengeId) {
  await query('DELETE FROM pondfish_auth.customer_otps WHERE mobile_number = $1 AND challenge_id = $2', [mobileNumber, challengeId]);
}

async function verifyAndConsumeOtp({ mobileNumber, source, otpHash }) {
  return withTransaction(async (client) => {
    const { rows: [{ now }] } = await client.query('SELECT transaction_timestamp() AS now');
    const bySource = await lockLimit(client, `verify:source:${source}`, now);
    const byMobile = await lockLimit(client, `verify:mobile:${mobileNumber}`, now);
    if (bySource.attempts >= 60) return limited(now, +bySource.started_at + WINDOW_MS);
    await recordAttempt(client, bySource, now);
    if (byMobile.attempts >= 5) return limited(now, +byMobile.started_at + WINDOW_MS);

    const { rows: [challenge] } = await client.query(
      'SELECT * FROM pondfish_auth.customer_otps WHERE mobile_number = $1 FOR UPDATE', [mobileNumber],
    );
    if (!challenge || challenge.expires_at <= now) {
      if (challenge) await client.query('DELETE FROM pondfish_auth.customer_otps WHERE mobile_number = $1', [mobileNumber]);
      return { code: 'OTP_EXPIRED' };
    }
    const expected = Buffer.from(challenge.otp_hash, 'hex');
    const supplied = Buffer.from(otpHash, 'hex');
    if (expected.length !== supplied.length || !crypto.timingSafeEqual(expected, supplied)) {
      await recordAttempt(client, byMobile, now);
      return byMobile.attempts === 4
        ? limited(now, +byMobile.started_at + WINDOW_MS)
        : { code: 'INVALID_OTP' };
    }

    await client.query('DELETE FROM pondfish_auth.customer_otps WHERE mobile_number = $1', [mobileNumber]);
    return { valid: true };
  });
}

module.exports = { issueOtp, discardOtp, verifyAndConsumeOtp };
