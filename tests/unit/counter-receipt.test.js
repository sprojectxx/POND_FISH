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

test('bright counter speckles and a reflection touching the slip do not set the crop edges', async () => {
  const { paperBounds, validCorners } = await import('../../app/(worker)/worker/bills/capture/photo.js');
  const data = new Uint8Array(240 * 240 * 4);
  for (let y = 0; y < 240; y++) {
    for (let x = 0; x < 240; x++) {
      const paper = y >= 20 && y < 220 && x >= 55 + y / 8 && x < 165 + y / 16;
      const glare = y > 80 && y < 106 && x > 150 && x < 215;
      const speckle = x % 11 < 3 && y % 9 < 3;
      const i = 4 * (y*240+x);
      data.fill(paper || glare || speckle ? 230 : 95, i, i + 3);
    }
  }
  const { corners } = paperBounds(data, 240, 240);
  const expected = [[58,20],[166,20],[179,220],[83,220]];
  corners.forEach(({x,y}, i) => {
    assert.ok(Math.abs(x*240 - expected[i][0]) < 3);
    assert.ok(Math.abs(y*240 - expected[i][1]) < 3);
  });
  assert.equal(validCorners(corners), true);
  assert.equal(validCorners([corners[0], corners[2], corners[1], corners[3]]), false);
  assert.equal(paperBounds(data.fill(230), 240, 240), null);
  assert.equal(paperBounds(data.fill(0), 240, 240), null);
  for (let y = 20; y < 220; y++) {
    for (const x of [20, 140]) data.fill(240, (y*240+x)*4, (y*240+x+80)*4);
  }
  assert.equal(paperBounds(data, 240, 240), null, 'two similar slips require a manual crop');
});

