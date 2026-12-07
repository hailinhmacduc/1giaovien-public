-- Private, short-lived source files used to create one reviewed lesson-plan
-- version before entering the existing slide derivative pipeline.

alter table public.lesson_plans
  add column source_mode text not null default 'authored';

alter table public.lesson_plans
  add constraint lesson_plans_source_mode_check
  check (source_mode in ('authored', 'slide_intake'));

create index lesson_plans_source_mode_idx
  on public.lesson_plans (organization_id, source_mode, updated_at desc);

create table public.slide_intakes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'uploading'
    check (status in ('uploading','queued','processing','ready','failed','finalized','cleanup_pending','expired')),
  filename text not null check (char_length(trim(filename)) between 1 and 255),
  mime_type text not null check (
    mime_type in (
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'text/plain'
    )
  ),
  size_bytes bigint not null check (size_bytes between 1 and 20971520),
  content_sha256 text not null check (content_sha256 ~ '^[0-9a-f]{64}$'),
  storage_path text unique,
  upload_idempotency_key text not null,
  extracted_text text,
  analysis jsonb,
  confirmed_brief jsonb,
  analysis_revision integer not null default 0 check (analysis_revision >= 0),
  lesson_plan_id uuid references public.lesson_plans(id),
  lesson_plan_version_id uuid references public.lesson_plan_versions(id),
  error_code text,
  processing_token uuid,
  processing_started_at timestamptz,
  cleanup_token uuid,
  cleanup_started_at timestamptz,
  cleaned_at timestamptz,
  expires_at timestamptz not null default (now() + interval '7 days'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, owner_user_id, upload_idempotency_key),
  check (expires_at = created_at + interval '7 days')
);

create index slide_intakes_owner_updated_idx
  on public.slide_intakes (owner_user_id, updated_at desc);

create index slide_intakes_cleanup_idx
  on public.slide_intakes (expires_at, id)
  where cleaned_at is null
    and status in ('uploading','queued','processing','ready','failed','finalized','cleanup_pending');

create trigger slide_intakes_set_updated_at
  before update on public.slide_intakes
  for each row execute function public.set_updated_at();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'slide-intakes',
  'slide-intakes',
  false,
  20971520,
  array[
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'text/plain'
  ]::text[]
)
on conflict (id) do update set
  name = excluded.name,
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

alter table public.slide_intakes enable row level security;
alter table public.slide_intakes force row level security;

create policy slide_intakes_owner_read
  on public.slide_intakes
  for select
  to authenticated
  using (
    owner_user_id = (select auth.uid())
    and private.is_org_member(organization_id)
  );

create policy slide_intakes_owner_delete
  on public.slide_intakes
  for delete
  to authenticated
  using (
    owner_user_id = (select auth.uid())
    and private.is_org_member(organization_id)
  );

revoke all on public.slide_intakes from public, anon, authenticated;
grant select, delete on public.slide_intakes to authenticated;
grant all on public.slide_intakes to service_role, postgres;

create or replace function public.finalize_slide_intake(
  p_intake_id uuid,
  p_owner_user_id uuid,
  p_analysis_revision integer,
  p_lesson_plan jsonb,
  p_source_snapshot jsonb
)
returns table (lesson_plan_id uuid, lesson_plan_version_id uuid)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  intake public.slide_intakes%rowtype;
  new_lesson_plan_id uuid;
  new_lesson_plan_version_id uuid;
  confirmed jsonb;
