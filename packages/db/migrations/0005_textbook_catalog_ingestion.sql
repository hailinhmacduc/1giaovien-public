-- Platform-owned textbook catalog and page-aware ingestion metadata.
-- Additive migration: Plan A deliberately leaves textbook content unpublished.

do $$ begin create type platform_role as enum ('content_admin','content_reviewer');
exception when duplicate_object then null; end $$;
do $$ begin create type textbook_content_status as enum ('draft','processing','review','published','retired','failed');
exception when duplicate_object then null; end $$;
do $$ begin create type textbook_rights_status as enum ('unverified','licensed','restricted','expired');
exception when duplicate_object then null; end $$;
do $$ begin create type textbook_ingestion_status as enum ('queued','processing','review','completed','failed','cancelled');
exception when duplicate_object then null; end $$;
do $$ begin create type textbook_unit_type as enum ('part','chapter','topic','lesson','section','appendix');
exception when duplicate_object then null; end $$;
do $$ begin create type textbook_review_status as enum ('machine','reviewed','published','rejected');
exception when duplicate_object then null; end $$;

create schema if not exists private;

create table platform_user_roles (
  user_id uuid not null references auth.users(id) on delete cascade,
  role platform_role not null,
  created_at timestamptz not null default now(),
  primary key (user_id, role)
);

