-- Structured Phiếu học tập vertical slice.
-- Additive migration: legacy derivative_outputs/WorksheetV1 rows are untouched.

do $$ begin
  create type worksheet_source_type as enum ('LESSON_PLAN');
exception when duplicate_object then null; end $$;

do $$ begin
  create type worksheet_type as enum (
    'WARM_UP', 'DISCOVERY', 'PRACTICE', 'GROUP_ACTIVITY', 'EXIT_TICKET', 'HOMEWORK'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type worksheet_status as enum ('DRAFT', 'PLANNING', 'BLUEPRINT_READY', 'GENERATING', 'EDITING', 'FAILED');
exception when duplicate_object then null; end $$;

do $$ begin
  create type worksheet_revision_origin as enum ('AI', 'USER');
exception when duplicate_object then null; end $$;

do $$ begin
  create type worksheet_export_view as enum ('STUDENT', 'TEACHER');
exception when duplicate_object then null; end $$;

do $$ begin
  create type worksheet_export_status as enum ('QUEUED', 'PROCESSING', 'READY', 'FAILED');
exception when duplicate_object then null; end $$;

create table worksheets (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  created_by_user_id uuid not null references auth.users(id),
  lesson_plan_version_id uuid not null references lesson_plan_versions(id),
  title text not null check (char_length(trim(title)) between 1 and 200),
  source_type worksheet_source_type not null default 'LESSON_PLAN',
  worksheet_type worksheet_type not null,
  status worksheet_status not null default 'DRAFT',
  settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object'),
  current_revision_id uuid,
  last_error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index worksheets_org_updated_idx on worksheets (organization_id, updated_at desc);
create index worksheets_source_version_idx on worksheets (lesson_plan_version_id, created_at desc);
create trigger t_worksheets_updated before update on worksheets
  for each row execute function set_updated_at();

create table worksheet_revisions (
  id uuid primary key default gen_random_uuid(),
  worksheet_id uuid not null references worksheets(id) on delete cascade,
  revision_no int not null check (revision_no > 0),
  blueprint jsonb,
  document jsonb,
  origin worksheet_revision_origin not null,
  parent_revision_id uuid references worksheet_revisions(id) on delete set null,
  created_by_user_id uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (worksheet_id, revision_no),
  check ((blueprint is not null and document is null) or (blueprint is null and document is not null)),
  check (blueprint is null or jsonb_typeof(blueprint) = 'object'),
  check (document is null or jsonb_typeof(document) = 'object')
);
create index worksheet_revisions_worksheet_idx on worksheet_revisions (worksheet_id, revision_no desc);
create trigger t_worksheet_revisions_updated before update on worksheet_revisions
  for each row execute function set_updated_at();

alter table worksheets
  add constraint worksheets_current_revision_fk
  foreign key (current_revision_id) references worksheet_revisions(id)
  deferrable initially deferred;

create table worksheet_exports (
  id uuid primary key default gen_random_uuid(),
  worksheet_id uuid not null references worksheets(id) on delete cascade,
  revision_id uuid not null references worksheet_revisions(id) on delete cascade,
  view worksheet_export_view not null,
  status worksheet_export_status not null default 'QUEUED',
  storage_path text,
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index worksheet_exports_worksheet_idx on worksheet_exports (worksheet_id, created_at desc);
create unique index worksheet_exports_active_unique_idx
  on worksheet_exports (worksheet_id, revision_id, view)
  where status in ('QUEUED', 'PROCESSING');
create trigger t_worksheet_exports_updated before update on worksheet_exports
  for each row execute function set_updated_at();

create or replace function prevent_worksheet_source_change()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.lesson_plan_version_id is distinct from old.lesson_plan_version_id then
    raise exception 'worksheet_source_immutable' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger t_worksheets_source_immutable
before update on worksheets
for each row execute function prevent_worksheet_source_change();

insert into storage.buckets (id, name, public, allowed_mime_types)
values (
  'worksheets', 'worksheets', false,
  array['application/vnd.openxmlformats-officedocument.wordprocessingml.document']::text[]
)
on conflict (id) do update
  set public = false,
      allowed_mime_types = excluded.allowed_mime_types;

alter table worksheets enable row level security;
alter table worksheet_revisions enable row level security;
alter table worksheet_exports enable row level security;

create policy worksheet_read on worksheets for select
  using (private.is_org_member(organization_id));
create policy worksheet_insert on worksheets for insert
  with check (private.is_org_member(organization_id) and created_by_user_id = auth.uid());
create policy worksheet_update on worksheets for update
  using (
    created_by_user_id = auth.uid()
    or private.has_org_role(organization_id, array['owner','admin']::org_role[])
  )
  with check (private.is_org_member(organization_id));
create policy worksheet_delete on worksheets for delete
  using (
    created_by_user_id = auth.uid()
    or private.has_org_role(organization_id, array['owner','admin']::org_role[])
  );

create policy worksheet_revision_read on worksheet_revisions for select
  using (exists (
    select 1 from worksheets w
    where w.id = worksheet_id and private.is_org_member(w.organization_id)
  ));
create policy worksheet_revision_insert on worksheet_revisions for insert
  with check (exists (
    select 1 from worksheets w
    where w.id = worksheet_id
      and private.is_org_member(w.organization_id)
      and (
        w.created_by_user_id = auth.uid()
        or private.has_org_role(w.organization_id, array['owner','admin']::org_role[])
      )
  ) and created_by_user_id = auth.uid());
create policy worksheet_revision_update on worksheet_revisions for update
  using (exists (
    select 1 from worksheets w
    where w.id = worksheet_id
      and (
        w.created_by_user_id = auth.uid()
        or private.has_org_role(w.organization_id, array['owner','admin']::org_role[])
      )
  ))
  with check (exists (
    select 1 from worksheets w
    where w.id = worksheet_id and private.is_org_member(w.organization_id)
  ));
create policy worksheet_revision_delete on worksheet_revisions for delete
  using (exists (
    select 1 from worksheets w
    where w.id = worksheet_id
      and (
        w.created_by_user_id = auth.uid()
        or private.has_org_role(w.organization_id, array['owner','admin']::org_role[])
      )
  ));

create policy worksheet_export_read on worksheet_exports for select
  using (exists (
    select 1 from worksheets w
    where w.id = worksheet_id and private.is_org_member(w.organization_id)
  ));
create policy worksheet_export_insert on worksheet_exports for insert
  with check (exists (
    select 1 from worksheets w
    where w.id = worksheet_id
      and private.is_org_member(w.organization_id)
      and (
        w.created_by_user_id = auth.uid()
        or private.has_org_role(w.organization_id, array['owner','admin']::org_role[])
      )
  ));
create policy worksheet_export_update on worksheet_exports for update
  using (exists (
    select 1 from worksheets w
    where w.id = worksheet_id
      and (
        w.created_by_user_id = auth.uid()
        or private.has_org_role(w.organization_id, array['owner','admin']::org_role[])
      )
  ))
  with check (exists (
    select 1 from worksheets w where w.id = worksheet_id and private.is_org_member(w.organization_id)
  ));
create policy worksheet_export_delete on worksheet_exports for delete
  using (exists (
    select 1 from worksheets w
    where w.id = worksheet_id
      and (
        w.created_by_user_id = auth.uid()
        or private.has_org_role(w.organization_id, array['owner','admin']::org_role[])
      )
  ));

grant select, insert, update, delete on worksheets, worksheet_revisions, worksheet_exports to authenticated;
