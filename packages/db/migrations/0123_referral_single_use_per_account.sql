-- A referred teacher may redeem one referral only, regardless of which
-- referrer supplied it.  The account lock plus unique index closes the race
-- where two different referral codes could be paid at the same time.

create unique index if not exists billing_referral_rewards_referred_user_unique
  on public.billing_referral_rewards (referred_user_id);

create or replace function public.billing_grant_referral_reward(p_billing_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  order_user_id uuid;
  referral_id uuid;
  referrer_id uuid;
  referrer_team_id uuid;
  subscription_row public.subscriptions%rowtype;
  pro_plan_id uuid;
  pro_price_id uuid;
  previous_plan_key text;
  next_end timestamptz;
  restored_plan_id uuid;
  restored_price_id uuid;
  restored_cycle text;
  reward_id uuid;
begin
  select o.user_id, o.referral_code_id
    into order_user_id, referral_id
    from public.billing_orders o
   where o.id = p_billing_order_id
     and o.status = 'PAID';
  if referral_id is null then
    return jsonb_build_object('ok', true, 'rewarded', false, 'reason', 'NO_REFERRAL');
  end if;

  -- Serialize every referral redemption attempt for the referred account.
  -- This is deliberately before checking/inserting the reward so two
  -- different referrer codes cannot both win a concurrent first purchase.
  perform 1 from auth.users where id = order_user_id for update;
  if not found then
    return jsonb_build_object('ok', true, 'rewarded', false, 'reason', 'REFERRED_ACCOUNT_MISSING');
  end if;

  select c.referrer_user_id into referrer_id
    from public.billing_referral_codes c
   where c.id = referral_id and c.status = 'ACTIVE'
   for update;
  if referrer_id is null or referrer_id = order_user_id then
    return jsonb_build_object('ok', true, 'rewarded', false, 'reason', 'INVALID_REFERRER');
  end if;

  if exists (
    select 1 from public.billing_referral_rewards r
     where r.billing_order_id = p_billing_order_id
        or r.referred_user_id = order_user_id
  ) then
    return jsonb_build_object('ok', true, 'rewarded', false, 'duplicate', true);
  end if;

  select om.organization_id into referrer_team_id
    from public.organization_members om
   where om.user_id = referrer_id and om.role = 'owner'
   order by om.created_at asc
   limit 1;
  if referrer_team_id is null then
    return jsonb_build_object('ok', true, 'rewarded', false, 'reason', 'REFERRER_WORKSPACE_MISSING');
  end if;

  select id into pro_plan_id from public.billing_plans where key = 'PRO' and is_active;
  select pr.id into pro_price_id
    from public.billing_prices pr
    join public.billing_plans p on p.id = pr.plan_id
   where p.key = 'PRO' and pr.billing_cycle = 'MONTHLY' and pr.currency = 'VND' and pr.is_active
   limit 1;
  if pro_plan_id is null or pro_price_id is null then
    raise exception 'REFERRAL_PRO_PLAN_UNAVAILABLE' using errcode = 'P0001';
  end if;

  select * into subscription_row
    from public.subscriptions
   where team_id = referrer_team_id
   for update;

  if subscription_row.id is null then
    insert into public.subscriptions (
      owner_user_id, team_id, plan_id, price_id, billing_cycle, status,
      current_period_start, current_period_end, cancel_at_period_end,
      activation_source, updated_at
    ) values (
      referrer_id, referrer_team_id, pro_plan_id, pro_price_id, 'MONTHLY', 'ACTIVE',
      now(), now() + interval '1 month', false, 'MANUAL', now()
    ) returning * into subscription_row;
  else
    select key into previous_plan_key from public.billing_plans where id = subscription_row.plan_id;
    next_end := greatest(coalesce(subscription_row.current_period_end, now()), now()) + interval '1 month';
    if subscription_row.status in ('ACTIVE', 'PAST_DUE') and subscription_row.current_period_end > now() and previous_plan_key in ('PRO', 'TEAM') then
      update public.subscription_periods
         set status = 'CLOSED'
       where subscription_id = subscription_row.id and status = 'ACTIVE';
      update public.subscriptions
         set current_period_start = now(),
             current_period_end = next_end,
             cancel_at_period_end = subscription_row.cancel_at_period_end,
             scheduled_change_at = case when subscription_row.scheduled_plan_id is not null then next_end else null end,
             activation_source = 'MANUAL',
             updated_at = now()
       where id = subscription_row.id
       returning * into subscription_row;
    else
      restored_plan_id := case when subscription_row.status in ('ACTIVE', 'PAST_DUE') and subscription_row.current_period_end > now() then subscription_row.plan_id else null end;
      restored_price_id := case when restored_plan_id is not null then subscription_row.price_id else null end;
      restored_cycle := case when restored_plan_id is not null then subscription_row.billing_cycle else null end;
      update public.subscription_periods
         set status = 'CLOSED'
       where subscription_id = subscription_row.id and status = 'ACTIVE';
      update public.subscriptions
         set plan_id = pro_plan_id,
             price_id = pro_price_id,
             billing_cycle = 'MONTHLY',
             status = 'ACTIVE',
             current_period_start = now(),
             current_period_end = next_end,
             cancel_at_period_end = subscription_row.cancel_at_period_end,
             scheduled_plan_id = restored_plan_id,
             scheduled_price_id = restored_price_id,
             scheduled_billing_cycle = restored_cycle,
             scheduled_change_at = case when restored_plan_id is not null then next_end else null end,
             activation_source = 'MANUAL',
             updated_at = now()
       where id = subscription_row.id
       returning * into subscription_row;
    end if;
  end if;

  perform public.billing_initialize_subscription_period(subscription_row.id);
  insert into public.billing_referral_rewards (
    referral_code_id, billing_order_id, referrer_user_id, referred_user_id,
    subscription_id, reward_months, previous_plan_key
  ) values (
    referral_id, p_billing_order_id, referrer_id, order_user_id,
    subscription_row.id, 1, previous_plan_key
  ) on conflict do nothing
    returning id into reward_id;

  if reward_id is null then
    return jsonb_build_object('ok', true, 'rewarded', false, 'duplicate', true);
  end if;

  insert into public.billing_audit_logs (actor_user_id, subject_user_id, subscription_id, billing_order_id, action, metadata)
  values (
    null, referrer_id, subscription_row.id, p_billing_order_id,
    'REFERRAL_REWARD_GRANTED',
    jsonb_build_object('referred_user_id', order_user_id, 'reward_months', 1, 'previous_plan', previous_plan_key)
  );
  return jsonb_build_object('ok', true, 'rewarded', true, 'reward_id', reward_id, 'subscription_id', subscription_row.id, 'period_end', subscription_row.current_period_end);
end;
$$;

revoke all on function public.billing_grant_referral_reward(uuid) from public, anon, authenticated;
grant execute on function public.billing_grant_referral_reward(uuid) to service_role, postgres;

notify pgrst, 'reload schema';
