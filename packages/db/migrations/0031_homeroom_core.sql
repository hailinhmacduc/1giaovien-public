-- Sổ chủ nhiệm (homeroom record book) — core schema.
--
-- Greenfield: the repo had no students/classes/homeroom tables (see
-- docs/homeroom/ARCHITECTURE_MAPPING.md). Adapted from the spec package's
-- database/REFERENCE_SCHEMA.sql to repo conventions:
--   * organization_id → real FK to organizations(id) on delete cascade
--     (tenant key, same as lesson_plans);
--   * auth.users(id) FKs kept (real Supabase auth);
--   * updated_at columns driven by the shared set_updated_at() trigger;
--   * subjects/grades reuse the existing catalog.
-- RLS lives in 0032_homeroom_rls.sql; transactional RPCs in 0033_homeroom_rpc.sql.
-- Additive only — no existing table is altered.

-- ---------------------------------------------------------------------------
-- Classes, students, memberships, guardians
-- ---------------------------------------------------------------------------

create table homeroom_classes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  grade_level text,
  education_level text,
  school_year text not null,
  room text,
  homeroom_teacher_id uuid not null references auth.users(id),
  status text not null default 'active' check (status in ('draft','active','archived')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index homeroom_classes_org_idx on homeroom_classes (organization_id, status);
create index homeroom_classes_teacher_idx on homeroom_classes (homeroom_teacher_id, status);
create trigger t_homeroom_classes_updated before update on homeroom_classes
  for each row execute function set_updated_at();

create table homeroom_students (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  student_code text,
  full_name text not null,
  date_of_birth date,
  gender text check (gender is null or gender in ('male','female','other')),
  email text,
  phone text,
  status text not null default 'active' check (status in ('active','transferred','reserved','archived')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index homeroom_students_org_code_uq
  on homeroom_students (organization_id, student_code) where student_code is not null;
create index homeroom_students_org_name_idx on homeroom_students (organization_id, full_name);
create trigger t_homeroom_students_updated before update on homeroom_students
  for each row execute function set_updated_at();

create table homeroom_class_memberships (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references homeroom_classes(id) on delete cascade,
  student_id uuid not null references homeroom_students(id),
  joined_at date not null default current_date,
  left_at date,
  status text not null default 'active' check (status in ('active','left','archived')),
  created_at timestamptz not null default now(),
  unique (class_id, student_id)
);
create index homeroom_memberships_student_idx on homeroom_class_memberships (student_id);
create index homeroom_memberships_class_idx on homeroom_class_memberships (class_id, status);

create table homeroom_guardians (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  student_id uuid not null references homeroom_students(id) on delete cascade,
  full_name text not null,
  relationship text,
  phone text,
  email text,
  preferred_channel text,
  is_primary boolean not null default false,
  is_emergency boolean not null default false,
  verified_at timestamptz,
  address text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index homeroom_guardians_student_idx on homeroom_guardians (student_id);
create index homeroom_guardians_phone_idx on homeroom_guardians (organization_id, phone);
create trigger t_homeroom_guardians_updated before update on homeroom_guardians
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- Groups, group membership, class roles
-- ---------------------------------------------------------------------------

create table homeroom_groups (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references homeroom_classes(id) on delete cascade,
  name text not null,
  color_token text,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  unique (class_id, name)
);
create index homeroom_groups_class_idx on homeroom_groups (class_id, sort_order);

create table homeroom_group_memberships (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references homeroom_groups(id) on delete cascade,
  student_id uuid not null references homeroom_students(id),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  created_by uuid references auth.users(id)
);
-- A student may belong to at most one active group at a time.
create unique index homeroom_group_active_student_uq
  on homeroom_group_memberships (student_id) where ended_at is null;
create index homeroom_group_memberships_group_idx on homeroom_group_memberships (group_id);

create table homeroom_role_assignments (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references homeroom_classes(id) on delete cascade,
  student_id uuid not null references homeroom_students(id),
  role_code text not null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  created_by uuid references auth.users(id),
  metadata jsonb not null default '{}'::jsonb
);
create index homeroom_roles_class_idx on homeroom_role_assignments (class_id, role_code);
create index homeroom_roles_student_idx on homeroom_role_assignments (student_id);

-- ---------------------------------------------------------------------------
-- Attendance
-- ---------------------------------------------------------------------------

create table homeroom_attendance_sessions (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references homeroom_classes(id) on delete cascade,
  attendance_date date not null,
  session_code text not null default 'day',
  status text not null default 'open' check (status in ('open','saved','locked')),
  saved_by uuid references auth.users(id),
  saved_at timestamptz,
  created_at timestamptz not null default now(),
  unique (class_id, attendance_date, session_code)
);
create index homeroom_attendance_sessions_class_idx
  on homeroom_attendance_sessions (class_id, attendance_date desc);

create table homeroom_attendance_records (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references homeroom_attendance_sessions(id) on delete cascade,
  student_id uuid not null references homeroom_students(id),
  status text not null check (status in ('present','excused_absent','unexcused_absent','late','early_leave')),
  arrival_time time,
  late_minutes int check (late_minutes is null or late_minutes >= 0),
  reason text,
  note text,
  source text not null default 'manual',
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  unique (session_id, student_id)
);
create index homeroom_attendance_student_idx on homeroom_attendance_records (student_id);
create trigger t_homeroom_attendance_records_updated before update on homeroom_attendance_records
  for each row execute function set_updated_at();

create table homeroom_leave_requests (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references homeroom_classes(id) on delete cascade,
  student_id uuid not null references homeroom_students(id),
  guardian_id uuid references homeroom_guardians(id),
  start_at timestamptz not null,
  end_at timestamptz not null,
  reason text,
  status text not null default 'pending' check (status in ('pending','approved','rejected','cancelled')),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index homeroom_leave_requests_class_idx on homeroom_leave_requests (class_id, status);

-- ---------------------------------------------------------------------------
-- Gradebook
-- ---------------------------------------------------------------------------

create table homeroom_gradebooks (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references homeroom_classes(id) on delete cascade,
  subject_id uuid references subjects(id),
  school_year text not null,
  term text not null,
  scale numeric(5,2) not null default 10,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (class_id, subject_id, school_year, term)
);
create index homeroom_gradebooks_class_idx on homeroom_gradebooks (class_id);

create table homeroom_grade_columns (
  id uuid primary key default gen_random_uuid(),
  gradebook_id uuid not null references homeroom_gradebooks(id) on delete cascade,
  name text not null,
  assessment_type text,
  max_score numeric(8,2) not null default 10 check (max_score > 0),
  weight numeric(8,5) not null default 0 check (weight >= 0),
  sort_order int not null default 0,
  due_at timestamptz,
  metadata jsonb not null default '{}'::jsonb
);
create index homeroom_grade_columns_gradebook_idx on homeroom_grade_columns (gradebook_id, sort_order);

create table homeroom_grade_entries (
  id uuid primary key default gen_random_uuid(),
  grade_column_id uuid not null references homeroom_grade_columns(id) on delete cascade,
  student_id uuid not null references homeroom_students(id),
  score numeric(8,2),
  note text,
  source text not null default 'manual',
  source_ref_id uuid,
  overridden boolean not null default false,
  override_reason text,
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  unique (grade_column_id, student_id)
);
create index homeroom_grade_entries_student_idx on homeroom_grade_entries (student_id);
create trigger t_homeroom_grade_entries_updated before update on homeroom_grade_entries
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- Assignments & submissions (greenfield: repo has no per-student submissions)
-- ---------------------------------------------------------------------------

create table homeroom_assignments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  class_id uuid not null references homeroom_classes(id) on delete cascade,
  subject_id uuid references subjects(id),
  title text not null,
  description text,
  assignment_type text,
  max_score numeric(8,2) not null default 10 check (max_score > 0),
  grade_column_id uuid references homeroom_grade_columns(id) on delete set null,
  assigned_at timestamptz,
  due_at timestamptz,
  status text not null default 'draft' check (status in ('draft','assigned','closed')),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index homeroom_assignments_class_idx on homeroom_assignments (class_id, status);
create trigger t_homeroom_assignments_updated before update on homeroom_assignments
  for each row execute function set_updated_at();

create table homeroom_submissions (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references homeroom_assignments(id) on delete cascade,
  student_id uuid not null references homeroom_students(id),
  status text not null default 'assigned'
    check (status in ('assigned','submitted','late','missing','grading','graded','returned')),
  submitted_at timestamptz,
  score numeric(8,2),
  feedback text,
  rubric_scores jsonb not null default '{}'::jsonb,
  ai_feedback_draft text,
  graded_by uuid references auth.users(id),
  graded_at timestamptz,
  returned_at timestamptz,
  synced_to_grade boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (assignment_id, student_id)
);
create index homeroom_submissions_student_idx on homeroom_submissions (student_id);
create trigger t_homeroom_submissions_updated before update on homeroom_submissions
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- Competition rules + shared event ledger
-- ---------------------------------------------------------------------------

create table homeroom_competition_rules (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  class_id uuid references homeroom_classes(id) on delete cascade,
  name text not null,
  category text,
  allowed_scope text not null default 'both' check (allowed_scope in ('student','group','both')),
  default_points numeric(8,2) not null default 0,
  min_points numeric(8,2),
  max_points numeric(8,2),
  enabled boolean not null default true,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index homeroom_competition_rules_org_idx on homeroom_competition_rules (organization_id, class_id);
create trigger t_homeroom_competition_rules_updated before update on homeroom_competition_rules
  for each row execute function set_updated_at();

create table homeroom_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  class_id uuid not null references homeroom_classes(id) on delete cascade,
  category text not null,
  subtype text,
  target_scope text not null check (target_scope in ('student','group','class')),
  student_id uuid references homeroom_students(id),
  group_id uuid references homeroom_groups(id),
  rule_id uuid references homeroom_competition_rules(id),
  severity text,
  points_delta numeric(8,2),
  description text,
  occurred_at timestamptz not null default now(),
  recorded_by uuid not null references auth.users(id),
  source text not null default 'manual',
  source_ref_id uuid,
  reversed_event_id uuid references homeroom_events(id),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index homeroom_events_class_time_idx on homeroom_events (class_id, occurred_at desc);
create index homeroom_events_student_time_idx on homeroom_events (student_id, occurred_at desc);
create index homeroom_events_group_idx on homeroom_events (group_id, occurred_at desc);

-- ---------------------------------------------------------------------------
-- Attention center: alert cases + interventions
-- ---------------------------------------------------------------------------

create table homeroom_alert_cases (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  class_id uuid not null references homeroom_classes(id) on delete cascade,
  student_id uuid not null references homeroom_students(id),
  risk_score int not null default 0 check (risk_score between 0 and 100),
  risk_level text not null default 'low',
  reasons jsonb not null default '[]'::jsonb,
  status text not null default 'detected'
    check (status in ('detected','monitoring','intervening','improving','resolved')),
  assigned_to uuid references auth.users(id),
  first_detected_at timestamptz not null default now(),
  last_calculated_at timestamptz not null default now(),
  resolved_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  unique (class_id, student_id)
);
create index homeroom_alert_cases_priority_idx
  on homeroom_alert_cases (class_id, status, risk_score desc);

create table homeroom_interventions (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references homeroom_alert_cases(id) on delete cascade,
  action_type text not null,
  note text,
  status_from text,
  status_to text,
  performed_by uuid not null references auth.users(id),
  performed_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb
);
create index homeroom_interventions_case_idx on homeroom_interventions (case_id, performed_at desc);

-- ---------------------------------------------------------------------------
-- Seating
-- ---------------------------------------------------------------------------

create table homeroom_seating_layouts (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references homeroom_classes(id) on delete cascade,
  school_year text not null,
  term text,
  name text not null default 'Sơ đồ mặc định',
  is_active boolean not null default true,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
create index homeroom_seating_layouts_class_idx on homeroom_seating_layouts (class_id, is_active);

create table homeroom_seats (
  id uuid primary key default gen_random_uuid(),
  layout_id uuid not null references homeroom_seating_layouts(id) on delete cascade,
  row_no int not null,
  col_no int not null,
  seat_label text,
  student_id uuid references homeroom_students(id),
  metadata jsonb not null default '{}'::jsonb,
  unique (layout_id, row_no, col_no)
);
create unique index homeroom_active_seat_student_uq
  on homeroom_seats (layout_id, student_id) where student_id is not null;

-- ---------------------------------------------------------------------------
-- Weekly meetings, parent notifications, reports
-- ---------------------------------------------------------------------------

create table homeroom_weekly_meetings (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references homeroom_classes(id) on delete cascade,
  week_start date not null,
  week_end date not null,
  status text not null default 'draft' check (status in ('draft','approved','published')),
  summary_data jsonb not null default '{}'::jsonb,
  agenda_content jsonb not null default '{}'::jsonb,
  checklist jsonb not null default '[]'::jsonb,
  generated_by_ai boolean not null default false,
  created_by uuid references auth.users(id),
  updated_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (class_id, week_start)
);
create trigger t_homeroom_weekly_meetings_updated before update on homeroom_weekly_meetings
  for each row execute function set_updated_at();

create table homeroom_parent_notification_logs (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references homeroom_classes(id) on delete cascade,
  student_id uuid references homeroom_students(id),
  guardian_id uuid references homeroom_guardians(id),
  notification_type text not null,
  channel text,
  status text not null default 'draft'
    check (status in ('draft','queued','sent','failed','unsupported')),
  content text,
  provider_ref text,
  created_by uuid references auth.users(id),
  queued_at timestamptz,
  sent_at timestamptz,
  failed_at timestamptz,
  failure_reason text,
  created_at timestamptz not null default now()
);
create index homeroom_parent_notif_class_idx on homeroom_parent_notification_logs (class_id, created_at desc);
create index homeroom_parent_notif_student_idx on homeroom_parent_notification_logs (student_id);

create table homeroom_report_snapshots (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references homeroom_classes(id) on delete cascade,
  report_type text not null,
  period_start date not null,
  period_end date not null,
  snapshot_data jsonb not null,
  teacher_comment text,
  status text not null default 'ready' check (status in ('generating','ready','failed')),
  storage_path text,
  format text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
create index homeroom_report_snapshots_class_idx on homeroom_report_snapshots (class_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Settings (hierarchical: org default with nullable class override) + audit
-- ---------------------------------------------------------------------------

create table homeroom_settings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  class_id uuid references homeroom_classes(id) on delete cascade,
  key text not null,
  value jsonb not null,
  version int not null default 1,
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now()
);
-- One row per (org, class-or-null, key). Partial unique indexes because NULL
-- class_id must still be unique per key (a plain UNIQUE treats NULLs distinct).
create unique index homeroom_settings_org_key_uq
  on homeroom_settings (organization_id, key) where class_id is null;
create unique index homeroom_settings_org_class_key_uq
  on homeroom_settings (organization_id, class_id, key) where class_id is not null;
create trigger t_homeroom_settings_updated before update on homeroom_settings
  for each row execute function set_updated_at();

create table homeroom_audit_logs (
  id bigint generated always as identity primary key,
  organization_id uuid not null references organizations(id) on delete cascade,
  class_id uuid,
  actor_id uuid references auth.users(id),
  entity_type text not null,
  entity_id text not null,
  action text not null,
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz not null default now()
);
create index homeroom_audit_entity_idx on homeroom_audit_logs (entity_type, entity_id, created_at desc);
create index homeroom_audit_class_idx on homeroom_audit_logs (class_id, created_at desc);
