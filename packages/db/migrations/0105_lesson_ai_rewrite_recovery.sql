-- Durable, private lesson rewrite requests and atomic persistence/settlement.
-- Browser roles can read the public generation run status through its existing
-- RLS policy, but the teacher instruction remains server/worker-only and is
-- scrubbed as soon as the run reaches a terminal state.

create table public.lesson_rewrite_requests (
  generation_run_id uuid primary key references public.generation_runs(id) on delete cascade,
  base_version_id uuid not null references public.lesson_plan_versions(id),
  expected_revision integer not null check (expected_revision >= 0),
  request_hash text not null check (request_hash ~ '^[0-9a-f]{64}$'),
  instruction text check (instruction is null or char_length(instruction) between 1 and 2000),
  claimed_at timestamptz,
  terminal_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.lesson_rewrite_requests enable row level security;
alter table public.lesson_rewrite_requests force row level security;
revoke all on public.lesson_rewrite_requests from public, anon, authenticated;
grant select, insert, update on public.lesson_rewrite_requests to service_role;

-- The authoring dispatcher scans only queued rewrite runs, oldest first. A
-- partial order-matching index keeps that bounded recovery query independent
-- of unrelated generation history.
create index generation_runs_lesson_rewrite_dispatch_idx
on public.generation_runs (created_at, id)
where status = 'queued' and run_type = 'block_patch';

-- This helper owns the one quota-event transition shared by lesson generation
-- and lesson rewrite. Callers lock the run first; the repeated lock below is
-- intentional and makes the helper safe if another privileged caller is added.
create or replace function private.refund_lesson_ai_quota_locked(
  p_generation_run_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  generation_run public.generation_runs%rowtype;
  original public.quota_events%rowtype;
  bucket public.quota_buckets%rowtype;
  original_key text;
  refund_key text;
  new_used bigint;
begin
  select * into generation_run
    from public.generation_runs
   where id = p_generation_run_id
   for update;
  if not found then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'RUN_NOT_FOUND');
  end if;
  if generation_run.status = 'completed' then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'RUN_COMPLETED');
  end if;
  if generation_run.run_type not in ('lesson_generate', 'block_patch') then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'RUN_TYPE_INVALID');
  end if;

  original_key := case
    when generation_run.run_type = 'block_patch'
      then pg_catalog.regexp_replace(generation_run.idempotency_key, '^rewrite:', 'lesson-rewrite:')
    else 'lesson:' || generation_run.lesson_plan_id::text || ':' || generation_run.idempotency_key
  end;

  select event.* into original
    from public.quota_events event
   where event.event_type = 'CONSUME'
     and event.meter_key = 'lesson_plan_ai'
     and event.user_id = generation_run.user_id
     and event.resource_id = generation_run.lesson_plan_id
     and event.idempotency_key = original_key
   for update;
  if not found then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'ORIGINAL_NOT_FOUND');
  end if;

  refund_key := 'refund:' || original.idempotency_key;
  if exists (
    select 1 from public.quota_events event
     where event.idempotency_key = refund_key
  ) then
    return pg_catalog.jsonb_build_object(
      'ok', true, 'duplicate', true, 'refunded', original.units
    );
  end if;

  select quota.* into bucket
    from public.quota_buckets quota
   where quota.subscription_period_id = original.period_id
     and quota.meter_key = original.meter_key
     and (quota.user_id = original.user_id or quota.user_id is null)
   order by case when quota.user_id is null then 1 else 0 end
   limit 1
   for update;
  if not found then
    raise exception 'QUOTA_NOT_CONFIGURED' using errcode = 'P0001';
  end if;

  update public.quota_buckets
     set used_units = greatest(0, used_units - original.units)
   where id = bucket.id
   returning used_units into new_used;

  insert into public.quota_events (
    subscription_id, period_id, user_id, meter_key, units, event_type,
    resource_id, idempotency_key, metadata
  ) values (
    original.subscription_id, original.period_id, original.user_id,
    original.meter_key, -original.units, 'REFUND', original.resource_id,
    refund_key,
    pg_catalog.jsonb_build_object(
      'original_idempotency_key', original.idempotency_key,
      'generation_run_id', p_generation_run_id
    )
  );

  return pg_catalog.jsonb_build_object(
    'ok', true,
    'duplicate', false,
    'refunded', original.units,
    'used', new_used
  );
