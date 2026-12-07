-- Live page-view telemetry for the standalone Admin Console.
-- The browser never writes user_id: the server resolves it from the
-- cookie-bound Supabase session before inserting through service_role.
create table if not exists public.admin_traffic_events (
  id uuid primary key default gen_random_uuid(),
  session_id text not null check (char_length(session_id) between 8 and 128),
  user_id uuid references auth.users(id) on delete set null,
  path text not null check (char_length(path) between 1 and 256),
  source text not null default 'direct' check (source in ('direct','search','social','referral','internal')),
  device text not null default 'desktop' check (device in ('desktop','mobile','tablet')),
  created_at timestamptz not null default now()
);

create index if not exists admin_traffic_events_created_at_idx
  on public.admin_traffic_events (created_at desc);
create index if not exists admin_traffic_events_session_time_idx
  on public.admin_traffic_events (session_id, created_at desc);
create index if not exists admin_traffic_events_user_time_idx
  on public.admin_traffic_events (user_id, created_at desc);

alter table public.admin_traffic_events enable row level security;

drop policy if exists admin_traffic_events_admin_read on public.admin_traffic_events;
create policy admin_traffic_events_admin_read on public.admin_traffic_events
  for select using (
    exists (
      select 1 from public.platform_user_roles r
      where r.user_id = auth.uid() and r.role = 'content_admin'
    )
  );

grant select on public.admin_traffic_events to authenticated, service_role;
grant insert on public.admin_traffic_events to service_role;
