-- Canonical Storage owners and database-clock durable dispatch terminalization.

alter table public.textbook_pages
  drop constraint textbook_pages_rendered_image_metadata,
  add constraint textbook_pages_rendered_image_metadata check (
    (rendered_image_path is null and rendered_image_size_bytes is null and rendered_image_sha256 is null)
    or (rendered_image_path is not null and rendered_image_size_bytes is not null
      and rendered_image_size_bytes > 0 and rendered_image_sha256 is not null
      and rendered_image_sha256 ~ '^[a-f0-9]{64}$')
  );

alter table public.textbook_assets
  add column storage_size_bytes bigint,
  add constraint textbook_assets_storage_metadata check (
    (storage_path is null and storage_size_bytes is null)
    or (storage_path is not null and storage_size_bytes is not null and storage_size_bytes > 0
      and content_hash ~ '^[a-f0-9]{64}$')
  );

do $$
begin
  if exists (
    select 1 from public.textbook_storage_objects
     where size_bytes is null or content_sha256 is null
        or size_bytes <= 0 or content_sha256 !~ '^[a-f0-9]{64}$'
  ) then
    raise exception 'textbook_storage_owner_metadata_backfill_required';
  end if;
  if exists (
    select 1 from public.textbook_assets where storage_path is not null
  ) then
    raise exception 'textbook_asset_storage_metadata_backfill_required';
  end if;
end;
$$;

alter table public.textbook_storage_objects
  alter column size_bytes set not null,
  alter column content_sha256 set not null,
  add constraint textbook_storage_objects_size_positive check (size_bytes > 0),
  add constraint textbook_storage_objects_sha256_shape check (content_sha256 ~ '^[a-f0-9]{64}$');

create or replace function private.enforce_textbook_storage_source_identity()
returns trigger language plpgsql set search_path = '' as $$
declare
  page_edition uuid;
  page_run uuid;
  expected_name text;
begin
  if tg_table_name = 'textbook_files' then
    if tg_op = 'UPDATE' and new.edition_id is distinct from old.edition_id then
      raise exception 'textbook_file_edition_immutable';
    end if;
    if new.sha256 !~ '^[a-f0-9]{64}$'
      or new.storage_path !~ ('^' || new.edition_id::text || '/' || new.id::text
        || '/[A-Za-z0-9][A-Za-z0-9._-]{0,179}\.pdf$') then
      raise exception 'textbook_file_storage_path_invalid';
    end if;
  elsif tg_table_name = 'textbook_pages' then
    if tg_op = 'UPDATE' and (new.edition_id, new.file_id, new.ingestion_run_id, new.pdf_page_number)
        is distinct from (old.edition_id, old.file_id, old.ingestion_run_id, old.pdf_page_number) then
      raise exception 'textbook_page_storage_identity_immutable';
    end if;
    if new.rendered_image_path is not null then
      expected_name := new.edition_id::text || '/' || new.ingestion_run_id::text
        || '/pages/' || new.pdf_page_number::text || '.png';
      if new.rendered_image_path is distinct from expected_name
        or new.rendered_image_size_bytes is null or new.rendered_image_size_bytes <= 0
        or new.rendered_image_sha256 is null or new.rendered_image_sha256 !~ '^[a-f0-9]{64}$' then
        raise exception 'textbook_page_storage_path_invalid';
      end if;
    end if;
    if tg_op = 'UPDATE' and old.rendered_image_path is not null
      and (new.rendered_image_path, new.rendered_image_size_bytes, new.rendered_image_sha256)
        is distinct from (old.rendered_image_path, old.rendered_image_size_bytes, old.rendered_image_sha256) then
      raise exception 'textbook_page_storage_identity_immutable';
    end if;
  else
    if tg_op = 'UPDATE' and new.page_id is distinct from old.page_id then
      raise exception 'textbook_asset_storage_identity_immutable';
    end if;
    select page.edition_id, page.ingestion_run_id into page_edition, page_run
      from public.textbook_pages page where page.id = new.page_id;
    if not found then raise exception 'textbook_asset_page_invalid'; end if;
    if new.storage_path is not null then
      expected_name := page_edition::text || '/' || page_run::text || '/assets/' || new.id::text || '.png';
      if new.storage_path is distinct from expected_name or new.storage_size_bytes is null
        or new.storage_size_bytes <= 0 or new.content_hash !~ '^[a-f0-9]{64}$' then
        raise exception 'textbook_asset_storage_path_invalid';
      end if;
    end if;
    if tg_op = 'UPDATE' and old.storage_path is not null
      and (new.storage_path, new.storage_size_bytes, new.content_hash)
        is distinct from (old.storage_path, old.storage_size_bytes, old.content_hash) then
      raise exception 'textbook_asset_storage_identity_immutable';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.enforce_textbook_storage_source_identity() from public, anon, authenticated, service_role;

