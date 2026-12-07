-- Bounded response summaries. Raw telemetry stays inside PostgreSQL.
create index if not exists ai_usage_events_created_at_idx on public.ai_usage_events (created_at desc);
create or replace function public.admin_traffic_summary(p_start timestamptz, p_end timestamptz, p_previous_start timestamptz, p_buckets jsonb)
returns jsonb language sql stable security definer set search_path = '' as $$
  with events as materialized (
    select e.id, coalesce(nullif(e.session_id, ''), e.id::text) as session, e.user_id, e.created_at,
      e.created_at >= p_start as current,
      case when e.source is null or e.source = 'direct' then 'Trực tiếp' when e.source = 'search' then 'Tìm kiếm tự nhiên' when e.source = 'social' then 'Mạng xã hội' when e.source = 'internal' then 'Điều hướng nội bộ' else 'Giới thiệu' end as source,
      case when e.device in ('mobile', 'tablet') then e.device else 'desktop' end as device
    from public.admin_traffic_events e where e.created_at >= p_previous_start and e.created_at < p_end
  ), first_events as materialized (
    select distinct on (e.current, e.session) e.current, e.session, e.source, e.device
    from events e order by e.current, e.session, e.created_at, e.id
  ), totals as (
    select pg_catalog.count(distinct e.session) as sessions, pg_catalog.count(distinct e.user_id) as users from events e where e.current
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
    'sources', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', pg_catalog.replace(pg_catalog.lower(s.source), ' ', '-'), 'name', s.source, 'sessions', s.sessions, 'users', s.users,
      'share', case when t.sessions = 0 then 0 else pg_catalog.round(s.sessions * 100.0 / t.sessions, 1) end,
      'change', case when coalesce(p.sessions, 0) = 0 then null else pg_catalog.round((s.sessions - p.sessions) * 100.0 / p.sessions, 1) end) order by s.sessions desc, s.source)
      from sources s left join previous_sources p on p.source = s.source cross join totals t), '[]'::jsonb),
    'devices', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', d.device, 'name', case d.device when 'mobile' then 'Mobile' when 'tablet' then 'Tablet' else 'Desktop' end, 'sessions', d.sessions,
      'share', case when t.sessions = 0 then 0 else pg_catalog.round(d.sessions * 100.0 / t.sessions, 1) end) order by d.device) from devices d cross join totals t), '[]'::jsonb),
    'averageSessionSeconds', (select pg_catalog.round(pg_catalog.avg(d.seconds)) from durations d)
  );
$$;

create or replace function public.admin_feature_summary(p_start timestamptz, p_end timestamptz)
returns jsonb language sql stable security definer set search_path = '' as $$
  with events as (
    select coalesce(nullif(e.session_id, ''), e.id::text) as session,
      case when e.path ~* 'lesson-plan|soan-giao-an|dashboard' then 'Tạo giáo án'
        when e.path ~* 'material|hoc-lieu' then 'Kho học liệu' when e.path ~* 'slide' then 'Slide bài giảng'
        when e.path ~* 'worksheet|phieu' then 'Phiếu học tập' else null end as feature
    from public.admin_traffic_events e where e.created_at >= p_start and e.created_at < p_end
  ), features as (
    select e.feature, pg_catalog.count(distinct e.session) as sessions from events e where e.feature is not null group by e.feature
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('name', f.feature, 'sessions', f.sessions, 'share', pg_catalog.round(f.sessions * 100.0 / nullif((select pg_catalog.sum(sessions) from features), 0), 1)) order by f.sessions desc, f.feature), '[]'::jsonb) from features f;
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
    select u.user_id, pg_catalog.sum(u.tokens) as tokens, pg_catalog.count(*) as requests from usage u group by u.user_id order by pg_catalog.sum(u.tokens) desc, u.user_id limit 8
  ), user_rows as (
    select u.*, coalesce(nullif(p.full_name, ''), nullif(a.email, ''), 'Tài khoản không còn tồn tại') as name,
      (select pr.name from usage e join providers pr on pr.provider = e.provider where e.user_id = u.user_id group by pr.provider, pr.name order by pg_catalog.sum(e.tokens) desc, pr.provider limit 1) as provider
    from users u left join public.teacher_profiles p on p.user_id = u.user_id left join auth.users a on a.id = u.user_id
  )
  select pg_catalog.jsonb_build_object('totalTokens', coalesce((select pg_catalog.sum(p.tokens) from providers p), 0), 'totalRequests', (select pg_catalog.count(*) from usage),
    'providers', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', p.provider, 'name', p.name, 'tokens', p.tokens, 'requests', p.requests,
      'share', coalesce(pg_catalog.round(p.tokens * 100.0 / nullif((select pg_catalog.sum(tokens) from providers), 0), 1), 0)) order by p.tokens desc, p.provider) from providers p), '[]'::jsonb),
    'users', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', u.user_id, 'name', u.name, 'tokens', u.tokens, 'requests', u.requests, 'provider', u.provider) order by u.tokens desc, u.user_id) from user_rows u), '[]'::jsonb));
