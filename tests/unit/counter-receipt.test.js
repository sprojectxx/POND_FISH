const test = require('node:test');
const assert = require('node:assert/strict');
const { parseCounterReceipt } = require('../../lib/engines/bill-ocr');
const { calculateManualReceipt, receiptErrors } = require('../../lib/receipt');

const fish = [{ id: 'fish1', name: 'Rohu', unit_price: '200.00' }];
const text = 'Bill No: PF-123\nDate 20/12/2026\nTime 1:45 PM\nRohu 1.125 kg 200 225\nTotal weight 1.125 kg\nGrand total 225';

test('synthetic receipt yields editable suggestions with no network or payment', () => {
  const receipt = parseCounterReceipt(text, fish);
  assert.equal(receipt.billNumber, 'PF-123');
  assert.equal(receipt.time, '13:45');
  assert.equal(receipt.date, '2026-12-20');
  assert.equal(receipt.items[0].fishId, 'fish1');
  assert.equal(receipt.items[0].unitPrice, '200');
  assert.deepEqual(receiptErrors(receipt, fish), {});
});

test('missing fields, unknown fish, bad arithmetic, catalogue mismatch and excess precision require review', () => {
  const receipt = parseCounterReceipt(text, fish);
  for (const key of ['billNumber','date','time','totalKg','total','items']) {
    assert.ok(receiptErrors({ ...receipt, [key]: undefined }, fish)[key]);
  }
  for (const [key, value] of Object.entries({ quantityKg: '0.0001', fishId: 'unknown', subtotal: '224.99', unitPrice: '199' })) {
    const items = [{ ...receipt.items[0], [key]: value }];
    assert.ok(receiptErrors({ ...receipt, items }, fish)['0' + key]);
  }
  assert.ok(receiptErrors({ ...receipt, date: '2026-02-30' }, fish).date);
  assert.ok(receiptErrors({ ...receipt, totalKg: '1.1' }, fish).totalKg);
  assert.ok(receiptErrors({ ...receipt, total: '226' }, fish).total);
  assert.ok(parseCounterReceipt('Mystery 1 kg 200 200', fish).warnings.length);
});

test('manual path works with no photo, OCR service, or API key', () => {
  assert.deepEqual(receiptErrors({
    billNumber: 'B-1', date: '2026-10-10', time: '00:00', totalKg: '2.5', total: '500.00',
    items: [{ fishId: 'fish1', quantityKg: '2.5', unitPrice: '200', subtotal: '500' }],
  }, fish), {});
});


test('automatic manual entry rounds each line in paise and sums complete rows only', () => {
  const draft = { billNumber: 'MANUAL-1', date: '2026-12-20', time: '10:00', items: [
    { fishId: 'fish1', quantityKg: '0.333' }, { fishId: 'fish2', quantityKg: '0.333' },
    { fishId: '', quantityKg: '' },
  ] };
  const prices = [{ id: 'fish1', unit_price: '200.05' }, { id: 'fish2', unit_price: '100.17' }];
  const preview = calculateManualReceipt(draft, prices);
  assert.deepEqual(preview.items.map(x => [x.unitPrice, x.subtotal]), [['200.05','66.62'],['100.17','33.36'],['','']]);
  assert.equal(preview.totalKg, '0.666');
  assert.equal(preview.total, '99.98');
  assert.ok(receiptErrors(preview, prices)['2quantityKg']);
  const valid = calculateManualReceipt({ ...draft, items: draft.items.slice(0, 2) }, prices);
  assert.deepEqual(receiptErrors(valid, prices), {});
  assert.equal(calculateManualReceipt({ ...draft, items: draft.items.slice(0, 1) }, prices).total, '66.62');
  assert.equal(draft.items[0].subtotal, undefined);
});
test('a tilted light receipt on dark background is isolated at the paper angle', async () => {
  const { paperBounds } = await import('../../app/(worker)/worker/bills/capture/photo.js');
  const data = new Uint8Array(200 * 200 * 4);
  for (let y = 15; y < 185; y++) {
    for (let x = 40 + Math.floor(y / 6); x < 130 + Math.floor(y / 6); x++) {
      const i = (y * 200 + x) * 4;
      data.fill(255, i, i + 4);
    }
  }
  const box = paperBounds(data, 200, 200);
  assert.ok(box.width < 115 && box.width > 90);
  assert.ok(Math.abs(box.angle - Math.atan(1/6)) < 0.01);
});
