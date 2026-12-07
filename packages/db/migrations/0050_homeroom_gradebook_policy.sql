-- Policy-driven homeroom gradebook.
-- Additive migration: legacy columns/raw scores remain available for audit and
-- rollback; the new policy metadata controls all newly rendered assessments.

alter table public.homeroom_classes
  add column if not exists assessment_policy_version text not null default 'VN-MOET-TT27-TT22-2026-08';

-- Existing demo/legacy classes used lowercase values (or inferred the level
-- from grade). Normalize once during migration; UI/API writes use canonical
-- uppercase values from this point forward.
update public.homeroom_classes
set education_level = case
  when upper(replace(coalesce(education_level, ''), '-', '_')) in ('PRIMARY', 'LOWER_SECONDARY', 'UPPER_SECONDARY')
    then upper(replace(education_level, '-', '_'))
  when grade_level ~ '^[1-5]$' then 'PRIMARY'
  when grade_level ~ '^(6|7|8|9)$' then 'LOWER_SECONDARY'
  when grade_level ~ '^(10|11|12)$' then 'UPPER_SECONDARY'
  else 'LOWER_SECONDARY'
end;

alter table public.homeroom_classes
  alter column education_level set default 'LOWER_SECONDARY',
  alter column education_level set not null;

alter table public.homeroom_classes
  drop constraint if exists homeroom_classes_education_level_check;
alter table public.homeroom_classes
  add constraint homeroom_classes_education_level_check
  check (education_level in ('PRIMARY', 'LOWER_SECONDARY', 'UPPER_SECONDARY'));

create or replace function public.homeroom_normalize_assessment_fields()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.education_level is null or btrim(new.education_level) = '' then
    new.education_level := 'LOWER_SECONDARY';
  else
    new.education_level := upper(replace(btrim(new.education_level), '-', '_'));
  end if;
  new.assessment_policy_version := coalesce(nullif(btrim(new.assessment_policy_version), ''), 'VN-MOET-TT27-TT22-2026-08');
  return new;
end;
$$;

drop trigger if exists t_homeroom_classes_assessment_policy on public.homeroom_classes;
create trigger t_homeroom_classes_assessment_policy
before insert or update of education_level, assessment_policy_version on public.homeroom_classes
for each row execute function public.homeroom_normalize_assessment_fields();

alter table public.homeroom_gradebooks
  add column if not exists engine text not null default 'SECONDARY_NUMERIC',
  add column if not exists assessment_mode text not null default 'NUMERIC',
  add column if not exists assessment_policy_version text not null default 'VN-MOET-TT27-TT22-2026-08',
  add column if not exists annual_periods integer;

alter table public.homeroom_gradebooks
  drop constraint if exists homeroom_gradebooks_engine_check;
alter table public.homeroom_gradebooks
  add constraint homeroom_gradebooks_engine_check
  check (engine in ('PRIMARY_REMARK_LEVEL', 'SECONDARY_NUMERIC', 'SECONDARY_REMARK_ONLY'));
alter table public.homeroom_gradebooks
  drop constraint if exists homeroom_gradebooks_assessment_mode_check;
alter table public.homeroom_gradebooks
  add constraint homeroom_gradebooks_assessment_mode_check
  check (assessment_mode in ('PRIMARY_REMARK_LEVEL', 'NUMERIC', 'REMARK_ONLY'));

update public.homeroom_gradebooks gb
set
  engine = case when c.education_level = 'PRIMARY' then 'PRIMARY_REMARK_LEVEL' else 'SECONDARY_NUMERIC' end,
  assessment_mode = case when c.education_level = 'PRIMARY' then 'PRIMARY_REMARK_LEVEL' else 'NUMERIC' end,
  assessment_policy_version = c.assessment_policy_version
from public.homeroom_classes c
where c.id = gb.class_id;

alter table public.homeroom_grade_columns
  add column if not exists kind text not null default 'REGULAR',
  add column if not exists sequence_no integer,
  add column if not exists source_type text,
  add column if not exists legacy_type text,
  add column if not exists migration_status text not null default 'MIGRATED';

alter table public.homeroom_grade_columns
  drop constraint if exists homeroom_grade_columns_kind_check;
alter table public.homeroom_grade_columns
  add constraint homeroom_grade_columns_kind_check
  check (kind in ('REGULAR', 'MIDTERM', 'FINAL', 'PRIMARY_PERIODIC_TEST'));
