const { randomUUID } = require('node:crypto');
const assert = require('node:assert/strict');
const test = require('node:test');
const jsQR = require('jsqr');
const { generateQrMatrix } = require('../../customer-app/src/utils/qr-matrix');
const { generateBookingQrData, verifyBookingQrData } = require('../../lib/engines/qr-verification');

test('the Android pickup QR preserves the signed demo booking token', () => {
  const booking = { id: randomUUID(), booking_code: 'PF-DEMO-20261213-TEST', store_id: 'store_live_main' };
  const token = generateBookingQrData(booking);
  const { size, modules } = generateQrMatrix(token);
  const quietModules = 4;
  const pixelsPerModule = 4;
  const width = (size + quietModules * 2) * pixelsPerModule;
  const pixels = new Uint8ClampedArray(width * width * 4).fill(255);

  for (let y = 0; y < size * pixelsPerModule; y++) {
    for (let x = 0; x < size * pixelsPerModule; x++) {
      if (!modules[Math.floor(y / pixelsPerModule)][Math.floor(x / pixelsPerModule)]) continue;
      const margin = quietModules * pixelsPerModule;
      const offset = ((y + margin) * width + x + margin) * 4;
      pixels.set([0, 0, 0], offset);
    }
  }

  const scanned = jsQR(pixels, width, width, { inversionAttempts: 'dontInvert' });
  assert.equal(scanned?.data, token);
  const verified = verifyBookingQrData(scanned.data);
  assert.equal(verified.valid, true);
  assert.equal(verified.payload.b, booking.id);
  assert.equal(verified.payload.c, booking.booking_code);
});