create trigger q_textbook_files_storage_identity before insert or update on public.textbook_files
  for each row execute function private.enforce_textbook_storage_source_identity();
create trigger q_textbook_pages_storage_identity before insert or update on public.textbook_pages
  for each row execute function private.enforce_textbook_storage_source_identity();
create trigger q_textbook_assets_storage_identity before insert or update on public.textbook_assets
  for each row execute function private.enforce_textbook_storage_source_identity();

create or replace function private.enforce_textbook_storage_registry_identity()
returns trigger language plpgsql set search_path = '' as $$
declare
  expected_name text;
  source_size bigint;
  source_sha text;
  source_edition uuid;
  source_run uuid;
  source_mime text;
begin
  if new.size_bytes is null or new.size_bytes <= 0 or new.content_sha256 is null
    or new.content_sha256 !~ '^[a-f0-9]{64}$' then
    raise exception 'textbook_storage_owner_metadata_invalid';
  end if;
  if new.owner_kind = 'file' then
    select file.storage_path, file.size_bytes, file.sha256, file.edition_id, null::uuid, file.mime_type
      into expected_name, source_size, source_sha, source_edition, source_run, source_mime
      from public.textbook_files file where file.id = new.owner_id;
  elsif new.owner_kind = 'page' then
    select page.edition_id::text || '/' || page.ingestion_run_id::text || '/pages/'
             || page.pdf_page_number::text || '.png',
           page.rendered_image_size_bytes, page.rendered_image_sha256,
           page.edition_id, page.ingestion_run_id, 'image/png'
      into expected_name, source_size, source_sha, source_edition, source_run, source_mime
      from public.textbook_pages page where page.id = new.owner_id;
  else
    select page.edition_id::text || '/' || page.ingestion_run_id::text || '/assets/'
             || asset.id::text || '.png',
           asset.storage_size_bytes, asset.content_hash,
           page.edition_id, page.ingestion_run_id, 'image/png'
      into expected_name, source_size, source_sha, source_edition, source_run, source_mime
      from public.textbook_assets asset join public.textbook_pages page on page.id = asset.page_id
     where asset.id = new.owner_id;
  end if;
  if found then
    if new.object_name is distinct from expected_name or new.edition_id is distinct from source_edition
      or new.ingestion_run_id is distinct from source_run or new.mime_type is distinct from source_mime
      or new.size_bytes is distinct from source_size or new.content_sha256 is distinct from source_sha then
      raise exception 'textbook_storage_owner_path_invalid';
    end if;
  elsif new.state <> 'pending' or new.owner_kind <> 'page'
    or new.object_name !~ ('^' || new.edition_id::text || '/' || new.ingestion_run_id::text
      || '/pages/[1-9][0-9]*\.png$') then
    raise exception 'textbook_storage_owner_source_missing';
  end if;
  return new;
end;
$$;
revoke all on function private.enforce_textbook_storage_registry_identity() from public, anon, authenticated, service_role;
create trigger q_textbook_storage_registry_identity before insert or update on public.textbook_storage_objects
  for each row execute function private.enforce_textbook_storage_registry_identity();

