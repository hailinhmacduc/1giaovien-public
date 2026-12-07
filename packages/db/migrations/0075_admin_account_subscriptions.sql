-- Platform-admin subscription entitlements. These rows are maintained only by
-- server-side service-role code; a signed-in teacher cannot alter their plan.

create table public.account_subscriptions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  plan text not null default 'free'
    constraint account_subscriptions_plan_check check (plan in ('free', 'lite', 'medium', 'pro')),
  status text not null default 'active'
    constraint account_subscriptions_status_check check (status in ('active', 'paused', 'expired')),
  starts_at timestamptz not null default now(),
  expires_at timestamptz,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  constraint account_subscriptions_expires_after_start_check
    check (expires_at is null or expires_at >= starts_at)
);

create trigger t_account_subscriptions_updated
before update on public.account_subscriptions
for each row execute function public.set_updated_at();

alter table public.account_subscriptions enable row level security;

revoke all on table public.account_subscriptions from public, anon, authenticated;
grant select, insert, update, delete on table public.account_subscriptions to service_role;

notify pgrst, 'reload schema';