end;
$function$;

revoke all on function private.refund_lesson_ai_quota_locked(uuid)
from public, anon, authenticated, service_role;

-- Keep the 0086 interface and its observable return values intact while both
-- generation and rewrite use the same locked quota-event implementation.
create or replace function public.billing_refund_lesson_generation_quota(
  p_generation_run_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if p_generation_run_id is null then
    raise exception 'INVALID_GENERATION_RUN_ID' using errcode = 'P0001';
  end if;
  return private.refund_lesson_ai_quota_locked(p_generation_run_id);
end;
$function$;

revoke all on function public.billing_refund_lesson_generation_quota(uuid)
from public, anon, authenticated, service_role;
grant execute on function public.billing_refund_lesson_generation_quota(uuid)
to service_role, postgres;

create or replace function private.normalize_lesson_ai_error_code(
  p_error_code text
)
returns text
language sql
immutable
set search_path = ''
as $function$
  select case p_error_code
    when 'revision_conflict' then p_error_code
    when 'membership_required' then p_error_code
    when 'invalid_ai_output' then p_error_code
    when 'invalid_sgk_citation' then p_error_code
    when 'provider_unavailable' then p_error_code
    when 'timeout' then p_error_code
    when 'rate_limited' then p_error_code
    when 'ai_unavailable' then p_error_code
    when 'invalid_lesson_rewrite_job' then p_error_code
    when 'internal_error' then p_error_code
    when 'cancelled' then p_error_code
    else 'internal_error'
  end
$function$;

revoke all on function private.normalize_lesson_ai_error_code(text)
from public, anon, authenticated, service_role;

-- This helper takes the run lock first, normalizes the only caller-controlled
-- value before it reaches a persisted row, then settles the quota and private
-- request in the same transaction.
create or replace function private.fail_lesson_ai_run_locked(
  p_generation_run_id uuid,
  p_error_code text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  generation_run public.generation_runs%rowtype;
  refund jsonb;
  normalized_error_code text;
begin
  select * into generation_run
    from public.generation_runs run
   where run.id = p_generation_run_id
   for update;
  if not found then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'RUN_NOT_FOUND');
  end if;
  if generation_run.run_type not in ('lesson_generate', 'block_patch') then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'RUN_TYPE_INVALID');
  end if;
  if generation_run.status = 'completed' then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'RUN_COMPLETED');
  end if;

  normalized_error_code := private.normalize_lesson_ai_error_code(p_error_code);
  refund := private.refund_lesson_ai_quota_locked(p_generation_run_id);

  update public.generation_runs
     set status = 'failed', stage = 'failed',
         error_code = case
           when generation_run.error_code is null then normalized_error_code
           else private.normalize_lesson_ai_error_code(generation_run.error_code)
         end
   where id = p_generation_run_id;
  update public.lesson_rewrite_requests
     set instruction = null,
         terminal_at = coalesce(terminal_at, pg_catalog.clock_timestamp())
   where generation_run_id = p_generation_run_id;

  return refund;
end;
$function$;

revoke all on function private.fail_lesson_ai_run_locked(uuid,text)
from public, anon, authenticated, service_role;

