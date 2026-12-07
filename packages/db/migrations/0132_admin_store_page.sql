create or replace function public.admin_store_page(p_page integer default 1, p_page_size integer default 20, p_search text default '', p_item_type text default 'ALL', p_category_id uuid default null, p_lifecycle text default 'ALL')
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if p_page is null or p_page < 1 or p_page > 1000000 or p_page_size is null or p_page_size < 1 or p_page_size > 100 or p_search is null or pg_catalog.length(p_search) > 160
    or p_item_type is null or p_item_type not in ('ALL', 'MINI_APP', 'TEMPLATE', 'RESOURCE', 'SERVICE') or p_lifecycle is null or p_lifecycle not in ('ALL', 'DRAFT', 'PUBLISHED', 'HIDDEN', 'ARCHIVED') then
    raise exception 'admin_store_invalid_input' using errcode = '22023';
  end if;
  return (
    with filtered as materialized (
      select i.id, i.updated_at from public.store_items i left join public.store_categories c on c.id = i.category_id
      where (p_item_type = 'ALL' or i.item_type = p_item_type) and (p_category_id is null or i.category_id = p_category_id) and (p_lifecycle = 'ALL' or i.lifecycle_state = p_lifecycle)
        and (p_search = '' or pg_catalog.strpos(pg_catalog.lower(i.title || ' ' || i.summary || ' ' || i.slug || ' ' || coalesce(pg_catalog.array_to_string(i.tags, ' '), '') || ' ' || coalesce(c.name, '')), pg_catalog.lower(pg_catalog.btrim(p_search))) > 0)
    ), page_rows as (select * from filtered order by updated_at desc, id limit p_page_size offset ((p_page - 1)::bigint * p_page_size))
    select pg_catalog.jsonb_build_object('itemIds', coalesce((select pg_catalog.jsonb_agg(id order by updated_at desc, id) from page_rows), '[]'::jsonb), 'total', (select pg_catalog.count(*) from filtered),
      'summary', (select pg_catalog.jsonb_build_object('total', pg_catalog.count(*), 'published', pg_catalog.count(*) filter (where i.lifecycle_state = 'PUBLISHED'), 'downloads', coalesce(pg_catalog.sum(s.download_count), 0)) from public.store_items i left join public.store_item_stats s on s.item_id = i.id))
  );
end;
$$;
revoke all on function public.admin_store_page(integer, integer, text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.admin_store_page(integer, integer, text, text, uuid, text) to service_role;
