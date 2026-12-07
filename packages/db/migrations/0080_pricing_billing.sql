-- 1giaovien Pricing/Billing foundation.
--
-- Prices, promotions, orders, activation, entitlements and metering live on
-- the server.  Browser clients receive read-only catalog data and can never
-- mark an order paid, activate a subscription, or mutate a quota bucket.

create table public.billing_plans (
  id uuid primary key default gen_random_uuid(),
  key text not null unique check (key in ('LITE', 'STANDARD', 'PRO', 'TEAM')),
  name_vi text not null,
  seat_limit integer not null check (seat_limit > 0),
  is_active boolean not null default true,
  sort_order integer not null,
  created_at timestamptz not null default now()
);

create table public.billing_prices (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.billing_plans(id) on delete cascade,
  billing_cycle text not null check (billing_cycle in ('MONTHLY', 'ANNUAL')),
  currency text not null default 'VND' check (currency = 'VND'),
  amount bigint not null check (amount >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (plan_id, billing_cycle, currency)
);

create table public.plan_entitlements (
  plan_id uuid not null references public.billing_plans(id) on delete cascade,
  feature_key text not null,
  access_mode text not null check (access_mode in ('ENABLED', 'DISABLED', 'DEMO_ONLY')),
  config jsonb not null default '{}'::jsonb,
  primary key (plan_id, feature_key)
);

create table public.plan_quotas (
  plan_id uuid not null references public.billing_plans(id) on delete cascade,
  meter_key text not null,
  limit_units bigint not null check (limit_units >= 0),
  scope text not null check (scope in ('USER', 'TEAM')),
  config jsonb not null default '{}'::jsonb,
  primary key (plan_id, meter_key)
);

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users(id) on delete restrict,
  team_id uuid not null references public.organizations(id) on delete restrict,
  plan_id uuid not null references public.billing_plans(id),
  price_id uuid not null references public.billing_prices(id),
  billing_cycle text not null check (billing_cycle in ('MONTHLY', 'ANNUAL')),
  status text not null check (status in ('INCOMPLETE', 'PENDING_PAYMENT', 'ACTIVE', 'PAST_DUE', 'CANCELED', 'EXPIRED')),
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  scheduled_plan_id uuid references public.billing_plans(id),
  scheduled_price_id uuid references public.billing_prices(id),
  scheduled_billing_cycle text check (scheduled_billing_cycle is null or scheduled_billing_cycle in ('MONTHLY', 'ANNUAL')),
  scheduled_change_at timestamptz,
  provider_customer_id text,
  provider_subscription_id text,
  activation_source text not null default 'PAYMENT' check (activation_source in ('PAYMENT', 'TRIAL', 'LEGACY_MIGRATION', 'MANUAL')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (team_id)
);
create index subscriptions_owner_idx on public.subscriptions (owner_user_id, status);
create index subscriptions_period_end_idx on public.subscriptions (status, current_period_end);

create table public.subscription_periods (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references public.subscriptions(id) on delete cascade,
  period_start timestamptz not null,
  period_end timestamptz not null,
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'CLOSED')),
  created_at timestamptz not null default now(),
  unique (subscription_id, period_start),
  check (period_end > period_start)
);

create table public.quota_buckets (
  id uuid primary key default gen_random_uuid(),
  subscription_period_id uuid not null references public.subscription_periods(id) on delete cascade,
  meter_key text not null,
  limit_units bigint not null check (limit_units >= 0),
  used_units bigint not null default 0 check (used_units >= 0),
  scope text not null check (scope in ('USER', 'TEAM')),
  user_id uuid references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  check ((scope = 'USER' and user_id is not null) or (scope = 'TEAM' and user_id is null)),
  unique (subscription_period_id, meter_key, user_id)
);
create unique index quota_buckets_team_unique on public.quota_buckets (subscription_period_id, meter_key) where user_id is null;
create index quota_buckets_user_idx on public.quota_buckets (user_id, meter_key);

create table public.quota_events (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references public.subscriptions(id) on delete cascade,
  period_id uuid not null references public.subscription_periods(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete restrict,
  meter_key text not null,
  units bigint not null check (units <> 0),
  event_type text not null check (event_type in ('CONSUME', 'REFUND', 'ADJUSTMENT')),
  resource_id uuid,
  idempotency_key text not null unique,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index quota_events_subscription_period_idx on public.quota_events (subscription_id, period_id, meter_key);
create index quota_events_user_idx on public.quota_events (user_id, created_at desc);

create table public.promo_codes (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code = upper(code)),
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'DISABLED')),
  discount_type text not null check (discount_type in ('PERCENT', 'FIXED')),
  discount_value bigint not null check (discount_value >= 0),
  max_discount_amount bigint check (max_discount_amount is null or max_discount_amount >= 0),
  valid_from timestamptz,
  valid_until timestamptz,
  max_redemptions integer check (max_redemptions is null or max_redemptions > 0),
  per_user_limit integer check (per_user_limit is null or per_user_limit > 0),
  eligible_plan_keys text[] check (eligible_plan_keys is null or cardinality(eligible_plan_keys) > 0),
  eligible_cycles text[] check (eligible_cycles is null or cardinality(eligible_cycles) > 0),
  minimum_amount bigint not null default 0 check (minimum_amount >= 0),
  first_purchase_only boolean not null default false,
  created_at timestamptz not null default now(),
  check (valid_until is null or valid_from is null or valid_until > valid_from),
  check (discount_type <> 'PERCENT' or discount_value <= 100)
);

