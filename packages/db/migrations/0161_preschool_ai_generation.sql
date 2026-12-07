create table public.preschool_generation_runs (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  subscription_id uuid not null references public.subscriptions(id) on delete restrict,
  input jsonb not null check (jsonb_typeof(input) = 'object' and octet_length(input::text) <= 65536),
  status text not null default 'queued' check (status in ('queued', 'running', 'completed', 'failed')),
  result jsonb check (result is null or (jsonb_typeof(result) = 'object' and octet_length(result::text) <= 65536)),
  error text check (error is null or (error ~ '^[a-z0-9_]{1,80}$')),
  source text not null check (source in ('fake', 'ai')),
  repair_started_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 minutes'),
  check (expires_at = created_at + interval '30 minutes'),
  check (
    (status in ('queued', 'running') and result is null and error is null)
    or (status = 'completed' and result is not null and error is null)
    or (status = 'failed' and result is null and error is not null)
  )
);

create index preschool_generation_runs_owner_created_idx
  on public.preschool_generation_runs(user_id, created_at desc, id);
create index preschool_generation_runs_expiry_idx
  on public.preschool_generation_runs(expires_at, id)
  where status in ('queued', 'running');

alter table public.preschool_generation_runs enable row level security;
revoke all on public.preschool_generation_runs from public, anon, authenticated, service_role;
grant select on public.preschool_generation_runs to authenticated;
grant select, insert, update on public.preschool_generation_runs to service_role;

create policy preschool_generation_owner_read
  on public.preschool_generation_runs
  for select
  to authenticated
  using ((select auth.uid()) is not null and user_id = (select auth.uid()));

create function private.preschool_generation_run_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id <> old.id
    or new.user_id <> old.user_id
    or new.organization_id <> old.organization_id
    or new.subscription_id <> old.subscription_id
    or new.input is distinct from old.input
    or new.source <> old.source
    or (old.repair_started_at is not null and new.repair_started_at is distinct from old.repair_started_at)
    or new.created_at <> old.created_at
    or new.expires_at <> old.expires_at
  then
    raise exception 'PRESCHOOL_RUN_IMMUTABLE' using errcode = 'P0001';
  end if;
  if old.status in ('completed', 'failed') and new is distinct from old then
    raise exception 'PRESCHOOL_RUN_TERMINAL' using errcode = 'P0001';
  end if;
  if old.status = 'running' and new.status = 'queued' then
    raise exception 'PRESCHOOL_RUN_STATUS_REGRESSION' using errcode = 'P0001';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function private.preschool_generation_run_guard() from public, anon, authenticated, service_role;

create trigger preschool_generation_run_guard
before update on public.preschool_generation_runs
for each row execute function private.preschool_generation_run_guard();

create function public.preschool_generation_reserve(
  p_run_id uuid,
  p_user_id uuid,
  p_subscription_id uuid,
  p_input jsonb,
  p_source text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  existing public.preschool_generation_runs%rowtype;
  subscription public.subscriptions%rowtype;
begin
  if p_run_id is null or p_user_id is null or p_subscription_id is null
    or p_input is null or jsonb_typeof(p_input) <> 'object'
    or octet_length(p_input::text) > 65536
    or p_source not in ('fake', 'ai')
  then
    raise exception 'PRESCHOOL_RUN_INVALID' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('preschool-generation:' || p_run_id::text, 0)
  );

  select * into existing
    from public.preschool_generation_runs r
   where r.id = p_run_id
   for update;
  if found then
    if existing.user_id <> p_user_id or existing.input is distinct from p_input then
      raise exception 'PRESCHOOL_RUN_CONFLICT' using errcode = 'P0001';
    end if;
    return to_jsonb(existing);
  end if;

  select * into subscription
    from public.subscriptions s
   where s.id = p_subscription_id
     and s.status in ('ACTIVE', 'PAST_DUE')
     and s.current_period_end > now()
   for update;
  if not found then
    raise exception 'SUBSCRIPTION_INACTIVE' using errcode = 'P0001';
  end if;
  if not exists (
    select 1 from public.organization_members m
     where m.organization_id = subscription.team_id and m.user_id = p_user_id
  ) then
    raise exception 'SUBSCRIPTION_MEMBER_REQUIRED' using errcode = 'P0001';
  end if;
  if not exists (
    select 1
      from public.teacher_workspace_settings w
      join public.teacher_profiles p on p.user_id = w.user_id
     where w.user_id = p_user_id
       and w.preschool_enabled
       and not p.onboarding_required
  ) then
    raise exception 'PRESCHOOL_SETUP_REQUIRED' using errcode = 'P0001';
  end if;

  insert into public.preschool_generation_runs(
    id, user_id, organization_id, subscription_id, input, source
  ) values (
    p_run_id, p_user_id, subscription.team_id, p_subscription_id, p_input, p_source
  ) returning * into existing;

  perform public.billing_consume_quota(
    p_subscription_id,
    p_user_id,
    'lesson_plan_ai',
    1,
    'preschool:' || p_user_id::text || ':' || p_run_id::text,
    p_run_id
  );

  return to_jsonb(existing);
