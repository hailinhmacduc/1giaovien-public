-- Every new Preschool AI request owns a visible plan row from reservation
-- through completion. The run remains the quota/idempotency ledger; the plan
-- is the teacher-facing durable document.
alter table public.preschool_plans
  add column generation_status text not null default 'ready'
    check (generation_status in ('generating','ready','failed')),
  add column generation_source text
    check (generation_source is null or generation_source in ('fake','ai')),
  add column generation_error text
    check (generation_error is null or generation_error ~ '^[a-z0-9_]{1,80}$');

alter table public.preschool_generation_runs
  add column plan_id uuid unique references public.preschool_plans(id) on delete cascade;

create or replace function private.preschool_generation_run_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id <> old.id
    or new.user_id <> old.user_id
    or new.organization_id <> old.organization_id
    or new.subscription_id <> old.subscription_id
    or new.plan_id is distinct from old.plan_id
    or new.input is distinct from old.input
    or new.source <> old.source
    or (old.repair_started_at is not null and new.repair_started_at is distinct from old.repair_started_at)
    or new.created_at <> old.created_at
    or new.expires_at <> old.expires_at
  then
    raise exception 'PRESCHOOL_RUN_IMMUTABLE' using errcode = 'P0001';
  end if;
  if old.status in ('completed', 'failed') and new is distinct from old then
    raise exception 'PRESCHOOL_RUN_TERMINAL' using errcode = 'P0001';
  end if;
  if old.status = 'running' and new.status = 'queued' then
    raise exception 'PRESCHOOL_RUN_STATUS_REGRESSION' using errcode = 'P0001';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create or replace function public.preschool_generation_reserve(
  p_run_id uuid,
  p_user_id uuid,
  p_subscription_id uuid,
  p_input jsonb,
  p_source text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  existing public.preschool_generation_runs%rowtype;
  subscription public.subscriptions%rowtype;
  initial_steps jsonb;
  initial_content jsonb;
begin
  if p_run_id is null or p_user_id is null or p_subscription_id is null
    or p_input is null or jsonb_typeof(p_input) <> 'object'
    or octet_length(p_input::text) > 65536
    or p_source not in ('fake', 'ai')
  then
    raise exception 'PRESCHOOL_RUN_INVALID' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('preschool-generation:' || p_run_id::text, 0)
  );

  select * into existing
    from public.preschool_generation_runs r
   where r.id = p_run_id
   for update;
  if found then
    if existing.user_id <> p_user_id or existing.input is distinct from p_input then
      raise exception 'PRESCHOOL_RUN_CONFLICT' using errcode = 'P0001';
    end if;
    return to_jsonb(existing);
  end if;

  select * into subscription
    from public.subscriptions s
   where s.id = p_subscription_id
     and s.status in ('ACTIVE', 'PAST_DUE')
     and s.current_period_end > now()
   for update;
  if not found then
    raise exception 'SUBSCRIPTION_INACTIVE' using errcode = 'P0001';
  end if;
  if not exists (
    select 1 from public.organization_members m
     where m.organization_id = subscription.team_id and m.user_id = p_user_id
  ) then
    raise exception 'SUBSCRIPTION_MEMBER_REQUIRED' using errcode = 'P0001';
  end if;
  if not exists (
    select 1
      from public.teacher_workspace_settings w
      join public.teacher_profiles p on p.user_id = w.user_id
     where w.user_id = p_user_id
       and w.preschool_enabled
       and not p.onboarding_required
  ) then
    raise exception 'PRESCHOOL_SETUP_REQUIRED' using errcode = 'P0001';
  end if;

  initial_steps := case p_input->>'kind'
    when 'week' then jsonb_build_array(
      jsonb_build_object('title','Thứ hai','description','','teacherSupport','','childExperience','','observationCue',''),
      jsonb_build_object('title','Thứ ba','description','','teacherSupport','','childExperience','','observationCue',''),
      jsonb_build_object('title','Thứ tư','description','','teacherSupport','','childExperience','','observationCue',''),
      jsonb_build_object('title','Thứ năm','description','','teacherSupport','','childExperience','','observationCue',''),
      jsonb_build_object('title','Thứ sáu','description','','teacherSupport','','childExperience','','observationCue','')
    )
    when 'day' then jsonb_build_array(
      jsonb_build_object('title','Đón trẻ','description','','teacherSupport','','childExperience','','observationCue',''),
      jsonb_build_object('title','Hoạt động học và chơi','description','','teacherSupport','','childExperience','','observationCue',''),
      jsonb_build_object('title','Hoạt động ngoài trời hoặc góc','description','','teacherSupport','','childExperience','','observationCue',''),
      jsonb_build_object('title','Ăn, ngủ và vệ sinh','description','','teacherSupport','','childExperience','','observationCue',''),
      jsonb_build_object('title','Hoạt động chiều và trả trẻ','description','','teacherSupport','','childExperience','','observationCue','')
    )
    when 'theme' then jsonb_build_array(
      jsonb_build_object('title','Mục tiêu chủ đề','description','','teacherSupport','','childExperience','','observationCue',''),
      jsonb_build_object('title','Nội dung và hoạt động trọng tâm','description','','teacherSupport','','childExperience','','observationCue',''),
      jsonb_build_object('title','Môi trường giáo dục','description','','teacherSupport','','childExperience','','observationCue',''),
      jsonb_build_object('title','Phối hợp gia đình','description','','teacherSupport','','childExperience','','observationCue','')
    )
    else jsonb_build_array(
      jsonb_build_object('title','Gây hứng thú','description','','teacherSupport','','childExperience','','observationCue',''),
      jsonb_build_object('title','Trải nghiệm & khám phá','description','','teacherSupport','','childExperience','','observationCue',''),
      jsonb_build_object('title','Củng cố & kết thúc','description','','teacherSupport','','childExperience','','observationCue','')
    )
  end;

  initial_content := jsonb_build_object(
    'schemaVersion','preschool-plan-v2',
    'theme',left(coalesce(p_input->>'topic',''),120),
    'domain',p_input->>'domain',
    'durationMinutes',(p_input->>'durationMinutes')::integer,
    'objectives',coalesce(p_input->>'objectives',''),
    'expectedOutcomes',coalesce(p_input->>'expectedOutcomes',''),
    'childContext',coalesce(p_input->>'childContext',''),
    'preparation',coalesce(p_input->>'materials',''),
    'organization',coalesce(p_input->>'organization',''),
    'safetyAndInclusion',coalesce(p_input->>'safetyAndInclusion',''),
    'steps',initial_steps,
    'observations','',
    'familyConnection','',
    'evaluationAndAdjustment',''
  );

  insert into public.preschool_plans(
    id,user_id,title,age_group,kind,content,scheduled_date,scheduled_time,
    generation_status,generation_source,generation_error
  ) values (
    p_run_id,p_user_id,p_input->>'topic',p_input->>'ageGroup',p_input->>'kind',
    initial_content,null,null,'generating',p_source,null
  );

  insert into public.preschool_generation_runs(
    id, user_id, organization_id, subscription_id, plan_id, input, source
  ) values (
    p_run_id, p_user_id, subscription.team_id, p_subscription_id, p_run_id, p_input, p_source
  ) returning * into existing;

  perform public.billing_consume_quota(
    p_subscription_id,
    p_user_id,
    'lesson_plan_ai',
    1,
    'preschool:' || p_user_id::text || ':' || p_run_id::text,
    p_run_id
  );

  return to_jsonb(existing);
end;
$$;

create function private.preschool_generation_sync_plan()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.plan_id is null or new.status is not distinct from old.status then
    return new;
  end if;
  if new.status = 'completed' then
    update public.preschool_plans
       set title = new.result->>'title',
           age_group = new.result->>'ageGroup',
           kind = new.result->>'kind',
           content = new.result->'content',
           scheduled_date = nullif(new.result->>'scheduledDate','')::date,
           scheduled_time = nullif(new.result->>'scheduledTime','')::time,
           generation_status = 'ready',
           generation_error = null
     where id = new.plan_id and user_id = new.user_id;
  elsif new.status = 'failed' then
    update public.preschool_plans
       set generation_status = 'failed', generation_error = new.error
     where id = new.plan_id and user_id = new.user_id;
  end if;
  return new;
end;
$$;
revoke all on function private.preschool_generation_sync_plan()
  from public, anon, authenticated, service_role;

create trigger preschool_generation_sync_plan
after update of status on public.preschool_generation_runs
for each row execute function private.preschool_generation_sync_plan();

notify pgrst, 'reload schema';