create table public.billing_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete restrict,
  team_id uuid not null references public.organizations(id) on delete restrict,
  target_plan_id uuid not null references public.billing_plans(id),
  target_price_id uuid not null references public.billing_prices(id),
  billing_cycle text not null check (billing_cycle in ('MONTHLY', 'ANNUAL')),
  currency text not null default 'VND' check (currency = 'VND'),
  base_amount bigint not null check (base_amount >= 0),
  promo_code_id uuid references public.promo_codes(id),
  discount_amount bigint not null default 0 check (discount_amount >= 0),
  tax_amount bigint not null default 0 check (tax_amount >= 0),
  final_amount bigint not null check (final_amount >= 0),
  status text not null default 'CREATED' check (status in ('CREATED', 'PENDING', 'PAID', 'FAILED', 'EXPIRED', 'CANCELED')),
  idempotency_key text not null,
  provider text,
  provider_checkout_id text,
  provider_order_reference text,
  expires_at timestamptz not null default (now() + interval '30 minutes'),
  paid_at timestamptz,
  failure_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, idempotency_key),
  check (final_amount = greatest(0, base_amount - discount_amount + tax_amount)),
  check (discount_amount <= base_amount)
);
create index billing_orders_user_idx on public.billing_orders (user_id, created_at desc);
create index billing_orders_status_idx on public.billing_orders (status, expires_at);

