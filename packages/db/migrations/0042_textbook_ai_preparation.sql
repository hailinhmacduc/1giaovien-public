-- Deterministic, source-bound staging corpus for AI preparation.
-- This is intentionally separate from reviewed/published textbook_chunks:
-- staging output can never become lesson-plan grounding by itself.

create table public.textbook_ai_preparation_runs (
  id uuid primary key default gen_random_uuid(),
  edition_id uuid not null references public.textbook_editions(id) on delete cascade,
  file_id uuid not null references public.textbook_files(id) on delete cascade,
  ingestion_run_id uuid not null references public.textbook_ingestion_runs(id) on delete cascade,
  normalization_version text not null check (normalization_version ~ '^[a-z0-9][a-z0-9._-]{0,79}$'),
  source_fingerprint text not null check (source_fingerprint ~ '^[a-f0-9]{64}$'),
  status text not null default 'queued' check (status in ('queued','processing','completed','failed','cancelled')),
  attempt_count integer not null default 0 check (attempt_count between 0 and 5),
  metrics jsonb not null default '{}'::jsonb check (jsonb_typeof(metrics) = 'object'),
  error_code text,
  lease_token uuid,
  lease_expires_at timestamptz,
  heartbeat_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  unique (ingestion_run_id, normalization_version, source_fingerprint),
  check ((lease_token is null) = (lease_expires_at is null))
);

create table public.textbook_ai_prepared_chunks (
  id uuid primary key default gen_random_uuid(),
  preparation_run_id uuid not null references public.textbook_ai_preparation_runs(id) on delete cascade,
  chunk_index integer not null check (chunk_index >= 0),
  source_page_id uuid not null references public.textbook_pages(id),
  source_page_content_hash text not null check (source_page_content_hash ~ '^[a-f0-9]{64}$'),
  pdf_page_number integer not null check (pdf_page_number >= 1),
  source_block_index integer check (source_block_index >= 0),
  source_char_start integer not null check (source_char_start >= 0),
  source_char_end integer not null check (source_char_end > source_char_start),
  source_text text not null check (char_length(source_text) > 0),
  content text not null check (char_length(trim(content)) > 0),
  normalized_content text not null check (char_length(trim(normalized_content)) > 0),
  content_hash text not null check (content_hash ~ '^[a-f0-9]{64}$'),
  token_count integer not null check (token_count > 0),
  quality_status text not null check (quality_status in ('clean','needs_review')),
  quality_reasons text[] not null default '{}',
  retrieval_eligible boolean not null default false,
  duplicate_of_chunk_index integer,
  created_at timestamptz not null default clock_timestamp(),
  unique (preparation_run_id, chunk_index),
  check (
    (retrieval_eligible and duplicate_of_chunk_index is null)
    or (not retrieval_eligible and duplicate_of_chunk_index is not null)
  )
);

create table public.textbook_ai_preparation_jobs (
  id uuid primary key default gen_random_uuid(),
  preparation_run_id uuid not null unique references public.textbook_ai_preparation_runs(id) on delete cascade,
  job_id text not null unique check (char_length(trim(job_id)) between 1 and 200),
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  status text not null default 'pending' check (status in ('pending','dispatching','dispatched','failed','cancelled')),
  dispatch_attempts integer not null default 0 check (dispatch_attempts between 0 and 5),
  next_attempt_at timestamptz not null default clock_timestamp(),
  dispatched_at timestamptz,
  last_error_code text,
  lock_token uuid,
  locked_until timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  check ((lock_token is null) = (locked_until is null))
);

create index textbook_ai_preparation_runs_status_idx
  on public.textbook_ai_preparation_runs (status, created_at);
create index textbook_ai_preparation_runs_edition_idx
  on public.textbook_ai_preparation_runs (edition_id, ingestion_run_id, created_at desc);
create index textbook_ai_prepared_chunks_run_page_idx
  on public.textbook_ai_prepared_chunks (preparation_run_id, pdf_page_number, chunk_index);
create index textbook_ai_prepared_chunks_quality_idx
  on public.textbook_ai_prepared_chunks (preparation_run_id, quality_status, retrieval_eligible);
