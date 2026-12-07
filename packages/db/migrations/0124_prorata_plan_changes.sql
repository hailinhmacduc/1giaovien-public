-- Preserve the paid value behind each prepaid entitlement period so an
-- immediate upgrade can convert unused value into target-plan time.
alter table public.subscription_periods
  add column if not exists paid_amount bigint check (paid_amount is null or paid_amount >= 0),
  add column if not exists billing_order_id uuid references public.billing_orders(id) on delete set null;

create index if not exists subscription_periods_billing_order_idx
  on public.subscription_periods (billing_order_id)
  where billing_order_id is not null;

-- Every paid period created after this migration records the order that paid
-- for it. Legacy/trial periods remain nullable and use the catalog price as a
-- conservative fallback when an upgrade is calculated.
create or replace function public.billing_activate_order(
  p_billing_order_id uuid,
  p_provider text,
  p_provider_event_id text,
  p_provider_transaction_id text,
  p_event_type text,
  p_amount bigint,
  p_currency text,
  p_payload jsonb,
  p_paid_at timestamptz default now()
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  order_row public.billing_orders%rowtype;
  sub public.subscriptions%rowtype;
  source_period public.subscription_periods%rowtype;
  event_id uuid;
  effective_paid_at timestamptz := least(coalesce(p_paid_at, now()), now());
  target_period_end timestamptz;
  target_cycle_end timestamptz;
  source_period_start timestamptz;
  source_period_end timestamptz;
  old_plan text;
  old_rank integer;
  target_plan text;
  target_rank integer;
  target_seat_limit integer;
  source_price_amount bigint;
  source_paid_amount bigint;
  target_price_amount bigint;
  source_cycle_seconds numeric;
  remaining_seconds numeric;
  target_cycle_seconds numeric;
  credit_seconds bigint := 0;
  start_next_period boolean := false;
begin
  select * into order_row
    from public.billing_orders
   where id = p_billing_order_id
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'ORDER_NOT_FOUND');
  end if;

  insert into public.payment_events (
    provider, provider_event_id, provider_transaction_id, billing_order_id,
    event_type, payload, verified, processed_at
  ) values (
    p_provider, p_provider_event_id, p_provider_transaction_id,
    p_billing_order_id, p_event_type, coalesce(p_payload, '{}'::jsonb), false, now()
  )
  on conflict (provider, provider_event_id) do nothing
  returning id into event_id;
  if event_id is null then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;

  if order_row.expires_at <= now() and order_row.status in ('CREATED', 'PENDING') then
    update public.billing_orders set status = 'EXPIRED', updated_at = now() where id = order_row.id;
    update public.payment_events set verified = true, processed_at = now() where id = event_id;
    return jsonb_build_object('ok', false, 'error', 'ORDER_EXPIRED');
  end if;
  if p_currency <> order_row.currency or p_amount <> order_row.final_amount then
    update public.payment_events set verified = false, processed_at = now() where id = event_id;
    return jsonb_build_object('ok', false, 'error', 'PAYMENT_AMOUNT_MISMATCH');
  end if;
  if upper(p_event_type) in ('FAILED', 'PAYMENT_FAILED', 'CANCELED', 'CANCELLED') then
    update public.billing_orders
       set status = 'FAILED', failure_reason = upper(p_event_type), updated_at = now()
     where id = order_row.id and status in ('CREATED', 'PENDING');
    update public.payment_events set verified = true, processed_at = now() where id = event_id;
    return jsonb_build_object('ok', false, 'failed', true, 'order_status', 'FAILED');
  end if;
  if upper(p_event_type) not in ('PAID', 'PAYMENT_SUCCEEDED', 'SUCCESS') then
    update public.payment_events set verified = true, processed_at = now() where id = event_id;
    return jsonb_build_object('ok', true, 'pending', true, 'order_status', order_row.status);
  end if;
  if order_row.status = 'PAID' then
    update public.payment_events set verified = true, processed_at = now() where id = event_id;
    return jsonb_build_object('ok', true, 'already_paid', true, 'order_id', order_row.id);
  end if;
  if order_row.status not in ('CREATED', 'PENDING') then
    update public.payment_events set verified = true, processed_at = now() where id = event_id;
    return jsonb_build_object('ok', false, 'error', 'ORDER_NOT_PAYABLE', 'order_status', order_row.status);
  end if;

  select p.key, p.sort_order, p.seat_limit
    into target_plan, target_rank, target_seat_limit
    from public.billing_plans p
   where p.id = order_row.target_plan_id;
  if target_plan = 'TEAM'
     and (select count(*) from public.organization_members where organization_id = order_row.team_id) > target_seat_limit then
    raise exception 'TEAM_SEAT_LIMIT' using errcode = 'P0001';
  end if;

  select * into sub from public.subscriptions where team_id = order_row.team_id for update;
  if sub.id is not null then
    select p.key, p.sort_order into old_plan, old_rank
      from public.billing_plans p where p.id = sub.plan_id;
    start_next_period := sub.status in ('ACTIVE', 'PAST_DUE')
      and sub.current_period_end > effective_paid_at
      and not (
        target_rank > old_rank
        or (target_plan = old_plan and sub.billing_cycle = 'MONTHLY' and order_row.billing_cycle = 'ANNUAL')
      );
  end if;

  if start_next_period then
    if sub.scheduled_order_id is not null then
      raise exception 'PLAN_CHANGE_PENDING' using errcode = 'P0001';
    end if;
    update public.subscriptions
       set scheduled_plan_id = order_row.target_plan_id,
           scheduled_price_id = order_row.target_price_id,
           scheduled_billing_cycle = order_row.billing_cycle,
           scheduled_change_at = sub.current_period_end,
           scheduled_order_id = order_row.id,
           scheduled_source = 'PAYMENT',
           cancel_at_period_end = false,
           provider_subscription_id = coalesce(p_provider_transaction_id, provider_subscription_id),
           updated_at = now()
     where id = sub.id
     returning * into sub;
    update public.billing_orders
       set status = 'PAID', paid_at = effective_paid_at,
           activation_at = sub.current_period_end,
           provider = p_provider,
           provider_checkout_id = coalesce(provider_checkout_id, p_provider_event_id),
           updated_at = now()
     where id = order_row.id;
    update public.promo_reservations set status = 'CONSUMED'
     where billing_order_id = order_row.id and status = 'RESERVED';
    if order_row.promo_code_id is not null then
      insert into public.promo_redemptions (promo_code_id, billing_order_id, user_id, discount_amount)
      values (order_row.promo_code_id, order_row.id, order_row.user_id, order_row.discount_amount)
      on conflict (billing_order_id) do nothing;
    end if;
    update public.payment_events set verified = true, processed_at = now() where id = event_id;
    insert into public.billing_audit_logs (
      actor_user_id, subject_user_id, subscription_id, billing_order_id, action, metadata
    ) values (
      null, order_row.user_id, sub.id, order_row.id, 'PAYMENT_VERIFIED_SCHEDULED',
      jsonb_build_object('provider', p_provider, 'provider_event_id', p_provider_event_id,
        'old_plan', old_plan, 'new_plan', target_plan, 'activation_at', sub.current_period_end)
    );
    return jsonb_build_object('ok', true, 'scheduled', true, 'order_id', order_row.id,
      'subscription_id', sub.id, 'plan_key', target_plan, 'activation_at', sub.current_period_end);
  end if;

  target_cycle_end := case
    when order_row.billing_cycle = 'ANNUAL' then effective_paid_at + interval '1 year'
    else effective_paid_at + interval '1 month'
  end;
  target_period_end := target_cycle_end;

  -- An upgrade converts only the still-unused value of the currently paid
  -- period. Quotas are deliberately reset by billing_initialize... for the
  -- target plan; unused source units are not carried over.
  if sub.id is not null
     and sub.status in ('ACTIVE', 'PAST_DUE')
     and sub.current_period_end > effective_paid_at
     and (target_rank > old_rank or (target_plan = old_plan and sub.billing_cycle = 'MONTHLY' and order_row.billing_cycle = 'ANNUAL')) then
    select * into source_period
      from public.subscription_periods
     where subscription_id = sub.id and status = 'ACTIVE'
     order by period_end desc
     limit 1
     for update;
    source_period_start := coalesce(source_period.period_start, sub.current_period_start);
    source_period_end := coalesce(source_period.period_end, sub.current_period_end);
    select amount into source_price_amount from public.billing_prices where id = sub.price_id;
    select amount into target_price_amount from public.billing_prices where id = order_row.target_price_id;
    source_paid_amount := coalesce(source_period.paid_amount, source_price_amount, 0);
    source_cycle_seconds := extract(epoch from (source_period_end - source_period_start));
    remaining_seconds := greatest(0, extract(epoch from (source_period_end - effective_paid_at)));
    target_cycle_seconds := extract(epoch from (target_cycle_end - effective_paid_at));
    if source_paid_amount > 0 and target_price_amount > 0
       and source_cycle_seconds > 0 and target_cycle_seconds > 0 then
      credit_seconds := floor((source_paid_amount::numeric * remaining_seconds * target_cycle_seconds)
        / (source_cycle_seconds * target_price_amount::numeric));
      target_period_end := target_cycle_end + (credit_seconds * interval '1 second');
    end if;
  end if;

  if sub.id is null then
    insert into public.subscriptions (
      owner_user_id, team_id, plan_id, price_id, billing_cycle, status,
      current_period_start, current_period_end, activation_source, provider_subscription_id
    ) values (
      order_row.user_id, order_row.team_id, order_row.target_plan_id,
      order_row.target_price_id, order_row.billing_cycle, 'ACTIVE',
      effective_paid_at, target_period_end, 'PAYMENT', p_provider_transaction_id
    ) returning * into sub;
  else
    update public.subscription_periods set status = 'CLOSED'
     where subscription_id = sub.id and status = 'ACTIVE';
    update public.subscriptions
       set owner_user_id = order_row.user_id,
           plan_id = order_row.target_plan_id,
           price_id = order_row.target_price_id,
           billing_cycle = order_row.billing_cycle,
           status = 'ACTIVE',
           current_period_start = effective_paid_at,
           current_period_end = target_period_end,
           cancel_at_period_end = false,
           scheduled_plan_id = null,
           scheduled_price_id = null,
           scheduled_billing_cycle = null,
           scheduled_change_at = null,
           scheduled_order_id = null,
           scheduled_source = null,
           activation_source = 'PAYMENT',
           provider_subscription_id = coalesce(p_provider_transaction_id, provider_subscription_id),
           updated_at = now()
     where id = sub.id
     returning * into sub;
  end if;
  perform public.billing_initialize_subscription_period(sub.id);
  update public.subscription_periods
     set paid_amount = order_row.final_amount,
         billing_order_id = order_row.id
   where subscription_id = sub.id
     and period_start = effective_paid_at
     and status = 'ACTIVE';

  update public.billing_orders
     set status = 'PAID', paid_at = effective_paid_at, activation_at = effective_paid_at,
         provider = p_provider,
         provider_checkout_id = coalesce(provider_checkout_id, p_provider_event_id),
         updated_at = now()
   where id = order_row.id;
  update public.promo_reservations set status = 'CONSUMED'
   where billing_order_id = order_row.id and status = 'RESERVED';
  if order_row.promo_code_id is not null then
    insert into public.promo_redemptions (promo_code_id, billing_order_id, user_id, discount_amount)
    values (order_row.promo_code_id, order_row.id, order_row.user_id, order_row.discount_amount)
    on conflict (billing_order_id) do nothing;
  end if;
  update public.payment_events set verified = true, processed_at = now() where id = event_id;
  insert into public.billing_audit_logs (
    actor_user_id, subject_user_id, subscription_id, billing_order_id, action, metadata
  ) values (
    null, order_row.user_id, sub.id, order_row.id, 'PAYMENT_VERIFIED_ACTIVATED',
    jsonb_build_object('provider', p_provider, 'provider_event_id', p_provider_event_id,
      'old_plan', old_plan, 'new_plan', target_plan, 'credit_seconds', credit_seconds,
      'period_end', target_period_end)
  );
  return jsonb_build_object('ok', true, 'activated', true, 'order_id', order_row.id,
    'subscription_id', sub.id, 'plan_key', target_plan, 'period_end', target_period_end,
    'activation_at', effective_paid_at, 'credit_seconds', credit_seconds);
