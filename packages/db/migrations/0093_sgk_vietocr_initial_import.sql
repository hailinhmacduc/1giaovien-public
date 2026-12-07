-- First-time licensed SGK sources have no live generation to protect with the
-- blue/green baseline table. Reserve their immutable catalog identity here,
-- run the pinned VietOCR worker locally, and expose them only after every
-- catalog lesson has a valid certification package.

create table private.textbook_vietocr_initial_imports (
  id uuid primary key,
  edition_id uuid not null unique references public.textbook_editions(id),
  file_id uuid not null unique references public.textbook_files(id),
  ingestion_run_id uuid unique references public.textbook_ingestion_runs(id),
  preparation_run_id uuid unique references public.textbook_ai_preparation_runs(id),
  source_sha256 text not null unique check (source_sha256 ~ '^[a-f0-9]{64}$'),
  source_size_bytes bigint not null check (source_size_bytes > 0),
  ocr_engine_version text not null check (char_length(ocr_engine_version) between 1 and 160),
  ocr_model_sha256 text not null check (ocr_model_sha256 ~ '^[a-f0-9]{64}$'),
  ocr_config_hash text not null check (ocr_config_hash ~ '^[a-f0-9]{64}$'),
  state text not null check (state in (
    'reserved','ingesting','ingested','cataloged','prepared','certifying','active','failed'
  )),
  lesson_count integer check (lesson_count is null or lesson_count > 0),
  certified_lesson_count integer check (certified_lesson_count is null or certified_lesson_count > 0),
  failure_code text check (failure_code is null or failure_code ~ '^[a-z0-9_]{3,80}$'),
  created_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp(),
  activated_at timestamptz,
  check ((state = 'failed') = (failure_code is not null)),
  check ((state = 'active') = (activated_at is not null)),
  check (state <> 'active' or lesson_count = certified_lesson_count)
);

revoke all on private.textbook_vietocr_initial_imports
from public, anon, authenticated, service_role;

create or replace function private.reserve_textbook_vietocr_initial_import(
  requested_import_id uuid,
  requested_edition_id uuid,
  requested_file_id uuid,
  requested_actor_user_id uuid,
  requested_subject_id uuid,
  requested_grade_id smallint,
  requested_series_slug text,
  requested_series_name text,
  requested_publisher_name text,
  requested_title text,
  requested_normalized_title text,
  requested_edition_label text,
  requested_original_filename text,
  requested_storage_path text,
  requested_source_size_bytes bigint,
  requested_source_sha256 text,
  requested_engine_version text,
  requested_model_sha256 text,
  requested_config_hash text
)
returns table(import_id uuid, edition_id uuid, file_id uuid, storage_path text, state text)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  series_row public.textbook_series%rowtype;
  textbook_row public.textbooks%rowtype;
  existing private.textbook_vietocr_initial_imports%rowtype;
