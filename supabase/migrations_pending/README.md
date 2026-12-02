# Pending Migrations (Approval Required)

These SQL files are prepared and verified for `ctcphbbfycvqdipcqhbi`, and have **not** been executed automatically so `supabase/migrations/` (`202611090001`–`202612010009`) remains strictly 1:1 with the live remote migration history until explicit owner/operator approval:

1. `202612020010_harden_return_and_notification_rls.sql`
   - Removes direct customer `INSERT` on `public.return_requests` (enforcing `public.request_order_return()` RPC).
   - Restricts customer `UPDATE` on `public.customer_notifications` strictly to `read_at`.
   - Scopes RLS policies cleanly to `authenticated` with `(select auth.uid())`.
2. `202612020011_shiprocket_distributed_rate_limit.sql`
   - Creates `public.edge_rate_limits` (service-only RLS) and `public.check_rate_limit(p_key, p_max_requests, p_window_seconds)` atomic PostgreSQL bucket RPC so `shiprocket` rate limits persist across stateless Edge isolates.

## To apply when approved
1. Move approved file(s) into `supabase/migrations/`:
   ```powershell
   git mv supabase/migrations_pending/<file>.sql supabase/migrations/
   ```
2. Apply in order against `ctcphbbfycvqdipcqhbi` (Supabase Dashboard SQL Editor or targeted push), then verify `npx supabase migration list --remote` and `npx supabase db advisors --remote`.
