-- Keep the operator-issued activation-code path compatible with the canonical
-- billing tables.  New payments write subscriptions directly; this bridge is
-- only for the older admin/code workflow and never changes payment records.

create or replace function public.billing_sync_legacy_account_subscription()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  mapped_plan text;
  plan_id uuid;
  price_id uuid;
  owner_row record;
  next_status text;
  next_start timestamptz;
  next_end timestamptz;
begin
  -- The canonical-to-legacy mirror below intentionally fires another
  -- trigger. Stop at the first trigger depth so the two compatibility paths
  -- cannot recurse or overwrite one another indefinitely.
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

  -- A free/unknown legacy row must not grant access in the new boundary. If
  -- there is no owner membership yet, there is no canonical row to update.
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

  select id into plan_id from public.billing_plans where key = mapped_plan;
  select pr.id into price_id
    from public.billing_prices pr
    join public.billing_plans p on p.id = pr.plan_id
   where p.key = mapped_plan and pr.billing_cycle = 'MONTHLY' and pr.currency = 'VND'
   limit 1;
  if plan_id is null or price_id is null then return new; end if;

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
    insert into public.subscriptions (
      owner_user_id, team_id, plan_id, price_id, billing_cycle, status,
      current_period_start, current_period_end, cancel_at_period_end,
      scheduled_plan_id, scheduled_price_id, scheduled_billing_cycle,
      scheduled_change_at, activation_source, updated_at
    ) values (
      new.user_id, owner_row.organization_id, plan_id, price_id, 'MONTHLY',
      next_status, next_start, next_end, false, null, null, null, null,
      'MANUAL', now()
    )
    on conflict (team_id) do update set
      owner_user_id = excluded.owner_user_id,
      plan_id = excluded.plan_id,
      price_id = excluded.price_id,
      billing_cycle = excluded.billing_cycle,
      status = excluded.status,
      current_period_start = excluded.current_period_start,
      current_period_end = excluded.current_period_end,
      cancel_at_period_end = excluded.cancel_at_period_end,
      scheduled_plan_id = null,
      scheduled_price_id = null,
      scheduled_billing_cycle = null,
      scheduled_change_at = null,
      activation_source = 'MANUAL',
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

drop trigger if exists billing_sync_legacy_account_subscription on public.account_subscriptions;
create trigger billing_sync_legacy_account_subscription
after insert or update of plan, status, starts_at, expires_at on public.account_subscriptions
for each row execute function public.billing_sync_legacy_account_subscription();

-- Keep admin/account screens that still read account_subscriptions in sync
-- with a payment-created subscription. The canonical billing row remains the
-- source of truth; this is a compatibility projection only.
create or replace function public.billing_sync_canonical_subscription_to_legacy()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  legacy_plan text;
  legacy_status text;
begin
  if pg_trigger_depth() > 1 then return new; end if;

  select case p.key
           when 'LITE' then 'lite'
           when 'STANDARD' then 'medium'
           when 'PRO' then 'pro'
           when 'TEAM' then 'max'
         end
    into legacy_plan
    from public.billing_plans p
   where p.id = new.plan_id;
  if legacy_plan is null then return new; end if;

  legacy_status := case new.status
    when 'ACTIVE' then 'active'
    when 'PAST_DUE' then 'paused'
    else 'expired'
  end;

  insert into public.account_subscriptions (
    user_id, plan, status, starts_at, expires_at, updated_by
  ) values (
    new.owner_user_id, legacy_plan, legacy_status,
    coalesce(new.current_period_start, now()), new.current_period_end, null
  )
  on conflict (user_id) do update set
    plan = excluded.plan,
    status = excluded.status,
    starts_at = excluded.starts_at,
    expires_at = excluded.expires_at,
    updated_by = null;
  return new;
end;
$$;

drop trigger if exists billing_sync_canonical_subscription_to_legacy on public.subscriptions;
create trigger billing_sync_canonical_subscription_to_legacy
after insert or update of owner_user_id, plan_id, status, current_period_start, current_period_end
on public.subscriptions
for each row execute function public.billing_sync_canonical_subscription_to_legacy();

-- Backfill the compatibility projection for rows created by 0080 before this
-- trigger existed (including payment/legacy rows already present at rollout).
update public.subscriptions set updated_at = updated_at;

-- Admins are intentionally allowed through the same canonical middleware gate
-- as the old license boundary. Feature routes still apply their own guards.
create or replace function public.has_active_billing_subscription(p_user_id uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.platform_user_roles
     where user_id = p_user_id and role = 'content_admin'
  ) or exists (
    select 1 from public.subscriptions s
    where (s.owner_user_id = p_user_id or (exists (select 1 from public.billing_plans p where p.id = s.plan_id and p.key = 'TEAM') and exists (select 1 from public.organization_members m where m.organization_id = s.team_id and m.user_id = p_user_id)))
      and s.status in ('ACTIVE', 'PAST_DUE')
      and s.current_period_start <= now()
      and s.current_period_end > now()
  );
$$;

revoke all on function public.billing_sync_legacy_account_subscription() from public, anon, authenticated;
revoke all on function public.billing_sync_canonical_subscription_to_legacy() from public, anon, authenticated;
revoke all on function public.has_active_billing_subscription(uuid) from public, anon;
grant execute on function public.has_active_billing_subscription(uuid) to authenticated, service_role;

notify pgrst, 'reload schema';