end;
$$;

create or replace function public.billing_apply_scheduled_changes()
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  row_item public.subscriptions%rowtype;
  applied integer := 0;
  next_end timestamptz;
  scheduled_amount bigint;
begin
  for row_item in
    select * from public.subscriptions
     where status in ('ACTIVE', 'PAST_DUE')
       and current_period_end is not null
       and current_period_end <= now()
     for update skip locked
  loop
    update public.subscription_periods
       set status = 'CLOSED'
     where subscription_id = row_item.id and status = 'ACTIVE' and period_end <= now();
    if row_item.cancel_at_period_end then
      update public.subscriptions set status = 'CANCELED', updated_at = now() where id = row_item.id;
    elsif row_item.scheduled_plan_id is not null
      and row_item.scheduled_price_id is not null
      and row_item.scheduled_billing_cycle is not null
      and (
        (row_item.scheduled_source = 'PAYMENT' and row_item.scheduled_order_id is not null)
        or (row_item.scheduled_source = 'REFERRAL' and row_item.scheduled_order_id is null)
      ) then
      next_end := case
        when row_item.scheduled_billing_cycle = 'ANNUAL' then row_item.current_period_end + interval '1 year'
        else row_item.current_period_end + interval '1 month'
      end;
      if row_item.scheduled_order_id is not null then
        select final_amount into scheduled_amount
          from public.billing_orders
         where id = row_item.scheduled_order_id and status = 'PAID';
      else
        scheduled_amount := null;
      end if;
      update public.subscriptions
         set plan_id = row_item.scheduled_plan_id,
             price_id = row_item.scheduled_price_id,
             billing_cycle = row_item.scheduled_billing_cycle,
             current_period_start = row_item.current_period_end,
             current_period_end = next_end,
             scheduled_plan_id = null,
             scheduled_price_id = null,
             scheduled_billing_cycle = null,
             scheduled_change_at = null,
             scheduled_order_id = null,
             scheduled_source = null,
             status = 'ACTIVE',
             activation_source = case when row_item.scheduled_order_id is not null then 'PAYMENT' else activation_source end,
             updated_at = now()
       where id = row_item.id;
      perform public.billing_initialize_subscription_period(row_item.id);
      update public.subscription_periods
         set paid_amount = scheduled_amount,
             billing_order_id = row_item.scheduled_order_id
       where subscription_id = row_item.id
         and period_start = row_item.current_period_end
         and status = 'ACTIVE';
    else
      update public.subscriptions set status = 'EXPIRED', updated_at = now() where id = row_item.id;
    end if;
    applied := applied + 1;
  end loop;
  return applied;
end;
$$;

revoke all on function public.billing_activate_order(uuid, text, text, text, text, bigint, text, jsonb, timestamptz) from public, anon, authenticated;
revoke all on function public.billing_apply_scheduled_changes() from public, anon, authenticated;
grant execute on function public.billing_activate_order(uuid, text, text, text, text, bigint, text, jsonb, timestamptz) to service_role, postgres;
grant execute on function public.billing_apply_scheduled_changes() to service_role, postgres;

notify pgrst, 'reload schema';
