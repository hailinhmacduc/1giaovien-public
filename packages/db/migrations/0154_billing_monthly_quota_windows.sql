-- Quota resets every month of a subscription, whatever its length.
--
-- Until now only ANNUAL rows got monthly quota windows. A MONTHLY row whose
-- period an Admin stretched to three months (the Admin "gia hạn" buttons) kept
-- ONE window, so 30 lesson plans had to last the whole three months. The same
-- fixed 12-iteration loop also left the prorata credit tail of an upgraded
-- ANNUAL row (end = 1 year + credit seconds) without any window at all.
--
-- Windows are anchored on current_period_start with billing_month_anchor and a
-- leftover shorter than a month is folded into the last window, so an ordinary
-- one-month payment (even one lengthened by prorata credit) still gets exactly
-- one window, as before.

create or replace function public.billing_initialize_subscription_period(p_subscription_id uuid)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  sub public.subscriptions%rowtype;
  period_id uuid;
  month_count integer := 0;
  month_offset integer;
  window_start timestamptz;
  window_end timestamptz;
  window_starts timestamptz[] := '{}';
begin
  select * into sub from public.subscriptions where id = p_subscription_id for update;
  if not found or sub.current_period_start is null or sub.current_period_end is null
     or sub.current_period_end <= sub.current_period_start then
    return null;
  end if;

  -- Whole anchored months inside the period. The one-day tolerance keeps an
  -- expiry stored at the end of a Vietnamese calendar day, or a "+ interval
  -- '1 year'" that lands just before the anchor, from losing its last month.
  while month_count < 1200
    and public.billing_month_anchor(sub.current_period_start, month_count + 1)
        <= sub.current_period_end + interval '1 day' loop
    month_count := month_count + 1;
  end loop;
  month_count := greatest(month_count, 1);

  for month_offset in 0..month_count - 1 loop
    window_start := public.billing_month_anchor(sub.current_period_start, month_offset);
    window_end := case
      when month_offset = month_count - 1 then sub.current_period_end
      else public.billing_month_anchor(sub.current_period_start, month_offset + 1)
    end;
    window_starts := window_starts || window_start;

    -- A window of the current schedule is always ACTIVE, even if an earlier
    -- shorter schedule closed it: shrinking then re-extending a plan must not
    -- leave a month without quota. Its used units are kept.
    insert into public.subscription_periods (subscription_id, period_start, period_end, status)
    values (sub.id, window_start, window_end, 'ACTIVE')
    on conflict (subscription_id, period_start) do update
      set period_end = excluded.period_end, status = 'ACTIVE'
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

  -- Windows from a previous schedule (the activation day moved, or the period
  -- got shorter) no longer describe the subscription. Close them so the quota
  -- lookup, which takes the latest ACTIVE window covering now, cannot pick one.
  -- Their buckets and quota_events stay for refunds and history.
  update public.subscription_periods
     set status = 'CLOSED'
   where subscription_id = sub.id
     and status = 'ACTIVE'
     and period_start <> all (window_starts);

  select id into period_id
    from public.subscription_periods sp
   where sp.subscription_id = sub.id and sp.period_start <= now() and sp.period_end > now() and sp.status = 'ACTIVE'
   order by sp.period_start desc
   limit 1;
  return period_id;
end;
$$;

-- Admin/activation-code writes reach `subscriptions` through this bridge. It
-- used to overwrite the whole row on every save, so merely extending the
-- expiry of a paying customer silently turned an ANNUAL subscription into
-- MONTHLY, relabelled it MANUAL and dropped a prepaid scheduled plan change.
-- When the plan itself is unchanged, only status and dates move now.
create or replace function public.billing_sync_legacy_account_subscription()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  mapped_plan text;
  v_plan_id uuid;
  v_price_id uuid;
  owner_row record;
  next_status text;
  next_start timestamptz;
  next_end timestamptz;
