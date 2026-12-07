-- Extend Phiếu học tập sources beyond frozen lesson plans.
-- Every non-lesson source is snapshotted at planning time so later edits to an
-- uploaded file, SGK publication, or free description cannot silently change
-- an existing worksheet.

alter type worksheet_source_type add value if not exists 'TEXTBOOK';
alter type worksheet_source_type add value if not exists 'MATERIAL';
alter type worksheet_source_type add value if not exists 'FREE_TEXT';

alter table public.worksheets
  alter column lesson_plan_version_id drop not null;

alter table public.worksheets
  add column if not exists source_snapshot jsonb not null default '{}'::jsonb;

alter table public.worksheets
  drop constraint if exists worksheets_source_identity_check;

alter table public.worksheets
  add constraint worksheets_source_identity_check check (
    (source_type::text = 'LESSON_PLAN' and lesson_plan_version_id is not null)
    or (source_type::text <> 'LESSON_PLAN' and lesson_plan_version_id is null)
  );

alter table public.worksheets
  drop constraint if exists worksheets_source_snapshot_object;

alter table public.worksheets
  add constraint worksheets_source_snapshot_object check (jsonb_typeof(source_snapshot) = 'object');

create index if not exists worksheets_source_type_updated_idx
  on public.worksheets (organization_id, source_type, updated_at desc);

create or replace function public.prevent_worksheet_source_change()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.lesson_plan_version_id is distinct from old.lesson_plan_version_id
     or new.source_type is distinct from old.source_type
     or new.source_snapshot is distinct from old.source_snapshot then
    raise exception 'worksheet_source_immutable' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