create or replace function public.create_lesson_rewrite_run(
  p_organization_id uuid,
  p_user_id uuid,
  p_lesson_plan_id uuid,
  p_idempotency_key text,
  p_base_version_id uuid,
  p_expected_revision integer,
  p_request_hash text,
  p_instruction text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  lesson public.lesson_plans%rowtype;
  base_version public.lesson_plan_versions%rowtype;
  existing_run public.generation_runs%rowtype;
  existing_request public.lesson_rewrite_requests%rowtype;
  created_run public.generation_runs%rowtype;
  membership public.organization_members%rowtype;
begin
  if p_organization_id is null or p_user_id is null or p_lesson_plan_id is null
     or p_base_version_id is null or p_expected_revision is null
     or p_expected_revision < 0
     or p_idempotency_key is null
     or p_idempotency_key !~ (
       '^rewrite:' || p_lesson_plan_id::text ||
       ':[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     )
     or p_request_hash is null or p_request_hash !~ '^[0-9a-f]{64}$'
     or p_instruction is null
     or pg_catalog.char_length(p_instruction) not between 1 and 2000 then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'INVALID_REQUEST');
  end if;

  -- One transaction-level mutex per organization/key prevents a same-key
  -- insert race while preserving the global row-lock order below.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_organization_id::text || ':' || p_idempotency_key, 0)
  );

  -- Consistent authorization lock order used by create/claim/commit:
  -- run (when present) -> lesson -> membership -> base version -> request.
  select * into existing_run
    from public.generation_runs run
   where run.organization_id = p_organization_id
     and run.idempotency_key = p_idempotency_key
   for update;
  select * into lesson
    from public.lesson_plans plan
   where plan.id = p_lesson_plan_id
   for update;
  if not found or lesson.organization_id is distinct from p_organization_id
     or lesson.deleted_at is not null then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'LESSON_NOT_FOUND');
  end if;
  select member.* into membership
    from public.organization_members member
   where member.organization_id = p_organization_id
     and member.user_id = p_user_id
   for key share;
  if not found then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'MEMBERSHIP_REQUIRED');
  end if;

  if existing_run.id is not null then
    select * into existing_request
      from public.lesson_rewrite_requests request
     where request.generation_run_id = existing_run.id;
    if existing_run.run_type <> 'block_patch'
       or existing_run.lesson_plan_id is distinct from p_lesson_plan_id
       or existing_run.user_id is distinct from p_user_id
       or existing_request.base_version_id is distinct from p_base_version_id
       or existing_request.expected_revision is distinct from p_expected_revision
       or existing_request.request_hash is distinct from p_request_hash then
      return pg_catalog.jsonb_build_object('ok', false, 'reason', 'IDEMPOTENCY_CONFLICT');
    end if;
    return pg_catalog.jsonb_build_object(
      'ok', true, 'duplicate', true, 'runId', existing_run.id,
      'jobId', existing_run.id, 'status', existing_run.status,
      'requestHash', existing_request.request_hash
    );
  end if;

  select * into base_version
    from public.lesson_plan_versions version
   where version.id = p_base_version_id
   for share;
  if not found or base_version.lesson_plan_id is distinct from p_lesson_plan_id then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'BASE_VERSION_INVALID');
  end if;
  if lesson.current_version_id is distinct from p_base_version_id
     or lesson.working_revision is distinct from p_expected_revision then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'REVISION_CONFLICT');
  end if;

  insert into public.generation_runs (
    organization_id, lesson_plan_id, user_id, run_type, status, stage,
    idempotency_key
  ) values (
    p_organization_id, p_lesson_plan_id, p_user_id, 'block_patch',
    'queued', 'queued', p_idempotency_key
  ) returning * into created_run;

  insert into public.lesson_rewrite_requests (
    generation_run_id, base_version_id, expected_revision,
    request_hash, instruction
  ) values (
    created_run.id, p_base_version_id, p_expected_revision,
    p_request_hash, p_instruction
  );

  return pg_catalog.jsonb_build_object(
    'ok', true,
    'duplicate', false,
    'runId', created_run.id,
    'jobId', created_run.id,
    'status', created_run.status,
    'requestHash', p_request_hash
  );
end;
$function$;

