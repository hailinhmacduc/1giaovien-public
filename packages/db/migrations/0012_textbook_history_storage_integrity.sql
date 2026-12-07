-- Close the remaining approved-history, lifecycle, provenance, and Storage
-- ownership races without introducing any Plan B publication surface.

alter table textbook_ingestion_runs
  drop constraint textbook_ingestion_runs_approval_coherence,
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
      and approved_source_hash ~ '^[a-f0-9]{64}$'
      and approved_by_user_id is not null)
  );

create or replace function private.enforce_textbook_approved_content_immutability()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  old_run_id uuid;
  new_run_id uuid;
  approval_time timestamptz;
begin
  -- Approved children may only disappear as the database-owned cascade of an
  -- aggregate run deletion. Direct child DELETE remains immutable below.
  if tg_op = 'DELETE' and pg_catalog.pg_trigger_depth() > 1 then
    return old;
  end if;

  if tg_op <> 'INSERT' then
    old_run_id := old.ingestion_run_id;
    select run.approved_at
      into approval_time
      from public.textbook_ingestion_runs run
     where run.id = old_run_id
     for share;
    if approval_time is not null then
      if tg_table_name = 'textbook_pages' then
        raise exception 'textbook_approved_source_immutable';
      end if;
      raise exception 'textbook_approved_structure_immutable';
    end if;
  end if;

  if tg_op <> 'DELETE' then
    new_run_id := new.ingestion_run_id;
    if tg_op = 'INSERT' or new_run_id is distinct from old_run_id then
      select run.approved_at
        into approval_time
        from public.textbook_ingestion_runs run
       where run.id = new_run_id
       for share;
      if approval_time is not null then
        if tg_table_name = 'textbook_pages' then
          raise exception 'textbook_approved_source_immutable';
        end if;
        raise exception 'textbook_approved_structure_immutable';
      end if;
    end if;
  end if;

  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

alter table textbook_assets
  drop constraint textbook_assets_page_id_fkey,
  add constraint textbook_assets_page_id_fkey
    foreign key (page_id) references textbook_pages(id) on delete cascade;
alter table textbook_outcome_links
  drop constraint textbook_outcome_links_unit_id_fkey,
  add constraint textbook_outcome_links_unit_id_fkey
    foreign key (unit_id) references textbook_units(id) on delete cascade;
alter table textbook_pages
  drop constraint textbook_pages_ingestion_run_id_fkey,
  add constraint textbook_pages_ingestion_run_id_fkey
    foreign key (ingestion_run_id) references textbook_ingestion_runs(id) on delete cascade;
alter table textbook_units
  drop constraint textbook_units_ingestion_run_id_fkey,
  add constraint textbook_units_ingestion_run_id_fkey
    foreign key (ingestion_run_id) references textbook_ingestion_runs(id) on delete cascade;
alter table textbook_chunks
  drop constraint textbook_chunks_ingestion_run_id_fkey,
  add constraint textbook_chunks_ingestion_run_id_fkey
    foreign key (ingestion_run_id) references textbook_ingestion_runs(id) on delete cascade;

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
    or new.extraction_version is distinct from old.extraction_version
    or (old.page_count is not null and new.page_count is distinct from old.page_count) then
    raise exception 'textbook_file_canonical_identity_immutable';
  end if;
  return new;
end;
$$;

create or replace function private.enforce_textbook_ingestion_run_transition()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  old_status text := old.status::text;
  new_status text := new.status::text;
begin
  if new.status is not distinct from old.status and new.stage is not distinct from old.stage then
    return new;
  end if;

  if not (
    (old_status = 'queued' and old.stage = 'queued'
      and ((new_status = 'processing' and new.stage = 'download')
        or (new_status = 'failed' and new.stage = 'failed')
        or (new_status = 'cancelled' and new.stage = 'cancelled')))
    or (old_status = 'processing' and old.stage = 'download'
      and ((new_status = 'review' and new.stage = 'structure_review')
        or (new_status = 'failed' and new.stage = 'failed')
        or (new_status = 'cancelled' and new.stage = 'cancelled')))
    or (old_status = 'review' and old.stage = 'structure_review'
      and ((new_status = 'processing' and new.stage = 'chunking')
        or (new_status = 'failed' and new.stage = 'chunk_failed')
        or (new_status = 'cancelled' and new.stage = 'cancelled')))
    or (old_status = 'failed' and old.stage = 'failed'
      and ((new_status = 'processing' and new.stage = 'download')
        or (new_status = 'cancelled' and new.stage = 'cancelled')))
    or (old_status = 'processing' and old.stage = 'chunking'
      and ((new_status = 'completed' and new.stage = 'completed')
        or (new_status = 'failed' and new.stage = 'chunk_failed')
        or (new_status = 'cancelled' and new.stage = 'cancelled')))
    or (old_status = 'failed' and old.stage = 'chunk_failed'
      and ((new_status = 'processing' and new.stage = 'chunking')
        or (new_status = 'cancelled' and new.stage = 'cancelled')))
  ) then
    raise exception 'textbook_ingestion_run_transition_invalid';
  end if;
  return new;
end;
$$;

create trigger t_textbook_ingestion_runs_transition
  before update of status, stage on textbook_ingestion_runs
  for each row execute function private.enforce_textbook_ingestion_run_transition();

alter table textbook_chunks
  drop constraint textbook_chunks_source_provenance_shape,
  add constraint textbook_chunks_source_provenance_shape check (
    jsonb_typeof(source_provenance) = 'array'
    and jsonb_array_length(source_provenance) > 0
  );

