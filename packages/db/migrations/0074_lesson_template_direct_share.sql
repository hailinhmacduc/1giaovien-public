-- Direct teacher sharing with an atomic, Vietnam-calendar monthly quota.
-- Historical moderation tables/columns remain untouched; this contract is the
-- only publication path used by the new teacher contribution flow.

create table if not exists public.lesson_template_share_events (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  template_id uuid not null references public.lesson_templates(id) on delete cascade,
  revision_id uuid not null references public.lesson_template_revisions(id) on delete cascade,
  period_start date not null,
  created_at timestamptz not null default now(),
  constraint lesson_template_share_events_one_template unique (template_id)
);

create index if not exists lesson_template_share_events_owner_period_idx
  on public.lesson_template_share_events (owner_user_id, period_start, created_at desc);
create index if not exists lesson_template_share_events_revision_idx
  on public.lesson_template_share_events (revision_id);

alter table public.lesson_template_share_events enable row level security;
revoke all on public.lesson_template_share_events from public, anon, authenticated;
grant all on public.lesson_template_share_events to service_role;

create or replace function public.share_lesson_template(
  p_owner_user_id uuid,
  p_template_id uuid,
  p_revision_id uuid
)
returns table (
  template_id uuid,
  revision_id uuid,
  status public.lesson_template_status,
  visibility public.lesson_template_visibility,
  quota_used integer,
  quota_limit integer,
  period_start date,
  replayed boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  template_row public.lesson_templates%rowtype;
  revision_row public.lesson_template_revisions%rowtype;
  existing_event public.lesson_template_share_events%rowtype;
  quota_used_count integer;
  quota_limit_count constant integer := 10;
  period_start_date date := date_trunc('month', now() at time zone 'Asia/Ho_Chi_Minh')::date;
begin
  if p_owner_user_id is null or p_template_id is null or p_revision_id is null then
    raise exception 'lesson_template_invalid_share_request';
  end if;

  -- The BFF passes the authenticated user id and the row check below prevents
  -- a caller from spending another teacher's quota.  Serialize all shares for
  -- one owner/month before counting or inserting an event.
  perform pg_advisory_xact_lock(hashtextextended(
    'lesson-template-share:' || p_owner_user_id::text || ':' || period_start_date::text,
    0
  ));

  select *
    into template_row
    from public.lesson_templates
   where id = p_template_id
   for update;
  if not found
     or template_row.owner_user_id <> p_owner_user_id
     or template_row.source_type <> 'COMMUNITY'::public.lesson_template_source_type then
    raise exception 'lesson_template_not_found';
  end if;

  select *
    into revision_row
    from public.lesson_template_revisions
   where id = p_revision_id
     and template_id = p_template_id
   for update;
  if not found then
    raise exception 'lesson_template_not_found';
  end if;

  select *
    into existing_event
    from public.lesson_template_share_events
   where template_id = p_template_id;
  if found then
    if existing_event.owner_user_id <> p_owner_user_id
       or existing_event.revision_id <> p_revision_id
       or template_row.status <> 'PUBLISHED'::public.lesson_template_status
       or template_row.visibility <> 'PUBLIC'::public.lesson_template_visibility
       or template_row.current_published_revision_id <> p_revision_id
       or revision_row.status <> 'PUBLISHED'::public.lesson_template_status then
      raise exception 'lesson_template_invalid_transition';
    end if;

    select count(*)::integer
      into quota_used_count
      from public.lesson_template_share_events
     where owner_user_id = p_owner_user_id
       and period_start = period_start_date;
    return query
      select p_template_id, p_revision_id, template_row.status,
        template_row.visibility, quota_used_count, quota_limit_count,
        period_start_date, true;
    return;
  end if;

  if revision_row.status not in (
      'DRAFT'::public.lesson_template_status,
      'NEEDS_CHANGES'::public.lesson_template_status
    )
    or template_row.status = 'ARCHIVED'::public.lesson_template_status
    or template_row.status = 'REJECTED'::public.lesson_template_status
    or jsonb_typeof(revision_row.structured_content) <> 'object'
    or revision_row.structured_content ->> 'schemaVersion' <> 'lesson-plan-v1' then
    raise exception 'lesson_template_revision_not_ready';
  end if;

  select count(*)::integer
    into quota_used_count
    from public.lesson_template_share_events
   where owner_user_id = p_owner_user_id
     and period_start = period_start_date;
  if quota_used_count >= quota_limit_count then
    raise exception 'lesson_template_share_quota_exceeded';
  end if;

  insert into public.lesson_template_share_events (
    owner_user_id, template_id, revision_id, period_start
  ) values (
    p_owner_user_id, p_template_id, p_revision_id, period_start_date
  );
  quota_used_count := quota_used_count + 1;

  update public.lesson_template_revisions
     set status = 'PUBLISHED'::public.lesson_template_status,
         submitted_at = coalesce(submitted_at, now()),
         published_at = now()
   where id = p_revision_id;

  update public.lesson_templates
     set status = 'PUBLISHED'::public.lesson_template_status,
         visibility = 'PUBLIC'::public.lesson_template_visibility,
         current_published_revision_id = p_revision_id,
         latest_draft_revision_id = null,
         published_at = now()
   where id = p_template_id;

  return query
    select p_template_id, p_revision_id,
      'PUBLISHED'::public.lesson_template_status,
      'PUBLIC'::public.lesson_template_visibility,
      quota_used_count, quota_limit_count, period_start_date, false;
end;
$$;

create or replace function public.get_lesson_template_share_quota(
  p_owner_user_id uuid
)
returns table (
  used integer,
  quota_limit integer,
  period_start date
)
language sql
security definer
set search_path = ''
as $$
  select count(*)::integer,
    10,
    date_trunc('month', now() at time zone 'Asia/Ho_Chi_Minh')::date
    from public.lesson_template_share_events
   where owner_user_id = p_owner_user_id
     and period_start = date_trunc('month', now() at time zone 'Asia/Ho_Chi_Minh')::date;
$$;

revoke all on function public.share_lesson_template(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.get_lesson_template_share_quota(uuid) from public, anon, authenticated;
grant execute on function public.share_lesson_template(uuid, uuid, uuid) to service_role;
grant execute on function public.get_lesson_template_share_quota(uuid) to service_role;

comment on table public.lesson_template_share_events is
  'Append-only quota ledger: one successful community-template share per template.';
comment on function public.share_lesson_template(uuid, uuid, uuid) is
  'Atomically checks the Vietnam-month teacher quota and publishes a canonical community lesson template.';
