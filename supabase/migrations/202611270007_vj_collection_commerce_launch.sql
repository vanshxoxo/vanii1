-- VJ Collection Commerce Launch Migration
-- Phase 3, 5, 7, 8: Returns, Cancellations, Notifications, Delivery Telemetry, and Finance RPCs

-- 1. RETURN & CANCELLATION REQUESTS
create table if not exists public.return_requests (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete restrict,
  customer_id uuid not null references public.customers(id) on delete cascade,
  order_item_id uuid references public.order_items(id) on delete set null,
  request_type text not null default 'return' check (request_type in ('return', 'exchange', 'cancellation')),
  reason text not null,
  customer_notes text,
  status text not null default 'requested' check (status in ('requested', 'approved', 'rejected', 'pickup_scheduled', 'received', 'inspected', 'refund_initiated', 'completed', 'cancelled')),
  admin_notes text,
  refund_amount numeric(12,2) default 0,
  return_awb text,
  return_courier text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_return_requests_order on public.return_requests(order_id);
create index if not exists idx_return_requests_customer on public.return_requests(customer_id);
create index if not exists idx_return_requests_status on public.return_requests(status);

alter table public.return_requests enable row level security;

-- Customers can view their own return requests
drop policy if exists "Customers can view their own returns" on public.return_requests;
create policy "Customers can view their own returns"
  on public.return_requests
  for select
  using (auth.uid() = customer_id);

-- Customers can insert return requests for their own orders
drop policy if exists "Customers can submit return requests" on public.return_requests;
create policy "Customers can submit return requests"
  on public.return_requests
  for insert
  with check (auth.uid() = customer_id);

-- Staff with order management can view all returns
drop policy if exists "Staff can view all returns" on public.return_requests;
create policy "Staff can view all returns"
  on public.return_requests
  for select
  using (
    exists (
      select 1 from public.admin_roles
      where user_id = auth.uid()
        and role in ('owner', 'admin', 'order_manager')
    )
  );

-- Staff with order management can update returns
drop policy if exists "Staff can update returns" on public.return_requests;
create policy "Staff can update returns"
  on public.return_requests
  for update
  using (
    exists (
      select 1 from public.admin_roles
      where user_id = auth.uid()
        and role in ('owner', 'admin', 'order_manager')
    )
  );

-- Trigger updated_at
drop trigger if exists set_return_requests_updated_at on public.return_requests;
create trigger set_return_requests_updated_at
  before update on public.return_requests
  for each row execute function public.set_updated_at();

-- 2. TRANSACTIONAL CUSTOMER NOTIFICATIONS
create table if not exists public.customer_notifications (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id) on delete cascade,
  order_id uuid references public.orders(id) on delete set null,
  event_type text not null,
  title text not null,
  message text not null,
  channel text not null default 'in_app' check (channel in ('in_app', 'email', 'sms', 'whatsapp')),
  delivery_status text not null default 'sent' check (delivery_status in ('pending', 'sent', 'failed')),
  metadata jsonb default '{}'::jsonb,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_customer_notifications_cust on public.customer_notifications(customer_id, created_at desc);
create index if not exists idx_customer_notifications_order on public.customer_notifications(order_id);

alter table public.customer_notifications enable row level security;

drop policy if exists "Customers can view their own notifications" on public.customer_notifications;
create policy "Customers can view their own notifications"
  on public.customer_notifications
  for select
  using (auth.uid() = customer_id);

drop policy if exists "Customers can update read status on own notifications" on public.customer_notifications;
create policy "Customers can update read status on own notifications"
  on public.customer_notifications
  for update
  using (auth.uid() = customer_id)
  with check (auth.uid() = customer_id);

drop policy if exists "Staff can view notifications" on public.customer_notifications;
create policy "Staff can view notifications"
  on public.customer_notifications
  for select
  using (
    exists (
      select 1 from public.admin_roles
      where user_id = auth.uid()
        and role in ('owner', 'admin', 'order_manager')
    )
  );

-- 3. CUSTOMER RETURN REQUEST RPC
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

  select id, customer_id, status, total, payment_method, placed_at
  into v_order
  from public.orders
  where id = p_order_id and customer_id = v_uid;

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
  where order_id = p_order_id;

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

  -- Check for existing active return request
  select id into v_existing
  from public.return_requests
  where order_id = p_order_id
    and request_type = p_request_type
    and status not in ('rejected', 'cancelled');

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

grant execute on function public.request_order_return to authenticated;

-- 4. ADMIN RETURN PROCESSING RPC
create or replace function public.admin_process_return(
  p_return_id uuid,
  p_action text, -- 'approve', 'reject', 'schedule_pickup', 'mark_received', 'complete'
  p_admin_notes text default null,
  p_return_awb text default null,
  p_return_courier text default null
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid;
  v_is_staff boolean;
  v_req record;
  v_order record;
  v_payment record;
  v_refunded_total numeric(12,2);
  v_new_status text;
begin
  v_uid := auth.uid();
  if v_uid is null then
    raise exception 'Authentication required.';
  end if;

  select exists(
    select 1 from public.admin_roles
    where user_id = v_uid and role in ('owner', 'admin', 'order_manager')
  ) into v_is_staff;

  if not v_is_staff then
    raise exception 'Permission denied. Staff role required.';
  end if;

  select * into v_req
  from public.return_requests
  where id = p_return_id
  for update;

  if not found then
    raise exception 'Return request not found.';
  end if;

  if v_req.status in ('rejected', 'cancelled', 'completed') then
    raise exception 'This request is already finalized (%) and cannot be modified.', v_req.status;
  end if;

  select id, status, payment_method into v_order
  from public.orders
  where id = v_req.order_id
  for update;

  select id, status, amount into v_payment
  from public.payments
  where order_id = v_req.order_id
  for update;

  if p_action = 'approve' then
    if v_req.status <> 'requested' then
      raise exception 'Only pending requests can be approved.';
    end if;

    v_new_status := 'approved';
    if v_req.request_type = 'cancellation' then
      -- Only auto-cancel unpaid orders (releases reserved inventory cleanly).
      -- Captured/collected paid orders must be refunded via refund-payment first.
      if v_order.status = 'pending_payment'
         or (v_order.payment_method = 'cod' and v_order.status = 'processing' and coalesce(v_payment.status, 'pending') = 'pending_collection') then
        update public.orders set status = 'cancelled' where id = v_req.order_id;
        v_new_status := 'completed';
      elsif v_payment.status = 'captured' then
        v_new_status := 'refund_initiated';
      end if;
    end if;
  elsif p_action = 'reject' then
    if v_req.status not in ('requested', 'approved') then
      raise exception 'Cannot reject a request in status %.', v_req.status;
    end if;
    v_new_status := 'rejected';
  elsif p_action = 'schedule_pickup' then
    if v_req.request_type = 'cancellation' or v_req.status <> 'approved' then
      raise exception 'Return pickup can only be scheduled after a return or exchange is approved.';
    end if;
    v_new_status := 'pickup_scheduled';
  elsif p_action = 'mark_received' then
    if v_req.request_type = 'cancellation' or v_req.status not in ('approved', 'pickup_scheduled') then
      raise exception 'Package receipt applies only to approved or pickup-scheduled returns/exchanges.';
    end if;
    v_new_status := 'received';
  elsif p_action = 'complete' then
    if v_req.status not in ('approved', 'pickup_scheduled', 'received', 'inspected', 'refund_initiated') then
      raise exception 'Approve and inspect/refund the request before marking it complete.';
    end if;

    if v_req.request_type in ('return', 'cancellation') and v_payment.status = 'captured' then
      select coalesce(sum(amount), 0) into v_refunded_total
      from public.refunds
      where payment_id = v_payment.id and status = 'processed';

      if v_refunded_total < coalesce(v_req.refund_amount, 0) then
        raise exception 'Process the Razorpay refund via the Refunds workflow before completing this %.', v_req.request_type;
      end if;
    end if;

    v_new_status := 'completed';
  else
    raise exception 'Unknown action: %', p_action;
  end if;

  update public.return_requests
  set
    status = v_new_status,
    admin_notes = coalesce(nullif(trim(p_admin_notes), ''), admin_notes),
    return_awb = coalesce(nullif(trim(p_return_awb), ''), return_awb),
    return_courier = coalesce(nullif(trim(p_return_courier), ''), return_courier),
    updated_at = now()
  where id = p_return_id;

  -- Create customer notification
  insert into public.customer_notifications (
    customer_id,
    order_id,
    event_type,
    title,
    message,
    metadata
  )
  values (
    v_req.customer_id,
    v_req.order_id,
    'return_' || v_new_status,
    case
      when v_new_status = 'approved' then 'Request Approved'
      when v_new_status = 'refund_initiated' then 'Cancellation Approved — Refund Pending'
      when v_new_status = 'rejected' then 'Request Rejected'
      when v_new_status = 'pickup_scheduled' then 'Return Pickup Scheduled'
      when v_new_status = 'received' then 'Return Package Received'
      when v_new_status = 'completed' then 'Return Completed'
      else 'Return Status Updated'
    end,
    'Your ' || v_req.request_type || ' request for order #' || v_req.order_id || ' status is now: ' || v_new_status || '.' ||
    case when p_admin_notes is not null then ' Note: ' || p_admin_notes else '' end,
    jsonb_build_object('return_id', p_return_id, 'status', v_new_status, 'awb', p_return_awb)
  );

  return true;
end;
$$;

grant execute on function public.admin_process_return to authenticated;

-- 5. ADMIN FINANCIAL & DELIVERY TELEMETRY RPCS
create or replace function public.admin_get_financial_summary()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid;
  v_is_staff boolean;
  v_result jsonb;
begin
  v_uid := auth.uid();
  select exists(
    select 1 from public.admin_roles
    where user_id = v_uid and role in ('owner', 'admin', 'finance_manager', 'order_manager')
  ) into v_is_staff;

  if not v_is_staff then
    raise exception 'Permission denied.';
  end if;

  select jsonb_build_object(
    'total_revenue', coalesce(sum(case when p.status = 'captured' then p.amount else 0 end), 0),
    'pending_revenue', coalesce(sum(case when p.status = 'pending' then p.amount else 0 end), 0),
    'total_refunded', coalesce(sum(case when r.status = 'processed' then r.amount else 0 end), 0),
    'captured_payments_count', count(distinct case when p.status = 'captured' then p.id end),
    'pending_payments_count', count(distinct case when p.status = 'pending' then p.id end),
    'refunds_count', count(distinct case when r.status = 'processed' then r.id end),
    'cod_orders_count', count(distinct case when o.payment_method = 'cod' then o.id end),
    'prepaid_orders_count', count(distinct case when o.payment_method = 'razorpay' then o.id end),
    'cod_total', coalesce(sum(case when o.payment_method = 'cod' and o.status not in ('cancelled', 'refunded') then o.total else 0 end), 0),
    'prepaid_total', coalesce(sum(case when o.payment_method = 'razorpay' and p.status = 'captured' then o.total else 0 end), 0)
  ) into v_result
  from public.orders o
  left join public.payments p on p.order_id = o.id
  left join public.refunds r on r.payment_id = p.id;

  return v_result;
end;
$$;

grant execute on function public.admin_get_financial_summary to authenticated;

create or replace function public.admin_get_delivery_summary()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid;
  v_is_staff boolean;
  v_result jsonb;
begin
  v_uid := auth.uid();
  select exists(
    select 1 from public.admin_roles
    where user_id = v_uid and role in ('owner', 'admin', 'order_manager')
  ) into v_is_staff;

  if not v_is_staff then
    raise exception 'Permission denied.';
  end if;

  select jsonb_build_object(
    'awaiting_dispatch', count(distinct case when o.status in ('paid', 'processing') and s.id is null then o.id end),
    'created', count(distinct case when s.status = 'created' then s.id end),
    'pickup_scheduled', count(distinct case when s.status = 'pickup_scheduled' then s.id end),
    'in_transit', count(distinct case when s.status = 'in_transit' then s.id end),
    'out_for_delivery', count(distinct case when s.status = 'out_for_delivery' then s.id end),
    'delivered', count(distinct case when s.status = 'delivered' then s.id end),
    'returned_rto', count(distinct case when s.status in ('returned', 'cancelled') then s.id end),
    'exceptions', count(distinct case when s.status = 'exception' then s.id end),
    'total_shipments', count(distinct s.id)
  ) into v_result
  from public.orders o
  left join public.shipments s on s.order_id = o.id;

  return v_result;
end;
$$;

grant execute on function public.admin_get_delivery_summary to authenticated;

-- 6. Ensure webhook payment confirmation also commits stock_reservations atomically
create or replace function public.confirm_payment_from_webhook(
  p_order uuid,
  p_provider text,
  p_payment_id text,
  p_payload jsonb default '{}'
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if current_setting('request.jwt.claim.role', true) <> 'service_role' then
    raise exception 'Trusted payment webhook only';
  end if;

  if exists(
    select 1 from public.payments
    where order_id = p_order
      and status = 'captured'
      and provider_payment_id = p_payment_id
  ) then
    return;
  end if;

  if not exists(
    select 1 from public.orders
    where id = p_order and status = 'pending_payment'
  ) then
    raise exception 'Order is no longer awaiting payment';
  end if;

  update public.payments
  set
    provider = p_provider,
    provider_payment_id = p_payment_id,
    status = 'captured',
    verified_at = now(),
    provider_payload = p_payload
  where order_id = p_order
    and status in ('pending', 'authorized', 'failed')
    and (provider_order_id is null or provider_order_id = p_payload->>'order_id');

  if not found then
    raise exception 'Pending payment not found';
  end if;

  update public.orders
  set status = 'paid'
  where id = p_order and status = 'pending_payment';

  update public.inventory i
  set
    quantity_on_hand = i.quantity_on_hand - oi.quantity,
    quantity_reserved = greatest(0, i.quantity_reserved - oi.quantity)
  from public.order_items oi
  where oi.order_id = p_order and oi.variant_id = i.variant_id;

  update public.stock_reservations
  set status = 'committed', updated_at = now()
  where order_id = p_order and status = 'reserved';
end $$;

revoke all on function public.confirm_payment_from_webhook(uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.confirm_payment_from_webhook(uuid, text, text, jsonb) to service_role;