drop trigger u_textbook_files_storage_owner on public.textbook_files;
drop trigger u_textbook_pages_storage_owner on public.textbook_pages;
drop trigger u_textbook_assets_storage_owner on public.textbook_assets;
create trigger u_textbook_files_storage_owner after insert or update of storage_path, edition_id, mime_type,
  size_bytes, sha256, upload_state, extraction_status, reservation_expires_at, abandoned_at
  on public.textbook_files for each row execute function private.sync_textbook_storage_owner();
create trigger u_textbook_pages_storage_owner after insert or update of rendered_image_path,
  rendered_image_size_bytes, rendered_image_sha256 on public.textbook_pages
  for each row when (new.rendered_image_path is not null) execute function private.sync_textbook_storage_owner();
create trigger u_textbook_assets_storage_owner after insert or update of page_id, storage_path,
  storage_size_bytes, content_hash on public.textbook_assets
  for each row when (new.storage_path is not null) execute function private.sync_textbook_storage_owner();

-- The asset registry synchronizer now carries the required byte size.
create or replace function private.sync_textbook_storage_owner()
returns trigger language plpgsql set search_path = '' as $$
declare
  storage_name text;
  owner_type text := case tg_table_name when 'textbook_files' then 'file' when 'textbook_pages' then 'page' else 'asset' end;
  owner_uuid uuid;
  edition_uuid uuid;
  run_id uuid;
  mime text := case when tg_table_name = 'textbook_files' then 'application/pdf' else 'image/png' end;
  object_size bigint;
  sha text;
  desired_state text;
  pending_until timestamptz;
  abandoned_time timestamptz;
begin
  if tg_op = 'DELETE' then
    storage_name := case when tg_table_name = 'textbook_pages' then to_jsonb(old) ->> 'rendered_image_path' else to_jsonb(old) ->> 'storage_path' end;
    if storage_name is not null then
      delete from public.textbook_storage_objects registry
       where registry.object_name = storage_name and registry.owner_kind = owner_type and registry.owner_id = old.id;
    end if;
    return old;
  end if;
  storage_name := case when tg_table_name = 'textbook_pages' then to_jsonb(new) ->> 'rendered_image_path' else to_jsonb(new) ->> 'storage_path' end;
  owner_uuid := new.id;
  if storage_name is null then return new; end if;
  if tg_table_name = 'textbook_files' then
    edition_uuid := new.edition_id; object_size := new.size_bytes; sha := new.sha256;
    desired_state := case when new.upload_state = 'abandoned' then 'abandoned'
      when new.upload_state = 'uploaded' or new.extraction_status <> 'pending' then 'bound' else 'pending' end;
    pending_until := new.reservation_expires_at; abandoned_time := new.abandoned_at;
  elsif tg_table_name = 'textbook_pages' then
    edition_uuid := new.edition_id; run_id := new.ingestion_run_id;
    object_size := new.rendered_image_size_bytes; sha := new.rendered_image_sha256; desired_state := 'bound';
  else
    select page.edition_id, page.ingestion_run_id into edition_uuid, run_id
      from public.textbook_pages page where page.id = new.page_id;
    object_size := new.storage_size_bytes; sha := new.content_hash; desired_state := 'bound';
  end if;
  insert into public.textbook_storage_objects
    (object_name, owner_kind, owner_id, edition_id, ingestion_run_id, mime_type,
     size_bytes, content_sha256, state, pending_expires_at, bound_at, abandoned_at)
  values (storage_name, owner_type, owner_uuid, edition_uuid, run_id, mime, object_size, sha, desired_state,
    case when desired_state = 'pending' then coalesce(pending_until, clock_timestamp() + interval '24 hours') end,
    case when desired_state = 'bound' then clock_timestamp() end,
    case when desired_state = 'abandoned' then coalesce(abandoned_time, clock_timestamp()) end)
  on conflict (object_name) do update set state = excluded.state, size_bytes = excluded.size_bytes,
    content_sha256 = excluded.content_sha256, pending_expires_at = excluded.pending_expires_at,
    bound_at = excluded.bound_at, abandoned_at = excluded.abandoned_at, updated_at = clock_timestamp()
  where public.textbook_storage_objects.owner_kind = excluded.owner_kind
    and public.textbook_storage_objects.owner_id = excluded.owner_id
    and public.textbook_storage_objects.edition_id = excluded.edition_id
    and public.textbook_storage_objects.ingestion_run_id is not distinct from excluded.ingestion_run_id
    and public.textbook_storage_objects.mime_type = excluded.mime_type;
  if not found then raise exception 'textbook_storage_owner_conflict'; end if;
  return new;
