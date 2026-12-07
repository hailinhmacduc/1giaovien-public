-- Lesson template library/community vertical slice.
--
-- This migration is additive.  The legacy lesson_templates columns and
-- endpoints remain valid while the library gains published revisions,
-- provenance, moderation, events, and table-driven taxonomy.

do $$ begin
  create type public.lesson_template_source_type as enum ('OFFICIAL', 'COMMUNITY');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.lesson_template_status as enum (
    'DRAFT', 'PENDING_REVIEW', 'NEEDS_CHANGES', 'PUBLISHED', 'REJECTED', 'ARCHIVED'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.lesson_template_visibility as enum ('PRIVATE', 'PUBLIC');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.template_report_status as enum ('OPEN', 'RESOLVED', 'DISMISSED');
exception when duplicate_object then null; end $$;

alter table public.lesson_templates
  add column if not exists title text not null default '',
  add column if not exists source_type public.lesson_template_source_type not null default 'OFFICIAL',
  add column if not exists education_level text not null default 'PRIMARY',
  add column if not exists slug text,
  add column if not exists summary text,
  add column if not exists topic text,
  add column if not exists curriculum_version text,
  add column if not exists textbook_series text,
  add column if not exists status public.lesson_template_status not null default 'DRAFT',
  add column if not exists visibility public.lesson_template_visibility not null default 'PRIVATE',
  add column if not exists current_published_revision_id uuid,
  add column if not exists latest_draft_revision_id uuid,
  add column if not exists has_slide boolean not null default false,
  add column if not exists quality_score numeric(5,2),
  add column if not exists published_at timestamptz,
  add column if not exists search_text text not null default '',
  add column if not exists search_vector tsvector;

update public.lesson_templates
   set title = case when char_length(trim(title)) = 0 then name else title end,
       education_level = case education_level_code
         when 'primary' then 'PRIMARY'
         when 'lower_secondary' then 'LOWER_SECONDARY'
         when 'upper_secondary' then 'UPPER_SECONDARY'
         else education_level
       end,
       summary = coalesce(summary, nullif(description, ''))
 where char_length(trim(title)) = 0
    or summary is null;

alter table public.lesson_templates
  add constraint lesson_templates_education_level_check
  check (education_level in ('PRIMARY', 'LOWER_SECONDARY', 'UPPER_SECONDARY'));

alter table public.lesson_templates
  add constraint lesson_templates_quality_score_check
  check (quality_score is null or quality_score between 0 and 100);

create unique index if not exists lesson_templates_slug_unique_idx
  on public.lesson_templates (slug)
  where slug is not null;

create table if not exists public.lesson_template_revisions (
  id uuid primary key default gen_random_uuid(),
  template_id uuid not null references public.lesson_templates(id) on delete cascade,
  revision_no int not null check (revision_no > 0),
  structured_content jsonb not null,
  source_snapshot jsonb not null default '{}',
  source_file_path text,
  attachments jsonb not null default '[]',
  status public.lesson_template_status not null default 'DRAFT',
  ai_precheck jsonb,
  moderation_summary jsonb,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  submitted_at timestamptz,
  published_at timestamptz,
  unique (template_id, revision_no),
  check (jsonb_typeof(structured_content) = 'object'),
  check (jsonb_typeof(source_snapshot) = 'object'),
  check (jsonb_typeof(attachments) = 'array')
);

create index if not exists lesson_template_revisions_template_status_idx
  on public.lesson_template_revisions (template_id, status, revision_no desc);
create index if not exists lesson_template_revisions_published_idx
  on public.lesson_template_revisions (published_at desc, id)
  where status = 'PUBLISHED';

do $$ begin
  alter table public.lesson_templates
    add constraint lesson_templates_current_published_revision_fk
    foreign key (current_published_revision_id)
    references public.lesson_template_revisions(id)
    on delete set null;
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.lesson_templates
    add constraint lesson_templates_latest_draft_revision_fk
    foreign key (latest_draft_revision_id)
    references public.lesson_template_revisions(id)
    on delete set null;
exception when duplicate_object then null; end $$;

alter table public.lesson_plans
  add column if not exists origin_type text,
  add column if not exists origin_template_id uuid,
  add column if not exists origin_template_revision_id uuid;

alter table public.lesson_plans
  add constraint lesson_plans_origin_type_check
  check (origin_type is null or origin_type = 'LESSON_TEMPLATE');

create index if not exists lesson_plans_origin_template_idx
  on public.lesson_plans (origin_template_id, origin_template_revision_id)
  where origin_template_id is not null;

create table if not exists public.template_use_events (
  id uuid primary key default gen_random_uuid(),
  template_id uuid not null references public.lesson_templates(id),
  revision_id uuid not null references public.lesson_template_revisions(id),
  user_id uuid not null references auth.users(id) on delete cascade,
  cloned_lesson_plan_id uuid not null references public.lesson_plans(id),
  idempotency_key text not null check (char_length(trim(idempotency_key)) between 1 and 200),
  created_at timestamptz not null default now(),
  unique (user_id, template_id, idempotency_key)
);

create index if not exists template_use_events_template_created_idx
  on public.template_use_events (template_id, created_at desc);
create index if not exists template_use_events_user_created_idx
  on public.template_use_events (user_id, created_at desc);

create table if not exists public.template_saves (
  user_id uuid not null references auth.users(id) on delete cascade,
  template_id uuid not null references public.lesson_templates(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, template_id)
);

create table if not exists public.template_reports (
  id uuid primary key default gen_random_uuid(),
  template_id uuid not null references public.lesson_templates(id) on delete cascade,
  revision_id uuid references public.lesson_template_revisions(id) on delete set null,
  reporter_id uuid not null references auth.users(id) on delete cascade,
  reason text not null check (reason in ('copyright', 'privacy', 'quality', 'incorrect_metadata', 'other')),
  details text not null default '' check (char_length(details) <= 4000),
  status public.template_report_status not null default 'OPEN',
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references auth.users(id) on delete set null
);

create index if not exists template_reports_status_created_idx
  on public.template_reports (status, created_at desc);
create index if not exists template_reports_template_idx
  on public.template_reports (template_id, created_at desc);

create table if not exists public.template_moderation_events (
  id uuid primary key default gen_random_uuid(),
  template_id uuid not null references public.lesson_templates(id) on delete cascade,
  revision_id uuid not null references public.lesson_template_revisions(id) on delete cascade,
  moderator_id uuid not null references auth.users(id) on delete cascade,
  action text not null check (action in ('APPROVE', 'NEEDS_CHANGES', 'REJECT', 'ARCHIVE')),
  reason_code text,
  note text,
  from_status public.lesson_template_status not null,
  to_status public.lesson_template_status not null,
  created_at timestamptz not null default now()
);

create index if not exists template_moderation_events_revision_idx
  on public.template_moderation_events (revision_id, created_at desc);

create table if not exists public.contributor_stats (
  user_id uuid primary key references auth.users(id) on delete cascade,
  approved_count int not null default 0 check (approved_count >= 0),
  unique_use_count int not null default 0 check (unique_use_count >= 0),
  save_count int not null default 0 check (save_count >= 0),
  helpful_count int not null default 0 check (helpful_count >= 0),
  confirmed_report_count int not null default 0 check (confirmed_report_count >= 0),
  contribution_score numeric(8,2) not null default 0 check (contribution_score >= 0),
  badge_level text not null default 'NEW',
  updated_at timestamptz not null default now()
);

create table if not exists public.grade_subject_catalog (
  grade_id smallint not null references public.grades(id) on delete cascade,
  subject_id uuid not null references public.subjects(id) on delete cascade,
  education_level text not null check (education_level in ('PRIMARY', 'LOWER_SECONDARY', 'UPPER_SECONDARY')),
  curriculum_version text not null default 'default',
  textbook_series text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (grade_id, subject_id, curriculum_version)
);

create index if not exists grade_subject_catalog_level_idx
  on public.grade_subject_catalog (education_level, grade_id, active);
create index if not exists grade_subject_catalog_subject_idx
  on public.grade_subject_catalog (subject_id, grade_id, active);

-- Keep the catalog data-driven from the existing global grades, subjects,
-- outcomes, and legacy templates.  There is deliberately no hard-coded UI
-- subject list in this migration.
insert into public.grade_subject_catalog (grade_id, subject_id, education_level, curriculum_version)
select g.id,
       s.id,
       case g.education_level_code
         when 'primary' then 'PRIMARY'
         when 'lower_secondary' then 'LOWER_SECONDARY'
         when 'upper_secondary' then 'UPPER_SECONDARY'
       end,
       'default'
  from public.grades g
  cross join public.subjects s
 on conflict (grade_id, subject_id, curriculum_version) do nothing;

insert into public.grade_subject_catalog (grade_id, subject_id, education_level, curriculum_version)
select distinct g.id,
       o.subject_id,
       case g.education_level_code
         when 'primary' then 'PRIMARY'
         when 'lower_secondary' then 'LOWER_SECONDARY'
         when 'upper_secondary' then 'UPPER_SECONDARY'
       end,
       'default'
  from public.curriculum_outcomes o
  join public.grades g on g.id = o.grade_id
 on conflict (grade_id, subject_id, curriculum_version) do nothing;

insert into public.grade_subject_catalog (grade_id, subject_id, education_level, curriculum_version)
select distinct t.grade_id,
       t.subject_id,
       t.education_level,
       coalesce(nullif(trim(t.curriculum_version), ''), 'default')
  from public.lesson_templates t
 on conflict (grade_id, subject_id, curriculum_version) do nothing;

create or replace function private.is_lesson_template_moderator()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.platform_user_roles role
     where role.user_id = (select auth.uid())
       and role.role in ('content_admin'::public.platform_role, 'content_reviewer'::public.platform_role)
  );
