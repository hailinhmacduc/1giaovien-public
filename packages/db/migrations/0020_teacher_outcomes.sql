-- Reusable teacher-authored / AI-suggested "yêu cầu cần đạt" (learning outcomes).
-- Additive migration: no existing rows are changed.
--
-- Context: the wizard's reference-source step (bước "Nguồn tham chiếu") lets a
-- teacher attach outcomes from three origins — `curriculum` (global reference
-- rows in curriculum_outcomes), `ai` (model-suggested), and `manual` (typed by
-- the teacher). AI/manual outcomes are NOT curriculum_outcomes rows, so the
-- selected list is stored per-lesson as objects in lesson_plans.input_config
-- (jsonb) with a `source` tag. This table persists the AI/manual ones the
-- teacher chooses to keep, so they can be reused across future lesson plans.

create table teacher_outcomes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  owner_user_id uuid not null references auth.users(id),
  grade_id smallint not null references grades(id),
  subject_id uuid not null references subjects(id),
  code text check (code is null or char_length(trim(code)) between 1 and 40),
  text_vi text not null check (char_length(trim(text_vi)) between 1 and 1000),
  source text not null default 'manual' check (source in ('manual', 'ai')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index teacher_outcomes_scope_idx
  on teacher_outcomes (organization_id, owner_user_id, grade_id, subject_id, updated_at desc);
create trigger t_teacher_outcomes_updated before update on teacher_outcomes
  for each row execute function set_updated_at();

alter table teacher_outcomes enable row level security;

-- RLS helpers live in the `private` schema after migration 0008.
create policy teacher_outcome_read on teacher_outcomes for select
  using (private.is_org_member(organization_id));
create policy teacher_outcome_insert on teacher_outcomes for insert
  with check (private.is_org_member(organization_id) and owner_user_id = auth.uid());
create policy teacher_outcome_update on teacher_outcomes for update
  using (private.is_org_member(organization_id))
  with check (private.is_org_member(organization_id) and owner_user_id = auth.uid());
create policy teacher_outcome_delete on teacher_outcomes for delete using (
  owner_user_id = auth.uid()
  or private.has_org_role(organization_id, array['owner', 'admin']::public.org_role[])
);
