-- Enforce retry/lease counters and durable outbox payload/state transitions in
-- PostgreSQL so malformed or permanent work cannot be revived by a caller.

alter table public.textbook_ingestion_runs
  add constraint textbook_ingestion_run_attempt_totals
    check (attempt_count = ingest_attempt_count + chunk_attempt_count);

create or replace function private.enforce_textbook_run_execution_state()
returns trigger language plpgsql set search_path = '' as $$
declare
  permanent_errors constant text[] := array[
    'attempts_exhausted','checksum_mismatch','invalid_pdf','resource_limit_exceeded',
    'reviewed_lessons_missing','reviewed_lesson_text_missing','textbook_chunk_scope_not_found',
    'textbook_edition_not_review','textbook_run_not_active','textbook_approved_snapshot_mismatch',
    'textbook_chunk_identity_conflict','unsupported_chunking_version',
    'invalid_textbook_ingest_job','invalid_textbook_chunk_job'
  ];
  acquiring boolean := new.lease_token is not null and new.lease_token is distinct from old.lease_token;
begin
  if old.status = 'cancelled' and new is distinct from old then
    raise exception 'textbook_cancelled_run_immutable';
  end if;
  if new.attempt_count < old.attempt_count or new.ingest_attempt_count < old.ingest_attempt_count
    or new.chunk_attempt_count < old.chunk_attempt_count then
    raise exception 'textbook_run_attempt_counter_invalid';
  end if;
  if old.status = 'failed' and old.error_code = any(permanent_errors)
    and (new.status, new.stage) is distinct from (old.status, old.stage) then
    raise exception 'textbook_permanent_failure_immutable';
  end if;
  if acquiring then
    if new.status <> 'processing' or new.completed_at is not null or new.error_code is not null then
      raise exception 'textbook_run_lease_acquire_invalid';
    end if;
    if old.lease_token is not null and old.lease_expires_at >= clock_timestamp() then
      raise exception 'textbook_run_lease_not_expired';
    end if;
    if new.stage = 'download' then
      if new.ingest_attempt_count <> old.ingest_attempt_count + 1
        or new.chunk_attempt_count <> old.chunk_attempt_count then
        raise exception 'textbook_run_attempt_counter_invalid';
      end if;
    elsif new.stage = 'chunking' then
      if new.chunk_attempt_count <> old.chunk_attempt_count + 1
        or new.ingest_attempt_count <> old.ingest_attempt_count then
        raise exception 'textbook_run_attempt_counter_invalid';
      end if;
    else raise exception 'textbook_run_lease_acquire_invalid'; end if;
    if new.attempt_count <> old.attempt_count + 1 then raise exception 'textbook_run_attempt_counter_invalid'; end if;
  elsif new.lease_token is not distinct from old.lease_token then
    if new.attempt_count <> old.attempt_count or new.ingest_attempt_count <> old.ingest_attempt_count
      or new.chunk_attempt_count <> old.chunk_attempt_count then
      raise exception 'textbook_run_attempt_counter_invalid';
    end if;
    if old.heartbeat_at is not null and new.heartbeat_at < old.heartbeat_at then
      raise exception 'textbook_run_heartbeat_invalid';
    end if;
  elsif new.lease_token is null then
    if new.status = 'processing' then raise exception 'textbook_run_lease_clear_invalid'; end if;
    if new.attempt_count <> old.attempt_count or new.ingest_attempt_count <> old.ingest_attempt_count
      or new.chunk_attempt_count <> old.chunk_attempt_count then
      raise exception 'textbook_run_attempt_counter_invalid';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.enforce_textbook_run_execution_state() from public, anon, authenticated, service_role;
create trigger s_textbook_ingestion_run_execution_state before update on public.textbook_ingestion_runs
  for each row execute function private.enforce_textbook_run_execution_state();

