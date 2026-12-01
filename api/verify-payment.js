import { createHmac, timingSafeEqual } from 'node:crypto';
import { checkSameOrigin, json, parseJsonBody } from './_razorpay-shared.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return json(res, 405, { error: 'Method not allowed.' });
  }
  if (!checkSameOrigin(req)) {
    return json(res, 403, { error: 'Origin is not allowed.' });
  }

  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
  if (!keySecret) {
    return json(res, 401, { error: 'Razorpay API credentials are not configured.' });
  }

  let body;
  try {
    body = await parseJsonBody(req);
  } catch {
    return json(res, 400, { verified: false, error: 'Invalid JSON request body.' });
  }

  const orderId = typeof body?.razorpay_order_id === 'string' ? body.razorpay_order_id.trim() : '';
  const paymentId = typeof body?.razorpay_payment_id === 'string' ? body.razorpay_payment_id.trim() : '';
  const signature = typeof body?.razorpay_signature === 'string' ? body.razorpay_signature.trim() : '';

  if (!orderId || !paymentId || !signature) {
    return json(res, 400, {
      verified: false,
      error: 'Missing required fields: razorpay_order_id, razorpay_payment_id, razorpay_signature.',
    });
  }

  const generatedSignature = createHmac('sha256', keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');

  const expectedBuffer = Buffer.from(generatedSignature, 'utf8');
  const suppliedBuffer = Buffer.from(signature, 'utf8');
  const signaturesMatch =
    expectedBuffer.length === suppliedBuffer.length &&
    timingSafeEqual(expectedBuffer, suppliedBuffer);

  if (!signaturesMatch) {
    return json(res, 400, {
      verified: false,
      error: 'Razorpay payment signature verification failed.',
    });
  }

  return json(res, 200, {
    verified: true,
    order_id: orderId,
    payment_id: paymentId,
    status: 'paid',
  });
}