end;
$$;
revoke all on function private.sync_textbook_storage_owner() from public, anon, authenticated, service_role;

do $$
begin
  if exists (select 1 from public.textbook_job_outbox where dispatch_attempts > 5) then
    raise exception 'textbook_outbox_dispatch_budget_backfill_required';
  end if;
end;
$$;

update public.textbook_ingestion_runs run
   set status = 'failed',
       stage = case when job.job_kind = 'chunk' then 'chunk_failed' else 'failed' end,
       error_code = job.last_error_code, completed_at = clock_timestamp(),
       lease_token = null, lease_expires_at = null, heartbeat_at = null
  from public.textbook_job_outbox job
 where job.ingestion_run_id = run.id and job.status = 'failed'
   and job.last_error_code in ('invalid_textbook_ingest_job','invalid_textbook_chunk_job')
   and ((job.job_kind = 'ingest' and run.status = 'queued')
     or (job.job_kind = 'chunk' and run.status = 'review'));

update public.textbook_chunk_builds build
   set status = 'failed', error_code = job.last_error_code,
       lease_token = null, lease_expires_at = null, heartbeat_at = null
  from public.textbook_job_outbox job
 where job.ingestion_run_id = build.ingestion_run_id and job.work_key = build.chunking_version
   and job.job_kind = 'chunk' and job.status = 'failed'
   and job.last_error_code = 'invalid_textbook_chunk_job' and build.status <> 'cancelled';

alter table public.textbook_job_outbox
  add constraint textbook_outbox_dispatch_attempt_budget check (dispatch_attempts between 0 and 5);

create or replace function private.enforce_textbook_run_execution_state()
returns trigger language plpgsql set search_path = '' as $$
declare
  permanent_errors constant text[] := array[
    'attempts_exhausted','dispatch_attempts_exhausted','checksum_mismatch','invalid_pdf','resource_limit_exceeded',
    'reviewed_lessons_missing','reviewed_lesson_text_missing','textbook_chunk_scope_not_found',
    'textbook_edition_not_review','textbook_run_not_active','textbook_approved_snapshot_mismatch',
    'textbook_chunk_identity_conflict','unsupported_chunking_version',
    'invalid_textbook_ingest_job','invalid_textbook_chunk_job'];
  acquiring boolean := new.lease_token is not null and new.lease_token is distinct from old.lease_token;