test('counter OCR summarizes noise and preserves printed discrepancies for review', () => {
  const noise = '### 1 2 3 xyz\nRef 12345\n'.repeat(20);
  const draft = parseCounterReceipt(noise + text.replace('200 225', '240 268'), fish);
  assert.equal(draft.items.length, 1);
  assert.equal(draft.warnings.length, 1);
  assert.doesNotMatch(draft.warnings[0], /###|12345/);
  assert.equal(draft.items[0].unitPrice, '240');
  assert.equal(draft.items[0].subtotal, '268');
  assert.equal(draft.total, '225');
  const errors = receiptErrors(draft, fish);
  assert.ok(errors['0unitPrice'] && errors['0subtotal'] && errors.total);
  assert.deepEqual(parseCounterReceipt('', fish).items, []);
});

const scaleFish = [...fish, { id: 'apollo', name: 'APPOLLO BONE LESS', unit_price: '500.00' }];
const scaleText = [
  '07/10/26 16:00    Operator 99',
  'MC#0001     BILL#04429',
  'ITEM NAME WT/QTY PRICE AMT',
  '-------------------',
  'APPOLLO BONE LESS',
  '   1.050  500.00  525.00',
  '-------------------',
  '₹ 525.00',
  'T WT:   1.050kg',
  'NO OF ITEMS: 1',
].join('\n');

test('scale bill keeps leading zeroes, DD/MM/YY, separate fish and numeric rows, amount and T WT', () => {
  const draft = parseCounterReceipt(scaleText, scaleFish);
  assert.deepEqual(draft, {
    billNumber: '04429', date: '2026-10-07', time: '16:00', totalKg: '1.050', total: '525.00',
    items: [{ fishId: 'apollo', printedName: 'APPOLLO BONE LESS', uncertain: false,
      quantityKg: '1.050', unitPrice: '500.00', subtotal: '525.00' }],
    warnings: [],
  });
  assert.deepEqual(receiptErrors(draft, scaleFish), {});
});

test('scale serials recover zeroes even when both OCR passes agree on the wrong letter', () => {
  for (const [raw, expected] of [['U4429', '04429'], ['O7865', '07865'], ['12U47', '12047'], ['OO1847', '001847']]) {
    const text = scaleText.replace('04429', raw);
    for (const alt of ['', text]) {
      const draft = parseCounterReceipt(text, scaleFish, alt);
      assert.equal(draft.billNumber, expected);
      assert.ok(draft.warnings.some(message => message.includes('bill ID')));
    }
  }
  for (const id of ['U4429', 'O12345', 'PF-U4429']) {
    assert.equal(parseCounterReceipt('Invoice #'+id+'\nITEM NAME\nRohu 1 kg 200', scaleFish).billNumber, id);
  }
  assert.equal(parseCounterReceipt(scaleText.replace('04429', 'PF-0093'), scaleFish).billNumber, 'PF-0093');
});

test('scale repairs stay within numeric fields and preserve printed mismatches', () => {
  const text = scaleText.replace('07/10/26 16:00', 'O7/1O/26 I6:O0')
    .replaceAll('1.050', 'l.O50').replace('500.00', '5O0.0O').replaceAll('525.00', '525.OO');
  const draft = parseCounterReceipt(text, scaleFish);
  const clean = parseCounterReceipt(scaleText, scaleFish);
  assert.deepEqual({ ...draft, warnings: [] }, clean);
  assert.ok(draft.warnings.length);
  const mismatch = parseCounterReceipt(text.replace('₹ 525.OO', '₹ 52O.00'), scaleFish);
  assert.equal(mismatch.total, '520.00');
  assert.ok(receiptErrors(mismatch, scaleFish).total);
});

test('sparse OCR recovers isolated fields without duplicating or repricing primary rows', () => {
  const block = scaleText.replace('16:00', '16-00').replace('04429', 'U4429')
    .replace('₹ 525.00', '').replace('BONE LESS', 'BUNE FSS');
  const sparse = 'BILL #04429\n1.050\n500.00\n525.00\n2 525.00\nT WT:\n1 .050kg';
  const draft = parseCounterReceipt(block, scaleFish, sparse);
  assert.equal(draft.billNumber, '04429');
  assert.equal(draft.time, '16:00');
  assert.equal(draft.total, '525.00');
  assert.equal(draft.items.length, 1);
  assert.equal(draft.items[0].fishId, 'apollo');
  assert.equal(draft.items[0].uncertain, true);
  assert.equal(parseCounterReceipt(block, scaleFish, '2 525.00\niT:\n1.050kg\nNO OF ITEMS: 1').total, '525.00');
  assert.ok(draft.warnings.some(w => /bill ID/.test(w)));
  assert.deepEqual(receiptErrors(draft, scaleFish), {});
  assert.equal(parseCounterReceipt(block, scaleFish, '500.00\n525.00\nT WT: 1.050kg').total, '');
  assert.equal(parseCounterReceipt(scaleText, scaleFish, 'BILL #44429\n₹ 500.00').billNumber, '04429');
});

test('multi-item scale tickets preserve discrepancies and missing fields for review', () => {
  const ticket = scaleText.replace('₹ 525.00', 'Rohu\n0.500 200.00 100.00\n₹ 625.00')
    .replace('1.050kg', '1.550kg').replace('ITEMS: 1', 'ITEMS: 2');
  const draft = parseCounterReceipt(ticket, scaleFish);
  assert.deepEqual(draft.items.map(i => i.fishId), ['apollo', 'fish1']);
  assert.deepEqual(receiptErrors(draft, scaleFish), {});
  const mismatch = parseCounterReceipt(ticket.replace('₹ 625.00', '3 600.00'), scaleFish);
  assert.equal(mismatch.total, '600.00');
  assert.ok(receiptErrors(mismatch, scaleFish).total);
  const partial = parseCounterReceipt(ticket.replace('Rohu\n0.500 200.00 100.00\n', '').replace('₹ 625.00', ''), scaleFish);
  assert.equal(partial.total, '');
  assert.ok(partial.warnings.some(w => /item count/.test(w)));
  assert.ok(receiptErrors(partial, scaleFish).totalKg);
});

test('a shadow across the lower half keeps the weight and footer inside the crop', async () => {
  const { paperBounds } = await import('../../app/(worker)/worker/bills/capture/photo.js');
  const size = 240;
  const data = new Uint8Array(size * size * 4).fill(30);
  for (let y = 30; y < 212; y++) {
    const shade = y < 130 ? 210 : 90;
    data.fill(shade, (y * size + 50) * 4, (y * size + 190) * 4);
  }
  const { corners } = paperBounds(data, size, size);
  assert.ok(Math.abs(corners[2].y * size - 212) < 4);
  assert.ok(Math.abs(corners[3].y * size - 212) < 4);
});

const sizes = ['LARGE', 'MEDIUM', 'SMALL'].map(size => ({
  id: size, name: 'PRAWNS ' + size, unit_price: 500,
}));
const prawnSlip = [
  '12/03/26 12:14 Operator 15',
  'MC#0001 BILL&U5512',
  'ITEM NAME WT/QTY PRICE AMT',
  'PRAWNS -SMAL mark',
  '2.250 500.00 1,125.00',
  '₹ 1,125.00',
  'T WT: 2.250kg',
  'NO OF ITEMS: 1',
].join('\n');

test('grouped amounts and a partly legible size match only a unique variant', () => {
  const draft = parseCounterReceipt(prawnSlip, sizes);
  assert.equal(draft.items[0].fishId, 'SMALL');
  assert.equal(draft.items[0].uncertain, true);
  assert.equal(draft.items[0].subtotal, '1125.00');
  assert.equal(draft.total, '1125.00');
  assert.deepEqual(receiptErrors(draft, sizes), {});
  const ambiguous = parseCounterReceipt(prawnSlip.replace('-SMAL mark', 'S'), sizes);
  assert.equal(ambiguous.items[0].fishId, '');
  assert.ok(receiptErrors(ambiguous, sizes)['0fishId']);
});

test('a merged currency symbol needs a gap, a matching digit read and matching line totals', async t => {
  const path = require.resolve('../../lib/engines/bill-ocr');
  const previous = require.cache[path];
  delete require.cache[path];
  t.after(() => { require.cache[path] = previous; });
  let gap = 30;
  let digits = '1,125.00';
  const lines = () => ['BILL&U5512', '21,125.00'].map(text => ({
    text,
    words: [{ symbols: Array.from(text, (char, i) => {
      const x0 = 10 + i * 20 + (i ? gap : 0);
      return { text: char, bbox: { x0, x1: x0 + 19, y0: 10, y1: 50 } };
    }) }],
  }));
  t.mock.method(require('tesseract.js'), 'createWorker', async () => ({
    setParameters() {},
    recognize(image, options) {
      if (!options) return { data: { lines: lines(), text: prawnSlip.replace('₹ 1,125.00', '21,125.00'), confidence: 60 } };
      return { data: { text: options.rectangle.left > 100 ? '05512' : digits } };
    },
    terminate() {},
  }));
  const { readCounterReceipt } = require(path);
  const read = () => readCounterReceipt(Buffer.alloc(0), sizes);
  const draft = await read();
  assert.equal(draft.billNumber, '05512');
  assert.equal(draft.total, '1125.00');
  assert.ok(draft.warnings.some(w => w.includes('currency')));
  digits = '1,120.00';
  assert.equal((await read()).total, '21125.00');
  gap = 1;
  digits = '1,125.00';
  assert.equal((await read()).total, '21125.00');
});
