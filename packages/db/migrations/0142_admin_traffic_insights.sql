-- Traffic surface gains page-level depth (page views, engagement, top pages,
-- previous-period totals) and the AI quota table stops truncating at 8 people:
-- the Admin console now lists every account that called AI in the window.
create index if not exists admin_traffic_events_path_idx on public.admin_traffic_events (created_at desc, path);

create or replace function public.admin_traffic_summary(p_start timestamptz, p_end timestamptz, p_previous_start timestamptz, p_buckets jsonb)
returns jsonb language sql stable security definer set search_path = '' as $$
  with events as materialized (
    select e.id, coalesce(nullif(e.session_id, ''), e.id::text) as session, e.user_id, e.created_at, e.path,
      e.created_at >= p_start as current,
      case when e.source is null or e.source = 'direct' then 'Trực tiếp' when e.source = 'search' then 'Tìm kiếm tự nhiên' when e.source = 'social' then 'Mạng xã hội' when e.source = 'internal' then 'Điều hướng nội bộ' else 'Giới thiệu' end as source,
      case when e.device in ('mobile', 'tablet') then e.device else 'desktop' end as device
    from public.admin_traffic_events e where e.created_at >= p_previous_start and e.created_at < p_end
  ), first_events as materialized (
    select distinct on (e.current, e.session) e.current, e.session, e.source, e.device
    from events e order by e.current, e.session, e.created_at, e.id
  ), totals as (
    select pg_catalog.count(distinct e.session) as sessions, pg_catalog.count(distinct e.user_id) as users from events e where e.current
  ), previous_totals as (
    select pg_catalog.count(distinct e.session) as sessions, pg_catalog.count(distinct e.user_id) as users from events e where not e.current
  ), session_pages as materialized (
    select e.session, pg_catalog.count(*) as views, pg_catalog.count(e.user_id) as identified from events e where e.current group by e.session
  ), top_pages as (
    select e.path, pg_catalog.count(*) as views, pg_catalog.count(distinct e.session) as sessions
    from events e where e.current and coalesce(e.path, '') <> '' group by e.path order by pg_catalog.count(*) desc, e.path limit 8
  ), returning_users as (
    select pg_catalog.count(distinct e.user_id) as users from events e
    where e.current and e.user_id is not null and exists (select 1 from events x where not x.current and x.user_id = e.user_id)
  ), sources as (
    select f.source, pg_catalog.count(distinct f.session) as sessions, pg_catalog.count(distinct e.user_id) as users
    from first_events f join events e on e.current and e.session = f.session where f.current group by f.source
  ), previous_sources as (
    select f.source, pg_catalog.count(*) as sessions from first_events f where not f.current group by f.source
  ), durations as (
    select pg_catalog.date_part('epoch', (pg_catalog.max(e.created_at) - pg_catalog.min(e.created_at)))::numeric as seconds
    from events e where e.current group by e.session having pg_catalog.max(e.created_at) > pg_catalog.min(e.created_at)
  ), buckets as (
    select b.value->>'label' as label, (b.value->>'start')::timestamptz as starts, (b.value->>'end')::timestamptz as ends, b.ordinality
    from pg_catalog.jsonb_array_elements(p_buckets) with ordinality b
  ), points as (
    select b.label, b.ordinality, pg_catalog.count(distinct e.user_id) as users, pg_catalog.count(distinct e.session) as sessions
    from buckets b left join events e on e.current and e.created_at >= b.starts and e.created_at < b.ends group by b.label, b.ordinality
  ), devices as (
    select f.device, pg_catalog.count(*) as sessions from first_events f where f.current group by f.device
  )
  select pg_catalog.jsonb_build_object(
    'points', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('label', p.label, 'users', p.users, 'sessions', p.sessions) order by p.ordinality) from points p), '[]'::jsonb),
    'totals', (select pg_catalog.jsonb_build_object('users', t.users, 'sessions', t.sessions) from totals t),
    'previousTotals', (select pg_catalog.jsonb_build_object('users', p.users, 'sessions', p.sessions) from previous_totals p),
    'sources', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', pg_catalog.replace(pg_catalog.lower(s.source), ' ', '-'), 'name', s.source, 'sessions', s.sessions, 'users', s.users,
      'share', case when t.sessions = 0 then 0 else pg_catalog.round(s.sessions * 100.0 / t.sessions, 1) end,
      'change', case when coalesce(p.sessions, 0) = 0 then null else pg_catalog.round((s.sessions - p.sessions) * 100.0 / p.sessions, 1) end) order by s.sessions desc, s.source)
      from sources s left join previous_sources p on p.source = s.source cross join totals t), '[]'::jsonb),
    'devices', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', d.device, 'name', case d.device when 'mobile' then 'Mobile' when 'tablet' then 'Tablet' else 'Desktop' end, 'sessions', d.sessions,
      'share', case when t.sessions = 0 then 0 else pg_catalog.round(d.sessions * 100.0 / t.sessions, 1) end) order by d.device) from devices d cross join totals t), '[]'::jsonb),
    'topPages', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('path', tp.path, 'views', tp.views, 'sessions', tp.sessions,
      'share', case when v.views = 0 then 0 else pg_catalog.round(tp.views * 100.0 / v.views, 1) end) order by tp.views desc, tp.path)
      from top_pages tp cross join (select pg_catalog.count(*) as views from events e where e.current) v), '[]'::jsonb),
    'engagement', (select pg_catalog.jsonb_build_object(
      'pageViews', v.views,
      'pagesPerSession', case when t.sessions = 0 then 0 else pg_catalog.round(v.views * 1.0 / t.sessions, 1) end,
      'singlePageSessions', (select pg_catalog.count(*) from session_pages s where s.views = 1),
      'singlePageShare', case when t.sessions = 0 then 0 else pg_catalog.round((select pg_catalog.count(*) from session_pages s where s.views = 1) * 100.0 / t.sessions, 1) end,
      'signedInSessions', (select pg_catalog.count(*) from session_pages s where s.identified > 0),
      'guestSessions', t.sessions - (select pg_catalog.count(*) from session_pages s where s.identified > 0),
      'returningUsers', (select r.users from returning_users r),
      'newUsers', greatest(0, t.users - (select r.users from returning_users r)))
      from totals t cross join (select pg_catalog.count(*) as views from events e where e.current) v),
    'averageSessionSeconds', (select pg_catalog.round(pg_catalog.avg(d.seconds)) from durations d)
  );