create index textbook_ai_preparation_jobs_due_idx
  on public.textbook_ai_preparation_jobs (next_attempt_at, created_at)
  where status in ('pending','dispatched');

alter table public.textbook_ai_preparation_runs enable row level security;
alter table public.textbook_ai_prepared_chunks enable row level security;
alter table public.textbook_ai_preparation_jobs enable row level security;
revoke all on table public.textbook_ai_preparation_runs,
  public.textbook_ai_prepared_chunks,
  public.textbook_ai_preparation_jobs
from public, anon, authenticated, service_role;

create or replace function private.textbook_ai_preparation_source_fingerprint(
  target_file_id uuid,
  target_ingestion_run_id uuid
) returns text
language sql
stable
set search_path = ''
as $$
  select pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(
      file.sha256 || '|' || coalesce(
        (
          select pg_catalog.string_agg(
            page.pdf_page_number::text || ':' || page.content_hash,
            ',' order by page.pdf_page_number
          )
          from public.textbook_pages page
          where page.file_id = target_file_id and page.ingestion_run_id = target_ingestion_run_id
        ),
        ''
      ),
      'utf8'
    ),
    'sha256'
  ), 'hex')
  from public.textbook_files file
  where file.id = target_file_id;
$$;
revoke all on function private.textbook_ai_preparation_source_fingerprint(uuid, uuid)
from public, anon, authenticated, service_role;

create or replace function private.enforce_textbook_ai_preparation_run()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  expected_edition uuid;
  expected_fingerprint text;
  source_page_count integer;