-- Returns only immutable, non-secret replay fences for a prior rewrite
-- action. The caller supplies the normalized body separately and compares its
-- SHA-256 hash; the private teacher instruction is never returned.
create or replace function public.get_lesson_rewrite_replay(
  p_organization_id uuid,
  p_user_id uuid,
  p_lesson_plan_id uuid,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  lesson public.lesson_plans%rowtype;
  membership public.organization_members%rowtype;
  generation_run public.generation_runs%rowtype;
  rewrite_request public.lesson_rewrite_requests%rowtype;
begin
  if p_organization_id is null or p_user_id is null or p_lesson_plan_id is null
     or p_idempotency_key is null
     or p_idempotency_key !~ (
       '^rewrite:' || p_lesson_plan_id::text ||
       ':[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     ) then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'INVALID_REQUEST');
  end if;

  select * into lesson
    from public.lesson_plans plan
   where plan.id = p_lesson_plan_id;
  if not found or lesson.organization_id is distinct from p_organization_id
     or lesson.deleted_at is not null then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'LESSON_NOT_FOUND');
  end if;

  select member.* into membership
    from public.organization_members member
   where member.organization_id = p_organization_id
     and member.user_id = p_user_id
   for key share;
  if not found then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'MEMBERSHIP_REQUIRED');
  end if;

  select * into generation_run
    from public.generation_runs run
   where run.organization_id = p_organization_id
     and run.idempotency_key = p_idempotency_key;
  if not found then
    return pg_catalog.jsonb_build_object('ok', true, 'found', false);
  end if;
  if generation_run.run_type <> 'block_patch'
     or generation_run.lesson_plan_id is distinct from p_lesson_plan_id
     or generation_run.user_id is distinct from p_user_id then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'IDEMPOTENCY_CONFLICT');
  end if;

  select * into rewrite_request
    from public.lesson_rewrite_requests request
   where request.generation_run_id = generation_run.id;
  if not found then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'INTERNAL_ERROR');
  end if;

  return pg_catalog.jsonb_build_object(
    'ok', true,
    'found', true,
    'runId', generation_run.id,
    'status', generation_run.status,
    'baseVersionId', rewrite_request.base_version_id,
    'expectedRevision', rewrite_request.expected_revision,
    'requestHash', rewrite_request.request_hash
  );
end;
$function$;

