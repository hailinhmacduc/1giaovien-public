-- Teaching library, reusable lesson templates, and generated derivatives.
-- Additive migration: no existing lesson/version/artifact rows are changed.

create table lesson_templates (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  owner_user_id uuid not null references auth.users(id),
  name text not null check (char_length(trim(name)) between 1 and 120),
  description text not null default '' check (char_length(description) <= 500),
  grade_id smallint not null references grades(id),
  subject_id uuid not null references subjects(id),
  education_level_code education_level_code not null,
  duration_minutes int not null check (duration_minutes between 1 and 600),
  input_config jsonb not null default '{}',
  content jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index lesson_templates_org_updated_idx on lesson_templates (organization_id, updated_at desc);
create trigger t_lesson_templates_updated before update on lesson_templates
  for each row execute function set_updated_at();

create type source_document_status as enum ('pending', 'processing', 'ready', 'failed');

create table source_documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  uploaded_by_user_id uuid not null references auth.users(id),
  filename text not null check (char_length(trim(filename)) between 1 and 255),
  mime_type text not null check (mime_type in (
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  )),
  size_bytes bigint not null check (size_bytes > 0),
  storage_path text not null unique,
  status source_document_status not null default 'pending',
  grade_id smallint references grades(id),
  subject_id uuid references subjects(id),
  extracted_text text,
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index source_documents_org_updated_idx on source_documents (organization_id, updated_at desc);
create index source_documents_ready_scope_idx on source_documents (organization_id, grade_id, subject_id, status);
create trigger t_source_documents_updated before update on source_documents
  for each row execute function set_updated_at();

create table source_chunks (
  id uuid primary key default gen_random_uuid(),
  source_document_id uuid not null references source_documents(id) on delete cascade,
  chunk_index int not null check (chunk_index >= 0),
  text text not null check (char_length(trim(text)) > 0),
  page_start int,
  page_end int,
  created_at timestamptz not null default now(),
  unique (source_document_id, chunk_index)
);
create index source_chunks_document_idx on source_chunks (source_document_id, chunk_index);

create type derivative_kind as enum ('slide', 'quiz', 'worksheet');
create type derivative_status as enum ('queued', 'processing', 'ready', 'failed');

create table derivative_outputs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  lesson_plan_version_id uuid not null references lesson_plan_versions(id) on delete cascade,
  created_by_user_id uuid not null references auth.users(id),
  kind derivative_kind not null,
  status derivative_status not null default 'queued',
  config jsonb not null default '{}',
  config_hash text not null,
  content jsonb,
  answer_key jsonb,
  storage_path text,
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, lesson_plan_version_id, kind, config_hash)
);
create index derivative_outputs_org_updated_idx on derivative_outputs (organization_id, updated_at desc);
create index derivative_outputs_version_kind_idx on derivative_outputs (lesson_plan_version_id, kind, created_at desc);
create trigger t_derivative_outputs_updated before update on derivative_outputs
  for each row execute function set_updated_at();

alter table lesson_templates enable row level security;
alter table source_documents enable row level security;
alter table source_chunks enable row level security;
alter table derivative_outputs enable row level security;

create policy template_read on lesson_templates for select using (is_org_member(organization_id));
create policy template_insert on lesson_templates for insert
  with check (is_org_member(organization_id) and owner_user_id = auth.uid());
create policy template_update on lesson_templates for update
  using (is_org_member(organization_id))
  with check (is_org_member(organization_id) and owner_user_id = auth.uid());
create policy template_delete on lesson_templates for delete using (
  owner_user_id = auth.uid() or has_org_role(organization_id, array['owner','admin']::org_role[])
);

create policy source_document_read on source_documents for select using (is_org_member(organization_id));
create policy source_document_insert on source_documents for insert
  with check (is_org_member(organization_id) and uploaded_by_user_id = auth.uid());
create policy source_document_update on source_documents for update using (is_org_member(organization_id));
create policy source_document_delete on source_documents for delete using (
  uploaded_by_user_id = auth.uid() or has_org_role(organization_id, array['owner','admin']::org_role[])
);

create policy source_chunk_read on source_chunks for select using (
  exists (
    select 1 from source_documents d
    where d.id = source_document_id and is_org_member(d.organization_id)
  )
);

create policy derivative_read on derivative_outputs for select using (is_org_member(organization_id));
create policy derivative_insert on derivative_outputs for insert
  with check (is_org_member(organization_id) and created_by_user_id = auth.uid());
create policy derivative_delete on derivative_outputs for delete using (
  created_by_user_id = auth.uid() or has_org_role(organization_id, array['owner','admin']::org_role[])
);
