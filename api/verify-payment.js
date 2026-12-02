import { json } from './_razorpay-shared.js';

export default async function handler(_req, res) {
  return json(res, 410, {
    verified: false,
    error:
      'Standalone Razorpay verification without a persisted VJ Collection order is disabled. Payment verification runs through Supabase Edge Functions.',
  });
}
