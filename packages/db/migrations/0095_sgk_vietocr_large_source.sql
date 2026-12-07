-- Licensed operator imports may exceed the public 64 MiB upload ceiling.
-- The application and Storage ceilings stay unchanged; only the durable
-- metadata row accepts the explicitly fenced 256 MiB operator source.

alter table public.textbook_files
  drop constraint textbook_files_size_bytes_limit,
  add constraint textbook_files_size_bytes_limit check (size_bytes <= 268435456);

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
    or requested_source_size_bytes > 268435456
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

revoke all on function private.reserve_textbook_vietocr_initial_import(
  uuid,uuid,uuid,uuid,uuid,smallint,text,text,text,text,text,text,text,text,bigint,text,text,text,text
) from public,anon,authenticated;
grant execute on function private.reserve_textbook_vietocr_initial_import(
  uuid,uuid,uuid,uuid,uuid,smallint,text,text,text,text,text,text,text,text,bigint,text,text,text,text
) to service_role;
