-- Make approval validation symmetric for INSERT/UPDATE and make approved
-- aggregate history undeletable through any direct or nested cascade path.

create or replace function private.guard_textbook_approval_write()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  file_id uuid;
  edition_id uuid;
  active_run_id uuid;
  current_run_id uuid;
begin
  if tg_op = 'INSERT' then
    if new.approved_at is not null or new.approved_structure_revision is not null
      or new.approved_structure_hash is not null or new.approved_source_hash is not null
      or new.approved_by_user_id is not null then
      raise exception 'textbook_approval_insert_forbidden';
    end if;
    return new;
  end if;
  if old.approved_at is null and new.approved_at is not null then
    if new.approved_structure_revision is null or new.approved_structure_hash is null
      or new.approved_source_hash is null or new.approved_by_user_id is null then
      raise exception 'textbook_approval_tuple_incomplete';
    end if;
    select file.id, edition.id, file.current_ingestion_run_id, edition.active_ingestion_run_id
      into file_id, edition_id, current_run_id, active_run_id
      from public.textbook_files file
      join public.textbook_editions edition on edition.id = file.edition_id
      join public.textbooks textbook on textbook.id = edition.textbook_id
      join public.textbook_series series on series.id = textbook.series_id
     where file.id = new.file_id
       and series.status = 'active'
       and textbook.language_code = 'vi'
     for update of edition, file;
    if not found or current_run_id is distinct from new.id or active_run_id is distinct from new.id then
      raise exception 'textbook_approval_pointer_mismatch';
    end if;
    if exists (
      select 1 from public.textbook_units unit
       where unit.ingestion_run_id = new.id
         and (
           jsonb_typeof(unit.provenance) is distinct from 'object'
           or jsonb_typeof(unit.provenance -> 'ingestionRunId') is distinct from 'string'
           or jsonb_typeof(unit.provenance -> 'fileId') is distinct from 'string'
           or jsonb_typeof(unit.provenance -> 'pageId') is distinct from 'string'
           or jsonb_typeof(unit.provenance -> 'pageNumber') is distinct from 'number'
           or jsonb_typeof(unit.provenance -> 'pageContentHash') is distinct from 'string'
           or jsonb_typeof(unit.provenance -> 'blockIndex') is distinct from 'number'
           or jsonb_typeof(unit.provenance -> 'sourceText') is distinct from 'string'
           or jsonb_typeof(unit.provenance -> 'bbox') is distinct from 'object'
           or jsonb_typeof(unit.provenance -> 'headingKind') is distinct from 'string'
           or unit.provenance -> 'reviewed' is distinct from 'true'::jsonb
           or jsonb_typeof(unit.provenance -> 'reviewedByUserId') is distinct from 'string'
         )
    ) then
      raise exception 'textbook_reviewed_provenance_stale';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.guard_textbook_approval_write() from public, anon, authenticated, service_role;
create trigger r_textbook_ingestion_runs_approval_guard
  before insert or update on public.textbook_ingestion_runs
  for each row execute function private.guard_textbook_approval_write();

create or replace function private.guard_textbook_approved_aggregate_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  approved boolean := false;
begin
  if tg_table_name = 'textbook_ingestion_runs' then
    approved := old.approved_at is not null;
  elsif tg_table_name = 'textbook_files' then
    select exists (select 1 from public.textbook_ingestion_runs run
                    where run.file_id = old.id and run.approved_at is not null) into approved;
  elsif tg_table_name = 'textbook_editions' then
    select exists (select 1 from public.textbook_ingestion_runs run
                    join public.textbook_files file on file.id = run.file_id
                    where file.edition_id = old.id and run.approved_at is not null) into approved;
  end if;
  if approved then raise exception 'textbook_approved_history_delete_forbidden'; end if;
  return old;
end;
$$;
revoke all on function private.guard_textbook_approved_aggregate_delete() from public, anon, authenticated, service_role;
create trigger a_textbook_runs_approved_delete before delete on public.textbook_ingestion_runs
  for each row execute function private.guard_textbook_approved_aggregate_delete();
create trigger a_textbook_files_approved_delete before delete on public.textbook_files
  for each row execute function private.guard_textbook_approved_aggregate_delete();
create trigger a_textbook_editions_approved_delete before delete on public.textbook_editions
  for each row execute function private.guard_textbook_approved_aggregate_delete();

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
  if tg_op <> 'INSERT' then
    old_run_id := old.ingestion_run_id;
    select run.approved_at into approval_time
      from public.textbook_ingestion_runs run where run.id = old_run_id for share;
    if found and approval_time is not null then
      if tg_table_name = 'textbook_pages' then raise exception 'textbook_approved_source_immutable'; end if;
      raise exception 'textbook_approved_structure_immutable';
    end if;
  end if;
  if tg_op <> 'DELETE' then
    new_run_id := new.ingestion_run_id;
    if tg_op = 'INSERT' or new_run_id is distinct from old_run_id then
      select run.approved_at into approval_time
        from public.textbook_ingestion_runs run where run.id = new_run_id for share;
      if found and approval_time is not null then
        if tg_table_name = 'textbook_pages' then raise exception 'textbook_approved_source_immutable'; end if;
        raise exception 'textbook_approved_structure_immutable';
      end if;
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
create or replace function private.enforce_textbook_chunk_immutability()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from public.textbook_ingestion_runs run where run.id = old.ingestion_run_id) then
      raise exception 'textbook_chunk_immutable';
    end if;
    return old;
  end if;
  if new is distinct from old then raise exception 'textbook_chunk_immutable'; end if;
  return new;
end;
$$;
