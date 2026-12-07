-- Restore the ordinary 64 MiB file invariant and isolate large-source writes
-- behind a non-login operator role with a session-bound content-admin actor.

do $block$
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname='sgk_vietocr_operator') then
    create role sgk_vietocr_operator nologin nosuperuser nocreatedb nocreaterole noinherit;
  end if;
  if exists (
    select 1 from pg_catalog.pg_roles
     where rolname='sgk_vietocr_operator'
       and (rolsuper or rolcanlogin or rolcreatedb or rolcreaterole or rolinherit)
  ) then raise exception 'sgk_vietocr_operator_role_invalid'; end if;
  if not exists (
    select 1 from pg_catalog.pg_roles where rolname='postgres' and rolcanlogin and not rolsuper
  ) then raise exception 'sgk_vietocr_operator_login_role_invalid'; end if;
  grant sgk_vietocr_operator to postgres;
end
$block$;

create table private.textbook_vietocr_operator_bindings (
  login_role name primary key,
  actor_user_id uuid not null unique references auth.users(id),
  created_at timestamptz not null default statement_timestamp()
);
revoke all on table private.textbook_vietocr_operator_bindings
from public, anon, authenticated, service_role, postgres, sgk_vietocr_operator;
grant usage on schema private to sgk_vietocr_operator;

with existing_actor as (
  select min(file.reservation_actor_user_id::text)::uuid as actor_user_id
    from private.textbook_vietocr_initial_imports candidate
    join public.textbook_files file on file.id=candidate.file_id
  having count(distinct file.reservation_actor_user_id)=1
), sole_admin as (
  select min(role.user_id::text)::uuid as actor_user_id
    from public.platform_user_roles role where role.role='content_admin'
  having count(*)=1
), selected as (
  select coalesce((select actor_user_id from existing_actor),
                  (select actor_user_id from sole_admin)) as actor_user_id
)
insert into private.textbook_vietocr_operator_bindings(login_role,actor_user_id)
select 'postgres'::name,selected.actor_user_id from selected where selected.actor_user_id is not null
on conflict(login_role) do nothing;

create or replace function private.current_textbook_vietocr_operator_actor()
returns uuid
language plpgsql
security definer
set search_path=''
as $function$
declare actor uuid;
begin
  if pg_catalog.current_setting('role',true) <> 'sgk_vietocr_operator'
    or not pg_catalog.pg_has_role(session_user,'sgk_vietocr_operator','MEMBER') then
    raise exception 'textbook_vietocr_operator_session_invalid';
  end if;
  select binding.actor_user_id into actor
    from private.textbook_vietocr_operator_bindings binding
   where binding.login_role=session_user;
  if actor is null or not exists (
    select 1 from public.platform_user_roles role
     where role.user_id=actor and role.role='content_admin'
  ) then raise exception 'textbook_vietocr_operator_actor_invalid'; end if;
  return actor;
end
$function$;