$$;

revoke all on function private.is_lesson_template_moderator() from public, anon;
grant execute on function private.is_lesson_template_moderator() to authenticated, service_role;

create or replace function private.refresh_lesson_template_search()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.title is null or char_length(trim(new.title)) = 0 then
    new.title := new.name;
  end if;
  if new.education_level is null or char_length(trim(new.education_level)) = 0 then
    new.education_level := case new.education_level_code
      when 'primary' then 'PRIMARY'
      when 'lower_secondary' then 'LOWER_SECONDARY'
      when 'upper_secondary' then 'UPPER_SECONDARY'
    end;
  end if;
  if new.summary is null then
    new.summary := nullif(new.description, '');
  end if;
  new.search_text := trim(concat_ws(' ', new.title, new.name, new.summary, new.description, new.topic));
  new.search_vector := to_tsvector('simple'::regconfig, coalesce(new.search_text, ''));
  return new;
end;
$$;

drop trigger if exists t_lesson_templates_library_search on public.lesson_templates;
create trigger t_lesson_templates_library_search
before insert or update of title, name, description, summary, topic, education_level, education_level_code
on public.lesson_templates
for each row execute function private.refresh_lesson_template_search();

update public.lesson_templates
   set title = coalesce(nullif(trim(title), ''), name),
       education_level = case education_level_code
         when 'primary' then 'PRIMARY'
         when 'lower_secondary' then 'LOWER_SECONDARY'
         when 'upper_secondary' then 'UPPER_SECONDARY'
       end,
       summary = coalesce(summary, nullif(description, ''));