create or replace function public.claim_lesson_rewrite_request(
  p_generation_run_id uuid,
  p_lesson_plan_id uuid,
  p_organization_id uuid,
  p_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  generation_run public.generation_runs%rowtype;
  lesson public.lesson_plans%rowtype;
  rewrite_request public.lesson_rewrite_requests%rowtype;
  base_version public.lesson_plan_versions%rowtype;
  persisted_version public.lesson_plan_versions%rowtype;
  membership public.organization_members%rowtype;
  refund jsonb;
begin
  -- Consistent authorization lock order: run -> lesson -> membership ->
  -- base version -> request. Membership revocation takes a conflicting row
  -- lock, so the authorization decision is serialized with DELETE.
  select * into generation_run
    from public.generation_runs run
   where run.id = p_generation_run_id
   for update;
  if not found then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'RUN_NOT_FOUND');
  end if;
  if generation_run.run_type <> 'block_patch'
     or generation_run.lesson_plan_id is distinct from p_lesson_plan_id
     or generation_run.organization_id is distinct from p_organization_id
     or generation_run.user_id is distinct from p_user_id then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'RUN_IDENTITY_MISMATCH');
  end if;

  select * into lesson
    from public.lesson_plans plan
   where plan.id = p_lesson_plan_id
   for update;
  if not found or lesson.organization_id is distinct from p_organization_id
     or lesson.deleted_at is not null then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'LESSON_NOT_FOUND');
  end if;

  select member.* into membership
    from public.organization_members member
   where member.organization_id = p_organization_id
     and member.user_id = p_user_id
   for key share;
  if not found then
    refund := private.fail_lesson_ai_run_locked(
      p_generation_run_id,
      'membership_required'
    );
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'MEMBERSHIP_REQUIRED');
  end if;

  -- Read the immutable base identifier, then lock base before request.
  select * into rewrite_request
    from public.lesson_rewrite_requests request
   where request.generation_run_id = p_generation_run_id;
  if not found then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'REQUEST_NOT_FOUND');
  end if;

  select * into base_version
    from public.lesson_plan_versions version
   where version.id = rewrite_request.base_version_id
   for share;
  if not found or base_version.lesson_plan_id is distinct from p_lesson_plan_id then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'BASE_VERSION_INVALID');
  end if;

  select * into rewrite_request
    from public.lesson_rewrite_requests request
   where request.generation_run_id = p_generation_run_id
     and request.base_version_id = base_version.id
   for update;
  if not found then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'REQUEST_NOT_FOUND');
  end if;

  select * into persisted_version
    from public.lesson_plan_versions version
   where version.created_by_run_id = p_generation_run_id
   order by version.version_number
   limit 1;
  if found then
    return pg_catalog.jsonb_build_object(
      'ok', true, 'duplicate', true, 'versionId', persisted_version.id
    );
  end if;
  if generation_run.status in ('completed', 'failed', 'cancelled') then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'RUN_TERMINAL');
  end if;
  if lesson.current_version_id is distinct from rewrite_request.base_version_id
     or lesson.working_revision is distinct from rewrite_request.expected_revision then
    refund := private.fail_lesson_ai_run_locked(
      p_generation_run_id,
      'revision_conflict'
    );
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'REVISION_CONFLICT');
  end if;
  if rewrite_request.instruction is null then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'REQUEST_TERMINAL');
  end if;

  update public.lesson_rewrite_requests
     set claimed_at = coalesce(claimed_at, pg_catalog.clock_timestamp())
   where generation_run_id = p_generation_run_id;

  return pg_catalog.jsonb_build_object(
    'ok', true,
    'duplicate', false,
    'runId', generation_run.id,
    'lessonPlanId', lesson.id,
    'organizationId', generation_run.organization_id,
    'userId', generation_run.user_id,
    'baseVersionId', rewrite_request.base_version_id,
    'expectedRevision', rewrite_request.expected_revision,
    'requestHash', rewrite_request.request_hash,
    'instruction', rewrite_request.instruction,
    'workingContent', lesson.working_content,
    'workingSchemaVersion', lesson.working_schema_version,
    'sourceSnapshot', base_version.source_snapshot
  );
end;
$function$;

create or replace function public.fail_lesson_ai_run_and_refund(
  p_generation_run_id uuid,
  p_error_code text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if p_generation_run_id is null then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'INVALID_FAILURE');
  end if;
  return private.fail_lesson_ai_run_locked(p_generation_run_id, p_error_code);
end;
$function$;

