-- Security hardening migration for VJ Collection (ctcphbbfycvqdipcqhbi):
-- 1. Adds concurrency/row locks (pg_advisory_xact_lock + FOR UPDATE) to request_order_return().
-- 2. Revokes unintended PUBLIC and anon EXECUTE grants on privileged/trigger SECURITY DEFINER functions.
-- 3. Converts variant_availability and media_reference_counts from SECURITY DEFINER views to
--    SECURITY INVOKER views without exposing raw inventory counts or breaking storefront queries.

-- 1. Hardened customer return/cancellation request RPC with transaction & row locks
create or replace function public.request_order_return(
  p_order_id uuid,
  p_request_type text,
  p_reason text,
  p_customer_notes text default null,
  p_order_item_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid;
  v_order record;
  v_payment record;
  v_return_id uuid;
  v_existing uuid;
  v_refund_amount numeric(12,2);
begin
  v_uid := auth.uid();
  if v_uid is null then
    raise exception 'Authentication required.';
  end if;

  if nullif(trim(p_reason), '') is null then
    raise exception 'Please provide a reason for your request.';
  end if;

  -- Serialize concurrent return/cancellation submissions for the same order and type
  perform pg_advisory_xact_lock(hashtextextended(p_order_id::text || ':' || coalesce(p_request_type, ''), 0));

  select id, customer_id, status, total, payment_method, placed_at
  into v_order
  from public.orders
  where id = p_order_id and customer_id = v_uid
  for update;

  if not found then
    raise exception 'Order not found or does not belong to you.';
  end if;

  if p_order_item_id is not null and not exists (
    select 1 from public.order_items where id = p_order_item_id and order_id = p_order_id
  ) then
    raise exception 'Order item does not belong to this order.';
  end if;

  select id, status, amount
  into v_payment
  from public.payments
  where order_id = p_order_id
  for update;

  if v_payment.status = 'refunded' or v_order.status = 'refunded' then
    raise exception 'This order has already been refunded.';
  end if;

  if p_request_type = 'cancellation' then
    if v_order.status not in ('pending_payment', 'paid', 'processing') then
      raise exception 'Order #% cannot be cancelled as it is already %.', v_order.id, v_order.status;
    end if;
  elsif p_request_type in ('return', 'exchange') then
    if v_order.status <> 'delivered' then
      raise exception 'Returns and exchanges can only be requested after the order has been delivered.';
    end if;
    if v_payment.status is null or v_payment.status not in ('captured', 'collected') then
      raise exception 'Returns and exchanges require a settled payment.';
    end if;
  else
    raise exception 'Invalid request type: %', p_request_type;
  end if;

  -- Check for existing active return request inside the locked transaction
  select id into v_existing
  from public.return_requests
  where order_id = p_order_id
    and request_type = p_request_type
    and status not in ('rejected', 'cancelled')
  for update;

  if v_existing is not null then
    return v_existing;
  end if;

  v_refund_amount := case
    when p_request_type = 'exchange' then 0
    when v_payment.status in ('captured', 'collected') then coalesce(v_payment.amount, v_order.total)
    else 0
  end;

  insert into public.return_requests (
    order_id,
    customer_id,
    order_item_id,
    request_type,
    reason,
    customer_notes,
    status,
    refund_amount
  )
  values (
    p_order_id,
    v_uid,
    p_order_item_id,
    p_request_type,
    trim(p_reason),
    nullif(trim(p_customer_notes), ''),
    'requested',
    v_refund_amount
  )
  returning id into v_return_id;

  -- Record customer notification
  insert into public.customer_notifications (
    customer_id,
    order_id,
    event_type,
    title,
    message,
    metadata
  )
  values (
    v_uid,
    p_order_id,
    case when p_request_type = 'cancellation' then 'cancellation_requested' else 'return_requested' end,
    case when p_request_type = 'cancellation' then 'Cancellation Request Received' else 'Return Request Received' end,
    'Your ' || p_request_type || ' request for order #' || p_order_id || ' has been submitted and is under review.',
    jsonb_build_object('return_id', v_return_id, 'reason', trim(p_reason))
  );

  return v_return_id;
end;
$$;

-- 2. Lock down EXECUTE permissions on privileged SECURITY DEFINER RPCs
revoke all on function public.request_order_return(uuid, text, text, text, uuid) from public, anon;
grant execute on function public.request_order_return(uuid, text, text, text, uuid) to authenticated, service_role;

revoke all on function public.admin_process_return(uuid, text, text, text, text) from public, anon;
grant execute on function public.admin_process_return(uuid, text, text, text, text) to authenticated, service_role;

revoke all on function public.admin_get_financial_summary() from public, anon;
grant execute on function public.admin_get_financial_summary() to authenticated, service_role;

revoke all on function public.admin_get_delivery_summary() from public, anon;
grant execute on function public.admin_get_delivery_summary() to authenticated, service_role;

revoke all on function public.admin_dashboard_summary() from public, anon;
grant execute on function public.admin_dashboard_summary() to authenticated, service_role;

revoke all on function public.complete_cod_collection(uuid) from public, anon;
grant execute on function public.complete_cod_collection(uuid) to authenticated, service_role;

revoke all on function public.set_variant_stock(uuid, int) from public, anon;
grant execute on function public.set_variant_stock(uuid, int) to authenticated, service_role;

revoke all on function public.place_cod_order(jsonb, text) from public, anon;
grant execute on function public.place_cod_order(jsonb, text) to authenticated, service_role;

revoke all on function public.place_order_from_active_cart(jsonb, text) from public, anon;
grant execute on function public.place_order_from_active_cart(jsonb, text) to authenticated, service_role;

revoke all on function public.get_checkout_idempotency_key() from public, anon;
grant execute on function public.get_checkout_idempotency_key() to authenticated, service_role;

revoke all on function public.media_reference_count(uuid) from public, anon;
grant execute on function public.media_reference_count(uuid) to authenticated, service_role;

-- Trigger & event-trigger SECURITY DEFINER functions must never be directly RPC-executable
revoke all on function public.audit_sensitive_changes() from public, anon, authenticated;
revoke all on function public.create_customer_profile() from public, anon, authenticated;
revoke all on function public.enforce_order_state_transition() from public, anon, authenticated;
revoke all on function public.ensure_variant_inventory() from public, anon, authenticated;
revoke all on function public.guard_media_reference() from public, anon, authenticated;
revoke all on function public.handle_order_cancellation() from public, anon, authenticated;
revoke all on function public.record_inventory_change() from public, anon, authenticated;
revoke all on function public.record_payment_transaction() from public, anon, authenticated;
revoke all on function public.rls_auto_enable() from public, anon, authenticated;
revoke all on function public.track_order_status_change() from public, anon, authenticated;
revoke all on function public.validate_product_for_publish() from public, anon, authenticated;

-- 3. Fix SECURITY DEFINER views -> SECURITY INVOKER views safely
create or replace view public.media_reference_counts
with (security_invoker = true) as
select
  m.id,
  m.original_filename,
  m.file_size_bytes,
  m.checksum_sha256,
  public.media_reference_count(m.id) as reference_count
from public.media_assets m
where public.has_role('media_manager');

revoke all on public.media_reference_counts from public, anon, authenticated;
grant select on public.media_reference_counts to authenticated, service_role;

-- Boolean-only availability helper keeps public.inventory private (catalog_manager only)
create or replace function public.is_published_variant_available(p_variant_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
set row_security = off
as $$
  select exists(
    select 1
    from public.product_variants v
    join public.products p on p.id = v.product_id
    join public.inventory i on i.variant_id = v.id
    where v.id = p_variant_id
      and v.is_active
      and p.status = 'published'
      and (i.quantity_on_hand - i.quantity_reserved) > 0
  );
$$;

revoke all on function public.is_published_variant_available(uuid) from public;
grant execute on function public.is_published_variant_available(uuid) to anon, authenticated, service_role;

create or replace view public.variant_availability
with (security_invoker = true) as
select
  v.id as variant_id,
  public.is_published_variant_available(v.id) as is_available
from public.product_variants v
join public.products p on p.id = v.product_id
where v.is_active and p.status = 'published';

revoke all on public.variant_availability from public, anon, authenticated;
grant select on public.variant_availability to anon, authenticated, service_role;