create table public.promo_reservations (
  id uuid primary key default gen_random_uuid(),
  promo_code_id uuid not null references public.promo_codes(id) on delete cascade,
  billing_order_id uuid not null unique references public.billing_orders(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'RESERVED' check (status in ('RESERVED', 'RELEASED', 'CONSUMED')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  released_at timestamptz
);
create index promo_reservations_active_idx on public.promo_reservations (promo_code_id, status, expires_at);

create table public.promo_redemptions (
  id uuid primary key default gen_random_uuid(),
  promo_code_id uuid not null references public.promo_codes(id) on delete restrict,
  billing_order_id uuid not null unique references public.billing_orders(id) on delete restrict,
  user_id uuid not null references auth.users(id) on delete restrict,
  discount_amount bigint not null check (discount_amount >= 0),
  redeemed_at timestamptz not null default now(),
  unique (promo_code_id, user_id, billing_order_id)
);
create index promo_redemptions_user_idx on public.promo_redemptions (promo_code_id, user_id);

create table public.payment_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  provider_event_id text not null,
  provider_transaction_id text,
  billing_order_id uuid references public.billing_orders(id) on delete set null,
  event_type text not null,
  payload jsonb not null default '{}'::jsonb,
  verified boolean not null default false,
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (provider, provider_event_id)
);
create index payment_events_order_idx on public.payment_events (billing_order_id, created_at desc);

create table public.billing_audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid references auth.users(id) on delete set null,
  subject_user_id uuid references auth.users(id) on delete set null,
  subscription_id uuid references public.subscriptions(id) on delete set null,
  billing_order_id uuid references public.billing_orders(id) on delete set null,
  action text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index billing_audit_subject_idx on public.billing_audit_logs (subject_user_id, created_at desc);

-- Catalog seed is server-owned and uses explicit annual amounts.
insert into public.billing_plans (key, name_vi, seat_limit, sort_order) values
  ('LITE', 'Lite', 1, 1),
  ('STANDARD', 'Standard', 1, 2),
  ('PRO', 'Pro', 1, 3),
  ('TEAM', 'Team', 3, 4)
on conflict (key) do update set name_vi = excluded.name_vi, seat_limit = excluded.seat_limit, sort_order = excluded.sort_order, is_active = true;

insert into public.billing_prices (plan_id, billing_cycle, currency, amount)
select p.id, x.billing_cycle, 'VND', x.amount
from public.billing_plans p
join (values
  ('LITE', 'MONTHLY', 99000::bigint), ('LITE', 'ANNUAL', 950000::bigint),
  ('STANDARD', 'MONTHLY', 149000::bigint), ('STANDARD', 'ANNUAL', 1430000::bigint),
  ('PRO', 'MONTHLY', 249000::bigint), ('PRO', 'ANNUAL', 2390000::bigint),
  ('TEAM', 'MONTHLY', 499000::bigint), ('TEAM', 'ANNUAL', 4790000::bigint)
) as x(plan_key, billing_cycle, amount) on x.plan_key = p.key
on conflict (plan_id, billing_cycle, currency) do update set amount = excluded.amount, is_active = true;

insert into public.plan_entitlements (plan_id, feature_key, access_mode)
select p.id, x.feature_key, x.access_mode
from public.billing_plans p
join (values
  ('LITE', 'lesson_plan.create_ai', 'ENABLED'), ('LITE', 'slide.create_ai', 'ENABLED'), ('LITE', 'sgk.reference', 'DISABLED'), ('LITE', 'worksheet.create', 'DISABLED'), ('LITE', 'test.create', 'DISABLED'), ('LITE', 'homeroom.smart', 'DISABLED'), ('LITE', 'class.analytics.ai', 'DISABLED'), ('LITE', 'differentiation.ai', 'DISABLED'), ('LITE', 'pptx.advanced', 'DISABLED'), ('LITE', 'team.workspace', 'DISABLED'), ('LITE', 'team.shared_library', 'DISABLED'),
  ('STANDARD', 'lesson_plan.create_ai', 'ENABLED'), ('STANDARD', 'slide.create_ai', 'ENABLED'), ('STANDARD', 'sgk.reference', 'ENABLED'), ('STANDARD', 'worksheet.create', 'DEMO_ONLY'), ('STANDARD', 'test.create', 'DEMO_ONLY'), ('STANDARD', 'homeroom.smart', 'DEMO_ONLY'), ('STANDARD', 'class.analytics.ai', 'DEMO_ONLY'), ('STANDARD', 'differentiation.ai', 'DEMO_ONLY'), ('STANDARD', 'pptx.advanced', 'DEMO_ONLY'), ('STANDARD', 'team.workspace', 'DISABLED'), ('STANDARD', 'team.shared_library', 'DISABLED'),
  ('PRO', 'lesson_plan.create_ai', 'ENABLED'), ('PRO', 'slide.create_ai', 'ENABLED'), ('PRO', 'sgk.reference', 'ENABLED'), ('PRO', 'worksheet.create', 'ENABLED'), ('PRO', 'test.create', 'ENABLED'), ('PRO', 'homeroom.smart', 'ENABLED'), ('PRO', 'class.analytics.ai', 'ENABLED'), ('PRO', 'differentiation.ai', 'ENABLED'), ('PRO', 'pptx.advanced', 'ENABLED'), ('PRO', 'team.workspace', 'DISABLED'), ('PRO', 'team.shared_library', 'DISABLED'),
  ('TEAM', 'lesson_plan.create_ai', 'ENABLED'), ('TEAM', 'slide.create_ai', 'ENABLED'), ('TEAM', 'sgk.reference', 'ENABLED'), ('TEAM', 'worksheet.create', 'ENABLED'), ('TEAM', 'test.create', 'ENABLED'), ('TEAM', 'homeroom.smart', 'ENABLED'), ('TEAM', 'class.analytics.ai', 'ENABLED'), ('TEAM', 'differentiation.ai', 'ENABLED'), ('TEAM', 'pptx.advanced', 'ENABLED'), ('TEAM', 'team.workspace', 'ENABLED'), ('TEAM', 'team.shared_library', 'ENABLED')
) as x(plan_key, feature_key, access_mode) on x.plan_key = p.key
on conflict (plan_id, feature_key) do update set access_mode = excluded.access_mode;

insert into public.plan_quotas (plan_id, meter_key, limit_units, scope, config)
select p.id, x.meter_key, x.limit_units, x.scope, x.config::jsonb
from public.billing_plans p
join (values
  ('LITE', 'lesson_plan_ai', 2::bigint, 'USER', '{}'), ('LITE', 'slide_ai', 1::bigint, 'USER', '{"tier":"BASIC"}'),
  ('STANDARD', 'lesson_plan_ai', 3::bigint, 'USER', '{}'), ('STANDARD', 'slide_ai', 3::bigint, 'USER', '{}'),
  ('PRO', 'lesson_plan_ai', 30::bigint, 'USER', '{}'), ('PRO', 'slide_ai', 15::bigint, 'USER', '{}'),
  ('TEAM', 'lesson_plan_ai', 100::bigint, 'TEAM', '{}'), ('TEAM', 'slide_ai', 50::bigint, 'TEAM', '{}')
) as x(plan_key, meter_key, limit_units, scope, config) on x.plan_key = p.key
on conflict (plan_id, meter_key) do update set limit_units = excluded.limit_units, scope = excluded.scope, config = excluded.config;

-- The package's example campaign is intentionally bounded to Pro/monthly.
-- Operators can disable or replace it server-side without changing the UI.
insert into public.promo_codes (code, status, discount_type, discount_value, per_user_limit, eligible_plan_keys, eligible_cycles)
values ('TEACHER10', 'ACTIVE', 'PERCENT', 10, 1, array['PRO'], array['MONTHLY'])
on conflict (code) do update set status = excluded.status, discount_type = excluded.discount_type, discount_value = excluded.discount_value, per_user_limit = excluded.per_user_limit, eligible_plan_keys = excluded.eligible_plan_keys, eligible_cycles = excluded.eligible_cycles;

create or replace function public.billing_initialize_subscription_period(p_subscription_id uuid)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  sub public.subscriptions%rowtype;
  period_id uuid;
begin
  select * into sub from public.subscriptions where id = p_subscription_id for update;
  if not found or sub.current_period_start is null or sub.current_period_end is null then
    return null;
  end if;

  insert into public.subscription_periods (subscription_id, period_start, period_end, status)
  values (sub.id, sub.current_period_start, sub.current_period_end, 'ACTIVE')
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
  return period_id;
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
  if not found or sub.status <> 'ACTIVE' or sub.current_period_end is null or sub.current_period_end <= now() then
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
   where subscription_id = sub.id and period_start = sub.current_period_start
   for update;
  if not found then
    perform public.billing_initialize_subscription_period(sub.id);
    select * into period from public.subscription_periods
     where subscription_id = sub.id and period_start = sub.current_period_start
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

create or replace function public.billing_reserve_promo(
  p_promo_code_id uuid,
  p_billing_order_id uuid,
  p_user_id uuid,
  p_expires_at timestamptz
)
returns boolean
language plpgsql
security invoker
set search_path = public
as $$
declare
  promo public.promo_codes%rowtype;
  order_row public.billing_orders%rowtype;
  active_count integer;
  target_plan_key text;
begin
  select * into order_row from public.billing_orders where id = p_billing_order_id for update;
  if not found or order_row.promo_code_id is distinct from p_promo_code_id or order_row.user_id is distinct from p_user_id then raise exception 'PROMO_INVALID' using errcode = 'P0001'; end if;
  select * into promo from public.promo_codes where id = p_promo_code_id for update;
  if not found or promo.status <> 'ACTIVE' then raise exception 'PROMO_INVALID' using errcode = 'P0001'; end if;
  if promo.valid_from is not null and promo.valid_from > now() then raise exception 'PROMO_NOT_STARTED' using errcode = 'P0001'; end if;
  if promo.valid_until is not null and promo.valid_until <= now() then raise exception 'PROMO_EXPIRED' using errcode = 'P0001'; end if;
  select key into target_plan_key from public.billing_plans where id = order_row.target_plan_id;
  if promo.eligible_plan_keys is not null and not (target_plan_key = any(promo.eligible_plan_keys)) then raise exception 'PROMO_INELIGIBLE_PLAN' using errcode = 'P0001'; end if;
  if promo.eligible_cycles is not null and not (order_row.billing_cycle = any(promo.eligible_cycles)) then raise exception 'PROMO_INELIGIBLE_CYCLE' using errcode = 'P0001'; end if;
  if order_row.base_amount < promo.minimum_amount then raise exception 'PROMO_MINIMUM_NOT_MET' using errcode = 'P0001'; end if;
  update public.promo_reservations set status = 'RELEASED', released_at = now()
   where promo_code_id = promo.id and status = 'RESERVED' and expires_at <= now();
  if promo.max_redemptions is not null then
    select count(*) into active_count from public.promo_redemptions where promo_code_id = promo.id;
    active_count := active_count + (select count(*) from public.promo_reservations where promo_code_id = promo.id and status = 'RESERVED' and expires_at > now());
    if active_count >= promo.max_redemptions then raise exception 'PROMO_USAGE_LIMIT' using errcode = 'P0001'; end if;
  end if;
  if promo.per_user_limit is not null then
    active_count := (select count(*) from public.promo_redemptions where promo_code_id = promo.id and user_id = p_user_id);
    active_count := active_count + (select count(*) from public.promo_reservations where promo_code_id = promo.id and user_id = p_user_id and status = 'RESERVED' and expires_at > now());
    if active_count >= promo.per_user_limit then raise exception 'PROMO_USER_LIMIT' using errcode = 'P0001'; end if;
  end if;
  insert into public.promo_reservations (promo_code_id, billing_order_id, user_id, expires_at)
  values (promo.id, p_billing_order_id, p_user_id, least(p_expires_at, order_row.expires_at))
  on conflict (billing_order_id) do update set status = 'RESERVED', expires_at = excluded.expires_at, released_at = null;
  return true;
end;
$$;

create or replace function public.billing_refund_quota(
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
  original public.quota_events%rowtype;
  bucket public.quota_buckets%rowtype;
  refund_key text := 'refund:' || p_idempotency_key;
  new_used bigint;
begin
  if p_units <= 0 or p_idempotency_key is null then raise exception 'INVALID_QUOTA_REQUEST' using errcode = 'P0001'; end if;
  if exists (select 1 from public.quota_events where idempotency_key = refund_key) then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;
  select * into original from public.quota_events where subscription_id = p_subscription_id and user_id = p_user_id and meter_key = p_meter_key and idempotency_key = p_idempotency_key and event_type = 'CONSUME' for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'ORIGINAL_NOT_FOUND'); end if;
  select * into bucket from public.quota_buckets b where b.subscription_period_id = original.period_id and b.meter_key = p_meter_key and ((b.user_id is null) or b.user_id = p_user_id) for update;
  if not found then raise exception 'QUOTA_NOT_CONFIGURED' using errcode = 'P0001'; end if;
  update public.quota_buckets set used_units = greatest(0, used_units - p_units) where id = bucket.id returning used_units into new_used;
  insert into public.quota_events (subscription_id, period_id, user_id, meter_key, units, event_type, resource_id, idempotency_key, metadata)
  values (p_subscription_id, original.period_id, p_user_id, p_meter_key, -p_units, 'REFUND', p_resource_id, refund_key, jsonb_build_object('original_idempotency_key', p_idempotency_key));
  return jsonb_build_object('ok', true, 'duplicate', false, 'refunded', p_units, 'used', new_used);
end;
$$;

create or replace function public.billing_activate_order(
  p_billing_order_id uuid,
  p_provider text,
  p_provider_event_id text,
  p_provider_transaction_id text,
  p_event_type text,
  p_amount bigint,
  p_currency text,
  p_payload jsonb,
  p_paid_at timestamptz default now()
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  order_row public.billing_orders%rowtype;
  sub public.subscriptions%rowtype;
  event_id uuid;
  target_period_end timestamptz;
  old_plan text;
  target_plan text;
  target_seat_limit integer;
begin
  -- Resolve and lock the order before recording the provider event.  This
  -- keeps unknown order ids from violating the payment_events foreign key and
  -- makes concurrent delivery of the same event serialize on one order.
  select * into order_row from public.billing_orders where id = p_billing_order_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'ORDER_NOT_FOUND');
  end if;

  insert into public.payment_events (provider, provider_event_id, provider_transaction_id, billing_order_id, event_type, payload, verified, processed_at)
  values (p_provider, p_provider_event_id, p_provider_transaction_id, p_billing_order_id, p_event_type, coalesce(p_payload, '{}'::jsonb), false, now())
  on conflict (provider, provider_event_id) do nothing
  returning id into event_id;
  if event_id is null then return jsonb_build_object('ok', true, 'duplicate', true); end if;

  if order_row.expires_at <= now() and order_row.status in ('CREATED', 'PENDING') then
    update public.billing_orders set status = 'EXPIRED', updated_at = now() where id = order_row.id;
    update public.payment_events set verified = true, processed_at = now() where id = event_id;
    return jsonb_build_object('ok', false, 'error', 'ORDER_EXPIRED');
  end if;
  if p_currency <> order_row.currency or p_amount <> order_row.final_amount then
    update public.payment_events set verified = false, processed_at = now() where id = event_id;
    return jsonb_build_object('ok', false, 'error', 'PAYMENT_AMOUNT_MISMATCH');
  end if;
  if upper(p_event_type) in ('FAILED', 'PAYMENT_FAILED', 'CANCELED', 'CANCELLED') then
    update public.billing_orders set status = 'FAILED', failure_reason = upper(p_event_type), updated_at = now() where id = order_row.id and status in ('CREATED', 'PENDING');
    update public.payment_events set verified = true, processed_at = now() where id = event_id;
    return jsonb_build_object('ok', false, 'failed', true, 'order_status', 'FAILED');
  end if;
  if upper(p_event_type) not in ('PAID', 'PAYMENT_SUCCEEDED', 'SUCCESS') then
    update public.payment_events set verified = true, processed_at = now() where id = event_id;
    return jsonb_build_object('ok', true, 'pending', true, 'order_status', order_row.status);
  end if;
  if order_row.status = 'PAID' then
    update public.payment_events set verified = true, processed_at = now() where id = event_id;
    return jsonb_build_object('ok', true, 'already_paid', true, 'order_id', order_row.id);
  end if;
  if order_row.status not in ('CREATED', 'PENDING') then
    update public.payment_events set verified = true, processed_at = now() where id = event_id;
    return jsonb_build_object('ok', false, 'error', 'ORDER_NOT_PAYABLE', 'order_status', order_row.status);
  end if;

  select p.key, p.seat_limit into target_plan, target_seat_limit from public.billing_plans p where p.id = order_row.target_plan_id;
  if target_plan = 'TEAM' and (select count(*) from public.organization_members where organization_id = order_row.team_id) > target_seat_limit then
    raise exception 'TEAM_SEAT_LIMIT' using errcode = 'P0001';
  end if;
  target_period_end := case when order_row.billing_cycle = 'ANNUAL' then p_paid_at + interval '1 year' else p_paid_at + interval '1 month' end;
  select * into sub from public.subscriptions where team_id = order_row.team_id for update;
  if sub.id is null then
    insert into public.subscriptions (owner_user_id, team_id, plan_id, price_id, billing_cycle, status, current_period_start, current_period_end, activation_source, provider_subscription_id)
    values (order_row.user_id, order_row.team_id, order_row.target_plan_id, order_row.target_price_id, order_row.billing_cycle, 'ACTIVE', p_paid_at, target_period_end, 'PAYMENT', p_provider_transaction_id)
    returning * into sub;
  else
    select p.key into old_plan from public.billing_plans p where p.id = sub.plan_id;
    update public.subscriptions set owner_user_id = order_row.user_id, plan_id = order_row.target_plan_id, price_id = order_row.target_price_id, billing_cycle = order_row.billing_cycle, status = 'ACTIVE', current_period_start = p_paid_at, current_period_end = target_period_end, cancel_at_period_end = false, scheduled_plan_id = null, scheduled_price_id = null, scheduled_billing_cycle = null, scheduled_change_at = null, activation_source = 'PAYMENT', provider_subscription_id = coalesce(p_provider_transaction_id, provider_subscription_id), updated_at = now()
     where id = sub.id returning * into sub;
  end if;
  perform public.billing_initialize_subscription_period(sub.id);

  update public.billing_orders set status = 'PAID', paid_at = p_paid_at, provider = p_provider, provider_checkout_id = coalesce(provider_checkout_id, p_provider_event_id), updated_at = now() where id = order_row.id;
  update public.promo_reservations set status = 'CONSUMED' where billing_order_id = order_row.id and status = 'RESERVED';
  if order_row.promo_code_id is not null then
    insert into public.promo_redemptions (promo_code_id, billing_order_id, user_id, discount_amount)
    values (order_row.promo_code_id, order_row.id, order_row.user_id, order_row.discount_amount)
    on conflict (billing_order_id) do nothing;
  end if;
  update public.payment_events set verified = true, processed_at = now() where id = event_id;
  insert into public.billing_audit_logs (actor_user_id, subject_user_id, subscription_id, billing_order_id, action, metadata)
  values (null, order_row.user_id, sub.id, order_row.id, 'PAYMENT_VERIFIED_ACTIVATED', jsonb_build_object('provider', p_provider, 'provider_event_id', p_provider_event_id, 'old_plan', old_plan, 'new_plan', target_plan));
  return jsonb_build_object('ok', true, 'activated', true, 'order_id', order_row.id, 'subscription_id', sub.id, 'plan_key', target_plan, 'period_end', target_period_end);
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
    update public.subscription_periods set status = 'CLOSED' where subscription_id = row_item.id and period_start = row_item.current_period_start;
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
   where s.team_id = new.organization_id and s.status = 'ACTIVE' and p.key = 'TEAM'
   for update of s;
  if seat_limit is null then return new; end if;
  select count(*) into active_seats from public.organization_members where organization_id = new.organization_id;
  if active_seats >= seat_limit then raise exception 'TEAM_SEAT_LIMIT' using errcode = 'P0001'; end if;
  return new;
end;
$$;
drop trigger if exists billing_team_seat_limit on public.organization_members;
create trigger billing_team_seat_limit before insert on public.organization_members
for each row execute function public.billing_enforce_team_seat_limit();

create or replace function public.billing_bootstrap_legacy_subscription()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  plan_id uuid;
  price_id uuid;
  subscription_id uuid;
begin
  if new.role <> 'owner' then return new; end if;
  if exists (select 1 from public.subscriptions where team_id = new.organization_id) then return new; end if;
  select id into plan_id from public.billing_plans where key = 'LITE';
  select pr.id into price_id from public.billing_prices pr join public.billing_plans p on p.id = pr.plan_id where p.key = 'LITE' and pr.billing_cycle = 'MONTHLY' and pr.currency = 'VND';
  insert into public.subscriptions (owner_user_id, team_id, plan_id, price_id, billing_cycle, status, current_period_start, current_period_end, activation_source)
  values (new.user_id, new.organization_id, plan_id, price_id, 'MONTHLY', 'ACTIVE', now(), now() + interval '1 month', 'TRIAL')
  on conflict (team_id) do nothing returning id into subscription_id;
  if subscription_id is not null then perform public.billing_initialize_subscription_period(subscription_id); end if;
  return new;
end;
$$;
drop trigger if exists billing_bootstrap_subscription on public.organization_members;
create trigger billing_bootstrap_subscription after insert on public.organization_members
for each row execute function public.billing_bootstrap_legacy_subscription();

-- Preserve existing active account subscriptions when the older licensing
-- table exists. Known legacy names map to the explicit catalog; unknown rows
-- are left for manual reconciliation rather than silently downgraded.
do $$
declare
  has_legacy boolean;
begin
  select to_regclass('public.account_subscriptions') is not null into has_legacy;
  if has_legacy then
    insert into public.subscriptions (owner_user_id, team_id, plan_id, price_id, billing_cycle, status, current_period_start, current_period_end, activation_source)
    select a.user_id, m.organization_id, p.id, pr.id, 'MONTHLY', 'ACTIVE', greatest(coalesce(a.starts_at, now()), now()), coalesce(a.expires_at, greatest(coalesce(a.starts_at, now()), now()) + interval '1 month'), 'LEGACY_MIGRATION'
      from public.account_subscriptions a
      join public.organization_members m on m.user_id = a.user_id and m.role = 'owner'
      join public.billing_plans p on p.key = case lower(trim(a.plan)) when 'medium' then 'STANDARD' when 'standard' then 'STANDARD' when 'max' then 'TEAM' when 'team' then 'TEAM' when 'pro' then 'PRO' when 'pro giáo viên' then 'PRO' when 'pro_giao_vien' then 'PRO' when 'lite' then 'LITE' else null end
      join public.billing_prices pr on pr.plan_id = p.id and pr.billing_cycle = 'MONTHLY' and pr.currency = 'VND'
     where lower(a.status) = 'active'
       and (a.expires_at is null or a.expires_at > now())
       and coalesce(a.expires_at, now() + interval '1 month') > greatest(coalesce(a.starts_at, now()), now())
    on conflict (team_id) do nothing;
  end if;
end;
$$;

insert into public.subscriptions (owner_user_id, team_id, plan_id, price_id, billing_cycle, status, current_period_start, current_period_end, activation_source)
select m.user_id, m.organization_id, p.id, pr.id, 'MONTHLY', 'ACTIVE', greatest(o.created_at, now()), greatest(o.created_at, now()) + interval '1 month', 'LEGACY_MIGRATION'
  from public.organization_members m
  join public.organizations o on o.id = m.organization_id
  join public.billing_plans p on p.key = 'LITE'
  join public.billing_prices pr on pr.plan_id = p.id and pr.billing_cycle = 'MONTHLY' and pr.currency = 'VND'
 where m.role = 'owner'
   and not exists (select 1 from public.subscriptions s where s.team_id = m.organization_id)
on conflict (team_id) do nothing;

do $$
declare row_item record;
begin
  for row_item in select id from public.subscriptions where current_period_start is not null and current_period_end is not null loop
    perform public.billing_initialize_subscription_period(row_item.id);
  end loop;
end;
$$;

-- RLS and grants: catalog is public read-only; all mutation tables are
-- service-role only.  `security definer` is used only by the seat/bootstrap
-- triggers, whose inputs are database-owned membership rows.
alter table public.billing_plans enable row level security;
alter table public.billing_prices enable row level security;
alter table public.plan_entitlements enable row level security;
alter table public.plan_quotas enable row level security;
alter table public.subscriptions enable row level security;
alter table public.subscription_periods enable row level security;
alter table public.quota_buckets enable row level security;
alter table public.quota_events enable row level security;
alter table public.promo_codes enable row level security;
alter table public.billing_orders enable row level security;
alter table public.promo_reservations enable row level security;
alter table public.promo_redemptions enable row level security;
alter table public.payment_events enable row level security;
alter table public.billing_audit_logs enable row level security;

create policy billing_plans_public_read on public.billing_plans for select to anon, authenticated using (is_active);
create policy billing_prices_public_read on public.billing_prices for select to anon, authenticated using (is_active and exists (select 1 from public.billing_plans p where p.id = plan_id and p.is_active));
create policy plan_entitlements_public_read on public.plan_entitlements for select to anon, authenticated using (exists (select 1 from public.billing_plans p where p.id = plan_id and p.is_active));
create policy plan_quotas_public_read on public.plan_quotas for select to anon, authenticated using (exists (select 1 from public.billing_plans p where p.id = plan_id and p.is_active));
create policy subscriptions_self_read on public.subscriptions for select to authenticated using (owner_user_id = (select auth.uid()) or (exists (select 1 from public.billing_plans p where p.id = plan_id and p.key = 'TEAM') and exists (select 1 from public.organization_members m where m.organization_id = team_id and m.user_id = (select auth.uid()))));
create policy periods_self_read on public.subscription_periods for select to authenticated using (exists (select 1 from public.subscriptions s where s.id = subscription_id and (s.owner_user_id = (select auth.uid()) or (exists (select 1 from public.billing_plans p where p.id = s.plan_id and p.key = 'TEAM') and exists (select 1 from public.organization_members m where m.organization_id = s.team_id and m.user_id = (select auth.uid()))))));
create policy buckets_self_read on public.quota_buckets for select to authenticated using (exists (select 1 from public.subscription_periods sp join public.subscriptions s on s.id = sp.subscription_id where sp.id = subscription_period_id and (s.owner_user_id = (select auth.uid()) or (exists (select 1 from public.billing_plans p where p.id = s.plan_id and p.key = 'TEAM') and exists (select 1 from public.organization_members m where m.organization_id = s.team_id and m.user_id = (select auth.uid()))))));
create policy quota_events_self_read on public.quota_events for select to authenticated using (user_id = (select auth.uid()) or exists (select 1 from public.subscriptions s join public.billing_plans p on p.id = s.plan_id join public.organization_members m on m.organization_id = s.team_id and m.user_id = (select auth.uid()) where s.id = subscription_id and p.key = 'TEAM'));
create policy orders_self_read on public.billing_orders for select to authenticated using (user_id = (select auth.uid()));
create policy audit_self_read on public.billing_audit_logs for select to authenticated using (subject_user_id = (select auth.uid()) or actor_user_id = (select auth.uid()));

revoke all on public.billing_plans, public.billing_prices, public.plan_entitlements, public.plan_quotas, public.subscriptions, public.subscription_periods, public.quota_buckets, public.quota_events, public.promo_codes, public.billing_orders, public.promo_reservations, public.promo_redemptions, public.payment_events, public.billing_audit_logs from public;
grant select on public.billing_plans, public.billing_prices, public.plan_entitlements, public.plan_quotas to anon, authenticated;
grant select on public.subscriptions, public.subscription_periods, public.quota_buckets, public.quota_events, public.billing_orders, public.billing_audit_logs to authenticated;
grant all on public.billing_plans, public.billing_prices, public.plan_entitlements, public.plan_quotas, public.subscriptions, public.subscription_periods, public.quota_buckets, public.quota_events, public.promo_codes, public.billing_orders, public.promo_reservations, public.promo_redemptions, public.payment_events, public.billing_audit_logs to service_role;
revoke all on function public.billing_consume_quota(uuid, uuid, text, bigint, text, uuid) from public, anon, authenticated;
revoke all on function public.billing_refund_quota(uuid, uuid, text, bigint, text, uuid) from public, anon, authenticated;
revoke all on function public.billing_reserve_promo(uuid, uuid, uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.billing_activate_order(uuid, text, text, text, text, bigint, text, jsonb, timestamptz) from public, anon, authenticated;
revoke all on function public.billing_initialize_subscription_period(uuid) from public, anon, authenticated;
revoke all on function public.billing_apply_scheduled_changes() from public, anon, authenticated;
revoke all on function public.billing_bootstrap_legacy_subscription() from public, anon, authenticated;
revoke all on function public.billing_enforce_team_seat_limit() from public, anon, authenticated;
grant execute on function public.billing_consume_quota(uuid, uuid, text, bigint, text, uuid), public.billing_refund_quota(uuid, uuid, text, bigint, text, uuid), public.billing_reserve_promo(uuid, uuid, uuid, timestamptz), public.billing_activate_order(uuid, text, text, text, text, bigint, text, jsonb, timestamptz), public.billing_initialize_subscription_period(uuid), public.billing_apply_scheduled_changes() to service_role, postgres;

create or replace function public.has_active_billing_subscription(p_user_id uuid default auth.uid())
returns boolean
language sql
stable
security invoker
set search_path = public
as $$
  select exists (
    select 1 from public.subscriptions s
    where (s.owner_user_id = p_user_id or (exists (select 1 from public.billing_plans p where p.id = s.plan_id and p.key = 'TEAM') and exists (select 1 from public.organization_members m where m.organization_id = s.team_id and m.user_id = p_user_id)))
      and s.status in ('ACTIVE', 'PAST_DUE')
      and s.current_period_start <= now()
      and s.current_period_end > now()
  );
$$;
revoke all on function public.has_active_billing_subscription(uuid) from public, anon, authenticated;
grant execute on function public.has_active_billing_subscription(uuid) to authenticated, service_role;

notify pgrst, 'reload schema';
