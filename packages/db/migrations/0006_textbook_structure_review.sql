-- Additive review-structure scope. Plan A may enter review, never published.

alter table textbook_units
  add column ingestion_run_id uuid references textbook_ingestion_runs(id),
  add column provenance jsonb not null default '{}',
  add column confidence text not null default 'unknown'
    check (confidence in ('high', 'medium', 'low', 'unknown')),
  add column ambiguity boolean not null default false;

create index textbook_units_run_review_idx
  on textbook_units (ingestion_run_id, review_status, parent_id, sort_order);

create or replace function private.enforce_textbook_unit_review_scope()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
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

create trigger t_textbook_units_review_scope before insert or update of edition_id, parent_id, ingestion_run_id, review_status on textbook_units
  for each row execute function private.enforce_textbook_unit_review_scope();