create index if not exists lesson_templates_public_status_idx
  on public.lesson_templates (status, published_at desc, id)
  where status = 'PUBLISHED';
create index if not exists lesson_templates_taxonomy_idx
  on public.lesson_templates (education_level, grade_id, subject_id, status);
create index if not exists lesson_templates_source_status_idx
  on public.lesson_templates (source_type, status, published_at desc);
create index if not exists lesson_templates_owner_status_idx
  on public.lesson_templates (owner_user_id, status, updated_at desc);
create index if not exists lesson_templates_search_vector_idx
  on public.lesson_templates using gin (search_vector);

-- Valid legacy content becomes official revision 1.  Invalid or empty legacy
-- rows remain private drafts until a teacher repairs them through the new flow.
insert into public.lesson_template_revisions (
  template_id, revision_no, structured_content, source_snapshot, status, created_by, published_at
)
select t.id,
       1,
       t.content,
       jsonb_build_object('legacy', true, 'legacyTemplateId', t.id),
       'PUBLISHED'::public.lesson_template_status,
       t.owner_user_id,
       now()
  from public.lesson_templates t
 where t.content is not null
   and jsonb_typeof(t.content) = 'object'
   and t.content ->> 'schemaVersion' = 'lesson-plan-v1'
 on conflict (template_id, revision_no) do nothing;

