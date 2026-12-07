-- Trial-mode licensing. Paid access is granted only by an operator-issued
-- activation code or an existing service-role subscription row. Plaintext
-- codes never enter Postgres; the web server stores only SHA-256 hashes.

alter table public.account_subscriptions
  drop constraint if exists account_subscriptions_plan_check;

alter table public.account_subscriptions
  add constraint account_subscriptions_plan_check
  check (plan in ('free', 'lite', 'medium', 'pro', 'max'));

create table public.account_activation_codes (
  code_hash text primary key
    constraint account_activation_codes_hash_format
    check (code_hash ~ '^[a-f0-9]{64}$'),
  plan text not null
    constraint account_activation_codes_plan_check
    check (plan in ('lite', 'medium', 'pro', 'max')),
  duration_days integer not null default 30
    constraint account_activation_codes_duration_check
    check (duration_days between 1 and 3650),
  status text not null default 'available'
    constraint account_activation_codes_status_check
    check (status in ('available', 'redeemed', 'revoked')),
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  redeemed_at timestamptz,
  redeemed_by uuid references auth.users(id) on delete set null,
  constraint account_activation_codes_expiry_check
    check (expires_at is null or expires_at > created_at),
  constraint account_activation_codes_redemption_check
    check ((status = 'redeemed') = (redeemed_at is not null and redeemed_by is not null))
);

create index account_activation_codes_status_idx
  on public.account_activation_codes (status, created_at desc);

alter table public.account_activation_codes enable row level security;
revoke all on table public.account_activation_codes from public, anon, authenticated;
grant select, insert, update, delete on table public.account_activation_codes to service_role;

drop function if exists public.redeem_account_activation_code(text);

create or replace function public.redeem_account_activation_code(
  p_code_hash text
)
returns table (
  plan text,
  status text,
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
  activation public.account_activation_codes%rowtype;
  subscription_expires_at timestamptz;
begin
  if current_user_id is null then
    raise exception 'activation_unauthorized' using errcode = '42501';
  end if;
  if normalized_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'activation_code_invalid' using errcode = '22023';
  end if;

  select *
    into activation
    from public.account_activation_codes
   where code_hash = normalized_hash
   for update;

  if not found
     or activation.status <> 'available'
     or (activation.expires_at is not null and activation.expires_at <= now()) then
    raise exception 'activation_code_invalid' using errcode = 'P0001';
  end if;

  subscription_expires_at := now() + make_interval(days => activation.duration_days);

  insert into public.account_subscriptions (
    user_id, plan, status, starts_at, expires_at, updated_by
  ) values (
    current_user_id, activation.plan, 'active', now(), subscription_expires_at, current_user_id
  )
  on conflict (user_id) do update set
    plan = excluded.plan,
    status = 'active',
    starts_at = excluded.starts_at,
    expires_at = excluded.expires_at,
    updated_by = excluded.updated_by;

  update public.account_activation_codes
     set status = 'redeemed',
         redeemed_at = now(),
         redeemed_by = current_user_id
   where code_hash = normalized_hash;

  return query
  select subscription.plan, subscription.status, subscription.starts_at, subscription.expires_at
    from public.account_subscriptions subscription
   where subscription.user_id = current_user_id;
end;
$$;

revoke all on function public.redeem_account_activation_code(text) from public, anon, authenticated, service_role;
grant execute on function public.redeem_account_activation_code(text) to authenticated, service_role;

notify pgrst, 'reload schema';
