-- Release a lesson-plan AI quota reservation when its generation run fails.
-- The reservation is created by the web request before queueing so concurrent
-- requests cannot oversubscribe a bucket. This run-scoped settlement makes
-- the reservation temporary: only a persisted, completed lesson keeps it.

create or replace function public.billing_refund_lesson_generation_quota(
  p_generation_run_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  generation_run public.generation_runs%rowtype;
  original public.quota_events%rowtype;
  bucket public.quota_buckets%rowtype;
  refund_key text;
  new_used bigint;
begin
  if p_generation_run_id is null then
    raise exception 'INVALID_GENERATION_RUN_ID' using errcode = 'P0001';
  end if;

  -- Serialize settlement for this run. The completed guard is defensive: a
  -- delayed worker callback must never refund a lesson whose version already
  -- committed successfully.
  select * into generation_run
    from public.generation_runs
   where id = p_generation_run_id
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'RUN_NOT_FOUND');
  end if;
  if generation_run.status = 'completed' then
    return jsonb_build_object('ok', false, 'reason', 'RUN_COMPLETED');
  end if;

  -- The web route uses this stable key when it reserves lesson_plan_ai. Match
  -- both the run idempotency key and lesson resource id so a retry for the
  -- same lesson cannot refund an unrelated attempt.
  select e.* into original
    from public.quota_events e
   where e.event_type = 'CONSUME'
     and e.meter_key = 'lesson_plan_ai'
     and e.user_id = generation_run.user_id
     and e.resource_id = generation_run.lesson_plan_id
     and e.idempotency_key = 'lesson:' || generation_run.lesson_plan_id::text || ':' || generation_run.idempotency_key
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'ORIGINAL_NOT_FOUND');
  end if;

  refund_key := 'refund:' || original.idempotency_key;
  if exists (select 1 from public.quota_events where idempotency_key = refund_key) then
    return jsonb_build_object('ok', true, 'duplicate', true, 'refunded', original.units);
  end if;

  -- A USER bucket is keyed by the run owner; a TEAM bucket is shared and has
  -- a null user_id. There is at most one matching bucket for a subscription
  -- period and meter, and the lock serializes it with concurrent consumes.
  select * into bucket
    from public.quota_buckets b
   where b.subscription_period_id = original.period_id
     and b.meter_key = original.meter_key
     and (b.user_id = original.user_id or b.user_id is null)
   order by case when b.user_id is null then 1 else 0 end
   limit 1
   for update;
  if not found then
    raise exception 'QUOTA_NOT_CONFIGURED' using errcode = 'P0001';
  end if;

  update public.quota_buckets
     set used_units = greatest(0, used_units - original.units)
   where id = bucket.id
   returning used_units into new_used;

  insert into public.quota_events (
    subscription_id, period_id, user_id, meter_key, units, event_type,
    resource_id, idempotency_key, metadata
  ) values (
    original.subscription_id, original.period_id, original.user_id,
    original.meter_key, -original.units, 'REFUND', original.resource_id,
    refund_key,
    jsonb_build_object(
      'original_idempotency_key', original.idempotency_key,
      'generation_run_id', p_generation_run_id
    )
  );

  return jsonb_build_object(
    'ok', true,
    'duplicate', false,
    'refunded', original.units,
    'used', new_used
  );
end;
$$;

revoke all on function public.billing_refund_lesson_generation_quota(uuid)
  from public, anon, authenticated;
grant execute on function public.billing_refund_lesson_generation_quota(uuid)
  to service_role, postgres;
