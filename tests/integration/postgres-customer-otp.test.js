const assert = require('node:assert/strict');
const { randomBytes, randomInt } = require('node:crypto');
const test = require('node:test');

const databaseUrl = process.env.PONDFISH_OTP_TEST_DATABASE_URL;

test('customer OTP is single use and resends preserve the failed-attempt limit', { skip: !databaseUrl }, async () => {
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(new URL(databaseUrl).hostname));
  process.env.DATABASE_URL = databaseUrl;

  const { issueOtp, verifyAndConsumeOtp } = require('../../lib/db/repositories/otpRepository');
  const { query, resetPool } = require('../../lib/db/pool');
  const mobileNumber = String(randomInt(6000000000, 10000000000));
  const source = randomBytes(12).toString('hex');
  const code = { mobileNumber, source, otpHash: randomBytes(32).toString('hex') };
  const wrong = { ...code, otpHash: randomBytes(32).toString('hex') };
  const sendKey = `send:mobile:${mobileNumber}`;
  const keys = [sendKey, `verify:mobile:${mobileNumber}`, `send:source:${source}`, `verify:source:${source}`];
  const allowResend = () => query(
    "UPDATE pondfish_auth.otp_limits SET last_attempt_at = CURRENT_TIMESTAMP - INTERVAL '61 seconds' WHERE key = $1",
    [sendKey],
  );

  try {
    assert.ok((await issueOtp(code)).challengeId);
    assert.equal((await issueOtp(code)).code, 'OTP_COOLDOWN_ACTIVE');
    const responses = await Promise.all([verifyAndConsumeOtp(code), verifyAndConsumeOtp(code)]);
    assert.equal(responses.filter((answer) => answer.valid).length, 1);
    assert.equal(responses.filter((answer) => answer.code === 'OTP_EXPIRED').length, 1);

    await allowResend();
    assert.ok((await issueOtp(code)).challengeId);
    for (let i = 0; i < 4; i++) {
      assert.equal((await verifyAndConsumeOtp(wrong)).code, 'INVALID_OTP');
    }
    await allowResend();
    assert.ok((await issueOtp(code)).challengeId);
    assert.equal((await verifyAndConsumeOtp(wrong)).code, 'OTP_RATE_LIMITED');
    assert.equal((await verifyAndConsumeOtp(code)).code, 'OTP_RATE_LIMITED');
  } finally {
    await query('DELETE FROM pondfish_auth.customer_otps WHERE mobile_number = $1', [mobileNumber]);
    await query('DELETE FROM pondfish_auth.otp_limits WHERE key = ANY($1::text[])', [keys]);
    await resetPool();
  }
});
