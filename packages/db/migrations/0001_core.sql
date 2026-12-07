create extension if not exists pgcrypto;

do $$ begin
  create type org_role as enum ('owner','admin','teacher','reviewer');
exception when duplicate_object then null; end $$;

do $$ begin
  create type education_level_code as enum ('primary','lower_secondary','upper_secondary');
exception when duplicate_object then null; end $$;

do $$ begin
  create type lesson_status as enum ('draft','generating','ready','failed');
exception when duplicate_object then null; end $$;

do $$ begin
  create type run_type as enum ('lesson_generate','quality_check','derivative','block_patch');
exception when duplicate_object then null; end $$;

do $$ begin
  create type run_status as enum ('queued','retrieving','planning','generating','validating','completed','failed','cancelled');
exception when duplicate_object then null; end $$;

-- Catalog (global reference data)
create table education_levels (
  code education_level_code primary key,
  name_vi text not null
);
create table grades (
  id smallint primary key,               -- 1..12
  education_level_code education_level_code not null references education_levels(code),
  name_vi text not null
);
create table subjects (
  id uuid primary key default gen_random_uuid(),
  name_vi text not null,
  slug text unique not null
);
create table curriculum_outcomes (
  id uuid primary key default gen_random_uuid(),
  grade_id smallint not null references grades(id),
  subject_id uuid not null references subjects(id),
  code text,
  text_vi text not null,
  tags text[] not null default '{}'
);
create index on curriculum_outcomes (grade_id, subject_id);

-- Tenant tables
create table organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now()
);
create table organization_members (
  organization_id uuid not null references organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role org_role not null default 'owner',
  created_at timestamptz not null default now(),
  primary key (organization_id, user_id)
);
create table teacher_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  school text,
  levels education_level_code[] not null default '{}',
  subjects text[] not null default '{}',
  updated_at timestamptz not null default now()
);

create table lesson_plans (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  owner_user_id uuid not null references auth.users(id),
  title text not null,
  grade_id smallint not null references grades(id),
  subject_id uuid not null references subjects(id),
  education_level_code education_level_code not null,
  duration_minutes int not null check (duration_minutes between 1 and 600),
  status lesson_status not null default 'draft',
  input_config jsonb not null default '{}',
  working_content jsonb,
  working_schema_version text,
  working_revision int not null default 0,
  current_version_id uuid,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on lesson_plans (organization_id, updated_at desc);

create table lesson_plan_versions (
  id uuid primary key default gen_random_uuid(),
  lesson_plan_id uuid not null references lesson_plans(id) on delete cascade,
  version_number int not null,
  content jsonb not null,
  source_snapshot jsonb not null default '{}',
  created_by_run_id uuid,
  created_at timestamptz not null default now(),
  unique (lesson_plan_id, version_number)
);
alter table lesson_plans
  add constraint lesson_plans_current_version_fk
  foreign key (current_version_id) references lesson_plan_versions(id)
  deferrable initially deferred;

create table generation_runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  lesson_plan_id uuid not null references lesson_plans(id) on delete cascade,
  user_id uuid not null references auth.users(id),
  run_type run_type not null,
  status run_status not null default 'queued',
  stage run_status not null default 'queued',
  idempotency_key text not null,
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, idempotency_key)
);

create table quality_checks (
  id uuid primary key default gen_random_uuid(),
  lesson_plan_version_id uuid not null references lesson_plan_versions(id) on delete cascade,
  score int not null,
  breakdown jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create table quality_issues (
  id uuid primary key default gen_random_uuid(),
  quality_check_id uuid not null references quality_checks(id) on delete cascade,
  rule_key text not null,
  severity text not null,
  target_path text not null,
  message_vi text not null,
  rationale_vi text not null,
  suggested_action text,
  dismissed_at timestamptz
);

create table artifacts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  lesson_plan_version_id uuid not null references lesson_plan_versions(id) on delete cascade,
  type text not null,               -- 'docx'
  storage_path text,
  status text not null default 'pending',
  created_at timestamptz not null default now()
);

create table ai_usage_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id),
  generation_run_id uuid references generation_runs(id) on delete set null,
  model_alias text not null,
  provider text not null,
  latency_ms int,
  input_tokens int,
  output_tokens int,
  cost_estimate numeric,
  success boolean not null,
  error_class text,
  created_at timestamptz not null default now()
);

-- updated_at trigger
create or replace function set_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
create trigger t_lesson_plans_updated before update on lesson_plans
  for each row execute function set_updated_at();
create trigger t_generation_runs_updated before update on generation_runs
  for each row execute function set_updated_at();
