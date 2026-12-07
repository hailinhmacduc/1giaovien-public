-- share_lesson_template() has never been able to publish a contribution.
--
-- The function is declared `returns table (template_id uuid, revision_id uuid,
-- status ..., visibility ..., quota_used ..., quota_limit ..., period_start date,
-- replayed boolean)`, so `template_id` and `period_start` exist as PL/pgSQL OUT
-- variables. Three statements in the body referenced those names unqualified while
-- the same names are also columns of the tables being queried, so Postgres aborted
-- with:
--
--   column reference "template_id" is ambiguous
--   DETAIL: It could refer to either a PL/pgSQL variable or a table column.
--
-- Every "Chia sẻ ngay" click therefore returned 500 / internal_error to the teacher
-- and left an orphan DRAFT template behind. Qualify each column with a table alias.
-- Behaviour is otherwise identical to 0074.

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

  select t.*
    into template_row
    from public.lesson_templates t
   where t.id = p_template_id
   for update;
  if not found
     or template_row.owner_user_id <> p_owner_user_id
     or template_row.source_type <> 'COMMUNITY'::public.lesson_template_source_type then
    raise exception 'lesson_template_not_found';
  end if;

  select r.*
    into revision_row
    from public.lesson_template_revisions r
   where r.id = p_revision_id
     and r.template_id = p_template_id
   for update;
  if not found then
    raise exception 'lesson_template_not_found';
  end if;

  select e.*
    into existing_event
    from public.lesson_template_share_events e
   where e.template_id = p_template_id;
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
      from public.lesson_template_share_events e
     where e.owner_user_id = p_owner_user_id
       and e.period_start = period_start_date;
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
    from public.lesson_template_share_events e
   where e.owner_user_id = p_owner_user_id
     and e.period_start = period_start_date;
  if quota_used_count >= quota_limit_count then
    raise exception 'lesson_template_share_quota_exceeded';
  end if;

  insert into public.lesson_template_share_events (
    owner_user_id, template_id, revision_id, period_start
  ) values (
    p_owner_user_id, p_template_id, p_revision_id, period_start_date
  );
  quota_used_count := quota_used_count + 1;

  update public.lesson_template_revisions r
     set status = 'PUBLISHED'::public.lesson_template_status,
         submitted_at = coalesce(r.submitted_at, now()),
         published_at = now()
   where r.id = p_revision_id;

  update public.lesson_templates t
     set status = 'PUBLISHED'::public.lesson_template_status,
         visibility = 'PUBLIC'::public.lesson_template_visibility,
         current_published_revision_id = p_revision_id,
         latest_draft_revision_id = null,
         published_at = now()
   where t.id = p_template_id;

  return query
    select p_template_id, p_revision_id,
      'PUBLISHED'::public.lesson_template_status,
      'PUBLIC'::public.lesson_template_visibility,
      quota_used_count, quota_limit_count, period_start_date, false;
end;
$$;

revoke all on function public.share_lesson_template(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.share_lesson_template(uuid, uuid, uuid) to service_role;