create table private.textbook_large_source_authorizations (
  file_id uuid primary key,
  import_id uuid not null unique,
  edition_id uuid not null,
  source_size_bytes bigint not null check (
    source_size_bytes > 67108864 and source_size_bytes <= 268435456
  ),
  source_sha256 text not null check (source_sha256 ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default statement_timestamp()
);
revoke all on table private.textbook_large_source_authorizations
from public, anon, authenticated, service_role, postgres, sgk_vietocr_operator;

insert into private.textbook_large_source_authorizations(
  file_id,import_id,edition_id,source_size_bytes,source_sha256
)
select candidate.file_id,candidate.id,candidate.edition_id,
       candidate.source_size_bytes,candidate.source_sha256
  from private.textbook_vietocr_initial_imports candidate
  join public.textbook_files file on file.id=candidate.file_id
 where candidate.source_size_bytes > 67108864
   and file.edition_id=candidate.edition_id
   and file.size_bytes=candidate.source_size_bytes
   and file.sha256=candidate.source_sha256
on conflict(file_id) do nothing;

create or replace function private.enforce_textbook_file_operator_size_limit()
returns trigger
language plpgsql
security definer
set search_path=''
as $function$
begin
  if new.size_bytes <= 67108864 then return new; end if;
  if new.size_bytes > 268435456 or not exists (
    select 1 from private.textbook_large_source_authorizations large_source
     where large_source.file_id=new.id
       and large_source.edition_id=new.edition_id
       and large_source.source_size_bytes=new.size_bytes
       and large_source.source_sha256=new.sha256
  ) then
    raise check_violation using
      message='textbook_files_size_bytes_limit',
      constraint = 'textbook_files_size_bytes_limit';
  end if;
  return new;
end
$function$;

drop trigger if exists a_textbook_files_operator_size_limit on public.textbook_files;
create trigger a_textbook_files_operator_size_limit
before insert or update of size_bytes,sha256,edition_id on public.textbook_files
for each row execute function private.enforce_textbook_file_operator_size_limit();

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
set search_path=''
as $function$
declare
  series_row public.textbook_series%rowtype;
  textbook_row public.textbooks%rowtype;
  existing private.textbook_vietocr_initial_imports%rowtype;
begin
  if requested_import_id is null or requested_edition_id is null or requested_file_id is null
    or requested_actor_user_id is null or requested_subject_id is null
    or requested_actor_user_id <> private.current_textbook_vietocr_operator_actor()
    or requested_grade_id <> 9
    or requested_series_slug !~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'
    or char_length(trim(requested_series_name)) not between 1 and 160
    or char_length(trim(requested_publisher_name)) not between 1 and 240
    or char_length(trim(requested_title)) not between 1 and 240
    or char_length(trim(requested_normalized_title)) < 1
    or char_length(trim(requested_edition_label)) not between 1 and 160
    or char_length(trim(requested_original_filename)) not between 1 and 255
    or requested_storage_path <> requested_edition_id::text || '/' || requested_file_id::text || '/source.pdf'
    or requested_source_size_bytes < 1 or requested_source_size_bytes > 268435456
    or requested_source_sha256 !~ '^[a-f0-9]{64}$'
    or requested_model_sha256 !~ '^[a-f0-9]{64}$'
    or requested_config_hash !~ '^[a-f0-9]{64}$'
    or char_length(requested_engine_version) not between 1 and 160 then
    raise exception 'textbook_vietocr_initial_identity_invalid';
  end if;
  if not exists (
    select 1 from public.subjects subject
     where subject.id=requested_subject_id and subject.slug='khoa-hoc-tu-nhien'
  ) or not exists (
    select 1 from public.grades grade
     where grade.id=requested_grade_id and grade.education_level_code='lower_secondary'
  ) then raise exception 'textbook_vietocr_initial_scope_invalid'; end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('vietocr-initial|' || requested_source_sha256,93)
  );
  select candidate.* into existing
    from private.textbook_vietocr_initial_imports candidate
   where candidate.source_sha256=requested_source_sha256 for update;
  if found then
    if existing.id <> requested_import_id or existing.edition_id <> requested_edition_id
      or existing.file_id <> requested_file_id
      or existing.source_size_bytes <> requested_source_size_bytes
      or existing.ocr_engine_version <> requested_engine_version
      or existing.ocr_model_sha256 <> requested_model_sha256
      or existing.ocr_config_hash <> requested_config_hash
      or not exists (
        select 1 from public.textbook_files file
        join public.textbook_editions edition on edition.id=existing.edition_id
        join public.textbooks textbook on textbook.id=edition.textbook_id
        join public.textbook_series series on series.id=textbook.series_id
        where file.id=existing.file_id and file.edition_id=existing.edition_id
          and file.storage_path=requested_storage_path
          and file.original_filename=requested_original_filename
          and file.size_bytes=requested_source_size_bytes and file.sha256=requested_source_sha256
          and file.reservation_actor_user_id=requested_actor_user_id
          and edition.edition_label=requested_edition_label
          and edition.publisher_name=requested_publisher_name
          and textbook.subject_id=requested_subject_id and textbook.grade_id=requested_grade_id
          and textbook.title=requested_title and textbook.normalized_title=requested_normalized_title
          and series.slug=requested_series_slug and series.name_vi=requested_series_name
          and series.publisher_name is not distinct from requested_publisher_name
      ) then raise exception 'textbook_vietocr_initial_replay_conflict'; end if;
    return query select existing.id,existing.edition_id,existing.file_id,
      file.storage_path,existing.state from public.textbook_files file where file.id=existing.file_id;
    return;
  end if;

  if exists (
    select 1 from public.textbook_files file
     where file.sha256=requested_source_sha256 and file.upload_state<>'abandoned'
  ) then raise exception 'textbook_vietocr_initial_source_exists'; end if;

  insert into public.textbook_series(slug,name_vi,publisher_name)
  values(requested_series_slug,requested_series_name,requested_publisher_name)
  on conflict(slug) do nothing;
  select series.* into series_row from public.textbook_series series
   where series.slug=requested_series_slug for update;
  if not found or series_row.status<>'active'
    or series_row.name_vi<>requested_series_name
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
     and textbook.normalized_title=requested_normalized_title for update;
  if not found or textbook_row.title<>requested_title or textbook_row.language_code<>'vi'
    or textbook_row.education_level_code<>'lower_secondary' then
    raise exception 'textbook_vietocr_initial_textbook_conflict';
  end if;

  insert into public.textbook_editions(
    id,textbook_id,edition_label,publisher_name,rights_status,created_by_user_id
  ) values(
    requested_edition_id,textbook_row.id,requested_edition_label,
    requested_publisher_name,'licensed',requested_actor_user_id
  );
  insert into private.textbook_large_source_authorizations(
    file_id,import_id,edition_id,source_size_bytes,source_sha256
  ) select requested_file_id,requested_import_id,requested_edition_id,
           requested_source_size_bytes,requested_source_sha256
     where requested_source_size_bytes > 67108864;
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

