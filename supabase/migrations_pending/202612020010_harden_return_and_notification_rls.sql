-- Prepared security hardening migration for VJ Collection (ctcphbbfycvqdipcqhbi).
-- NOT YET EXECUTED: Parked in supabase/migrations_pending/ until explicit owner/operator approval
-- so supabase/migrations/ stays strictly 1:1 with remote migration history.
--
-- Hardens:
-- 1. public.return_requests: removes direct customer INSERT policy (forces all submissions through
--    the validated, advisory-locked public.request_order_return() RPC), scopes policies to
--    `authenticated`, wraps auth.uid() in `(select auth.uid())`, and consolidates SELECT policies.
-- 2. public.customer_notifications: restricts customer UPDATE grant strictly to column `read_at`,
--    scopes policies to `authenticated`, wraps auth.uid() in `(select auth.uid())`, and
--    consolidates SELECT policies.

-- 1. Harden public.return_requests RLS & policies
drop policy if exists "Customers can submit return requests" on public.return_requests;
drop policy if exists "Customers can view their own returns" on public.return_requests;
drop policy if exists "Staff can view all returns" on public.return_requests;
drop policy if exists "Staff can update returns" on public.return_requests;

create policy "Customers or staff read return requests"
  on public.return_requests
  for select
  to authenticated
  using (
    (select auth.uid()) = customer_id
    or public.has_role('order_manager')
  );

create policy "Staff update return requests"
  on public.return_requests
  for update
  to authenticated
  using (public.has_role('order_manager'))
  with check (public.has_role('order_manager'));

revoke insert on public.return_requests from anon, authenticated;

-- 2. Harden public.customer_notifications column grants & policies
revoke update on public.customer_notifications from public, anon, authenticated;
grant update (read_at) on public.customer_notifications to authenticated;

drop policy if exists "Customers can view their own notifications" on public.customer_notifications;
drop policy if exists "Staff can view notifications" on public.customer_notifications;
drop policy if exists "Customers can update read status on own notifications" on public.customer_notifications;

create policy "Customers or staff read notifications"
  on public.customer_notifications
  for select
  to authenticated
  using (
    (select auth.uid()) = customer_id
    or public.has_role('order_manager')
  );

create policy "Customers mark own notifications read"
  on public.customer_notifications
  for update
  to authenticated
  using ((select auth.uid()) = customer_id)
  with check ((select auth.uid()) = customer_id);
