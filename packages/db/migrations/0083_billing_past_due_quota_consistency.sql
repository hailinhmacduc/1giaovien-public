-- Keep quota consumption aligned with the canonical subscription boundary.
-- PAST_DUE remains usable until the already-paid current period ends; the
-- application entitlement resolver and middleware use the same rule.

-- Quotas are monthly even when the subscription is billed annually.  Keep the
-- activation-day anchor (for example, Aug 31 -> Sep 30 -> Oct 31) and clamp
-- month ends without relying on PostgreSQL's interval overflow behavior.
create or replace function public.billing_month_anchor(p_anchor timestamptz, p_months integer)
returns timestamptz
language sql
immutable
set search_path = public
as $$
  with anchor as (
    select p_anchor at time zone 'UTC' as ts
  ), month_start as (
    select date_trunc('month', ts) + make_interval(months => p_months) as start_ts,
           extract(day from ts)::integer as anchor_day,
           (ts - date_trunc('day', ts)) as time_of_day
      from anchor
  )
  select (
    start_ts
    + ((least(anchor_day, extract(day from (start_ts + interval '1 month - 1 day'))::integer) - 1) * interval '1 day')
    + time_of_day
  ) at time zone 'UTC'
  from month_start;
$$;

create or replace function public.billing_initialize_subscription_period(p_subscription_id uuid)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  sub public.subscriptions%rowtype;
  period_id uuid;
  quota_start timestamptz;
  quota_end timestamptz;
  month_offset integer;
begin
  select * into sub from public.subscriptions where id = p_subscription_id for update;
  if not found or sub.current_period_start is null or sub.current_period_end is null then
    return null;
  end if;

  -- An annual payment grants twelve monthly quota windows. The subscription's
  -- current_period_end remains the annual access expiry and is not used as a
  -- single twelve-month quota bucket.
  if sub.billing_cycle = 'ANNUAL' then
    for month_offset in 0..11 loop
      quota_start := public.billing_month_anchor(sub.current_period_start, month_offset);
      quota_end := least(public.billing_month_anchor(sub.current_period_start, month_offset + 1), sub.current_period_end);
      exit when quota_start >= sub.current_period_end;

      insert into public.subscription_periods (subscription_id, period_start, period_end, status)
      values (sub.id, quota_start, quota_end, 'ACTIVE')
      on conflict (subscription_id, period_start) do update set period_end = excluded.period_end
      returning id into period_id;
      insert into public.quota_buckets (subscription_period_id, meter_key, limit_units, scope, user_id)
      select period_id, q.meter_key, q.limit_units, q.scope, sub.owner_user_id
        from public.plan_quotas q
       where q.plan_id = sub.plan_id and q.scope = 'USER'
      on conflict (subscription_period_id, meter_key, user_id) do update set limit_units = excluded.limit_units;
      insert into public.quota_buckets (subscription_period_id, meter_key, limit_units, scope, user_id)
      select period_id, q.meter_key, q.limit_units, q.scope, null
        from public.plan_quotas q
       where q.plan_id = sub.plan_id and q.scope = 'TEAM'
      on conflict (subscription_period_id, meter_key) where user_id is null do update set limit_units = excluded.limit_units;
    end loop;
  else
    quota_start := sub.current_period_start;
    quota_end := sub.current_period_end;
    insert into public.subscription_periods (subscription_id, period_start, period_end, status)
    values (sub.id, quota_start, quota_end, 'ACTIVE')
    on conflict (subscription_id, period_start) do update set period_end = excluded.period_end
    returning id into period_id;

    insert into public.quota_buckets (subscription_period_id, meter_key, limit_units, scope, user_id)
    select period_id, q.meter_key, q.limit_units, q.scope, sub.owner_user_id
      from public.plan_quotas q
     where q.plan_id = sub.plan_id and q.scope = 'USER'
    on conflict (subscription_period_id, meter_key, user_id) do update set limit_units = excluded.limit_units;
    insert into public.quota_buckets (subscription_period_id, meter_key, limit_units, scope, user_id)
    select period_id, q.meter_key, q.limit_units, q.scope, null
      from public.plan_quotas q
     where q.plan_id = sub.plan_id and q.scope = 'TEAM'
    on conflict (subscription_period_id, meter_key) where user_id is null do update set limit_units = excluded.limit_units;
  end if;

  select id into period_id
    from public.subscription_periods sp
   where sp.subscription_id = sub.id and sp.period_start <= now() and sp.period_end > now() and sp.status = 'ACTIVE'
   order by sp.period_start desc
   limit 1;
  return period_id;
end;
$$;

-- The Team seat cap remains enforced while a paid period is still active,
-- including the grace window represented by PAST_DUE.
create or replace function public.billing_enforce_team_seat_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  seat_limit integer;
  active_seats integer;
begin
  select p.seat_limit into seat_limit
    from public.subscriptions s join public.billing_plans p on p.id = s.plan_id
   where s.team_id = new.organization_id and s.status in ('ACTIVE', 'PAST_DUE') and p.key = 'TEAM'
   for update of s;
  if seat_limit is null then return new; end if;
  select count(*) into active_seats from public.organization_members where organization_id = new.organization_id;
  if active_seats >= seat_limit then raise exception 'TEAM_SEAT_LIMIT' using errcode = 'P0001'; end if;
  return new;
end;
$$;

