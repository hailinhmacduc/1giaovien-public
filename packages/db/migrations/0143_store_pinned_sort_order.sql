-- "Thứ tự hiển thị" in the Admin form writes store_items.sort_order, but the
-- storefront sorted it ascending with 0 as everyone's default: an admin who
-- typed 1 on the product they wanted first pushed it BEHIND every untouched
-- product. A non-zero value now means "pinned" and is ordered ahead of the
-- unpinned catalogue, so 1, 2, 3 read as first, second, third.
create or replace function public.store_search_published_item_ids(p_query text, p_types text[], p_category_key text, p_access_type text, p_offset integer, p_limit integer)
returns table(item_id uuid, search_rank real, total_count bigint) language sql stable security invoker set search_path = '' as $fn$
  with matched as (
    select item.id, item.sort_order, item.published_at, coalesce(stats.download_count, 0) as download_count,
      case when nullif(trim(p_query), '') is null then 0::real else ts_rank_cd(item.search_vector, websearch_to_tsquery('simple', extensions.unaccent(p_query))) end as rank
    from public.store_items item join public.store_categories category on category.id = item.category_id
    left join public.store_item_stats stats on stats.item_id = item.id
    where item.lifecycle_state = 'PUBLISHED' and category.is_active
      and (coalesce(array_length(p_types, 1), 0) = 0 or item.item_type = any(p_types))
      and (p_category_key is null or category.key = p_category_key) and (p_access_type is null or item.access_type = p_access_type)
      and (nullif(trim(p_query), '') is null or item.search_vector @@ websearch_to_tsquery('simple', extensions.unaccent(p_query)))
  ) select matched.id, matched.rank, count(*) over () from matched
  order by matched.rank desc,
    case when coalesce(matched.sort_order, 0) = 0 then 1 else 0 end,
    matched.sort_order,
    matched.download_count desc, matched.published_at desc, matched.id
  offset greatest(p_offset, 0) limit least(greatest(p_limit, 1), 24)
$fn$;