begin
  if requested_import_id is null or requested_edition_id is null or requested_file_id is null
    or requested_actor_user_id is null or requested_subject_id is null
    or requested_grade_id <> 9
    or requested_series_slug !~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'
    or char_length(trim(requested_series_name)) not between 1 and 160
    or char_length(trim(requested_publisher_name)) not between 1 and 240
    or char_length(trim(requested_title)) not between 1 and 240
    or char_length(trim(requested_normalized_title)) < 1
    or char_length(trim(requested_edition_label)) not between 1 and 160
    or char_length(trim(requested_original_filename)) not between 1 and 255
    or requested_storage_path <> requested_edition_id::text || '/' || requested_file_id::text || '/source.pdf'
    or requested_source_size_bytes < 1
    or requested_source_sha256 !~ '^[a-f0-9]{64}$'
    or requested_model_sha256 !~ '^[a-f0-9]{64}$'
    or requested_config_hash !~ '^[a-f0-9]{64}$'
    or char_length(requested_engine_version) not between 1 and 160 then
    raise exception 'textbook_vietocr_initial_identity_invalid';
  end if;

  if not exists (
    select 1 from public.platform_user_roles role
     where role.user_id = requested_actor_user_id and role.role = 'content_admin'
  ) then
    raise exception 'textbook_vietocr_initial_actor_invalid';
  end if;
  if not exists (
    select 1 from public.subjects subject
     where subject.id = requested_subject_id and subject.slug = 'khoa-hoc-tu-nhien'
  ) or not exists (
    select 1 from public.grades grade
     where grade.id = requested_grade_id and grade.education_level_code = 'lower_secondary'
  ) then
    raise exception 'textbook_vietocr_initial_scope_invalid';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('vietocr-initial|' || requested_source_sha256, 93)
  );
  select candidate.* into existing
    from private.textbook_vietocr_initial_imports candidate
   where candidate.source_sha256 = requested_source_sha256
   for update;
  if found then
    if existing.id <> requested_import_id or existing.edition_id <> requested_edition_id
      or existing.file_id <> requested_file_id then
      raise exception 'textbook_vietocr_initial_replay_conflict';
    end if;
    return query
      select existing.id, existing.edition_id, existing.file_id,
             file.storage_path, existing.state
        from public.textbook_files file where file.id = existing.file_id;
    return;
  end if;

  if exists (
    select 1 from public.textbook_files file
     where file.sha256 = requested_source_sha256 and file.upload_state <> 'abandoned'
  ) then
    raise exception 'textbook_vietocr_initial_source_exists';
  end if;

  insert into public.textbook_series(slug,name_vi,publisher_name)
  values(requested_series_slug,requested_series_name,requested_publisher_name)
  on conflict(slug) do nothing;
  select series.* into series_row from public.textbook_series series
   where series.slug=requested_series_slug for update;
  if not found or series_row.status <> 'active'
    or series_row.name_vi <> requested_series_name
    or series_row.publisher_name is distinct from requested_publisher_name then
    raise exception 'textbook_vietocr_initial_series_conflict';
  end if;

  insert into public.textbooks(
    series_id,education_level_code,grade_id,subject_id,title,normalized_title,volume
  ) values(
    series_row.id,'lower_secondary',requested_grade_id,requested_subject_id,
    requested_title,requested_normalized_title,null
  ) on conflict(series_id,grade_id,subject_id,volume,normalized_title) do nothing;
  select textbook.* into textbook_row from public.textbooks textbook
   where textbook.series_id=series_row.id and textbook.grade_id=requested_grade_id
     and textbook.subject_id=requested_subject_id and textbook.volume is null
     and textbook.normalized_title=requested_normalized_title
   for update;
  if not found or textbook_row.title <> requested_title
    or textbook_row.language_code <> 'vi'
    or textbook_row.education_level_code <> 'lower_secondary' then
    raise exception 'textbook_vietocr_initial_textbook_conflict';
  end if;

  insert into public.textbook_editions(
    id,textbook_id,edition_label,publisher_name,rights_status,created_by_user_id
  ) values(
    requested_edition_id,textbook_row.id,requested_edition_label,
    requested_publisher_name,'licensed',requested_actor_user_id
  );
  insert into public.textbook_files(
    id,edition_id,storage_path,original_filename,mime_type,size_bytes,sha256,
    extraction_version,reservation_key,reservation_fingerprint,
    reservation_actor_user_id,reservation_expires_at
  ) values(
    requested_file_id,requested_edition_id,requested_storage_path,requested_original_filename,
    'application/pdf',requested_source_size_bytes,requested_source_sha256,'textbook-ingest-v1',
    'vietocr-initial:' || requested_import_id::text,
    pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
      requested_source_sha256 || '|' || requested_title || '|' || requested_edition_label,'utf8'
    ),'sha256'),'hex'),requested_actor_user_id,statement_timestamp()+interval '7 days'
  );
  insert into private.textbook_vietocr_initial_imports(
    id,edition_id,file_id,source_sha256,source_size_bytes,
    ocr_engine_version,ocr_model_sha256,ocr_config_hash,state
  ) values(
    requested_import_id,requested_edition_id,requested_file_id,requested_source_sha256,
    requested_source_size_bytes,requested_engine_version,requested_model_sha256,
    requested_config_hash,'reserved'
  );
  return query select requested_import_id,requested_edition_id,requested_file_id,
    requested_storage_path,'reserved'::text;
end
$function$;

create or replace function private.queue_textbook_vietocr_initial_import(
  requested_import_id uuid,
  expected_source_sha256 text,
  requested_ingestion_run_id uuid
)
returns table(edition_id uuid,file_id uuid,ingestion_run_id uuid)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  candidate private.textbook_vietocr_initial_imports%rowtype;
begin
  select row.* into candidate from private.textbook_vietocr_initial_imports row
   where row.id=requested_import_id for update;
  if not found or candidate.source_sha256 <> expected_source_sha256
    or candidate.state <> 'reserved' or candidate.ingestion_run_id is not null then
    raise exception 'textbook_vietocr_initial_queue_fence_failed';
  end if;
  insert into public.textbook_ingestion_runs(id,file_id,pipeline_version,status,stage,job_id)
  values(requested_ingestion_run_id,candidate.file_id,'textbook-ingest-v1','queued','queued',
    'vietocr-initial:' || requested_import_id::text);
  update public.textbook_files
     set upload_state='uploaded',uploaded_at=statement_timestamp(),extraction_status='extracting',
         current_ingestion_run_id=requested_ingestion_run_id,error_code=null
   where id=candidate.file_id and sha256=expected_source_sha256 and upload_state='reserved';
  if not found then raise exception 'textbook_vietocr_initial_file_fence_failed'; end if;
  update public.textbook_editions
     set content_status='processing',active_ingestion_run_id=requested_ingestion_run_id
   where id=candidate.edition_id and active_ingestion_run_id is null;
  if not found then raise exception 'textbook_vietocr_initial_edition_fence_failed'; end if;
  update private.textbook_vietocr_initial_imports
     set ingestion_run_id=requested_ingestion_run_id,state='ingesting',updated_at=statement_timestamp()
   where id=requested_import_id;
  return query select candidate.edition_id,candidate.file_id,requested_ingestion_run_id;