create or replace function public.billing_consume_quota(
  p_subscription_id uuid,
  p_user_id uuid,
  p_meter_key text,
  p_units bigint,
  p_idempotency_key text,
  p_resource_id uuid default null
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  sub public.subscriptions%rowtype;
  period public.subscription_periods%rowtype;
  bucket public.quota_buckets%rowtype;
  quota_scope text;
  requested bigint;
  remaining bigint;
begin
  if p_units <= 0 or p_idempotency_key is null or length(trim(p_idempotency_key)) = 0 then
    raise exception 'INVALID_QUOTA_REQUEST' using errcode = 'P0001';
  end if;

  select * into sub from public.subscriptions where id = p_subscription_id for update;
  if not found or sub.status not in ('ACTIVE', 'PAST_DUE') or sub.current_period_end is null or sub.current_period_end <= now() then
    raise exception 'SUBSCRIPTION_INACTIVE' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.organization_members m where m.organization_id = sub.team_id and m.user_id = p_user_id) then
    raise exception 'SUBSCRIPTION_MEMBER_REQUIRED' using errcode = 'P0001';
  end if;

  select e.units, greatest(0, b.limit_units - b.used_units) into requested, remaining
    from public.quota_events e
    join public.quota_buckets b on b.subscription_period_id = e.period_id and b.meter_key = e.meter_key
      and ((b.user_id is null and e.user_id is not null) or b.user_id = e.user_id)
   where e.idempotency_key = p_idempotency_key;
  if requested is not null then
    return jsonb_build_object('ok', true, 'duplicate', true, 'consumed', requested, 'remaining', remaining);
  end if;

  select * into period from public.subscription_periods
   where subscription_id = sub.id and period_start <= now() and period_end > now() and status = 'ACTIVE'
   order by period_start desc
   limit 1
   for update;
  if not found then
    perform public.billing_initialize_subscription_period(sub.id);
    select * into period from public.subscription_periods
     where subscription_id = sub.id and period_start <= now() and period_end > now() and status = 'ACTIVE'
     order by period_start desc
     limit 1
     for update;
  end if;

  select q.scope into quota_scope from public.plan_quotas q where q.plan_id = sub.plan_id and q.meter_key = p_meter_key;
  if quota_scope is null then raise exception 'QUOTA_NOT_CONFIGURED' using errcode = 'P0001'; end if;

  if quota_scope = 'TEAM' then
    select * into bucket from public.quota_buckets where subscription_period_id = period.id and meter_key = p_meter_key and user_id is null for update;
  else
    select * into bucket from public.quota_buckets where subscription_period_id = period.id and meter_key = p_meter_key and user_id = p_user_id for update;
  end if;
  if not found then raise exception 'QUOTA_NOT_CONFIGURED' using errcode = 'P0001'; end if;
  if bucket.used_units + p_units > bucket.limit_units then
    raise exception 'QUOTA_EXHAUSTED' using errcode = 'P0001', detail = json_build_object('reset_at', period.period_end)::text;
  end if;

  update public.quota_buckets set used_units = used_units + p_units where id = bucket.id returning used_units into requested;
  insert into public.quota_events (subscription_id, period_id, user_id, meter_key, units, event_type, resource_id, idempotency_key)
  values (sub.id, period.id, p_user_id, p_meter_key, p_units, 'CONSUME', p_resource_id, p_idempotency_key);
  remaining := bucket.limit_units - requested;
  return jsonb_build_object('ok', true, 'duplicate', false, 'consumed', p_units, 'remaining', remaining, 'limit', bucket.limit_units, 'reset_at', period.period_end);
end;
$$;

create or replace function public.billing_apply_scheduled_changes()
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  row_item public.subscriptions%rowtype;
  applied integer := 0;
  next_end timestamptz;
begin
  for row_item in
    select * from public.subscriptions
     where status in ('ACTIVE', 'PAST_DUE')
       and current_period_end is not null
       and current_period_end <= now()
     for update skip locked
  loop
    -- Annual subscriptions may have twelve quota windows. Close every
    -- elapsed window before ending or rolling the subscription forward.
    update public.subscription_periods
       set status = 'CLOSED'
     where subscription_id = row_item.id and status = 'ACTIVE' and period_end <= now();
    if row_item.cancel_at_period_end then
      update public.subscriptions set status = 'CANCELED', updated_at = now() where id = row_item.id;
    elsif row_item.scheduled_plan_id is not null and row_item.scheduled_price_id is not null and row_item.scheduled_billing_cycle is not null then
      next_end := case when row_item.scheduled_billing_cycle = 'ANNUAL' then row_item.current_period_end + interval '1 year' else row_item.current_period_end + interval '1 month' end;
      update public.subscriptions set plan_id = row_item.scheduled_plan_id, price_id = row_item.scheduled_price_id, billing_cycle = row_item.scheduled_billing_cycle, current_period_start = row_item.current_period_end, current_period_end = next_end, scheduled_plan_id = null, scheduled_price_id = null, scheduled_billing_cycle = null, scheduled_change_at = null, status = 'ACTIVE', updated_at = now() where id = row_item.id;
      perform public.billing_initialize_subscription_period(row_item.id);
    else
      update public.subscriptions set status = 'EXPIRED', updated_at = now() where id = row_item.id;
    end if;
    applied := applied + 1;
  end loop;
  return applied;
end;
$$;

revoke all on function public.billing_consume_quota(uuid, uuid, text, bigint, text, uuid) from public, anon, authenticated;
grant execute on function public.billing_consume_quota(uuid, uuid, text, bigint, text, uuid) to service_role;
revoke all on function public.billing_month_anchor(timestamptz, integer) from public, anon, authenticated;
grant execute on function public.billing_month_anchor(timestamptz, integer) to service_role;

notify pgrst, 'reload schema';