create or replace function public.commit_lesson_rewrite(
  p_generation_run_id uuid,
  p_lesson_plan_id uuid,
  p_organization_id uuid,
  p_user_id uuid,
  p_expected_revision integer,
  p_content jsonb,
  p_schema_version text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  generation_run public.generation_runs%rowtype;
  lesson public.lesson_plans%rowtype;
  rewrite_request public.lesson_rewrite_requests%rowtype;
  base_version public.lesson_plan_versions%rowtype;
  persisted_version public.lesson_plan_versions%rowtype;
  next_version_number integer;
  new_version_id uuid;
  new_revision integer;
  refund jsonb;
  membership public.organization_members%rowtype;
  has_membership boolean;
begin
  if p_expected_revision is null or p_expected_revision < 0
     or p_content is null or pg_catalog.jsonb_typeof(p_content) <> 'object'
     or p_schema_version is null
     or pg_catalog.char_length(p_schema_version) not between 1 and 100 then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'INVALID_COMMIT');
  end if;

  -- Consistent authorization lock order: run -> lesson -> membership ->
  -- base version -> request. Membership revocation takes a conflicting row
  -- lock, so the authorization decision is serialized with DELETE.
  select * into generation_run
    from public.generation_runs run
   where run.id = p_generation_run_id
   for update;
  if not found then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'RUN_NOT_FOUND');
  end if;
  if generation_run.run_type <> 'block_patch'
     or generation_run.lesson_plan_id is distinct from p_lesson_plan_id
     or generation_run.organization_id is distinct from p_organization_id
     or generation_run.user_id is distinct from p_user_id then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'RUN_IDENTITY_MISMATCH');
  end if;

  select * into lesson
    from public.lesson_plans plan
   where plan.id = p_lesson_plan_id
   for update;
  if not found or lesson.organization_id is distinct from p_organization_id
     or lesson.deleted_at is not null then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'LESSON_NOT_FOUND');
  end if;

  select member.* into membership
    from public.organization_members member
   where member.organization_id = p_organization_id
     and member.user_id = p_user_id
   for key share;
  has_membership := found;

  -- Read the immutable request fence to identify the base, then take the base
  -- lock before taking the request row lock.
  select * into rewrite_request
    from public.lesson_rewrite_requests request
   where request.generation_run_id = p_generation_run_id;
  if not found then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'REQUEST_NOT_FOUND');
  end if;

  select * into base_version
    from public.lesson_plan_versions version
   where version.id = rewrite_request.base_version_id
   for share;
  if not found or base_version.lesson_plan_id is distinct from p_lesson_plan_id then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'BASE_VERSION_INVALID');
  end if;

  select * into rewrite_request
    from public.lesson_rewrite_requests request
   where request.generation_run_id = p_generation_run_id
     and request.base_version_id = base_version.id
   for update;
  if not found then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'REQUEST_NOT_FOUND');
  end if;

  select * into persisted_version
    from public.lesson_plan_versions version
   where version.created_by_run_id = p_generation_run_id
   order by version.version_number
   limit 1;
  if found then
    return pg_catalog.jsonb_build_object(
      'ok', true,
      'duplicate', true,
      'versionId', persisted_version.id,
      'versionNumber', persisted_version.version_number,
      'revision', rewrite_request.expected_revision + 1
    );
  end if;
  if generation_run.status in ('completed', 'failed', 'cancelled') then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'RUN_TERMINAL');
  end if;
  if rewrite_request.expected_revision is distinct from p_expected_revision then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'REQUEST_MISMATCH');
  end if;

  if not has_membership then
    refund := private.fail_lesson_ai_run_locked(
      p_generation_run_id,
      'membership_required'
    );
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'MEMBERSHIP_REQUIRED');
  end if;

  if lesson.current_version_id is distinct from rewrite_request.base_version_id
     or lesson.working_revision is distinct from rewrite_request.expected_revision then
    refund := private.fail_lesson_ai_run_locked(
      p_generation_run_id,
      'revision_conflict'
    );
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'REVISION_CONFLICT');
  end if;

  select coalesce(pg_catalog.max(version.version_number), 0) + 1
    into next_version_number
    from public.lesson_plan_versions version
   where version.lesson_plan_id = p_lesson_plan_id;

  insert into public.lesson_plan_versions (
    lesson_plan_id, version_number, content, source_snapshot, created_by_run_id
  ) values (
    p_lesson_plan_id, next_version_number, p_content,
    base_version.source_snapshot, p_generation_run_id
  ) returning id into new_version_id;

  update public.lesson_plans
     set working_content = p_content,
         working_schema_version = p_schema_version,
         working_revision = working_revision + 1,
         current_version_id = new_version_id,
         status = 'ready'
   where id = p_lesson_plan_id
   returning working_revision into new_revision;

  update public.generation_runs
     set status = 'completed', stage = 'completed', error_code = null
   where id = p_generation_run_id;
  update public.lesson_rewrite_requests
     set instruction = null,
         terminal_at = coalesce(terminal_at, pg_catalog.clock_timestamp())
   where generation_run_id = p_generation_run_id;

  return pg_catalog.jsonb_build_object(
    'ok', true,
    'duplicate', false,
    'versionId', new_version_id,
    'versionNumber', next_version_number,
    'revision', new_revision
  );
end;
$function$;

revoke all on function public.create_lesson_rewrite_run(uuid,uuid,uuid,text,uuid,integer,text,text)
from public, anon, authenticated, service_role;
grant execute on function public.create_lesson_rewrite_run(uuid,uuid,uuid,text,uuid,integer,text,text)
to service_role, postgres;