revoke all on function private.current_textbook_vietocr_operator_actor()
from public,anon,authenticated,service_role,postgres;
grant execute on function private.current_textbook_vietocr_operator_actor()
to sgk_vietocr_operator;

revoke all on function private.reserve_textbook_vietocr_initial_import(
  uuid,uuid,uuid,uuid,uuid,smallint,text,text,text,text,text,text,text,text,bigint,text,text,text,text
) from public,anon,authenticated,service_role,postgres;
revoke all on function private.queue_textbook_vietocr_initial_import(uuid,text,uuid)
from public,anon,authenticated,service_role,postgres;
revoke all on function private.mark_textbook_vietocr_initial_ingested(uuid)
from public,anon,authenticated,service_role,postgres;
revoke all on function private.mark_textbook_vietocr_initial_prepared(uuid,uuid)
from public,anon,authenticated,service_role,postgres;
revoke all on function private.mark_textbook_vietocr_initial_cataloged(uuid)
from public,anon,authenticated,service_role,postgres;
revoke all on function private.mark_textbook_vietocr_initial_certifying(uuid)
from public,anon,authenticated,service_role,postgres;
revoke all on function private.activate_textbook_vietocr_initial_import(uuid)
from public,anon,authenticated,service_role,postgres;
revoke all on function private.retry_textbook_vietocr_initial_import(uuid,text,uuid)
from public,anon,authenticated,service_role,postgres;

grant execute on function private.reserve_textbook_vietocr_initial_import(
  uuid,uuid,uuid,uuid,uuid,smallint,text,text,text,text,text,text,text,text,bigint,text,text,text,text
) to sgk_vietocr_operator;
grant execute on function private.queue_textbook_vietocr_initial_import(uuid,text,uuid)
to sgk_vietocr_operator;
grant execute on function private.mark_textbook_vietocr_initial_ingested(uuid)
to sgk_vietocr_operator;
grant execute on function private.mark_textbook_vietocr_initial_prepared(uuid,uuid)
to sgk_vietocr_operator;
grant execute on function private.mark_textbook_vietocr_initial_cataloged(uuid)
to sgk_vietocr_operator;
grant execute on function private.mark_textbook_vietocr_initial_certifying(uuid)
to sgk_vietocr_operator;
grant execute on function private.activate_textbook_vietocr_initial_import(uuid)
to sgk_vietocr_operator;
grant execute on function private.retry_textbook_vietocr_initial_import(uuid,text,uuid)
to sgk_vietocr_operator;

revoke update,delete,truncate,references,trigger
on table private.textbook_system_catalog_entries from postgres;
grant select,insert on table private.textbook_system_catalog_entries to postgres;
grant select,insert on table private.textbook_system_catalog_entries to sgk_vietocr_operator;

notify pgrst,'reload schema';
