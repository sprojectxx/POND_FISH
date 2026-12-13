/**
 * Firebase Admin SDK Boundary Foundation
 * Traceability: PondFish Integration Specification v1 (Section 5)
 * Sends customer push notifications through Cloud Messaging.
 * Credentials are read strictly from environment boundaries. No credentials invented.
 */

let firebaseApp = null;

function getFirebaseApp() {
  const admin = require('firebase-admin');

  if (!firebaseApp) {
    if (admin.apps.length > 0) {
      firebaseApp = admin.apps[0];
    } else {
      const projectId = process.env.FIREBASE_PROJECT_ID;
      const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
      const privateKey = process.env.FIREBASE_PRIVATE_KEY
        ? process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n')
        : null;

      if (projectId && clientEmail && privateKey) {
        firebaseApp = admin.initializeApp({
          credential: admin.credential.cert({
            projectId,
            clientEmail,
            privateKey,
          }),
        });
      } else {
        console.warn('[FIREBASE WARNING] Firebase Admin SDK credentials not fully configured in environment. Push delivery requires valid credentials.');
        return null;
      }
    }
  }

  return firebaseApp;
}

/**
 * Obtain Firebase Cloud Messaging instance
 * @returns {object|null}
 */
function getFirebaseMessaging() {
  return getFirebaseApp()?.messaging() ?? null;
}

/**
 * Send an FCM Push Notification to a customer device token
 * Provider failure isolation: errors are caught and logged; never throws or crashes business operations.
 * 
 * @param {object} params
 * @param {string} params.token - Single device registration token
 * @param {string} params.title - Notification title
 * @param {string} params.body - Notification body
 * @param {object} [params.data] - Key-value payload strings for deep linking
 * @returns {Promise<{ success: boolean, messageId?: string, error?: string, invalidToken?: boolean, unconfigured?: boolean }>}
 */
async function sendPushNotification({ token, title, body, data = {} }) {
  try {
    const messaging = getFirebaseMessaging();
    if (!messaging) {
      console.warn('[FCM WARNING] Firebase Messaging is unconfigured. Push notification skipped.');
      return {
        success: false,
        unconfigured: true,
        error: 'FIREBASE_NOT_CONFIGURED',
      };
    }

    if (!token || typeof token !== 'string') {
      return {
        success: false,
        error: 'NO_TARGET_TOKEN',
      };
    }

    // Build payload ensuring all data values are strings (FCM requirement)
    const stringifiedData = {};
    for (const [key, val] of Object.entries(data)) {
      stringifiedData[key] = typeof val === 'string' ? val : JSON.stringify(val);
    }

    const message = {
      token,
      notification: {
        title,
        body,
      },
      android: {
        priority: 'high',
        notification: {
          channelId: 'pondfish_updates',
          visibility: 'private',
        },
      },
      data: stringifiedData,
    };

    const messageId = await messaging.send(message);
    return {
      success: true,
      messageId,
    };
  } catch (error) {
    console.warn('[FCM DELIVERY FAILED]', error.message);
    const isInvalidToken =
      error.code === 'messaging/registration-token-not-registered' ||
      error.code === 'messaging/invalid-registration-token';

    return {
      success: false,
      error: error.message || 'FCM_DELIVERY_FAILED',
      errorCode: error.code,
      invalidToken: isInvalidToken,
    };
  }
}

module.exports = {
  getFirebaseMessaging,
  sendPushNotification,
};