create or replace function private.enforce_textbook_chunk_provenance()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  locator jsonb;
  locator_page_id uuid;
  locator_page_number int;
  locator_block_index int;
  locator_section_id uuid;
  page_number int;
  page_hash text;
  page_layout jsonb;
begin
  if jsonb_typeof(new.source_provenance) <> 'array' or jsonb_array_length(new.source_provenance) = 0 then
    raise exception 'textbook_chunk_source_provenance_mismatch';
  end if;

  for locator in select value from jsonb_array_elements(new.source_provenance)
  loop
    if jsonb_typeof(locator) <> 'object'
      or not (locator ?& array['pageId', 'pdfPageNumber', 'pageContentHash', 'blockIndex', 'sectionId'])
      or jsonb_typeof(locator -> 'pageId') <> 'string'
      or locator ->> 'pageId' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or jsonb_typeof(locator -> 'pdfPageNumber') <> 'number'
      or locator ->> 'pdfPageNumber' !~ '^[1-9][0-9]*$'
      or jsonb_typeof(locator -> 'pageContentHash') <> 'string'
      or char_length(locator ->> 'pageContentHash') = 0
      or coalesce(jsonb_typeof(locator -> 'blockIndex'), 'null') not in ('number', 'null')
      or (jsonb_typeof(locator -> 'blockIndex') = 'number' and locator ->> 'blockIndex' !~ '^(0|[1-9][0-9]*)$')
      or coalesce(jsonb_typeof(locator -> 'sectionId'), 'null') not in ('string', 'null')
      or (jsonb_typeof(locator -> 'sectionId') = 'string'
        and locator ->> 'sectionId' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
      raise exception 'textbook_chunk_source_provenance_mismatch';
    end if;

    locator_page_id := (locator ->> 'pageId')::uuid;
    locator_page_number := (locator ->> 'pdfPageNumber')::int;
    locator_block_index := case when jsonb_typeof(locator -> 'blockIndex') = 'number'
      then (locator ->> 'blockIndex')::int else null end;
    locator_section_id := case when jsonb_typeof(locator -> 'sectionId') = 'string'
      then (locator ->> 'sectionId')::uuid else null end;

    select page.pdf_page_number, page.content_hash, page.layout
      into page_number, page_hash, page_layout
      from public.textbook_pages page
     where page.id = locator_page_id
       and page.edition_id = new.edition_id
       and page.ingestion_run_id = new.ingestion_run_id;
    if not found
      or page_number <> locator_page_number
      or page_number < new.page_start
      or page_number > new.page_end
      or page_hash is distinct from locator ->> 'pageContentHash' then
      raise exception 'textbook_chunk_source_provenance_mismatch';
    end if;

    if locator_block_index is not null and (
      jsonb_typeof(page_layout -> 'blocks') <> 'array'
      or locator_block_index >= jsonb_array_length(page_layout -> 'blocks')
    ) then
      raise exception 'textbook_chunk_source_provenance_mismatch';
    end if;

    if locator_section_id is not null and (
      not (locator_section_id = any(new.section_ids))
      or not exists (
        select 1 from public.textbook_units section
         where section.id = locator_section_id
           and section.unit_type = 'section'
           and section.edition_id = new.edition_id
           and section.ingestion_run_id = new.ingestion_run_id
           and page_number between section.page_start and section.page_end
      )
    ) then
      raise exception 'textbook_chunk_source_provenance_mismatch';
    end if;
  end loop;

  if exists (
    select 1
      from unnest(new.section_ids) section_id
     where not exists (
       select 1 from jsonb_array_elements(new.source_provenance) provenance(value)
        where provenance.value ->> 'sectionId' = section_id::text
     )
  ) then
    raise exception 'textbook_chunk_source_provenance_mismatch';
  end if;
  return new;
end;
$$;

create trigger t_textbook_chunks_provenance
  before insert or update of edition_id, unit_id, ingestion_run_id, page_start, page_end,
    section_ids, source_provenance on textbook_chunks
  for each row execute function private.enforce_textbook_chunk_provenance();

create or replace function private.enforce_textbook_chunk_immutability()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new is distinct from old then
    raise exception 'textbook_chunk_immutable';
  end if;
  return new;
end;
$$;

create trigger t_textbook_chunks_immutable
  before update on textbook_chunks
  for each row execute function private.enforce_textbook_chunk_immutability();

create or replace function private.lock_textbook_storage_reference()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  storage_name text;
  old_name text;
  new_name text;
begin
  if tg_op <> 'INSERT' then
    old_name := case when tg_table_name = 'textbook_pages'
      then to_jsonb(old) ->> 'rendered_image_path'
      else to_jsonb(old) ->> 'storage_path' end;
  end if;
  if tg_op <> 'DELETE' then
    new_name := case when tg_table_name = 'textbook_pages'
      then to_jsonb(new) ->> 'rendered_image_path'
      else to_jsonb(new) ->> 'storage_path' end;
  end if;
  for storage_name in
    select distinct candidate
      from unnest(array[old_name, new_name]) candidate
     where candidate is not null
     order by candidate
  loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('textbooks:' || storage_name, 0));
  end loop;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

create trigger t_textbook_files_storage_reference_lock
  before insert or update or delete on textbook_files
  for each row execute function private.lock_textbook_storage_reference();
create trigger t_textbook_pages_storage_reference_lock
  before insert or update or delete on textbook_pages
  for each row execute function private.lock_textbook_storage_reference();
create trigger t_textbook_assets_storage_reference_lock
  before insert or update or delete on textbook_assets
  for each row execute function private.lock_textbook_storage_reference();
