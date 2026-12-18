const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const originalLoad = Module._load;
Module._load = function mockedLoad(request, parent, isMain) {
  if (request === 'react') {
    return { useEffect: () => {}, useRef: (v) => ({ current: v }) };
  }
  if (request === 'react-native') {
    return { AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) } };
  }
  if (request.includes('auth-storage')) {
    return { getAuthTokens: async () => null };
  }
  if (request === 'react-native-keychain') {
    return {
      SECURITY_LEVEL: { SECURE_HARDWARE: 'SECURE_HARDWARE' },
      STORAGE_TYPE: { KEYSTORE: 'KEYSTORE' },
      getGenericPassword: async () => null,
      setGenericPassword: async () => true,
      resetGenericPassword: async () => true,
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

let buildRealtimeWsUrl;
try {
  ({ buildRealtimeWsUrl } = require('../../customer-app/src/services/realtime-client'));
} finally {
  Module._load = originalLoad;
}

const ROOT = path.resolve(__dirname, '../..');

test('Phase 2: realtime-client converts HTTP/HTTPS base URLs to WS/WSS /api/v1/realtime cleanly', () => {
  assert.equal(buildRealtimeWsUrl('https://pondfish.in'), 'wss://pondfish.in/api/v1/realtime');
  assert.equal(buildRealtimeWsUrl('http://localhost:3000/'), 'ws://localhost:3000/api/v1/realtime');
  assert.equal(buildRealtimeWsUrl(''), null);
});

test('Phase 2: push notifications forward structured data and route via App stack safely', () => {
  const phoneAlertsSrc = fs.readFileSync(path.join(ROOT, 'customer-app/src/services/phone-alerts.js'), 'utf8');
  const appSrc = fs.readFileSync(path.join(ROOT, 'customer-app/App.jsx'), 'utf8');
  const notifSrc = fs.readFileSync(path.join(ROOT, 'customer-app/src/screens/NotificationsScreen.jsx'), 'utf8');

  assert.match(phoneAlertsSrc, /data\.screen/);
  assert.match(phoneAlertsSrc, /data\.bookingId/);
  assert.match(phoneAlertsSrc, /data\.journeyId/);
  assert.match(phoneAlertsSrc, /WhatsApp OTP login remain unaffected/);
  assert.match(phoneAlertsSrc, /showPhoneTrayNotification/);
  assert.match(phoneAlertsSrc, /PhoneAlertNotifier/);
  assert.match(phoneAlertsSrc, /PondFishPhoneAlertOpened/);

  assert.match(appSrc, /resolveNotificationTarget/);
  assert.match(appSrc, /useCustomerRealtime/);
  assert.match(appSrc, /markNotificationRead/);

  assert.match(notifSrc, /cardFocused/);
  assert.match(notifSrc, /payload\.bookingId/);
  assert.match(notifSrc, /payload\.journeyId/);
});

test('Phase 2: previously unconnected APIs (processBookingExpiry, getBillScan, getCustomerJourneyById) are wired', () => {
  const homeSrc = fs.readFileSync(path.join(ROOT, 'customer-app/src/screens/HomeScreen.jsx'), 'utf8');
  const bhSrc = fs.readFileSync(path.join(ROOT, 'customer-app/src/screens/BookingHistoryScreen.jsx'), 'utf8');
  const bcSrc = fs.readFileSync(path.join(ROOT, 'customer-app/src/screens/BookingConfirmationScreen.jsx'), 'utf8');
  const brSrc = fs.readFileSync(path.join(ROOT, 'customer-app/src/screens/BillReviewScreen.jsx'), 'utf8');

  assert.match(homeSrc, /journeyId:\s*trackingData\.journeyId/);
  assert.match(bhSrc, /api\.processBookingExpiry\(\)/);
  assert.match(bhSrc, /Cancelled — No pickup active/);
  assert.match(bhSrc, /View Booking Details/);
  assert.match(bcSrc, /api\.processBookingExpiry\(booking\.id\)/);
  assert.match(brSrc, /api\.getBillScan\(currentScanId\)/);
});