create table textbook_series (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  name_vi text not null check (char_length(trim(name_vi)) between 1 and 160),
  publisher_name text,
  description text not null default '',
  status text not null default 'active' check (status in ('active','retired')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table textbooks (
  id uuid primary key default gen_random_uuid(),
  series_id uuid not null references textbook_series(id),
  education_level_code education_level_code not null,
  grade_id smallint not null references grades(id),
  subject_id uuid not null references subjects(id),
  title text not null check (char_length(trim(title)) between 1 and 240),
  normalized_title text not null check (char_length(trim(normalized_title)) > 0),
  volume text,
  language_code text not null default 'vi',
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique nulls not distinct (series_id, grade_id, subject_id, volume, normalized_title)
);

create table textbook_editions (
  id uuid primary key default gen_random_uuid(),
  textbook_id uuid not null references textbooks(id),
  edition_label text not null check (char_length(trim(edition_label)) between 1 and 160),
  publication_year smallint,
  school_year_from smallint,
  school_year_to smallint,
  isbn text,
  publisher_name text,
  rights_status textbook_rights_status not null default 'unverified',
  rights_note text not null default '',
  content_status textbook_content_status not null default 'draft',
  active_ingestion_run_id uuid,
  published_at timestamptz,
  retired_at timestamptz,
  created_by_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (school_year_to is null or school_year_from is null or school_year_to >= school_year_from)
);

create table textbook_files (
  id uuid primary key default gen_random_uuid(),
  edition_id uuid not null references textbook_editions(id),
  storage_path text not null unique,
  original_filename text not null check (char_length(trim(original_filename)) between 1 and 255),
  mime_type text not null check (mime_type = 'application/pdf'),
  size_bytes bigint not null check (size_bytes > 0),
  sha256 text not null unique check (char_length(trim(sha256)) > 0),
  page_count int check (page_count > 0),
  has_text_layer boolean,
  extraction_status text not null default 'pending' check (extraction_status in ('pending','extracting','ocr','structuring','ready','failed')),
  extraction_version text not null,
  current_ingestion_run_id uuid,
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table textbook_ingestion_runs (
  id uuid primary key default gen_random_uuid(),
  file_id uuid not null references textbook_files(id),
  pipeline_version text not null,
  status textbook_ingestion_status not null default 'queued',
  stage text not null,
  job_id text not null unique,
  metrics jsonb not null default '{}',
  error_code text,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);

alter table textbook_files
  add constraint textbook_files_current_ingestion_run_fk
  foreign key (current_ingestion_run_id) references textbook_ingestion_runs(id) on delete set null;
alter table textbook_editions
  add constraint textbook_editions_active_ingestion_run_fk
  foreign key (active_ingestion_run_id) references textbook_ingestion_runs(id) on delete set null;

create table textbook_pages (
  id uuid primary key default gen_random_uuid(),
  edition_id uuid not null references textbook_editions(id),
  file_id uuid not null references textbook_files(id),
  ingestion_run_id uuid not null references textbook_ingestion_runs(id),
  pdf_page_number int not null check (pdf_page_number >= 1),
  printed_page_label text,
  raw_text text not null default '',
  normalized_text text not null default '',
  layout jsonb not null default '{}',
  ocr_used boolean not null default false,
  ocr_confidence numeric(5,4),
  rendered_image_path text,
  content_hash text not null,
  unique (ingestion_run_id, pdf_page_number)
);

create table textbook_assets (
  id uuid primary key default gen_random_uuid(),
  page_id uuid not null references textbook_pages(id),
  asset_type text not null check (asset_type in ('image','table','diagram','formula','callout')),
  label text,
  caption_text text,
  extracted_text text,
  bbox jsonb not null,
  storage_path text,
  content_hash text not null,
  review_status text not null default 'unreviewed' check (review_status in ('unreviewed','reviewed','rejected'))
);

create table textbook_units (
  id uuid primary key default gen_random_uuid(),
  edition_id uuid not null references textbook_editions(id),
  parent_id uuid references textbook_units(id),
  unit_type textbook_unit_type not null,
  code text,
  title text not null check (char_length(trim(title)) > 0),
  description text not null default '',
  page_start int not null check (page_start >= 1),
  page_end int not null check (page_end >= page_start),
  path text not null check (char_length(trim(path)) > 0),
  depth smallint not null check (depth >= 0),
  sort_order int not null,
  review_status textbook_review_status not null default 'machine' check (review_status in ('machine','reviewed','published')),
  content_hash text not null,
  unique (edition_id, path)
);

create table textbook_outcome_links (
  unit_id uuid not null references textbook_units(id),
  outcome_id uuid not null references curriculum_outcomes(id),
  relation text not null check (relation in ('primary','supports','extends')),
  review_status textbook_review_status not null default 'machine' check (review_status in ('machine','reviewed')),
  primary key (unit_id, outcome_id)
);

create table textbook_chunks (
  id uuid primary key default gen_random_uuid(),
  edition_id uuid not null references textbook_editions(id),
  unit_id uuid not null references textbook_units(id),
  ingestion_run_id uuid not null references textbook_ingestion_runs(id),
  chunk_index int not null check (chunk_index >= 0),
  page_start int not null check (page_start >= 1),
  page_end int not null check (page_end >= page_start),
  heading_path text[] not null default '{}',
  content text not null check (char_length(trim(content)) > 0),
  normalized_content text not null check (char_length(trim(normalized_content)) > 0),
  token_count int not null check (token_count > 0),
  content_kind text not null check (content_kind in ('exposition','example','exercise','instruction','summary','definition','formula','assessment','other')),
  content_hash text not null,
  chunking_version text not null,
  search_vector tsvector not null,
  published boolean not null default false,
  created_at timestamptz not null default now(),
  unique (ingestion_run_id, unit_id, chunk_index)
);

create index textbooks_scope_idx on textbooks (grade_id, subject_id, series_id);
create index textbooks_series_idx on textbooks (series_id);
create index textbook_editions_book_status_idx on textbook_editions (textbook_id, content_status);
create index textbook_editions_active_run_idx on textbook_editions (active_ingestion_run_id);
create index textbook_editions_created_by_idx on textbook_editions (created_by_user_id);
create index textbook_files_edition_idx on textbook_files (edition_id, created_at desc);
create index textbook_files_current_run_idx on textbook_files (current_ingestion_run_id);
create index textbook_ingestion_runs_file_idx on textbook_ingestion_runs (file_id, created_at desc);
create index textbook_pages_run_page_idx on textbook_pages (ingestion_run_id, pdf_page_number);
create index textbook_pages_edition_idx on textbook_pages (edition_id);
create index textbook_pages_file_idx on textbook_pages (file_id);
create index textbook_assets_page_idx on textbook_assets (page_id);
create index textbook_units_edition_parent_idx on textbook_units (edition_id, parent_id, sort_order);
create index textbook_outcome_links_outcome_idx on textbook_outcome_links (outcome_id);
create index textbook_chunks_unit_idx on textbook_chunks (unit_id, chunk_index);
create index textbook_chunks_edition_idx on textbook_chunks (edition_id);
create index textbook_chunks_run_idx on textbook_chunks (ingestion_run_id);
create index textbook_chunks_search_vector_idx on textbook_chunks using gin (search_vector) where published;

create trigger t_textbook_series_updated before update on textbook_series
  for each row execute function set_updated_at();
create trigger t_textbooks_updated before update on textbooks
  for each row execute function set_updated_at();
create trigger t_textbook_editions_updated before update on textbook_editions
  for each row execute function set_updated_at();
create trigger t_textbook_files_updated before update on textbook_files
  for each row execute function set_updated_at();

create or replace function private.has_platform_role(required_role platform_role)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.platform_user_roles
    where user_id = (select auth.uid()) and role = required_role
  );
$$;
revoke all on function private.has_platform_role(platform_role) from public, anon;
grant execute on function private.has_platform_role(platform_role) to authenticated, service_role;

create or replace function private.enforce_textbook_edition_state()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.content_status = 'published'::public.textbook_content_status then
    raise exception 'textbook_publish_requires_index';
  end if;

  if tg_op = 'UPDATE' and old.content_status in ('review'::public.textbook_content_status, 'published'::public.textbook_content_status, 'retired'::public.textbook_content_status) then
    if new.textbook_id is distinct from old.textbook_id
      or new.edition_label is distinct from old.edition_label
      or new.publication_year is distinct from old.publication_year
      or new.school_year_from is distinct from old.school_year_from
      or new.school_year_to is distinct from old.school_year_to
      or new.isbn is distinct from old.isbn
      or new.publisher_name is distinct from old.publisher_name then
      raise exception 'textbook_edition_identity_locked';
    end if;

    if new.content_status is distinct from old.content_status
      and new.content_status not in ('failed'::public.textbook_content_status, 'retired'::public.textbook_content_status) then
      raise exception 'textbook_edition_state_locked';
    end if;
  end if;

  return new;
end;
$$;
create trigger t_textbook_editions_state before insert or update on textbook_editions
  for each row execute function private.enforce_textbook_edition_state();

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
  end if;

  return new;
end;
$$;
create trigger t_textbook_files_ingestion_ownership before insert or update on textbook_files
  for each row execute function private.enforce_textbook_ingestion_ownership();
create trigger t_textbook_editions_ingestion_ownership before insert or update on textbook_editions
  for each row execute function private.enforce_textbook_ingestion_ownership();
create trigger t_textbook_pages_ingestion_ownership before insert or update on textbook_pages
  for each row execute function private.enforce_textbook_ingestion_ownership();
create trigger t_textbook_chunks_ingestion_ownership before insert or update on textbook_chunks
  for each row execute function private.enforce_textbook_ingestion_ownership();

create or replace function private.enforce_textbook_ingestion_run_file_immutability()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.file_id is distinct from old.file_id then
    raise exception 'textbook_ingestion_run_file_immutable';
  end if;

  return new;
end;
$$;

create or replace function private.enforce_textbook_file_edition_immutability()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.edition_id is distinct from old.edition_id then
    raise exception 'textbook_file_edition_immutable';
  end if;

  return new;
end;
$$;

create or replace function private.enforce_textbook_unit_edition_immutability()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.edition_id is distinct from old.edition_id then
    raise exception 'textbook_unit_edition_immutable';
  end if;

  return new;
end;
$$;

create trigger t_textbook_ingestion_runs_file_immutable before update of file_id on textbook_ingestion_runs
  for each row execute function private.enforce_textbook_ingestion_run_file_immutability();
create trigger t_textbook_files_edition_immutable before update of edition_id on textbook_files
  for each row execute function private.enforce_textbook_file_edition_immutability();
create trigger t_textbook_units_edition_immutable before update of edition_id on textbook_units
  for each row execute function private.enforce_textbook_unit_edition_immutability();

alter table platform_user_roles enable row level security;
alter table textbook_series enable row level security;
alter table textbooks enable row level security;
alter table textbook_editions enable row level security;
alter table textbook_files enable row level security;
alter table textbook_ingestion_runs enable row level security;
alter table textbook_pages enable row level security;
alter table textbook_assets enable row level security;
alter table textbook_units enable row level security;
alter table textbook_outcome_links enable row level security;
alter table textbook_chunks enable row level security;

revoke all on platform_user_roles, textbook_series, textbooks, textbook_editions,
  textbook_files, textbook_ingestion_runs, textbook_pages, textbook_assets,
  textbook_units, textbook_outcome_links, textbook_chunks from anon, authenticated;

grant select on platform_user_roles to authenticated;
grant select, insert, update, delete on textbook_series to authenticated;
grant select on textbooks, textbook_editions to authenticated;

create policy platform_role_self_read on platform_user_roles
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy textbook_series_admin_all on textbook_series
  for all to authenticated
  using ((select private.has_platform_role('content_admin'::platform_role)))
  with check ((select private.has_platform_role('content_admin'::platform_role)));
create policy textbook_series_reviewer_read on textbook_series
  for select to authenticated
  using (
    (select private.has_platform_role('content_admin'::platform_role))
    or (select private.has_platform_role('content_reviewer'::platform_role))
  );
create policy textbooks_platform_read on textbooks
  for select to authenticated
  using (
    (select private.has_platform_role('content_admin'::platform_role))
    or (select private.has_platform_role('content_reviewer'::platform_role))
  );
create policy textbook_editions_platform_read on textbook_editions
  for select to authenticated
  using (
    (select private.has_platform_role('content_admin'::platform_role))
    or (select private.has_platform_role('content_reviewer'::platform_role))
  );
