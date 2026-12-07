-- Immutable review revisions, resource ceilings, source fidelity, and the
-- exhaustive unpublished Plan A boundary.

alter table textbook_files
  add constraint textbook_files_size_bytes_limit check (size_bytes <= 67108864),
  add constraint textbook_files_page_count_limit check (page_count is null or page_count <= 600);

alter table textbook_pages
  add constraint textbook_pages_number_limit check (pdf_page_number <= 600),
  add constraint textbook_pages_raw_text_bytes_limit check (octet_length(raw_text) <= 262144),
  add constraint textbook_pages_normalized_text_bytes_limit check (octet_length(normalized_text) <= 262144),
  add constraint textbook_pages_layout_blocks_limit check (
    case when layout ? 'blocks'
      then jsonb_typeof(layout -> 'blocks') = 'array' and jsonb_array_length(layout -> 'blocks') <= 4000
      else true
    end
  ),
  add constraint textbook_pages_native_blocks_limit check (
    case when layout #> '{native,blocks}' is not null
      then jsonb_typeof(layout #> '{native,blocks}') = 'array' and jsonb_array_length(layout #> '{native,blocks}') <= 4000
      else true
    end
  ),
  add constraint textbook_pages_ocr_blocks_limit check (
    case when layout #> '{ocr,blocks}' is not null
      then jsonb_typeof(layout #> '{ocr,blocks}') = 'array' and jsonb_array_length(layout #> '{ocr,blocks}') <= 4000
      else true
    end
  );

update storage.buckets
   set file_size_limit = 67108864,
       public = false,
       allowed_mime_types = array['application/pdf', 'image/png']::text[]
 where id = 'textbooks';

alter table textbook_ingestion_runs
  add column structure_revision int not null default 0,
  add column structure_hash text,
  add column approved_structure_revision int,
  add column approved_structure_hash text,
  add column approved_source_hash text,
  add column approved_by_user_id uuid references auth.users(id),
  add column approved_at timestamptz,
  add constraint textbook_ingestion_runs_structure_revision_shape check (
    (structure_revision = 0 and structure_hash is null)
    or (structure_revision > 0 and structure_hash ~ '^[a-f0-9]{64}$')
  ),
  add constraint textbook_ingestion_runs_approval_coherence check (
    (approved_at is null
      and approved_structure_revision is null
      and approved_structure_hash is null
      and approved_source_hash is null
      and approved_by_user_id is null)
    or (approved_at is not null
      and approved_structure_revision = structure_revision
      and approved_structure_revision > 0
      and approved_structure_hash = structure_hash
      and approved_structure_hash ~ '^[a-f0-9]{64}$'
      and approved_source_hash ~ '^[a-f0-9]{64}$')
  );

create index textbook_ingestion_runs_approved_by_idx
  on textbook_ingestion_runs (approved_by_user_id);
create index textbook_files_reservation_actor_idx
  on textbook_files (reservation_actor_user_id);

create or replace function private.enforce_textbook_approved_revision_immutability()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.approved_at is not null and (
    new.structure_revision is distinct from old.structure_revision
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

create trigger t_textbook_ingestion_runs_approved_revision_immutable
  before update on textbook_ingestion_runs
  for each row execute function private.enforce_textbook_approved_revision_immutability();

create or replace function private.enforce_textbook_approved_content_immutability()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  run_id uuid;
  edition_id uuid;
  retired boolean;
begin
  run_id := case when tg_op = 'DELETE' then old.ingestion_run_id else new.ingestion_run_id end;
  edition_id := case when tg_op = 'DELETE' then old.edition_id else new.edition_id end;
  select edition.content_status = 'retired'
    into retired
    from public.textbook_editions edition
   where edition.id = edition_id;
  if coalesce(retired, false) = false and exists (
    select 1 from public.textbook_ingestion_runs run
     where run.id = run_id and run.approved_at is not null
  ) then
    if tg_table_name = 'textbook_pages' then
      raise exception 'textbook_approved_source_immutable';
    end if;
    raise exception 'textbook_approved_structure_immutable';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

create trigger t_textbook_pages_approved_content_immutable
  before insert or update or delete on textbook_pages
  for each row execute function private.enforce_textbook_approved_content_immutability();
create trigger t_textbook_units_approved_content_immutable
  before insert or update or delete on textbook_units
  for each row execute function private.enforce_textbook_approved_content_immutability();

alter table textbook_ingestion_runs
  add constraint textbook_ingestion_runs_lifecycle_coherence check (
    (status = 'queued' and stage = 'queued' and completed_at is null and error_code is null and lease_token is null and lease_expires_at is null)
    or (status = 'processing' and stage in ('download', 'chunking') and completed_at is null and error_code is null and lease_token is not null and lease_expires_at is not null)
    or (status = 'review' and stage = 'structure_review' and completed_at is null and error_code is null and lease_token is null and lease_expires_at is null)
    or (status = 'completed' and stage = 'completed' and completed_at is not null and error_code is null and lease_token is null and lease_expires_at is null and approved_at is not null)
    or (status = 'failed' and stage in ('failed', 'chunk_failed') and completed_at is not null and error_code is not null and lease_token is null and lease_expires_at is null)
    or (status = 'cancelled' and stage = 'cancelled' and completed_at is not null and lease_token is null and lease_expires_at is null)
  );

create or replace function private.enforce_textbook_file_edition_immutability()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.edition_id is distinct from old.edition_id then
    raise exception 'textbook_file_edition_immutable';
  end if;
  if new.storage_path is distinct from old.storage_path
    or new.original_filename is distinct from old.original_filename
    or new.mime_type is distinct from old.mime_type
    or new.size_bytes is distinct from old.size_bytes
    or new.sha256 is distinct from old.sha256
    or new.extraction_version is distinct from old.extraction_version then
    raise exception 'textbook_file_canonical_identity_immutable';
  end if;
  return new;
end;
$$;

drop trigger t_textbook_files_edition_immutable on textbook_files;
create trigger t_textbook_files_canonical_identity_immutable
  before update on textbook_files
  for each row execute function private.enforce_textbook_file_edition_immutability();

create or replace function private.enforce_textbook_edition_state()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  identity_started boolean;
begin
  if new.content_status = 'published'::public.textbook_content_status then
    raise exception 'textbook_publish_requires_index';
  end if;
  if new.published_at is not null then
    raise exception 'textbook_plan_a_edition_unpublished';
  end if;

  if tg_op = 'UPDATE' then
    select exists (select 1 from public.textbook_files file where file.edition_id = old.id)
      into identity_started;
    if identity_started and (
      new.textbook_id is distinct from old.textbook_id
      or new.edition_label is distinct from old.edition_label
      or new.publication_year is distinct from old.publication_year
      or new.school_year_from is distinct from old.school_year_from
      or new.school_year_to is distinct from old.school_year_to
      or new.isbn is distinct from old.isbn
      or new.publisher_name is distinct from old.publisher_name
    ) then
      raise exception 'textbook_edition_identity_locked';
    end if;

    if new.content_status is distinct from old.content_status and not (
      (old.content_status = 'draft' and new.content_status in ('processing', 'failed', 'retired'))
      or (old.content_status = 'processing' and new.content_status in ('review', 'failed', 'retired'))
      or (old.content_status = 'failed' and new.content_status in ('processing', 'retired'))
      or (old.content_status = 'review' and new.content_status = 'retired')
    ) then
      raise exception 'textbook_edition_transition_invalid';
    end if;
  end if;
  return new;
end;
$$;

alter table textbook_editions
  add constraint textbook_plan_a_edition_unpublished check (
    content_status <> 'published' and published_at is null
  );
alter table textbook_units
  add constraint textbook_plan_a_unit_unpublished check (review_status <> 'published');
alter table textbook_chunks
  add constraint textbook_plan_a_chunk_unpublished check (published = false);

do $$
begin
  if exists (select 1 from public.textbook_chunks) then
    raise exception 'textbook_existing_chunks_require_approved_revision';
  end if;
end;
$$;

alter table textbook_chunks
  drop constraint textbook_chunks_ingestion_run_id_unit_id_chunk_index_key,
  add column structure_revision int not null,
  add column structure_hash text not null,
  add column source_hash text not null,
  add column section_ids uuid[] not null default '{}',
  add column source_provenance jsonb not null default '[]',
  add constraint textbook_chunks_structure_revision_shape check (structure_revision > 0),
  add constraint textbook_chunks_structure_hash_shape check (structure_hash ~ '^[a-f0-9]{64}$'),
  add constraint textbook_chunks_source_hash_shape check (source_hash ~ '^[a-f0-9]{64}$'),
  add constraint textbook_chunks_source_provenance_shape check (jsonb_typeof(source_provenance) = 'array'),
  add constraint textbook_chunks_version_identity unique
    (ingestion_run_id, unit_id, structure_revision, chunking_version, chunk_index);

create or replace function private.enforce_textbook_ingestion_ownership()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_table_name = 'textbook_files' then
    if new.current_ingestion_run_id is not null and not exists (
      select 1 from public.textbook_ingestion_runs run
      where run.id = new.current_ingestion_run_id and run.file_id = new.id
    ) then
      raise exception 'textbook_file_ingestion_run_mismatch';
    end if;
  elsif tg_table_name = 'textbook_editions' then
    if new.active_ingestion_run_id is not null and not exists (
      select 1
      from public.textbook_ingestion_runs run
      join public.textbook_files file on file.id = run.file_id
      where run.id = new.active_ingestion_run_id and file.edition_id = new.id
    ) then
      raise exception 'textbook_edition_ingestion_run_mismatch';
    end if;
  elsif tg_table_name = 'textbook_pages' then
    if not exists (
      select 1
      from public.textbook_ingestion_runs run
      join public.textbook_files file on file.id = run.file_id
      where run.id = new.ingestion_run_id and file.id = new.file_id and file.edition_id = new.edition_id
    ) then
      raise exception 'textbook_page_ingestion_scope_mismatch';
    end if;
  elsif tg_table_name = 'textbook_chunks' then
    if not exists (
      select 1
      from public.textbook_ingestion_runs run
      join public.textbook_files file on file.id = run.file_id
      join public.textbook_units unit on unit.id = new.unit_id
      where run.id = new.ingestion_run_id
        and file.edition_id = new.edition_id
        and unit.edition_id = new.edition_id
        and unit.ingestion_run_id = new.ingestion_run_id
        and new.page_start >= unit.page_start
        and new.page_end <= unit.page_end
        and new.page_end <= file.page_count
        and run.approved_structure_revision = new.structure_revision
        and run.approved_structure_hash = new.structure_hash
        and run.approved_source_hash = new.source_hash
    ) then
      raise exception 'textbook_chunk_page_range_out_of_scope';
    end if;
    if exists (
      select 1
        from unnest(new.section_ids) section_id
        left join public.textbook_units section on section.id = section_id
       where section.id is null
          or section.unit_type <> 'section'
          or section.edition_id <> new.edition_id
          or section.ingestion_run_id <> new.ingestion_run_id
          or section.page_end < new.page_start
          or section.page_start > new.page_end
    ) then
      raise exception 'textbook_chunk_section_scope_mismatch';
    end if;
    if exists (
      select 1
        from jsonb_array_elements(new.source_provenance) locator
        left join public.textbook_pages page
          on page.id = nullif(locator ->> 'pageId', '')::uuid
         and page.ingestion_run_id = new.ingestion_run_id
         and page.edition_id = new.edition_id
       where page.id is null
          or page.pdf_page_number < new.page_start
          or page.pdf_page_number > new.page_end
          or (locator ->> 'pdfPageNumber')::int <> page.pdf_page_number
    ) then
      raise exception 'textbook_chunk_source_provenance_mismatch';
    end if;
  end if;
  return new;
end;
$$;

create or replace function private.enforce_textbook_outbox_identity_immutability()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.ingestion_run_id is distinct from old.ingestion_run_id
    or new.job_kind is distinct from old.job_kind
    or new.job_id is distinct from old.job_id
    or new.payload is distinct from old.payload then
    raise exception 'textbook_outbox_identity_immutable';
  end if;
  return new;
end;
$$;

create trigger t_textbook_job_outbox_identity_immutable
  before update on textbook_job_outbox
  for each row execute function private.enforce_textbook_outbox_identity_immutability();
