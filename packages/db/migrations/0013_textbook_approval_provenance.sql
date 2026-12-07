-- Bind approval to a platform actor and the current server-owned source tree,
-- then freeze every canonical identity that participates in the approval hash.

do $$
begin
  if exists (
    select 1 from public.textbook_ingestion_runs run
     where not (
       (run.structure_revision = 0 and run.structure_hash is null)
       or (run.structure_revision > 0 and run.structure_hash is not null
         and run.structure_hash ~ '^[a-f0-9]{64}$')
     )
  ) then
    raise exception 'textbook_structure_revision_backfill_required';
  end if;
end;
$$;

alter table textbook_ingestion_runs
  drop constraint textbook_ingestion_runs_structure_revision_shape,
  add constraint textbook_ingestion_runs_structure_revision_shape check (
    (structure_revision = 0 and structure_hash is null)
    or (structure_revision > 0 and structure_hash is not null
      and structure_hash ~ '^[a-f0-9]{64}$')
  );

create or replace function private.enforce_textbook_approval_transition()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  active_run_id uuid;
  current_run_id uuid;
  provenance_current boolean;
begin
  if old.approved_at is null and new.approved_at is not null then
    if old.status <> 'review' or old.stage <> 'structure_review'
      or new.status <> 'review' or new.stage <> 'structure_review' then
      raise exception 'textbook_approval_phase_invalid';
    end if;
    if new.approved_by_user_id is null or not exists (
      select 1 from public.platform_user_roles role
       where role.user_id = new.approved_by_user_id
         and role.role in ('content_admin', 'content_reviewer')
    ) then
      raise exception 'textbook_approval_actor_invalid';
    end if;
    select edition.active_ingestion_run_id, file.current_ingestion_run_id
      into active_run_id, current_run_id
      from public.textbook_files file
      join public.textbook_editions edition on edition.id = file.edition_id
     where file.id = new.file_id;
    if active_run_id is distinct from new.id or current_run_id is distinct from new.id then
      raise exception 'textbook_approval_pointer_mismatch';
    end if;
    -- Keep this check inside the invoker trigger. A SECURITY DEFINER wrapper
    -- would enlarge the service-role boundary just to read public catalog rows.
    select exists (
      select 1
        from public.textbook_units lesson
       where lesson.ingestion_run_id = new.id
         and lesson.unit_type = 'lesson'
         and lesson.review_status = 'reviewed'
    ) and not exists (
      select 1
        from public.textbook_units unit
        left join public.textbook_pages page
          on page.id::text = unit.provenance ->> 'pageId'
         and page.ingestion_run_id = new.id
        left join lateral (
          select candidate.value
            from jsonb_array_elements(
              case when jsonb_typeof(page.layout -> 'blocks') = 'array'
                then page.layout -> 'blocks' else '[]'::jsonb end
            ) with ordinality candidate(value, ordinality)
           where (candidate.ordinality - 1)::text = unit.provenance ->> 'blockIndex'
           limit 1
        ) block on true
       where unit.ingestion_run_id = new.id
         and (
           unit.review_status <> 'reviewed'
           or jsonb_typeof(unit.provenance) <> 'object'
           or not (unit.provenance ?& array[
             'ingestionRunId', 'fileId', 'pageId', 'pageNumber', 'pageContentHash',
             'blockIndex', 'sourceText', 'bbox', 'headingKind', 'reviewed', 'reviewedByUserId'
           ])
           or jsonb_typeof(unit.provenance -> 'ingestionRunId') <> 'string'
           or unit.provenance ->> 'ingestionRunId' <> new.id::text
           or jsonb_typeof(unit.provenance -> 'fileId') <> 'string'
           or page.file_id::text is distinct from unit.provenance ->> 'fileId'
           or page.edition_id is distinct from unit.edition_id
           or page.id is null
           or jsonb_typeof(unit.provenance -> 'pageNumber') <> 'number'
           or page.pdf_page_number::text is distinct from unit.provenance ->> 'pageNumber'
           or page.pdf_page_number not between unit.page_start and unit.page_end
           or jsonb_typeof(unit.provenance -> 'pageContentHash') <> 'string'
           or page.content_hash is distinct from unit.provenance ->> 'pageContentHash'
           or jsonb_typeof(unit.provenance -> 'blockIndex') <> 'number'
           or block.value is null
           or jsonb_typeof(unit.provenance -> 'sourceText') <> 'string'
           or block.value ->> 'text' is distinct from unit.provenance ->> 'sourceText'
           or jsonb_typeof(unit.provenance -> 'bbox') <> 'object'
           or unit.provenance -> 'bbox' is distinct from jsonb_build_object(
             'x', block.value -> 'x', 'y', block.value -> 'y',
             'width', block.value -> 'width', 'height', block.value -> 'height'
           )
           or unit.provenance -> 'reviewed' is distinct from 'true'::jsonb
           or jsonb_typeof(unit.provenance -> 'reviewedByUserId') <> 'string'
           or not exists (
             select 1 from public.platform_user_roles role
              where role.user_id::text = unit.provenance ->> 'reviewedByUserId'
                and role.role in ('content_admin', 'content_reviewer')
           )
           or unit.provenance ->> 'headingKind' not in (
             'chapter_marker', 'lesson_marker', 'section_marker', 'typographic_candidate'
           )
         )
    ) into provenance_current;
    if not provenance_current then
      raise exception 'textbook_reviewed_provenance_stale';
    end if;
    new.approved_at := statement_timestamp();
  end if;
  return new;