update public.lesson_templates t
   set source_type = 'OFFICIAL'::public.lesson_template_source_type,
       status = 'PUBLISHED'::public.lesson_template_status,
       visibility = 'PUBLIC'::public.lesson_template_visibility,
       current_published_revision_id = r.id,
       published_at = coalesce(t.published_at, now())
  from public.lesson_template_revisions r
 where r.template_id = t.id
   and r.revision_no = 1
   and r.status = 'PUBLISHED'::public.lesson_template_status;

update public.lesson_templates
   set source_type = 'OFFICIAL'::public.lesson_template_source_type,
       status = 'DRAFT'::public.lesson_template_status,
       visibility = 'PRIVATE'::public.lesson_template_visibility,
       current_published_revision_id = null,
       published_at = null
 where current_published_revision_id is null;

create or replace function private.enforce_lesson_template_state()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    if current_user not in ('postgres', 'service_role') then
      if not (
        (old.status = 'DRAFT' and new.status in ('PENDING_REVIEW', 'ARCHIVED'))
        or (old.status = 'PENDING_REVIEW' and new.status in ('NEEDS_CHANGES', 'PUBLISHED', 'REJECTED', 'DRAFT'))
        or (old.status = 'NEEDS_CHANGES' and new.status in ('DRAFT', 'PENDING_REVIEW', 'ARCHIVED'))
        or (old.status = 'PUBLISHED' and new.status = 'ARCHIVED')
        or (old.status = 'REJECTED' and new.status in ('DRAFT', 'ARCHIVED'))
      ) then
        raise exception 'lesson_template_invalid_transition';
      end if;
      if new.status = 'PUBLISHED' and not private.is_lesson_template_moderator() then
        raise exception 'lesson_template_publish_requires_moderator';
      end if;
    end if;
  end if;

  if new.status = 'PUBLISHED' and (new.visibility <> 'PUBLIC' or new.current_published_revision_id is null) then
    raise exception 'lesson_template_public_pointer_required';
  end if;
  return new;
end;
$$;

drop trigger if exists t_lesson_templates_state on public.lesson_templates;
create trigger t_lesson_templates_state
before insert or update on public.lesson_templates
for each row execute function private.enforce_lesson_template_state();

create or replace function private.enforce_lesson_template_pointer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  revision_template_id uuid;
  revision_status public.lesson_template_status;
begin
  if new.current_published_revision_id is null then
    return new;
  end if;

  select r.template_id, r.status
    into revision_template_id, revision_status
    from public.lesson_template_revisions r
   where r.id = new.current_published_revision_id;

  if revision_template_id is null
     or revision_template_id <> new.id
     or revision_status <> 'PUBLISHED'::public.lesson_template_status then
    raise exception 'lesson_template_current_revision_invalid';
  end if;
  return new;
end;
$$;

drop trigger if exists t_lesson_templates_pointer on public.lesson_templates;
create trigger t_lesson_templates_pointer
before insert or update of current_published_revision_id, status on public.lesson_templates
for each row execute function private.enforce_lesson_template_pointer();

