-- Reusable promotional access codes are separate from one-time activation
-- codes. Plaintext never enters Postgres; each code is identified by a
-- normalized SHA-256 hash and may be redeemed once by each eligible account.

create table public.account_promotion_codes (
  id uuid primary key default gen_random_uuid(),
  code_hash text not null unique
    constraint account_promotion_codes_hash_format
    check (code_hash ~ '^[a-f0-9]{64}$'),
  name text not null
    constraint account_promotion_codes_name_check
    check (pg_catalog.char_length(pg_catalog.btrim(name)) between 1 and 120),
  plan text not null
    constraint account_promotion_codes_plan_check
    check (plan in ('lite', 'medium', 'pro', 'max')),
  duration_days integer not null default 30
    constraint account_promotion_codes_duration_check
    check (duration_days between 1 and 3650),
  status text not null default 'active'
    constraint account_promotion_codes_status_check
    check (status in ('active', 'disabled')),
  starts_at timestamptz not null default now(),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint account_promotion_codes_window_check
    check (expires_at is null or expires_at > starts_at)
);

create table public.account_promotion_grants (
  id uuid primary key default gen_random_uuid(),
  code_id uuid not null references public.account_promotion_codes(id) on delete restrict,
  user_id uuid not null references auth.users(id) on delete cascade,
  plan text not null
    constraint account_promotion_grants_plan_check
    check (plan in ('lite', 'medium', 'pro', 'max')),
  starts_at timestamptz not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  constraint account_promotion_grants_window_check check (expires_at > starts_at)
);

create index account_promotion_grants_user_window_idx
  on public.account_promotion_grants (user_id, starts_at, expires_at desc);

create table public.account_promotion_redemptions (
  id uuid primary key default gen_random_uuid(),
  code_id uuid not null references public.account_promotion_codes(id) on delete restrict,
  grant_id uuid not null unique references public.account_promotion_grants(id) on delete restrict,
  user_id uuid not null references auth.users(id) on delete cascade,
  redeemed_at timestamptz not null default now(),
  unique (code_id, user_id)
);

create index account_promotion_redemptions_code_idx
  on public.account_promotion_redemptions (code_id, redeemed_at desc);

alter table public.account_promotion_codes enable row level security;
alter table public.account_promotion_grants enable row level security;
alter table public.account_promotion_redemptions enable row level security;
revoke all on table public.account_promotion_codes from public, anon, authenticated;
revoke all on table public.account_promotion_grants from public, anon, authenticated;
revoke all on table public.account_promotion_redemptions from public, anon, authenticated;
grant select, insert, update, delete on table public.account_promotion_codes to service_role;
grant select, insert, update, delete on table public.account_promotion_grants to service_role;
grant select, insert on table public.account_promotion_redemptions to service_role;

drop function if exists public.redeem_account_promotion_code(text);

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