end;
$$;

revoke all on function private.enforce_textbook_approval_transition() from public, anon, authenticated, service_role;

create trigger s_textbook_ingestion_runs_approval_transition
  before update on textbook_ingestion_runs
  for each row execute function private.enforce_textbook_approval_transition();

create or replace function private.enforce_textbook_approved_revision_immutability()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.approved_at is not null and (
    new.file_id is distinct from old.file_id
    or new.pipeline_version is distinct from old.pipeline_version
    or new.job_id is distinct from old.job_id
    or new.structure_revision is distinct from old.structure_revision
    or new.structure_hash is distinct from old.structure_hash
    or new.approved_structure_revision is distinct from old.approved_structure_revision
    or new.approved_structure_hash is distinct from old.approved_structure_hash
    or new.approved_source_hash is distinct from old.approved_source_hash
    or new.approved_by_user_id is distinct from old.approved_by_user_id
    or new.approved_at is distinct from old.approved_at
  ) then
    raise exception 'textbook_approved_revision_immutable';
  end if;
  return new;
end;
$$;

create or replace function private.enforce_textbook_file_edition_immutability()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  approved boolean;
begin
  if new.edition_id is distinct from old.edition_id then
    raise exception 'textbook_file_edition_immutable';
  end if;
  if new.storage_path is distinct from old.storage_path
    or new.original_filename is distinct from old.original_filename
    or new.mime_type is distinct from old.mime_type
    or new.size_bytes is distinct from old.size_bytes
    or new.sha256 is distinct from old.sha256
    or new.extraction_version is distinct from old.extraction_version
    or (old.page_count is not null and new.page_count is distinct from old.page_count) then
    raise exception 'textbook_file_canonical_identity_immutable';
  end if;
  select exists (
    select 1 from public.textbook_ingestion_runs run
     where run.file_id = old.id and run.approved_at is not null
  ) into approved;
  if approved and (
    new.page_count is distinct from old.page_count
    or new.has_text_layer is distinct from old.has_text_layer
    or new.current_ingestion_run_id is distinct from old.current_ingestion_run_id
  ) then
    raise exception 'textbook_file_approved_source_immutable';
  end if;
  return new;
end;
$$;

create or replace function private.enforce_textbook_series_identity()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.slug is distinct from old.slug
    or new.name_vi is distinct from old.name_vi
    or new.publisher_name is distinct from old.publisher_name then
    raise exception 'textbook_series_identity_immutable';
  end if;
  if new.status is distinct from old.status
    and not (old.status = 'active' and new.status = 'retired') then
    raise exception 'textbook_series_transition_invalid';
  end if;
  return new;
end;
$$;

create trigger t_textbook_series_identity_immutable
  before update on textbook_series
  for each row execute function private.enforce_textbook_series_identity();

create or replace function private.enforce_textbook_identity()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.series_id is distinct from old.series_id
    or new.education_level_code is distinct from old.education_level_code
    or new.grade_id is distinct from old.grade_id
    or new.subject_id is distinct from old.subject_id
    or new.title is distinct from old.title
    or new.normalized_title is distinct from old.normalized_title
    or new.volume is distinct from old.volume
    or new.language_code is distinct from old.language_code then
    raise exception 'textbook_identity_immutable';
  end if;
  return new;
end;
$$;

create trigger t_textbooks_identity_immutable
  before update on textbooks
  for each row execute function private.enforce_textbook_identity();

create or replace function private.enforce_textbook_approved_pointer_immutability()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  old_pointer_approved boolean := false;
begin
  if old.active_ingestion_run_id is not null then
    select exists (
      select 1 from public.textbook_ingestion_runs run
       where run.id = old.active_ingestion_run_id and run.approved_at is not null
    ) into old_pointer_approved;
  end if;
  if new.active_ingestion_run_id is distinct from old.active_ingestion_run_id
    and (old_pointer_approved or old.content_status in ('review', 'retired')) then
    raise exception 'textbook_edition_approved_pointer_immutable';
  end if;
  if new.content_status = 'review' and old.content_status <> 'review' and not exists (
    select 1
      from public.textbook_ingestion_runs run
      join public.textbook_files file on file.id = run.file_id
     where run.id = new.active_ingestion_run_id
       and run.approved_at is not null
       and file.edition_id = new.id
       and file.current_ingestion_run_id = run.id
  ) then
    raise exception 'textbook_edition_review_pointer_invalid';
  end if;
  return new;
end;
$$;

create trigger s_textbook_editions_approved_pointer_immutable
  before update of active_ingestion_run_id, content_status on textbook_editions
  for each row execute function private.enforce_textbook_approved_pointer_immutability();
