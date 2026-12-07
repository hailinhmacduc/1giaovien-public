-- Adds the plan breakdown and the pending-deletion count to the Admin account
-- summary so the console can show how many accounts sit on each plan without a
-- second privileged read. Counts cover the whole inventory, not the filtered
-- page, because the header answers "how many accounts do we have on Pro?".
-- Everything else matches 0129; no new column or Auth secret is exposed.
create or replace function public.admin_account_page(
  p_page integer default 1,
  p_page_size integer default 20,
  p_search text default '',
  p_status text default 'all',
  p_plan text default 'all',
  p_sort text default 'recent'
) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if p_page is null or p_page < 1 or p_page > 1000000
    or p_page_size is null or p_page_size < 1 or p_page_size > 100
    or p_search is null or pg_catalog.length(p_search) > 160
    or p_status is null or p_status not in ('all', 'active', 'pending', 'locked')
    or p_plan is null or p_plan not in ('all', 'free', 'lite', 'medium', 'pro', 'max')
    or p_sort is null or p_sort not in ('recent', 'name') then
    raise exception 'admin_account_invalid_input' using errcode = '22023';
  end if;
  return (
    with accounts as materialized (
      select u.id, coalesce(u.email, '') as email, coalesce(p.full_name, '') as full_name, p.school,
        case when u.banned_until > pg_catalog.now() then 'locked' when u.email_confirmed_at is null then 'pending' else 'active' end as account_status,
        u.created_at, u.last_sign_in_at
      from auth.users u
      left join public.teacher_profiles p on p.user_id = u.id
    ), inventory as materialized (
      select a.account_status, coalesce(s.plan, 'free') as plan, (d.user_id is not null) as pending_deletion
      from accounts a
      left join public.account_subscriptions s on s.user_id = a.id
      left join public.account_deletion_requests d on d.user_id = a.id
    ), filtered as materialized (
      select * from accounts a where
        (p_search = '' or pg_catalog.strpos(pg_catalog.lower(a.email || ' ' || a.full_name || ' ' || coalesce(a.school, '')), pg_catalog.lower(pg_catalog.btrim(p_search))) > 0)
        and (p_status = 'all' or a.account_status = p_status)
    ), projection_candidates as materialized (
      select * from filtered a
      order by case when p_sort = 'name' then pg_catalog.lower(coalesce(nullif(a.full_name, ''), a.email)) end asc,
        case when p_sort = 'recent' then coalesce(a.last_sign_in_at, a.created_at) end desc, a.id
      limit case when p_plan = 'all' then p_page_size else null end
      offset case when p_plan = 'all' then ((p_page - 1)::bigint * p_page_size) else 0 end
    ), enriched as materialized (
      select a.*,
        case when exists (select 1 from public.platform_user_roles r where r.user_id = a.id and r.role = 'content_admin') then 'Quản trị viên cao nhất'
          when exists (select 1 from public.platform_user_roles r where r.user_id = a.id and r.role = 'content_reviewer') then 'Kiểm duyệt viên'
          else 'Giáo viên' end as role,
        d.requested_at, d.purge_after,
        coalesce(s.plan, 'free') as plan,
        case when coalesce(s.status, 'active') <> 'active' then s.status
          when s.expires_at <= pg_catalog.now() then 'expired' else 'active' end as subscription_status,
        s.expires_at
      from projection_candidates a
      left join public.account_subscriptions s on s.user_id = a.id
      left join public.account_deletion_requests d on d.user_id = a.id
    ), plan_filtered as materialized (
      select * from enriched a where p_plan = 'all' or a.plan = p_plan
    ), page_rows as (
      select * from plan_filtered a
      order by case when p_sort = 'name' then pg_catalog.lower(coalesce(nullif(a.full_name, ''), a.email)) end asc,
        case when p_sort = 'recent' then coalesce(a.last_sign_in_at, a.created_at) end desc, a.id
      limit p_page_size offset case when p_plan = 'all' then 0 else ((p_page - 1)::bigint * p_page_size) end
    )
    select pg_catalog.jsonb_build_object(
      'accounts', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', a.id, 'email', a.email, 'fullName', a.full_name, 'school', a.school, 'role', a.role,
        'plan', a.plan, 'subscriptionStatus', a.subscription_status, 'expiresAt', a.expires_at,
        'accountStatus', a.account_status, 'createdAt', a.created_at, 'lastSignInAt', a.last_sign_in_at,
        'deletionRequestedAt', a.requested_at, 'purgeAfter', a.purge_after
      )) from page_rows a), '[]'::jsonb),
      'total', case when p_plan = 'all' then (select pg_catalog.count(*) from filtered) else (select pg_catalog.count(*) from plan_filtered) end, 'page', p_page, 'pageSize', p_page_size,
      'summary', (select pg_catalog.jsonb_build_object(
        'total', pg_catalog.count(*),
        'active', pg_catalog.count(*) filter (where i.account_status = 'active'),
        'needsAttention', pg_catalog.count(*) filter (where i.account_status <> 'active'),
        'pendingDeletion', pg_catalog.count(*) filter (where i.pending_deletion),
        'plans', pg_catalog.jsonb_build_object(
          'free', pg_catalog.count(*) filter (where i.plan = 'free'),
          'lite', pg_catalog.count(*) filter (where i.plan = 'lite'),
          'medium', pg_catalog.count(*) filter (where i.plan = 'medium'),
          'pro', pg_catalog.count(*) filter (where i.plan = 'pro'),
          'max', pg_catalog.count(*) filter (where i.plan = 'max')
        )
      ) from inventory i)
    )
  );
end;
$$;

revoke all on function public.admin_account_page(integer, integer, text, text, text, text) from public, anon, authenticated;
grant execute on function public.admin_account_page(integer, integer, text, text, text, text) to service_role;