create or replace function private.enforce_lesson_template_revision_state()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.status = 'PUBLISHED'::public.lesson_template_status
       and exists (select 1 from public.lesson_templates t where t.id = old.template_id) then
      raise exception 'lesson_template_published_revision_immutable';
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' and old.status = 'PUBLISHED'::public.lesson_template_status then
    raise exception 'lesson_template_published_revision_immutable';
  end if;

  if tg_op = 'UPDATE' and new.status is distinct from old.status and current_user not in ('postgres', 'service_role') then
    if not (
      (old.status = 'DRAFT' and new.status in ('PENDING_REVIEW', 'ARCHIVED'))
      or (old.status = 'PENDING_REVIEW' and new.status in ('NEEDS_CHANGES', 'PUBLISHED', 'REJECTED', 'DRAFT'))
      or (old.status = 'NEEDS_CHANGES' and new.status in ('DRAFT', 'PENDING_REVIEW', 'ARCHIVED'))
      or (old.status = 'PUBLISHED' and new.status = 'ARCHIVED')
      or (old.status = 'REJECTED' and new.status in ('DRAFT', 'ARCHIVED'))
    ) then
      raise exception 'lesson_template_invalid_revision_transition';
    end if;
  end if;

  if new.status = 'PUBLISHED'::public.lesson_template_status
     and current_user not in ('postgres', 'service_role')
     and not private.is_lesson_template_moderator() then
    raise exception 'lesson_template_publish_requires_moderator';
  end if;
  return new;
end;
$$;

drop trigger if exists t_lesson_template_revisions_state on public.lesson_template_revisions;
create trigger t_lesson_template_revisions_state
before insert or update or delete on public.lesson_template_revisions
for each row execute function private.enforce_lesson_template_revision_state();

create or replace function private.update_lesson_template_revision_pointers()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'DRAFT'::public.lesson_template_status
     or new.status = 'NEEDS_CHANGES'::public.lesson_template_status then
    update public.lesson_templates
       set latest_draft_revision_id = new.id
     where id = new.template_id;
  end if;
  return new;
end;
$$;

drop trigger if exists t_lesson_template_revision_pointer on public.lesson_template_revisions;
create trigger t_lesson_template_revision_pointer
after insert or update of status on public.lesson_template_revisions
for each row execute function private.update_lesson_template_revision_pointers();

-- Public/owner/moderator reads are separated from mutation policies.  The
-- server-side BFF still projects only safe columns for public responses.
alter table public.lesson_templates enable row level security;
alter table public.lesson_template_revisions enable row level security;
alter table public.template_use_events enable row level security;
alter table public.template_saves enable row level security;
alter table public.template_reports enable row level security;
alter table public.template_moderation_events enable row level security;
alter table public.contributor_stats enable row level security;
alter table public.grade_subject_catalog enable row level security;

drop policy if exists template_read on public.lesson_templates;
create policy template_read on public.lesson_templates for select to anon, authenticated
using (
  (status = 'PUBLISHED'::public.lesson_template_status and visibility = 'PUBLIC'::public.lesson_template_visibility and current_published_revision_id is not null)
  or (source_type = 'OFFICIAL'::public.lesson_template_source_type and private.is_org_member(organization_id))
  or (owner_user_id = (select auth.uid()) and private.is_org_member(organization_id))
  or private.is_lesson_template_moderator()
);

drop policy if exists template_insert on public.lesson_templates;
create policy template_insert on public.lesson_templates for insert to authenticated
with check (
  (private.is_lesson_template_moderator() and private.is_org_member(organization_id))
  or (
    private.is_org_member(organization_id)
    and owner_user_id = (select auth.uid())
    and status = 'DRAFT'::public.lesson_template_status
    and visibility = 'PRIVATE'::public.lesson_template_visibility
  )
);

drop policy if exists template_update on public.lesson_templates;
create policy template_update on public.lesson_templates for update to authenticated
using (
  (private.is_lesson_template_moderator() and private.is_org_member(organization_id))
  or (private.is_org_member(organization_id) and owner_user_id = (select auth.uid()))
)
with check (
  (private.is_lesson_template_moderator() and private.is_org_member(organization_id))
  or (private.is_org_member(organization_id) and owner_user_id = (select auth.uid()))
);

drop policy if exists template_delete on public.lesson_templates;
create policy template_delete on public.lesson_templates for delete to authenticated
using (
  private.is_lesson_template_moderator()
  or owner_user_id = (select auth.uid())
  or private.has_org_role(organization_id, array['owner','admin']::public.org_role[])
);