end
$function$;

create or replace function private.mark_textbook_vietocr_initial_ingested(requested_import_id uuid)
returns table(edition_id uuid,file_id uuid,ingestion_run_id uuid,page_count integer,machine_lesson_count integer)
language plpgsql
security definer
set search_path = ''
as $function$
declare candidate private.textbook_vietocr_initial_imports%rowtype;
begin
  select row.* into candidate from private.textbook_vietocr_initial_imports row
   where row.id=requested_import_id for update;
  if not found or candidate.state <> 'ingesting' then
    raise exception 'textbook_vietocr_initial_ingest_state_invalid';
  end if;
  if not exists (
    select 1 from public.textbook_ingestion_runs run
     join public.textbook_files file on file.id=run.file_id
     join public.textbook_editions edition on edition.id=file.edition_id
    where run.id=candidate.ingestion_run_id and file.id=candidate.file_id
      and edition.id=candidate.edition_id and run.status='review'
      and run.stage='structure_review' and file.current_ingestion_run_id=run.id
      and edition.active_ingestion_run_id=run.id and file.sha256=candidate.source_sha256
  ) then raise exception 'textbook_vietocr_initial_ingest_fence_failed'; end if;
  update private.textbook_vietocr_initial_imports
     set state='ingested',updated_at=statement_timestamp() where id=requested_import_id;
  return query
    select candidate.edition_id,candidate.file_id,candidate.ingestion_run_id,
           file.page_count,
           (select count(*)::int from public.textbook_units unit
             where unit.edition_id=candidate.edition_id
               and unit.ingestion_run_id=candidate.ingestion_run_id
               and unit.unit_type='lesson')
      from public.textbook_files file where file.id=candidate.file_id;
end
$function$;

create or replace function private.activate_textbook_vietocr_initial_import(requested_import_id uuid)
returns table(lesson_count integer,certified_lesson_count integer)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  candidate private.textbook_vietocr_initial_imports%rowtype;
  lessons integer;
  certified integer;
begin
  select row.* into candidate from private.textbook_vietocr_initial_imports row
   where row.id=requested_import_id for update;
  if not found or candidate.state <> 'certifying' or candidate.preparation_run_id is null then
    raise exception 'textbook_vietocr_initial_activation_state_invalid';
  end if;
  select count(*)::int into lessons from public.textbook_lessons lesson
   where lesson.edition_id=candidate.edition_id and lesson.page_start is not null
     and lesson.page_end is not null and lesson.page_start>=1 and lesson.page_end>=lesson.page_start;
  select count(distinct header.lesson_id)::int into certified
    from public.textbook_system_lesson_certifications header
   where header.edition_id=candidate.edition_id and header.file_id=candidate.file_id
     and header.ingestion_run_id=candidate.ingestion_run_id
     and header.preparation_run_id=candidate.preparation_run_id
     and header.status='certified' and public.verify_textbook_system_grounding_package(header.id);
  if lessons < 1 then raise exception 'textbook_vietocr_initial_catalog_empty'; end if;
  if certified <> lessons then raise exception 'textbook_vietocr_initial_certification_incomplete'; end if;
  update private.textbook_vietocr_initial_imports
     set state='active',lesson_count=lessons,certified_lesson_count=certified,
         activated_at=statement_timestamp(),updated_at=statement_timestamp()
   where id=requested_import_id;
  return query select lessons,certified;
end
$function$;

revoke all on function private.reserve_textbook_vietocr_initial_import(
  uuid,uuid,uuid,uuid,uuid,smallint,text,text,text,text,text,text,text,text,bigint,text,text,text,text
) from public,anon,authenticated;
revoke all on function private.queue_textbook_vietocr_initial_import(uuid,text,uuid)
from public,anon,authenticated;
revoke all on function private.mark_textbook_vietocr_initial_ingested(uuid)
from public,anon,authenticated;
revoke all on function private.activate_textbook_vietocr_initial_import(uuid)
from public,anon,authenticated;
grant execute on function private.reserve_textbook_vietocr_initial_import(
  uuid,uuid,uuid,uuid,uuid,smallint,text,text,text,text,text,text,text,text,bigint,text,text,text,text
) to service_role;
grant execute on function private.queue_textbook_vietocr_initial_import(uuid,text,uuid) to service_role;
grant execute on function private.mark_textbook_vietocr_initial_ingested(uuid) to service_role;
grant execute on function private.activate_textbook_vietocr_initial_import(uuid) to service_role;

notify pgrst, 'reload schema';