begin
  if tg_op = 'INSERT' then
    if new.status <> 'queued' or new.attempt_count <> 0 or new.lease_token is not null
      or new.started_at is not null or new.completed_at is not null then
      raise exception 'textbook_ai_preparation_run_initial_state_invalid';
    end if;
    select file.edition_id into expected_edition from public.textbook_files file where file.id = new.file_id;
    if not found or expected_edition is distinct from new.edition_id then
      raise exception 'textbook_ai_preparation_file_scope_invalid';
    end if;
    if not exists (
      select 1 from public.textbook_ingestion_runs run
       where run.id = new.ingestion_run_id and run.file_id = new.file_id
         and run.status in (
           'processing'::public.textbook_ingestion_status,
           'review'::public.textbook_ingestion_status,
           'completed'::public.textbook_ingestion_status
         )
    ) then
      raise exception 'textbook_ai_preparation_ingestion_scope_invalid';
    end if;
    select count(*)::int into source_page_count from public.textbook_pages page
      where page.file_id = new.file_id and page.ingestion_run_id = new.ingestion_run_id;
    if source_page_count = 0 then raise exception 'textbook_ai_preparation_pages_required'; end if;
    expected_fingerprint := private.textbook_ai_preparation_source_fingerprint(new.file_id, new.ingestion_run_id);
    if new.source_fingerprint is distinct from expected_fingerprint then
      raise exception 'textbook_ai_preparation_source_fingerprint_invalid';
    end if;
  else
    if (new.edition_id, new.file_id, new.ingestion_run_id, new.normalization_version, new.source_fingerprint)
      is distinct from (old.edition_id, old.file_id, old.ingestion_run_id, old.normalization_version, old.source_fingerprint) then
      raise exception 'textbook_ai_preparation_identity_immutable';
    end if;
    if old.status = 'cancelled' or old.status = 'completed' then
      if new is distinct from old then raise exception 'textbook_ai_preparation_terminal_immutable'; end if;
      return new;
    end if;
    if new.attempt_count < old.attempt_count then raise exception 'textbook_ai_preparation_attempt_counter_invalid'; end if;
    if new.status is distinct from old.status and not (
      (old.status = 'queued' and new.status in ('processing','failed','cancelled'))
      or (old.status = 'processing' and new.status in ('queued','completed','failed'))
      or (old.status = 'failed' and new.status in ('queued','cancelled'))
    ) then
      raise exception 'textbook_ai_preparation_transition_invalid';
    end if;
    if new.status = 'processing' and old.status = 'queued' then
      if new.attempt_count <> old.attempt_count + 1 or new.lease_token is null
        or new.lease_expires_at <= clock_timestamp() or new.completed_at is not null then
        raise exception 'textbook_ai_preparation_lease_acquire_invalid';
      end if;
      new.started_at := coalesce(old.started_at, clock_timestamp());
      new.error_code := null;
      new.heartbeat_at := clock_timestamp();
    elsif new.status = 'processing' then
      if new.lease_token is distinct from old.lease_token then
        if old.lease_expires_at >= clock_timestamp() or new.attempt_count <> old.attempt_count + 1
          or new.lease_expires_at <= clock_timestamp() then
          raise exception 'textbook_ai_preparation_lease_reacquire_invalid';
        end if;
      elsif new.attempt_count <> old.attempt_count or new.lease_expires_at < old.lease_expires_at then
        raise exception 'textbook_ai_preparation_lease_heartbeat_invalid';
      end if;
      new.heartbeat_at := clock_timestamp();
    elsif new.status = 'queued' and old.status in ('failed','processing') then
      if new.lease_token is not null or new.lease_expires_at is not null or new.completed_at is not null then
        raise exception 'textbook_ai_preparation_retry_reset_invalid';
      end if;
    elsif new.status in ('completed','failed','cancelled') then
      if new.lease_token is not null or new.lease_expires_at is not null then
        raise exception 'textbook_ai_preparation_lease_clear_required';
      end if;
      if new.status in ('completed','failed') then new.completed_at := clock_timestamp(); end if;
      if new.status = 'completed' and new.error_code is not null then
        raise exception 'textbook_ai_preparation_completed_error_invalid';
      end if;
      if new.status = 'completed' then
        expected_fingerprint := private.textbook_ai_preparation_source_fingerprint(new.file_id, new.ingestion_run_id);
        if new.source_fingerprint is distinct from expected_fingerprint then
          raise exception 'textbook_ai_preparation_source_changed';
        end if;
      end if;
      if new.status = 'completed' and exists (
        select 1 from public.textbook_ai_prepared_chunks chunk
         where chunk.preparation_run_id = new.id
           and (chunk.duplicate_of_chunk_index is not null and not exists (
             select 1 from public.textbook_ai_prepared_chunks canonical
              where canonical.preparation_run_id = chunk.preparation_run_id
                and canonical.chunk_index = chunk.duplicate_of_chunk_index
                and canonical.content_hash = chunk.content_hash
           ))
      ) then
        raise exception 'textbook_ai_preparation_duplicate_integrity_invalid';
      end if;
    end if;
  end if;
  new.updated_at := clock_timestamp();
  return new;
end;
$$;
revoke all on function private.enforce_textbook_ai_preparation_run()
from public, anon, authenticated, service_role;
create trigger z_textbook_ai_preparation_runs_integrity
  before insert or update on public.textbook_ai_preparation_runs
  for each row execute function private.enforce_textbook_ai_preparation_run();

create or replace function private.enforce_textbook_ai_prepared_chunk()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  run_file_id uuid;
  run_ingestion_id uuid;
  page_file_id uuid;
  page_ingestion_id uuid;
  page_number integer;
  page_hash text;
  page_raw_text text;
  source_length integer;
  canonical_hash text;