create policy lesson_template_revision_public_read on public.lesson_template_revisions for select to anon, authenticated
using (
  status = 'PUBLISHED'::public.lesson_template_status
  and exists (
    select 1 from public.lesson_templates t
     where t.id = template_id
       and t.current_published_revision_id = id
       and t.visibility = 'PUBLIC'::public.lesson_template_visibility
       and t.status = 'PUBLISHED'::public.lesson_template_status
  )
);
create policy lesson_template_revision_owner_read on public.lesson_template_revisions for select to authenticated
using (
  exists (
    select 1 from public.lesson_templates t
     where t.id = template_id
       and private.is_org_member(t.organization_id)
       and t.owner_user_id = (select auth.uid())
  )
  or private.is_lesson_template_moderator()
);
create policy lesson_template_revision_insert on public.lesson_template_revisions for insert to authenticated
with check (
  created_by = (select auth.uid())
  and exists (
    select 1 from public.lesson_templates t
     where t.id = template_id
       and private.is_org_member(t.organization_id)
       and (t.owner_user_id = (select auth.uid()) or private.is_lesson_template_moderator())
  )
  and status = 'DRAFT'::public.lesson_template_status
);
create policy lesson_template_revision_update on public.lesson_template_revisions for update to authenticated
using (
  exists (
    select 1 from public.lesson_templates t
     where t.id = template_id
       and private.is_org_member(t.organization_id)
       and (t.owner_user_id = (select auth.uid()) or private.is_lesson_template_moderator())
  )
)
with check (
  exists (
    select 1 from public.lesson_templates t
     where t.id = template_id
       and private.is_org_member(t.organization_id)
       and (t.owner_user_id = (select auth.uid()) or private.is_lesson_template_moderator())
  )
);
create policy lesson_template_revision_delete on public.lesson_template_revisions for delete to authenticated
using (
  status <> 'PUBLISHED'::public.lesson_template_status
  and exists (
    select 1 from public.lesson_templates t
     where t.id = template_id
       and private.is_org_member(t.organization_id)
       and (t.owner_user_id = (select auth.uid()) or private.is_lesson_template_moderator())
  )
);

revoke all on public.template_use_events from anon, authenticated;
revoke all on public.template_moderation_events from anon, authenticated;
grant select on public.template_moderation_events to authenticated;
create policy template_moderation_events_read on public.template_moderation_events for select to authenticated
using (private.is_lesson_template_moderator());

grant select on public.template_saves to authenticated;
grant insert, delete on public.template_saves to authenticated;
create policy template_saves_read on public.template_saves for select to authenticated
using (user_id = (select auth.uid()));
create policy template_saves_insert on public.template_saves for insert to authenticated
with check (
  user_id = (select auth.uid())
  and exists (
    select 1 from public.lesson_templates t
     where t.id = template_id
       and t.status = 'PUBLISHED'::public.lesson_template_status
       and t.visibility = 'PUBLIC'::public.lesson_template_visibility
  )
);
create policy template_saves_delete on public.template_saves for delete to authenticated
using (user_id = (select auth.uid()));

grant insert, select on public.template_reports to authenticated;
create policy template_reports_insert on public.template_reports for insert to authenticated
with check (
  reporter_id = (select auth.uid())
  and exists (
    select 1 from public.lesson_templates t
     where t.id = template_id
       and t.status = 'PUBLISHED'::public.lesson_template_status
       and t.visibility = 'PUBLIC'::public.lesson_template_visibility
  )
);
create policy template_reports_read on public.template_reports for select to authenticated
using (reporter_id = (select auth.uid()) or private.is_lesson_template_moderator());

grant select on public.contributor_stats to anon, authenticated;
create policy contributor_stats_read on public.contributor_stats for select to anon, authenticated
using (private.is_lesson_template_moderator() or user_id = (select auth.uid()));

grant select on public.grade_subject_catalog to anon, authenticated;
create policy grade_subject_catalog_read on public.grade_subject_catalog for select to anon, authenticated
using (active);

grant all on public.lesson_template_revisions, public.template_use_events,
  public.template_saves, public.template_reports, public.template_moderation_events,
  public.contributor_stats, public.grade_subject_catalog to service_role;

