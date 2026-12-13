const assert = require('node:assert/strict');
const { randomInt, randomUUID } = require('node:crypto');
const test = require('node:test');

const databaseUrl = process.env.PONDFISH_NOTIFICATION_TEST_DATABASE_URL;

test('a demo broadcast saves an account-owned inbox item and uses it for the phone alert', { skip: !databaseUrl }, async (t) => {
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(new URL(databaseUrl).hostname));
  process.env.DATABASE_URL = databaseUrl;

  const db = require('../../lib/db/pool');
  const customerRepo = require('../../lib/db/repositories/customerRepository');
  const customerOtp = require('../../lib/engines/customer-otp');
  const { verifySessionToken } = require('../../lib/engines/customer');
  const notifications = require('../../lib/engines/notifications');
  const firebase = require('../../lib/adapters/firebase/admin');
  const suffix = randomUUID();
  const firstToken = `fixture-token-${suffix}`;
  const secondToken = `fixture-rotated-token-${suffix}`;
  const title = `Demo broadcast fixture ${suffix}`;
  const sent = [];
  let pushFails = false;
  t.mock.method(firebase, 'sendPushNotification', async (message) => {
    sent.push(message);
    return pushFails ? { success: false, error: 'Simulated FCM failure' } : { success: true, messageId: suffix };
  });

  const { rows: [existingDemo] } = await db.query('SELECT id, mobile_number FROM customers WHERE is_demo');
  const mobile = existingDemo?.mobile_number || process.env.PONDFISH_NOTIFICATION_TEST_DEMO_MOBILE
    || String(randomInt(6000000000, 10000000000));
  process.env.DEMO_LOGIN_MOBILE = mobile;
  process.env.DEMO_LOGIN_OTP = String(randomInt(100000, 1000000));
  let demoId;
  let otherCustomer;
  try {
    await db.query("DELETE FROM pondfish_auth.otp_limits WHERE key = $1 OR key = $2", [`send:mobile:${mobile}`, `verify:mobile:${mobile}`]);
    const challenge = await customerOtp.requestCustomerOtp({ mobileNumber: mobile, source: suffix });
    assert.equal(challenge.delivery, 'demo');
    const demo = await customerOtp.verifyCustomerOtp({ mobileNumber: mobile, otp: process.env.DEMO_LOGIN_OTP, source: suffix });
    demoId = verifySessionToken(demo.token).customerId;
    assert.equal(demo.customer.isDemo, true);
    otherCustomer = await customerRepo.createCustomer({ mobileNumber: String(randomInt(6000000000, 10000000000)) });
    await notifications.registerDevice({ customerId: otherCustomer.id, deviceToken: firstToken });
    await notifications.registerDevice({ customerId: demoId, deviceToken: firstToken });
    await notifications.registerDevice({ customerId: demoId, deviceToken: secondToken, previousDeviceToken: firstToken });
    assert.equal((await db.query('SELECT 1 FROM customer_devices WHERE device_token = $1', [firstToken])).rowCount, 0);

    const send = () => notifications.dispatchAdminNotification({
      audienceType: 'INDIVIDUAL', customerId: demoId, title, message: 'Test booking update', channels: ['PUSH'],
    });
    const success = await send();
    assert.equal(success.inAppCount, 1);
    assert.equal(success.pushSuccessCount, 1);
    assert.equal(sent[0].token, secondToken);
    const notificationId = sent[0].data.notificationId;
    const inbox = await notifications.getCustomerNotifications({ customerId: demoId, notificationId });
    assert.equal(inbox.focusedNotification.title, title);
    assert.equal((await notifications.getCustomerNotifications({ customerId: otherCustomer.id, notificationId })).focusedNotification, null);

    pushFails = true;
    const partial = await send();
    assert.equal(partial.broadcast.status, 'PARTIALLY_FAILED');
    assert.equal(partial.inAppCount, 1);
    assert.equal((await notifications.getCustomerNotifications({ customerId: demoId })).notifications.filter((row) => row.title === title).length, 2);
  } finally {
    await db.query('DELETE FROM customer_devices WHERE device_token IN ($1, $2)', [firstToken, secondToken]);
    await db.query('DELETE FROM notifications WHERE title = $1', [title]);
    await db.query('DELETE FROM admin_broadcasts WHERE title = $1', [title]);
    await db.query('DELETE FROM pondfish_auth.customer_otps WHERE mobile_number = $1', [mobile]);
    await db.query('DELETE FROM pondfish_auth.otp_limits WHERE key = ANY($1::text[])',
      [[`send:mobile:${mobile}`, `verify:mobile:${mobile}`, `send:source:${suffix}`, `verify:source:${suffix}`]]);
    if (otherCustomer) await db.query('DELETE FROM customers WHERE id = $1', [otherCustomer.id]);
    if (!existingDemo && demoId) await db.query('DELETE FROM customers WHERE id = $1', [demoId]);
    await db.resetPool();
  }
});
