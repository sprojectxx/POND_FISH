import { NextResponse } from 'next/server';
const { authenticateWorkerAsync } = require('../../../../../../lib/engines/worker');
const { listStock } = require('../../../../../../lib/engines/stock-delivery');
const { readReceiptImage, parseCounterReceipt } = require('../../../../../../lib/engines/bill-ocr');
const { staffError } = require('../../../../../../lib/staff-error');

export async function POST(request) {
  try {
    const { worker, storeId } = await authenticateWorkerAsync(request);
    const { fish } = await listStock({ type: 'WORKER', id: worker.id, storeId });
    const file = (await request.formData()).get('photo');
    if (!file?.size || file.size > 4000000 || file.type !== 'image/jpeg') {
      return NextResponse.json({ error: { message: 'Retake a smaller photo or enter the receipt manually.' } }, { status: 400 });
    }
    const { text, confidence } = await readReceiptImage(Buffer.from(await file.arrayBuffer()));
    return NextResponse.json({ data: { ...parseCounterReceipt(text, fish), confidence } });
  } catch (error) {
    return staffError(error);
  }
}
