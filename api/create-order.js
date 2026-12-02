import { json } from './_razorpay-shared.js';

export default async function handler(_req, res) {
  return json(res, 410, {
    error:
      'Direct Razorpay order creation without a persisted VJ Collection database order is disabled. Sign in and use verified Supabase checkout.',
  });
}