begin
  if old.status = 'cancelled' and new is distinct from old then raise exception 'textbook_cancelled_run_immutable'; end if;
  if old.status = 'failed' and old.error_code = any(permanent_errors) and (
    (new.status, new.stage, new.error_code, new.metrics, new.attempt_count, new.ingest_attempt_count,
     new.chunk_attempt_count, new.lease_token, new.lease_expires_at, new.heartbeat_at,
     new.started_at, new.completed_at)
    is distinct from
    (old.status, old.stage, old.error_code, old.metrics, old.attempt_count, old.ingest_attempt_count,
     old.chunk_attempt_count, old.lease_token, old.lease_expires_at, old.heartbeat_at,
     old.started_at, old.completed_at)
  ) then raise exception 'textbook_permanent_run_failure_immutable'; end if;
  if new.attempt_count < old.attempt_count or new.ingest_attempt_count < old.ingest_attempt_count
    or new.chunk_attempt_count < old.chunk_attempt_count then raise exception 'textbook_run_attempt_counter_invalid'; end if;
  if acquiring then
    if new.status <> 'processing' or new.completed_at is not null or new.error_code is not null then raise exception 'textbook_run_lease_acquire_invalid'; end if;
    if old.lease_token is not null and old.lease_expires_at >= clock_timestamp() then raise exception 'textbook_run_lease_not_expired'; end if;
    if new.stage = 'download' then
      if new.ingest_attempt_count <> old.ingest_attempt_count + 1 or new.chunk_attempt_count <> old.chunk_attempt_count then raise exception 'textbook_run_attempt_counter_invalid'; end if;
    elsif new.stage = 'chunking' then
      if new.chunk_attempt_count <> old.chunk_attempt_count + 1 or new.ingest_attempt_count <> old.ingest_attempt_count then raise exception 'textbook_run_attempt_counter_invalid'; end if;
    else raise exception 'textbook_run_lease_acquire_invalid'; end if;
    if new.attempt_count <> old.attempt_count + 1 then raise exception 'textbook_run_attempt_counter_invalid'; end if;
  elsif new.lease_token is not distinct from old.lease_token then
    if new.attempt_count <> old.attempt_count or new.ingest_attempt_count <> old.ingest_attempt_count
      or new.chunk_attempt_count <> old.chunk_attempt_count then raise exception 'textbook_run_attempt_counter_invalid'; end if;
    if old.heartbeat_at is not null and new.heartbeat_at < old.heartbeat_at then raise exception 'textbook_run_heartbeat_invalid'; end if;
  elsif new.lease_token is null then
    if new.status = 'processing' then raise exception 'textbook_run_lease_clear_invalid'; end if;
    if new.attempt_count <> old.attempt_count or new.ingest_attempt_count <> old.ingest_attempt_count
      or new.chunk_attempt_count <> old.chunk_attempt_count then raise exception 'textbook_run_attempt_counter_invalid'; end if;
  end if;
  return new;
end;
$$;

create or replace function private.enforce_textbook_outbox_transition()
returns trigger language plpgsql set search_path = '' as $$
declare
  permanent_errors constant text[] := array[
    'attempts_exhausted','dispatch_attempts_exhausted','checksum_mismatch','invalid_pdf','resource_limit_exceeded',
    'reviewed_lessons_missing','reviewed_lesson_text_missing','textbook_chunk_scope_not_found',
    'textbook_edition_not_review','textbook_run_not_active','textbook_approved_snapshot_mismatch',
    'textbook_chunk_identity_conflict','unsupported_chunking_version',
    'invalid_textbook_ingest_job','invalid_textbook_chunk_job'];
begin
  if old.status = 'cancelled' and new is distinct from old then raise exception 'textbook_cancelled_outbox_immutable'; end if;
  if old.status = 'failed' and old.last_error_code = any(permanent_errors)
    and new is distinct from old then raise exception 'textbook_permanent_outbox_failure_immutable'; end if;
  if new.status = 'dispatching'
    and old.status in ('pending','dispatching','dispatched')
    and (old.status <> 'dispatching' or new.lock_token is distinct from old.lock_token) then
    if new.dispatch_attempts <> old.dispatch_attempts + 1 then raise exception 'textbook_outbox_attempt_counter_invalid'; end if;
  elsif new.dispatch_attempts <> old.dispatch_attempts then
    raise exception 'textbook_outbox_attempt_counter_invalid';
  end if;
  if new.status is distinct from old.status and not (
    (old.status = 'pending' and new.status in ('dispatching','failed','cancelled'))
    or (old.status = 'dispatching' and new.status in ('pending','dispatched','failed','cancelled'))
    or (old.status = 'dispatched' and new.status in ('dispatching','failed','cancelled'))
    or (old.status = 'failed' and old.last_error_code <> all(permanent_errors) and new.status = 'pending')
  ) then raise exception 'textbook_outbox_transition_invalid'; end if;
  return new;
end;
$$;