end;
$$;

revoke all on function public.preschool_generation_reserve(uuid, uuid, uuid, jsonb, text)
  from public, anon, authenticated, service_role;
grant execute on function public.preschool_generation_reserve(uuid, uuid, uuid, jsonb, text)
  to service_role, postgres;

create function public.preschool_generation_begin_repair(p_run_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  run public.preschool_generation_runs%rowtype;
begin
  if p_run_id is null then
    raise exception 'PRESCHOOL_REPAIR_INVALID' using errcode = '22023';
  end if;

  select * into run
    from public.preschool_generation_runs r
   where r.id = p_run_id
   for update;
  if not found then
    return jsonb_build_object('state', 'not_found');
  end if;
  if run.status in ('completed', 'failed') then
    return jsonb_build_object('state', 'terminal', 'run', to_jsonb(run));
  end if;
  if run.repair_started_at is not null then
    return jsonb_build_object('state', 'in_progress');
  end if;

  update public.preschool_generation_runs
     set repair_started_at = now()
   where id = p_run_id
   returning * into run;
  return jsonb_build_object('state', 'acquired');
end;
$$;

revoke all on function public.preschool_generation_begin_repair(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.preschool_generation_begin_repair(uuid)
  to service_role, postgres;

create function public.preschool_generation_settle(
  p_run_id uuid,
  p_status text,
  p_result jsonb default null,
  p_error text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  run public.preschool_generation_runs%rowtype;
  original public.quota_events%rowtype;
  bucket public.quota_buckets%rowtype;
  refund_key text;
  effective_status text := p_status;
  effective_error text := p_error;
begin
  if p_run_id is null or p_status not in ('completed', 'failed') then
    raise exception 'PRESCHOOL_SETTLEMENT_INVALID' using errcode = '22023';
  end if;
  if p_status = 'completed' and (
    p_result is null or jsonb_typeof(p_result) <> 'object' or octet_length(p_result::text) > 65536 or p_error is not null
  ) then
    raise exception 'PRESCHOOL_RESULT_INVALID' using errcode = '22023';
  end if;
  if p_status = 'failed' and (
    p_result is not null or p_error is null or p_error !~ '^[a-z0-9_]{1,80}$'
  ) then
    raise exception 'PRESCHOOL_ERROR_INVALID' using errcode = '22023';
  end if;

  select * into run
    from public.preschool_generation_runs r
   where r.id = p_run_id
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'RUN_NOT_FOUND');
  end if;
  if run.status in ('completed', 'failed') then
    return to_jsonb(run);
  end if;

  if run.expires_at <= now() then
    effective_status := 'failed';
    effective_error := 'generation_expired';
  end if;

  if effective_status = 'completed' then
    update public.preschool_generation_runs
       set status = 'completed', result = p_result, error = null
     where id = p_run_id
     returning * into run;
    return to_jsonb(run);
  end if;

  if effective_error is null or effective_error !~ '^[a-z0-9_]{1,80}$' then
    effective_error := 'generation_failed';
  end if;

  select e.* into original
    from public.quota_events e
   where e.event_type = 'CONSUME'
     and e.meter_key = 'lesson_plan_ai'
     and e.user_id = run.user_id
     and e.resource_id = run.id
     and e.idempotency_key = 'preschool:' || run.user_id::text || ':' || run.id::text
   for update;
  if not found then
    raise exception 'PRESCHOOL_ORIGINAL_CONSUME_MISSING' using errcode = 'P0001';
  end if;

  refund_key := 'refund:' || original.idempotency_key;
  if not exists (
    select 1 from public.quota_events e where e.idempotency_key = refund_key
  ) then
    select * into bucket
      from public.quota_buckets b
     where b.subscription_period_id = original.period_id
       and b.meter_key = original.meter_key
       and (b.user_id = original.user_id or b.user_id is null)
     order by case when b.user_id is null then 1 else 0 end
     limit 1
     for update;
    if not found then
      raise exception 'QUOTA_NOT_CONFIGURED' using errcode = 'P0001';
    end if;

    update public.quota_buckets
       set used_units = greatest(0, used_units - original.units)
     where id = bucket.id;

    insert into public.quota_events(
      subscription_id, period_id, user_id, meter_key, units, event_type,
      resource_id, idempotency_key, metadata
    ) values (
      original.subscription_id, original.period_id, original.user_id,
      original.meter_key, -original.units, 'REFUND', original.resource_id,
      refund_key,
      jsonb_build_object(
        'original_idempotency_key', original.idempotency_key,
        'preschool_generation_run_id', p_run_id
      )
    );
  end if;

  update public.preschool_generation_runs
     set status = 'failed', result = null, error = effective_error
   where id = p_run_id
   returning * into run;
  return to_jsonb(run);
end;
$$;

revoke all on function public.preschool_generation_settle(uuid, text, jsonb, text)
  from public, anon, authenticated, service_role;
grant execute on function public.preschool_generation_settle(uuid, text, jsonb, text)
  to service_role, postgres;

notify pgrst, 'reload schema';