$$;

create or replace function public.admin_ai_summary(p_start timestamptz, p_end timestamptz)
returns jsonb language sql stable security definer set search_path = '' as $$
  with usage as materialized (
    select e.user_id,
      case when e.provider ~* '9router' then '9router' when e.provider ~* 'deepseek' then 'deepseek' else coalesce(nullif(pg_catalog.regexp_replace(pg_catalog.lower(e.provider), '[^a-z0-9]+', '-', 'g'), ''), 'unknown') end as provider,
      case when e.provider ~* '9router' then '9router' when e.provider ~* 'deepseek' then 'DeepSeek' else coalesce(nullif(e.provider, ''), 'Không xác định') end as provider_name,
      greatest(0, coalesce(e.input_tokens, 0)::bigint + coalesce(e.output_tokens, 0)::bigint) as tokens
    from public.ai_usage_events e where e.created_at >= p_start and e.created_at < p_end
  ), providers as materialized (
    select u.provider, pg_catalog.min(u.provider_name) as name, pg_catalog.sum(u.tokens) as tokens, pg_catalog.count(*) as requests from usage u group by u.provider
  ), users as (
    -- Every account that called AI in the window, not only the busiest few.
    select u.user_id, pg_catalog.sum(u.tokens) as tokens, pg_catalog.count(*) as requests from usage u group by u.user_id order by pg_catalog.sum(u.tokens) desc, u.user_id limit 200
  ), user_rows as (
    select u.*, coalesce(nullif(p.full_name, ''), nullif(a.email, ''), 'Tài khoản không còn tồn tại') as name,
      (select pr.name from usage e join providers pr on pr.provider = e.provider where e.user_id = u.user_id group by pr.provider, pr.name order by pg_catalog.sum(e.tokens) desc, pr.provider limit 1) as provider
    from users u left join public.teacher_profiles p on p.user_id = u.user_id left join auth.users a on a.id = u.user_id
  )
  select pg_catalog.jsonb_build_object('totalTokens', coalesce((select pg_catalog.sum(p.tokens) from providers p), 0), 'totalRequests', (select pg_catalog.count(*) from usage),
    'totalUsers', (select pg_catalog.count(distinct u.user_id) from usage u),
    'providers', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', p.provider, 'name', p.name, 'tokens', p.tokens, 'requests', p.requests,
      'share', coalesce(pg_catalog.round(p.tokens * 100.0 / nullif((select pg_catalog.sum(tokens) from providers), 0), 1), 0)) order by p.tokens desc, p.provider) from providers p), '[]'::jsonb),
    'users', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', u.user_id, 'name', u.name, 'tokens', u.tokens, 'requests', u.requests, 'provider', u.provider) order by u.tokens desc, u.user_id) from user_rows u), '[]'::jsonb));
$$;