begin
  -- The canonical-to-legacy mirror intentionally fires another trigger. Stop
  -- at the first trigger depth so the two compatibility paths cannot recurse.
  if pg_trigger_depth() > 1 then return new; end if;

  mapped_plan := case lower(trim(new.plan))
    when 'lite' then 'LITE'
    when 'medium' then 'STANDARD'
    when 'standard' then 'STANDARD'
    when 'pro' then 'PRO'
    when 'max' then 'TEAM'
    when 'team' then 'TEAM'
    else null
  end;

  -- A free/unknown legacy row must not grant access in the new boundary.
  if mapped_plan is null then
    for owner_row in
      select organization_id
        from public.organization_members
       where user_id = new.user_id and role = 'owner'
    loop
      update public.subscriptions
         set status = case when lower(new.status) = 'paused' then 'PAST_DUE' else 'EXPIRED' end,
             updated_at = now()
       where team_id = owner_row.organization_id;
    end loop;
    return new;
  end if;

  select id into v_plan_id from public.billing_plans where key = mapped_plan;
  select pr.id into v_price_id
    from public.billing_prices pr
    join public.billing_plans p on p.id = pr.plan_id
   where p.key = mapped_plan and pr.billing_cycle = 'MONTHLY' and pr.currency = 'VND'
   limit 1;
  if v_plan_id is null or v_price_id is null then return new; end if;

  next_start := coalesce(new.starts_at, now());
  next_end := coalesce(new.expires_at, next_start + interval '1 month');
  next_status := case lower(new.status)
    when 'active' then 'ACTIVE'
    when 'paused' then 'PAST_DUE'
    when 'expired' then 'EXPIRED'
    else 'EXPIRED'
  end;

  for owner_row in
    select organization_id
      from public.organization_members
     where user_id = new.user_id and role = 'owner'
  loop
    insert into public.subscriptions as s (
      owner_user_id, team_id, plan_id, price_id, billing_cycle, status,
      current_period_start, current_period_end, cancel_at_period_end,
      scheduled_plan_id, scheduled_price_id, scheduled_billing_cycle,
      scheduled_change_at, activation_source, updated_at
    ) values (
      new.user_id, owner_row.organization_id, v_plan_id, v_price_id, 'MONTHLY',
      next_status, next_start, next_end, false, null, null, null, null,
      'MANUAL', now()
    )
    on conflict (team_id) do update set
      owner_user_id = excluded.owner_user_id,
      plan_id = excluded.plan_id,
      price_id = case when s.plan_id = excluded.plan_id then s.price_id else excluded.price_id end,
      billing_cycle = case when s.plan_id = excluded.plan_id then s.billing_cycle else excluded.billing_cycle end,
      status = excluded.status,
      current_period_start = excluded.current_period_start,
      current_period_end = excluded.current_period_end,
      cancel_at_period_end = case when s.plan_id = excluded.plan_id then s.cancel_at_period_end else false end,
      -- A kept scheduled change follows the (possibly moved) period end. An
      -- Admin plan switch discards it unless a payment already funded it.
      scheduled_plan_id = case when s.plan_id = excluded.plan_id or s.scheduled_order_id is not null then s.scheduled_plan_id end,
      scheduled_price_id = case when s.plan_id = excluded.plan_id or s.scheduled_order_id is not null then s.scheduled_price_id end,
      scheduled_billing_cycle = case when s.plan_id = excluded.plan_id or s.scheduled_order_id is not null then s.scheduled_billing_cycle end,
      scheduled_source = case when s.plan_id = excluded.plan_id or s.scheduled_order_id is not null then s.scheduled_source end,
      scheduled_change_at = case
        when (s.plan_id = excluded.plan_id or s.scheduled_order_id is not null) and s.scheduled_plan_id is not null
          then excluded.current_period_end
      end,
      activation_source = case when s.plan_id = excluded.plan_id then s.activation_source else 'MANUAL' end,
      updated_at = now();

    if next_status in ('ACTIVE', 'PAST_DUE') then
      perform public.billing_initialize_subscription_period(
        (select id from public.subscriptions where team_id = owner_row.organization_id)
      );
    end if;
  end loop;
  return new;
end;
$$;

revoke all on function public.billing_initialize_subscription_period(uuid) from public, anon, authenticated;
grant execute on function public.billing_initialize_subscription_period(uuid) to service_role, postgres;
revoke all on function public.billing_sync_legacy_account_subscription() from public, anon, authenticated;

-- Give every running subscription its monthly windows now instead of waiting
-- for the next quota request. Idempotent for a plain one-month period.
select public.billing_initialize_subscription_period(s.id)
  from public.subscriptions s
 where s.status in ('ACTIVE', 'PAST_DUE')
   and s.current_period_end > now();

notify pgrst, 'reload schema';
