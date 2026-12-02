-- Distributed cross-isolate rate limiting for public Edge endpoints on VJ Collection (ctcphbbfycvqdipcqhbi).
-- NOT YET EXECUTED: Parked in supabase/migrations_pending/ until explicit owner/operator approval
-- so supabase/migrations/ stays strictly 1:1 with remote migration history.

create table if not exists public.edge_rate_limits (
  rate_key text primary key,
  hit_count integer not null default 1 check (hit_count >= 1),
  window_started_at timestamptz not null default now()
);

create index if not exists idx_edge_rate_limits_window_started
  on public.edge_rate_limits (window_started_at);

alter table public.edge_rate_limits enable row level security;

revoke all on table public.edge_rate_limits from public, anon, authenticated;
grant all on table public.edge_rate_limits to postgres, service_role;

create or replace function public.check_rate_limit(
  p_key text,
  p_max_requests integer,
  p_window_seconds integer
)
returns table (
  allowed boolean,
  current_count integer,
  retry_after integer,
  remaining integer
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_window_seconds integer := greatest(1, coalesce(p_window_seconds, 60));
  v_max integer := greatest(1, coalesce(p_max_requests, 20));
  v_hit_count integer;
  v_window_start timestamptz;
  v_expires_at timestamptz;
begin
  if nullif(trim(coalesce(p_key, '')), '') is null or length(p_key) > 160 then
    raise exception 'rate_key must be between 1 and 160 characters';
  end if;

  if random() < 0.05 then
    delete from public.edge_rate_limits
    where window_started_at < v_now - interval '1 hour';
  end if;

  insert into public.edge_rate_limits as rl (rate_key, hit_count, window_started_at)
  values (p_key, 1, v_now)
  on conflict (rate_key) do update
  set
    hit_count = case
      when rl.window_started_at + make_interval(secs => v_window_seconds) <= v_now then 1
      else rl.hit_count + 1
    end,
    window_started_at = case
      when rl.window_started_at + make_interval(secs => v_window_seconds) <= v_now then v_now
      else rl.window_started_at
    end
  returning rl.hit_count, rl.window_started_at
  into v_hit_count, v_window_start;

  v_expires_at := v_window_start + make_interval(secs => v_window_seconds);

  if v_hit_count > v_max then
    return query select
      false,
      v_hit_count,
      greatest(1, ceil(extract(epoch from (v_expires_at - v_now)))::integer),
      0;
  else
    return query select
      true,
      v_hit_count,
      0,
      greatest(0, v_max - v_hit_count);
  end if;
end;
$$;

revoke all on function public.check_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.check_rate_limit(text, integer, integer) to service_role;
