import Razorpay from 'razorpay';
import { checkSameOrigin, json, parseJsonBody } from './_razorpay-shared.js';

const MIN_ORDER_PAISE = 100;

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return json(res, 405, { error: 'Method not allowed.' });
  }
  if (!checkSameOrigin(req)) {
    return json(res, 403, { error: 'Origin is not allowed.' });
  }

  const keyId = process.env.RAZORPAY_KEY_ID?.trim();
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
  if (!keyId || !keySecret) {
    return json(res, 401, { error: 'Razorpay API credentials are not configured.' });
  }

  let body;
  try {
    body = await parseJsonBody(req);
  } catch {
    return json(res, 400, { error: 'Invalid JSON request body.' });
  }

  const amountPaise = Math.round(Number(body?.amount));
  if (!Number.isFinite(amountPaise) || amountPaise < MIN_ORDER_PAISE) {
    return json(res, 400, {
      error: `Amount must be at least ${MIN_ORDER_PAISE} paise (INR 1.00).`,
    });
  }

  const currency =
    typeof body?.currency === 'string' && body.currency.trim()
      ? body.currency.trim().toUpperCase()
      : 'INR';
  const receipt =
    typeof body?.receipt === 'string' && body.receipt.trim()
      ? body.receipt.trim().slice(0, 40)
      : `vj_${Date.now()}`;

  try {
    const razorpay = new Razorpay({
      key_id: keyId,
      key_secret: keySecret,
    });

    const order = await razorpay.orders.create({
      amount: amountPaise,
      currency,
      receipt,
    });

    return json(res, 200, {
      order_id: order.id,
      amount: order.amount,
      currency: order.currency,
      receipt: order.receipt,
      key_id: keyId,
    });
  } catch (err) {
    const statusCode = Number(err?.statusCode);
    const description =
      err?.error?.description ||
      err?.message ||
      'Unable to create Razorpay order.';

    if (statusCode === 401) {
      return json(res, 401, { error: description });
    }
    return json(res, 500, { error: description });
  }
}
