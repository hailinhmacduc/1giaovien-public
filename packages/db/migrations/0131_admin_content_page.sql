-- Exact inventory totals; enrich owners only after selecting the requested page.
create or replace function public.admin_content_page(p_page integer default 1, p_page_size integer default 20, p_status text default 'all')
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if p_page is null or p_page < 1 or p_page > 1000000 or p_page_size is null or p_page_size < 1 or p_page_size > 100 or p_status is null or p_status not in ('all', 'published', 'attention', 'processing') then
    raise exception 'admin_content_invalid_input' using errcode = '22023';
  end if;
  return (
    with inventory as materialized (
      select r.*, case when pg_catalog.lower(r.raw_status) in ('ready', 'published', 'completed') then 'published' when pg_catalog.lower(r.raw_status) in ('failed', 'error', 'rejected') then 'attention' else 'processing' end as status
      from (
        select s.id, s.filename as title, 'Kho học liệu'::text as type, s.status::text as raw_status, s.uploaded_by_user_id as owner_id, s.updated_at from public.source_documents s
        union all
        select d.id, d.kind::text, case when d.kind::text ~* 'slide' then 'Slide' else 'Phiếu học tập' end, d.status::text, d.created_by_user_id, d.updated_at from public.derivative_outputs d
        union all
        select w.id, coalesce(nullif(w.title, ''), 'Phiếu học tập'), 'Phiếu học tập', w.status::text, w.created_by_user_id, w.updated_at from public.worksheets w
      ) r
    ), filtered as materialized (select * from inventory i where p_status = 'all' or i.status = p_status), page_rows as (
      select * from filtered i order by i.updated_at desc, i.type, i.id limit p_page_size offset ((p_page - 1)::bigint * p_page_size)
    )
    select pg_catalog.jsonb_build_object('items', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', i.id, 'title', i.title, 'type', i.type, 'owner', coalesce(nullif(p.full_name, ''), nullif(u.email, ''), 'Tài khoản không còn tồn tại'), 'status', i.status, 'updatedAt', i.updated_at, 'coverage', null
    ) order by i.updated_at desc, i.type, i.id) from page_rows i left join public.teacher_profiles p on p.user_id = i.owner_id left join auth.users u on u.id = i.owner_id), '[]'::jsonb),
      'total', (select pg_catalog.count(*) from filtered), 'page', p_page, 'pageSize', p_page_size,
      'summary', (select pg_catalog.jsonb_build_object('total', pg_catalog.count(*), 'attention', pg_catalog.count(*) filter (where status = 'attention')) from inventory))
  );
end;
$$;
revoke all on function public.admin_content_page(integer, integer, text) from public, anon, authenticated;
grant execute on function public.admin_content_page(integer, integer, text) to service_role;