revoke all on function public.get_lesson_rewrite_replay(uuid,uuid,uuid,text)
from public, anon, authenticated, service_role;
grant execute on function public.get_lesson_rewrite_replay(uuid,uuid,uuid,text)
to service_role, postgres;

revoke all on function public.claim_lesson_rewrite_request(uuid,uuid,uuid,uuid)
from public, anon, authenticated, service_role;
grant execute on function public.claim_lesson_rewrite_request(uuid,uuid,uuid,uuid)
to service_role, postgres;

revoke all on function public.commit_lesson_rewrite(uuid,uuid,uuid,uuid,integer,jsonb,text)
from public, anon, authenticated, service_role;
grant execute on function public.commit_lesson_rewrite(uuid,uuid,uuid,uuid,integer,jsonb,text)
to service_role, postgres;

revoke all on function public.fail_lesson_ai_run_and_refund(uuid,text)
from public, anon, authenticated, service_role;
grant execute on function public.fail_lesson_ai_run_and_refund(uuid,text)
to service_role, postgres;

notify pgrst, 'reload schema';

-- Bind the lesson-rewrite quota reservation and durable run to one database
-- transaction. A transport failure can therefore leave either both records
-- committed or neither; replaying the same action remains exactly-once.

create or replace function public.reserve_lesson_rewrite_run(
  p_organization_id uuid,
  p_user_id uuid,
  p_lesson_plan_id uuid,
  p_idempotency_key text,
  p_base_version_id uuid,
  p_expected_revision integer,
  p_request_hash text,
  p_instruction text,
  p_subscription_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  created jsonb;
  quota_key text;
  existing_event public.quota_events%rowtype;
begin
  if p_subscription_id is null then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'INVALID_REQUEST');
  end if;

  -- The inner function performs authorization, immutable-fence validation,
  -- advisory locking, and the run/request insert. Its writes remain
  -- uncommitted until this wrapper also completes the quota reservation.
  created := public.create_lesson_rewrite_run(
    p_organization_id,
    p_user_id,
    p_lesson_plan_id,
    p_idempotency_key,
    p_base_version_id,
    p_expected_revision,
    p_request_hash,
    p_instruction
  );
  if created ->> 'ok' is distinct from 'true' then
    return created;
  end if;

  quota_key := pg_catalog.regexp_replace(
    p_idempotency_key,
    '^rewrite:',
    'lesson-rewrite:'
  );
  select event.* into existing_event
    from public.quota_events event
   where event.idempotency_key = quota_key
   for update;

  if found then
    if existing_event.subscription_id is distinct from p_subscription_id
       or existing_event.user_id is distinct from p_user_id
       or existing_event.meter_key is distinct from 'lesson_plan_ai'
       or existing_event.units is distinct from 1
       or existing_event.event_type is distinct from 'CONSUME'
       or existing_event.resource_id is distinct from p_lesson_plan_id then
      raise exception 'QUOTA_EVENT_IDENTITY_CONFLICT' using errcode = 'P0001';
    end if;
  else
    perform public.billing_consume_quota(
      p_subscription_id,
      p_user_id,
      'lesson_plan_ai',
      1,
      quota_key,
      p_lesson_plan_id
    );
  end if;

  return created;
end;
$function$;

revoke all on function public.reserve_lesson_rewrite_run(
  uuid,uuid,uuid,text,uuid,integer,text,text,uuid
) from public, anon, authenticated;
grant execute on function public.reserve_lesson_rewrite_run(
  uuid,uuid,uuid,text,uuid,integer,text,text,uuid
) to service_role, postgres;

comment on function public.reserve_lesson_rewrite_run(
  uuid,uuid,uuid,text,uuid,integer,text,text,uuid
) is 'Atomically reserves one lesson_plan_ai unit and creates or replays one durable lesson rewrite action.';

notify pgrst, 'reload schema';
