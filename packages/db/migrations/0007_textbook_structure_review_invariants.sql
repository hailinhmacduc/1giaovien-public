-- Tighten Task 6 review-tree provenance without changing publication state.

alter table textbook_units
  drop constraint textbook_units_edition_id_path_key,
  add constraint textbook_units_edition_run_path_key
    unique nulls not distinct (edition_id, ingestion_run_id, path);

-- Nullable ingestion_run_id remains reserved for one legacy/future published
-- path per edition. Machine and reviewed units are already required to carry a
-- run by 0006; normal re-ingestion paths are unique only within that run.
create or replace function private.enforce_textbook_unit_review_scope()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.ingestion_run_id is distinct from old.ingestion_run_id then
    raise exception 'textbook_unit_ingestion_run_immutable';
  end if;

  if new.review_status in ('machine'::public.textbook_review_status, 'reviewed'::public.textbook_review_status)
    and new.ingestion_run_id is null then
    raise exception 'textbook_unit_ingestion_run_required';
  end if;

  if new.ingestion_run_id is not null and not exists (
    select 1
    from public.textbook_ingestion_runs run
    join public.textbook_files file on file.id = run.file_id
    where run.id = new.ingestion_run_id
      and file.edition_id = new.edition_id
  ) then
    raise exception 'textbook_unit_ingestion_scope_mismatch';
  end if;

  if new.parent_id is not null and not exists (
    select 1
    from public.textbook_units parent
    where parent.id = new.parent_id
      and parent.edition_id = new.edition_id
      and parent.ingestion_run_id is not distinct from new.ingestion_run_id
  ) then
    raise exception 'textbook_unit_parent_scope_mismatch';
  end if;

  return new;
end;
$$;

create or replace function private.enforce_textbook_ingestion_ownership()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_table_name = 'textbook_files' then
    if new.current_ingestion_run_id is not null and not exists (
      select 1
      from public.textbook_ingestion_runs run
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
      where run.id = new.ingestion_run_id
        and file.id = new.file_id
        and file.edition_id = new.edition_id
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
    ) then
      raise exception 'textbook_chunk_ingestion_scope_mismatch';
    end if;
    if not exists (
      select 1
      from public.textbook_units unit
      where unit.id = new.unit_id
        and unit.ingestion_run_id = new.ingestion_run_id
    ) then
      raise exception 'textbook_chunk_ingestion_run_mismatch';
    end if;
  end if;

  return new;
end;
$$;