alter table public.homeroom_grade_columns
  drop constraint if exists homeroom_grade_columns_migration_status_check;
alter table public.homeroom_grade_columns
  add constraint homeroom_grade_columns_migration_status_check
  check (migration_status in ('MIGRATED', 'REVIEW_REQUIRED', 'RESOLVED'));

-- Preserve the old semantic payload before normalizing known legacy labels.
update public.homeroom_grade_columns
set metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
  'legacy_name', name,
  'legacy_assessment_type', assessment_type,
  'legacy_weight', weight
)
where metadata is null
   or not (metadata ? 'legacy_weight');

update public.homeroom_grade_columns
set
  kind = case
    when lower(name) like '%giữa kỳ%' or lower(name) like '%giua ky%' or lower(assessment_type) = 'midterm' then 'MIDTERM'
    when lower(name) like '%cuối kỳ%' or lower(name) like '%cuoi ky%' or lower(assessment_type) = 'final' then 'FINAL'
    else 'REGULAR'
  end,
  legacy_type = case
    when lower(name) like '%miệng%' or lower(name) like '%mieng%' or lower(assessment_type) = 'oral' then 'ORAL'
    when lower(name) like '%15 phút%' or lower(name) like '%15 phut%' or lower(assessment_type) = 'quiz' then 'WRITTEN'
    when lower(name) like '%1 tiết%' or lower(name) like '%1 tiet%' or lower(assessment_type) = 'test' then 'ONE_PERIOD'
    when lower(name) like '%giữa kỳ%' or lower(name) like '%giua ky%' or lower(assessment_type) = 'midterm' then 'MIDTERM'
    when lower(name) like '%cuối kỳ%' or lower(name) like '%cuoi ky%' or lower(assessment_type) = 'final' then 'FINAL'
    else coalesce(upper(assessment_type), 'OTHER')
  end,
  migration_status = case
    when lower(name) like '%1 tiết%' or lower(name) like '%1 tiet%' or lower(assessment_type) = 'test' then 'REVIEW_REQUIRED'
    else 'MIGRATED'
  end,
  weight = case
    when lower(name) like '%giữa kỳ%' or lower(name) like '%giua ky%' or lower(assessment_type) = 'midterm' then 2
    when lower(name) like '%cuối kỳ%' or lower(name) like '%cuoi ky%' or lower(assessment_type) = 'final' then 3
    when lower(name) like '%1 tiết%' or lower(name) like '%1 tiet%' or lower(assessment_type) = 'test' then weight
    else 1
  end;

alter table public.homeroom_grade_entries
  add column if not exists remark_result text,
  add column if not exists primary_level text,
  add column if not exists comment text;

alter table public.homeroom_grade_entries
  drop constraint if exists homeroom_grade_entries_remark_result_check;
alter table public.homeroom_grade_entries
  add constraint homeroom_grade_entries_remark_result_check
  check (remark_result is null or remark_result in ('PASS', 'NOT_PASS', 'NOT_ASSESSED'));
alter table public.homeroom_grade_entries
  drop constraint if exists homeroom_grade_entries_primary_level_check;
alter table public.homeroom_grade_entries
  add constraint homeroom_grade_entries_primary_level_check
  check (primary_level is null or primary_level in ('EXCELLENT_COMPLETE', 'COMPLETE', 'NOT_COMPLETE'));

create table if not exists public.homeroom_subject_policies (
  id uuid primary key default gen_random_uuid(),
  education_level text not null check (education_level in ('PRIMARY', 'LOWER_SECONDARY', 'UPPER_SECONDARY')),
  grade_level text,
  subject_id uuid references public.subjects(id) on delete cascade,
  assessment_mode text not null check (assessment_mode in ('NUMERIC', 'REMARK_ONLY')),
  annual_periods integer check (annual_periods is null or annual_periods > 0),
  periodic_rules_json jsonb not null default '{}'::jsonb,
  policy_version text not null default 'VN-MOET-TT27-TT22-2026-08',
  created_at timestamptz not null default now(),
  unique (education_level, grade_level, subject_id, policy_version)
);
alter table public.homeroom_subject_policies enable row level security;
drop policy if exists homeroom_subject_policies_read on public.homeroom_subject_policies;
create policy homeroom_subject_policies_read on public.homeroom_subject_policies
for select to authenticated using (true);

comment on table public.homeroom_subject_policies is 'Versioned subject assessment policy; values are policy data, not UI coefficients.';
