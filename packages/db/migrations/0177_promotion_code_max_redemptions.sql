-- Promotion codes get an optional redemption cap: once max_redemptions accounts
-- have used the code it stops working, without the Admin having to disable it
-- by hand. Null keeps the previous behaviour (unlimited).

alter table public.account_promotion_codes
  add column if not exists max_redemptions integer
    constraint account_promotion_codes_max_redemptions_check
    check (max_redemptions is null or max_redemptions between 1 and 1000000);

create or replace function public.redeem_account_promotion_code(
  p_code_hash text
)
returns table (
  plan text,
  duration_days integer,
  starts_at timestamptz,
  expires_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  normalized_hash text := pg_catalog.lower(pg_catalog.btrim(p_code_hash));
  promotion public.account_promotion_codes%rowtype;
  grant_row public.account_promotion_grants%rowtype;
  base_expires_at timestamptz;
  grant_starts_at timestamptz := pg_catalog.now();
begin
  if current_user_id is null then
    raise exception 'promotion_unauthorized' using errcode = '42501';
  end if;
  if normalized_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'promotion_code_invalid' using errcode = '22023';
  end if;

  select *
    into promotion
    from public.account_promotion_codes
   where code_hash = normalized_hash
   for update;

  if not found
     or promotion.status <> 'active'
     or promotion.starts_at > pg_catalog.now()
     or (promotion.expires_at is not null and promotion.expires_at <= pg_catalog.now()) then
    raise exception 'promotion_code_invalid' using errcode = 'P0001';
  end if;

  if exists (
    select 1
      from public.account_promotion_redemptions
     where code_id = promotion.id
       and user_id = current_user_id
  ) then
    raise exception 'promotion_code_already_used' using errcode = 'P0001';
  end if;

  -- The row is locked above, so counting here cannot race two redemptions past
  -- the limit. A null limit means unlimited, which is how every code behaved
  -- before this column existed.
  if promotion.max_redemptions is not null
     and (
       select pg_catalog.count(*)
         from public.account_promotion_redemptions
        where code_id = promotion.id
     ) >= promotion.max_redemptions then
    raise exception 'promotion_code_exhausted' using errcode = 'P0001';
  end if;

  -- A promotion is an add-on for an existing activated account. It cannot be
  -- used to bootstrap a new or expired account into the product.
  if not exists (
    select 1
      from public.account_subscriptions subscription
     where subscription.user_id = current_user_id
       and subscription.plan <> 'free'
       and subscription.status = 'active'
       and (subscription.expires_at is null or subscription.expires_at > pg_catalog.now())
  )
  and not exists (
    select 1
      from public.subscriptions subscription
      join public.billing_plans billing_plan on billing_plan.id = subscription.plan_id
     where (
       subscription.owner_user_id = current_user_id
       or (
         billing_plan.key = 'TEAM'
         and exists (
           select 1
             from public.organization_members member
            where member.organization_id = subscription.team_id
              and member.user_id = current_user_id
         )
       )
     )
       and subscription.status in ('ACTIVE', 'PAST_DUE')
       and subscription.current_period_start is not null
       and subscription.current_period_start <= pg_catalog.now()
       and subscription.current_period_end is not null
       and subscription.current_period_end > pg_catalog.now()
  ) then
    raise exception 'promotion_account_not_activated' using errcode = 'P0001';
  end if;

  select greatest(
    pg_catalog.now(),
    coalesce((
      select max(subscription.current_period_end)
        from public.subscriptions subscription
        join public.billing_plans billing_plan on billing_plan.id = subscription.plan_id
       where (
         subscription.owner_user_id = current_user_id
         or (
           billing_plan.key = 'TEAM'
           and exists (
             select 1 from public.organization_members member
              where member.organization_id = subscription.team_id
                and member.user_id = current_user_id
           )
         )
       )
         and subscription.status in ('ACTIVE', 'PAST_DUE')
         and subscription.current_period_start is not null
         and subscription.current_period_start <= pg_catalog.now()
         and subscription.current_period_end is not null
         and subscription.current_period_end > pg_catalog.now()
    ), pg_catalog.now()),
    coalesce((
      select subscription.expires_at
        from public.account_subscriptions subscription
       where subscription.user_id = current_user_id
         and subscription.plan <> 'free'
         and subscription.status = 'active'
       order by subscription.expires_at desc nulls first
       limit 1
    ), pg_catalog.now()),
    coalesce((
      select max(grant_item.expires_at)
        from public.account_promotion_grants grant_item
       where grant_item.user_id = current_user_id
         and grant_item.expires_at > pg_catalog.now()
    ), pg_catalog.now())
  ) into base_expires_at;

  insert into public.account_promotion_grants (code_id, user_id, plan, starts_at, expires_at)
  values (
    promotion.id,
    current_user_id,
    promotion.plan,
    grant_starts_at,
    base_expires_at + pg_catalog.make_interval(days => promotion.duration_days)
  )
  returning * into grant_row;

  insert into public.account_promotion_redemptions (code_id, grant_id, user_id)
  values (promotion.id, grant_row.id, current_user_id);

  return query
  select grant_row.plan, promotion.duration_days, grant_row.starts_at, grant_row.expires_at;
end;
$$;

revoke all on function public.redeem_account_promotion_code(text) from public, anon, authenticated, service_role;
grant execute on function public.redeem_account_promotion_code(text) to authenticated, service_role;

notify pgrst, 'reload schema';