create or replace function private.textbook_outbox_payload_valid(kind text, payload jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select case
    when jsonb_typeof(payload) <> 'object' then false
    when kind = 'ingest' then
      (select array_agg(key order by key) = array['fileId','ingestionRunId','pipelineVersion']
         from jsonb_object_keys(payload) key)
      and jsonb_typeof(payload -> 'fileId') = 'string'
      and jsonb_typeof(payload -> 'ingestionRunId') = 'string'
      and payload ->> 'fileId' ~* '^[0-9a-f-]{36}$'
      and payload ->> 'ingestionRunId' ~* '^[0-9a-f-]{36}$'
      and payload ->> 'pipelineVersion' = 'textbook-ingest-v1'
    when kind = 'chunk' then
      (select array_agg(key order by key) = array['chunkingVersion','editionId','ingestionRunId','sourceHash','structureHash','structureRevision']
         from jsonb_object_keys(payload) key)
      and payload ->> 'editionId' ~* '^[0-9a-f-]{36}$'
      and payload ->> 'ingestionRunId' ~* '^[0-9a-f-]{36}$'
      and payload ->> 'chunkingVersion' = 'textbook-chunk-v2'
      and payload ->> 'structureRevision' ~ '^[1-9][0-9]*$'
      and payload ->> 'structureHash' ~ '^[a-f0-9]{64}$'
      and payload ->> 'sourceHash' ~ '^[a-f0-9]{64}$'
    else false end
$$;

update public.textbook_job_outbox
   set status = 'failed', last_error_code = case when job_kind = 'ingest'
         then 'invalid_textbook_ingest_job' else 'invalid_textbook_chunk_job' end,
       lock_token = null, locked_until = null
 where not private.textbook_outbox_payload_valid(job_kind, payload);

alter table public.textbook_job_outbox
  add constraint textbook_outbox_payload_contract check (
    private.textbook_outbox_payload_valid(job_kind, payload)
    or (status = 'failed' and last_error_code in ('invalid_textbook_ingest_job','invalid_textbook_chunk_job'))
  ),
  add constraint textbook_outbox_dispatch_lock_state check (
    (status = 'dispatching' and lock_token is not null and locked_until is not null)
    or (status <> 'dispatching' and lock_token is null and locked_until is null)
  ),
  add constraint textbook_outbox_failed_error check (status <> 'failed' or last_error_code is not null);

create or replace function private.enforce_textbook_outbox_transition()
returns trigger language plpgsql set search_path = '' as $$
declare
  permanent_errors constant text[] := array[
    'attempts_exhausted','checksum_mismatch','invalid_pdf','resource_limit_exceeded',
    'reviewed_lessons_missing','reviewed_lesson_text_missing','textbook_chunk_scope_not_found',
    'textbook_edition_not_review','textbook_run_not_active','textbook_approved_snapshot_mismatch',
    'textbook_chunk_identity_conflict','unsupported_chunking_version',
    'invalid_textbook_ingest_job','invalid_textbook_chunk_job'
  ];
begin
  if old.status = 'cancelled' and new is distinct from old then raise exception 'textbook_cancelled_outbox_immutable'; end if;
  if old.status = 'failed' and old.last_error_code = any(permanent_errors)
    and new is distinct from old then raise exception 'textbook_permanent_outbox_failure_immutable'; end if;
  if new.dispatch_attempts < old.dispatch_attempts then raise exception 'textbook_outbox_attempt_counter_invalid'; end if;
  if new.status is distinct from old.status and not (
    (old.status = 'pending' and new.status in ('dispatching','failed','cancelled'))
    or (old.status = 'dispatching' and new.status in ('pending','dispatched','failed','cancelled'))
    or (old.status = 'dispatched' and new.status in ('dispatching','failed','cancelled'))
    or (old.status = 'failed' and old.last_error_code <> all(permanent_errors) and new.status = 'pending')
  ) then raise exception 'textbook_outbox_transition_invalid'; end if;
  return new;
end;
$$;
revoke all on function private.enforce_textbook_outbox_transition() from public, anon, authenticated, service_role;
create trigger s_textbook_job_outbox_transition before update on public.textbook_job_outbox
  for each row execute function private.enforce_textbook_outbox_transition();