begin
  select candidate.* into intake
    from public.slide_intakes candidate
   where candidate.id = p_intake_id
   for update;

  if not found then
    raise exception 'slide_intake_not_found' using errcode = 'P0001';
  end if;
  if intake.owner_user_id is distinct from p_owner_user_id then
    raise exception 'slide_intake_owner_mismatch' using errcode = 'P0001';
  end if;
  if intake.analysis_revision is distinct from p_analysis_revision then
    raise exception 'slide_intake_revision_conflict' using errcode = 'P0001';
  end if;
  if intake.status = 'finalized' then
    if intake.lesson_plan_id is null or intake.lesson_plan_version_id is null then
      raise exception 'slide_intake_finalization_corrupt' using errcode = 'P0001';
    end if;
    return query select intake.lesson_plan_id, intake.lesson_plan_version_id;
    return;
  end if;
  if intake.expires_at <= pg_catalog.now() then
    raise exception 'slide_intake_expired' using errcode = 'P0001';
  end if;
  if intake.status <> 'ready' then
    raise exception 'slide_intake_not_ready' using errcode = 'P0001';
  end if;
  if intake.confirmed_brief is null
     or pg_catalog.jsonb_typeof(intake.confirmed_brief) <> 'object' then
    raise exception 'slide_intake_confirmation_required' using errcode = 'P0001';
  end if;
  if p_lesson_plan is null
     or pg_catalog.jsonb_typeof(p_lesson_plan) <> 'object'
     or p_lesson_plan ->> 'schemaVersion' <> 'lesson-plan-v1' then
    raise exception 'slide_intake_lesson_plan_invalid' using errcode = 'P0001';
  end if;
  if p_source_snapshot is null
     or pg_catalog.jsonb_typeof(p_source_snapshot) <> 'object'
     or p_source_snapshot ->> 'mode' <> 'slide_intake'
     or p_source_snapshot ->> 'intakeId' is distinct from p_intake_id::text then
    raise exception 'slide_intake_source_snapshot_invalid' using errcode = 'P0001';
  end if;

  confirmed := intake.confirmed_brief;
  if (confirmed ->> 'revision')::integer is distinct from p_analysis_revision
     or nullif(pg_catalog.btrim(confirmed ->> 'title'), '') is null
     or nullif(pg_catalog.btrim(confirmed ->> 'subjectId'), '') is null
     or nullif(pg_catalog.btrim(confirmed ->> 'educationLevel'), '') is null then
    raise exception 'slide_intake_confirmation_invalid' using errcode = 'P0001';
  end if;

  insert into public.lesson_plans (
    organization_id,
    owner_user_id,
    title,
    grade_id,
    subject_id,
    education_level_code,
    duration_minutes,
    status,
    input_config,
    working_content,
    working_schema_version,
    working_revision,
    source_mode
  ) values (
    intake.organization_id,
    intake.owner_user_id,
    confirmed ->> 'title',
    (confirmed ->> 'gradeId')::smallint,
    (confirmed ->> 'subjectId')::uuid,
    (confirmed ->> 'educationLevel')::public.education_level_code,
    (confirmed ->> 'durationMinutes')::integer,
    'ready'::public.lesson_status,
    pg_catalog.jsonb_build_object('sourceMode', 'slide_intake', 'intakeId', intake.id),
    p_lesson_plan,
    'lesson-plan-v1',
    1,
    'slide_intake'
  ) returning id into new_lesson_plan_id;

  insert into public.lesson_plan_versions (
    lesson_plan_id,
    version_number,
    content,
    source_snapshot
  ) values (
    new_lesson_plan_id,
    1,
    p_lesson_plan,
    p_source_snapshot
  ) returning id into new_lesson_plan_version_id;

  update public.lesson_plans
     set current_version_id = new_lesson_plan_version_id
   where id = new_lesson_plan_id;

  update public.slide_intakes
     set status = 'finalized',
         lesson_plan_id = new_lesson_plan_id,
         lesson_plan_version_id = new_lesson_plan_version_id,
         error_code = null
   where id = intake.id;

  return query select new_lesson_plan_id, new_lesson_plan_version_id;
end;
$function$;

revoke all on function public.finalize_slide_intake(uuid,uuid,integer,jsonb,jsonb)
  from public, anon, authenticated;
grant execute on function public.finalize_slide_intake(uuid,uuid,integer,jsonb,jsonb)
  to service_role, postgres;

comment on function public.finalize_slide_intake(uuid,uuid,integer,jsonb,jsonb)
  is 'Atomically persists one confirmed slide intake as a ready hidden lesson-plan version; service roles only.';

notify pgrst, 'reload schema';