begin
  if tg_op = 'DELETE' then return old; end if;
  if tg_op = 'UPDATE' then
    raise exception 'textbook_ai_prepared_chunk_immutable';
  end if;
  select run.file_id, run.ingestion_run_id into run_file_id, run_ingestion_id
    from public.textbook_ai_preparation_runs run where run.id = new.preparation_run_id;
  if not found then raise exception 'textbook_ai_prepared_chunk_run_invalid'; end if;
  select page.file_id, page.ingestion_run_id, page.pdf_page_number, page.content_hash, page.raw_text
    into page_file_id, page_ingestion_id, page_number, page_hash, page_raw_text
    from public.textbook_pages page where page.id = new.source_page_id;
  if not found or (page_file_id, page_ingestion_id) is distinct from (run_file_id, run_ingestion_id)
    or page_number is distinct from new.pdf_page_number or page_hash is distinct from new.source_page_content_hash then
    raise exception 'textbook_ai_prepared_chunk_source_invalid';
  end if;
  source_length := pg_catalog.char_length(page_raw_text);
  if new.source_char_end > source_length
    or substring(page_raw_text, new.source_char_start + 1, new.source_char_end - new.source_char_start)
       is distinct from new.source_text then
    raise exception 'textbook_ai_prepared_chunk_offsets_invalid';
  end if;
  if new.quality_status = 'clean' and (cardinality(new.quality_reasons) <> 0 or not new.retrieval_eligible) then
    raise exception 'textbook_ai_prepared_chunk_clean_state_invalid';
  end if;
  if new.duplicate_of_chunk_index is not null then
    if new.duplicate_of_chunk_index >= new.chunk_index then
      raise exception 'textbook_ai_prepared_chunk_duplicate_order_invalid';
    end if;
    select chunk.content_hash into canonical_hash
      from public.textbook_ai_prepared_chunks chunk
     where chunk.preparation_run_id = new.preparation_run_id and chunk.chunk_index = new.duplicate_of_chunk_index;
    if canonical_hash is not null and canonical_hash is distinct from new.content_hash then
      raise exception 'textbook_ai_prepared_chunk_duplicate_hash_invalid';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.enforce_textbook_ai_prepared_chunk()
from public, anon, authenticated, service_role;
create trigger z_textbook_ai_prepared_chunks_integrity
  before insert or update or delete on public.textbook_ai_prepared_chunks
  for each row execute function private.enforce_textbook_ai_prepared_chunk();

create or replace function private.enforce_textbook_ai_preparation_job()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'pending' or new.dispatch_attempts <> 0 or new.lock_token is not null
      or new.payload - array['preparationRunId','preparationVersion']::text[] <> '{}'::jsonb
      or new.payload ->> 'preparationRunId' is distinct from new.preparation_run_id::text
      or new.payload ->> 'preparationVersion' <> 'sgk-ai-prep-v1' then
      raise exception 'textbook_ai_preparation_job_initial_state_invalid';
    end if;
  else
    if (new.preparation_run_id, new.job_id, new.payload) is distinct from (old.preparation_run_id, old.job_id, old.payload) then
      raise exception 'textbook_ai_preparation_job_identity_immutable';
    end if;
    if old.status = 'cancelled' and new is distinct from old then
      raise exception 'textbook_ai_preparation_job_cancelled_immutable';
    end if;
    if new.dispatch_attempts < old.dispatch_attempts then
      raise exception 'textbook_ai_preparation_job_attempt_counter_invalid';
    end if;
    if new.status is distinct from old.status and not (
      (old.status in ('pending','dispatched') and new.status in ('dispatching','pending','failed','cancelled'))
      or (old.status = 'dispatching' and new.status in ('pending','dispatched','failed','cancelled'))
      or (old.status = 'failed' and new.status = 'pending')
    ) then
      raise exception 'textbook_ai_preparation_job_transition_invalid';
    end if;
    if new.status = 'dispatching' and (old.status <> 'dispatching' or new.lock_token is distinct from old.lock_token) then
      if new.dispatch_attempts <> old.dispatch_attempts + 1 or new.lock_token is null
        or new.locked_until <= clock_timestamp() then
        raise exception 'textbook_ai_preparation_job_lease_invalid';
      end if;
    elsif new.status = 'dispatching' and new.dispatch_attempts <> old.dispatch_attempts then
      raise exception 'textbook_ai_preparation_job_attempt_counter_invalid';
    elsif new.status <> 'dispatching' and (new.lock_token is not null or new.locked_until is not null) then
      raise exception 'textbook_ai_preparation_job_lease_clear_required';
    end if;
  end if;
  new.updated_at := clock_timestamp();
  return new;
end;
$$;
revoke all on function private.enforce_textbook_ai_preparation_job()
from public, anon, authenticated, service_role;
create trigger z_textbook_ai_preparation_jobs_integrity
  before insert or update on public.textbook_ai_preparation_jobs
  for each row execute function private.enforce_textbook_ai_preparation_job();

notify pgrst, 'reload schema';