$$;

create or replace function public.admin_activity_summary(p_start timestamptz, p_end timestamptz)
returns jsonb language sql stable security definer set search_path = '' as $$
  with recent as (
    (select 'traffic-' || e.id::text as id, e.created_at as at, e.user_id, 'Xem trang'::text as action, 'Phần mềm'::text as surface, e.path as detail from public.admin_traffic_events e where e.created_at >= p_start and e.created_at < p_end order by e.created_at desc, e.id desc limit 10)
    union all
    (select 'ai-' || e.id::text, e.created_at, e.user_id, 'Gọi AI', 'Quota AI', e.provider from public.ai_usage_events e where e.created_at >= p_start and e.created_at < p_end order by e.created_at desc, e.id desc limit 10)
    union all
    (select 'account-' || u.id::text, u.created_at, null::uuid, 'Tạo tài khoản', 'Tài khoản', coalesce(u.email, 'Tài khoản mới') from auth.users u order by u.created_at desc, u.id desc limit 5)
  ), limited as (select * from recent order by at desc, id limit 8)
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', e.id, 'at', e.at, 'actor', case when e.action = 'Tạo tài khoản' then 'Hệ thống' else coalesce(nullif(p.full_name, ''), nullif(u.email, ''), case when e.action = 'Xem trang' then 'Khách truy cập' else 'Tài khoản không còn tồn tại' end) end,
    'action', e.action, 'surface', case when e.action <> 'Xem trang' then e.surface
      when e.detail ~* 'lesson-plan|soan-giao-an|dashboard' then 'Tạo giáo án' when e.detail ~* 'material|hoc-lieu' then 'Kho học liệu'
      when e.detail ~* 'slide' then 'Slide bài giảng' when e.detail ~* 'worksheet|phieu' then 'Phiếu học tập' else 'Phần mềm' end,
    'detail', case when e.action <> 'Gọi AI' then e.detail when e.detail ~* '9router' then '9router' when e.detail ~* 'deepseek' then 'DeepSeek' else coalesce(nullif(e.detail, ''), 'Không xác định') end) order by e.at desc, e.id), '[]'::jsonb)
  from limited e left join public.teacher_profiles p on p.user_id = e.user_id left join auth.users u on u.id = e.user_id;
$$;

create or replace function public.admin_new_account_count(p_start timestamptz, p_end timestamptz)
returns bigint language sql stable security definer set search_path = '' as $$
  select pg_catalog.count(*) from auth.users u where u.created_at >= p_start and u.created_at < p_end;
$$;

revoke all on function public.admin_traffic_summary(timestamptz, timestamptz, timestamptz, jsonb), public.admin_feature_summary(timestamptz, timestamptz), public.admin_ai_summary(timestamptz, timestamptz), public.admin_activity_summary(timestamptz, timestamptz), public.admin_new_account_count(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.admin_traffic_summary(timestamptz, timestamptz, timestamptz, jsonb), public.admin_feature_summary(timestamptz, timestamptz), public.admin_ai_summary(timestamptz, timestamptz), public.admin_activity_summary(timestamptz, timestamptz), public.admin_new_account_count(timestamptz, timestamptz) to service_role;