create or replace function public.use_lesson_template(
  p_template_id uuid,
  p_idempotency_key text
)
returns table (
  lesson_plan_id uuid,
  template_id uuid,
  revision_id uuid,
  event_id uuid,
  replayed boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := (select auth.uid());
  target_org_id uuid;
  template_row public.lesson_templates%rowtype;
  revision_row public.lesson_template_revisions%rowtype;
  existing_event public.template_use_events%rowtype;
  new_lesson_id uuid;
  new_version_id uuid;
  new_event_id uuid;
begin
  if caller_id is null then
    raise exception 'lesson_template_auth_required';
  end if;
  if p_template_id is null or p_idempotency_key is null or char_length(trim(p_idempotency_key)) not between 1 and 200 then
    raise exception 'lesson_template_invalid_use_request';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(caller_id::text || ':' || p_template_id::text || ':' || trim(p_idempotency_key), 0));

  select organization_id into target_org_id
    from public.organization_members
   where user_id = caller_id
   order by created_at, organization_id
   limit 1;
  if target_org_id is null then
    raise exception 'lesson_template_organization_required';
  end if;

  select * into template_row
    from public.lesson_templates
   where id = p_template_id
   for update;
  if not found then
    raise exception 'lesson_template_not_found';
  end if;

  if not (
    (template_row.status = 'PUBLISHED'::public.lesson_template_status and template_row.visibility = 'PUBLIC'::public.lesson_template_visibility)
    or exists (
      select 1 from public.organization_members m
       where m.organization_id = template_row.organization_id
         and m.user_id = caller_id
         and template_row.owner_user_id = caller_id
    )
  ) then
    raise exception 'lesson_template_not_found';
  end if;

  select * into revision_row
    from public.lesson_template_revisions r
   where r.id = template_row.current_published_revision_id
     and r.template_id = template_row.id
     and status = 'PUBLISHED'::public.lesson_template_status
   for update;
  if not found or jsonb_typeof(revision_row.structured_content) <> 'object' or revision_row.structured_content ->> 'schemaVersion' <> 'lesson-plan-v1' then
    raise exception 'lesson_template_revision_not_ready';
  end if;

  select event.* into existing_event
    from public.template_use_events event
   where event.user_id = caller_id
     and event.template_id = template_row.id
     and event.idempotency_key = trim(p_idempotency_key);
  if found then
    return query select existing_event.cloned_lesson_plan_id, existing_event.template_id,
      existing_event.revision_id, existing_event.id, true;
    return;
  end if;

  insert into public.lesson_plans (
    organization_id, owner_user_id, title, grade_id, subject_id,
    education_level_code, duration_minutes, status, input_config,
    working_content, working_schema_version, working_revision,
    origin_type, origin_template_id, origin_template_revision_id
  ) values (
    target_org_id, caller_id, coalesce(nullif(trim(template_row.title), ''), template_row.name),
    template_row.grade_id, template_row.subject_id, template_row.education_level_code,
    template_row.duration_minutes, 'draft'::public.lesson_status,
    jsonb_build_object('origin', 'lesson_template'), revision_row.structured_content,
    'lesson-plan-v1', 1, 'LESSON_TEMPLATE', template_row.id, revision_row.id
  ) returning id into new_lesson_id;

  insert into public.lesson_plan_versions (
    lesson_plan_id, version_number, content, source_snapshot
  ) values (
    new_lesson_id, 1, revision_row.structured_content,
    jsonb_build_object('origin_type', 'LESSON_TEMPLATE', 'origin_template_id', template_row.id, 'origin_template_revision_id', revision_row.id)
  ) returning id into new_version_id;

  update public.lesson_plans
     set current_version_id = new_version_id
   where id = new_lesson_id;

  insert into public.template_use_events (template_id, revision_id, user_id, cloned_lesson_plan_id, idempotency_key)
  values (template_row.id, revision_row.id, caller_id, new_lesson_id, trim(p_idempotency_key))
  returning id into new_event_id;

  return query select new_lesson_id, template_row.id, revision_row.id, new_event_id, false;
end;
$$;

revoke all on function public.use_lesson_template(uuid, text) from public, anon, authenticated;
grant execute on function public.use_lesson_template(uuid, text) to authenticated, service_role;
