create extension if not exists unaccent with schema extensions;

create table public.store_categories (
  id uuid primary key default gen_random_uuid(), key text not null unique check (key ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  name text not null check (char_length(name) between 1 and 120), description text, icon_key text not null,
  item_type text check (item_type in ('MINI_APP','TEMPLATE','RESOURCE','SERVICE')), sort_order integer not null default 0,
  is_active boolean not null default true, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);

create table public.store_items (
  id uuid primary key default gen_random_uuid(), category_id uuid not null references public.store_categories(id),
  slug text not null unique check (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  item_type text not null check (item_type in ('MINI_APP','TEMPLATE','RESOURCE','SERVICE')),
  access_type text not null check (access_type in ('FREE','PRO_INCLUDED','PAID_FUTURE','CONTACT')),
  lifecycle_state text not null default 'DRAFT' check (lifecycle_state in ('DRAFT','PUBLISHED','HIDDEN','ARCHIVED')),
  title text not null check (char_length(title) between 1 and 160), summary text not null check (char_length(summary) between 1 and 320),
  description_markdown text not null default '', badge_label text, tags text[] not null default '{}', education_levels text[] not null default '{}',
  subjects text[] not null default '{}', grade_levels text[] not null default '{}', primary_preview_asset_id uuid, published_at timestamptz,
  published_by uuid references auth.users(id), created_by uuid not null references auth.users(id), updated_by uuid not null references auth.users(id),
  sort_order integer not null default 0, search_vector tsvector not null default ''::tsvector,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check ((item_type = 'SERVICE') = (access_type = 'CONTACT')),
  check (access_type <> 'PAID_FUTURE' or lifecycle_state <> 'PUBLISHED')
);

create table public.store_item_versions (
  id uuid primary key default gen_random_uuid(), item_id uuid not null references public.store_items(id) on delete cascade,
  version_label text not null check (char_length(version_label) between 1 and 40), version_number integer not null check (version_number > 0),
  status text not null default 'DRAFT' check (status in ('DRAFT','PUBLISHED','ARCHIVED')), release_notes text, entrypoint text, file_format text,
  offline_supported boolean, requires_internet boolean not null default false, recommended_browser text, compatibility jsonb not null default '{}',
  download_asset_id uuid, demo_prefix text, published_at timestamptz, published_by uuid references auth.users(id),
  created_by uuid not null references auth.users(id), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (item_id, version_number)
);

create table public.store_assets (
  id uuid primary key default gen_random_uuid(), item_id uuid references public.store_items(id) on delete cascade,
  version_id uuid references public.store_item_versions(id) on delete cascade,
  asset_kind text not null check (asset_kind in ('PRIMARY_PREVIEW','GALLERY','DOWNLOAD','DEMO_SOURCE','BANNER_DESKTOP','BANNER_MOBILE')),
  bucket text not null check (bucket in ('store-public-previews','store-private-downloads','store-demo-bundles')),
  object_path text not null, original_filename text not null, mime_type text not null, byte_size bigint not null check (byte_size >= 0),
  sha256 text not null check (sha256 ~ '^[a-f0-9]{64}$'), validation_state text not null check (validation_state in ('STAGING','VALID','REJECTED','QUARANTINED')),
  validation_report jsonb not null default '{}', created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique (bucket, object_path),
  check (((asset_kind in ('BANNER_DESKTOP','BANNER_MOBILE')) and item_id is null and version_id is null and
    ((validation_state in ('STAGING','REJECTED','QUARANTINED') and bucket = 'store-private-downloads') or
      (validation_state = 'VALID' and bucket = 'store-public-previews')))
    or (asset_kind not in ('BANNER_DESKTOP','BANNER_MOBILE') and item_id is not null))
);

alter table public.store_items add constraint store_items_primary_preview_asset_fk foreign key (primary_preview_asset_id) references public.store_assets(id) on delete set null;
alter table public.store_item_versions add constraint store_item_versions_download_asset_fk foreign key (download_asset_id) references public.store_assets(id) on delete set null;

create table public.store_item_contacts (
  item_id uuid primary key references public.store_items(id) on delete cascade, channel text not null default 'ZALO' check (channel = 'ZALO'),
  destination_url text not null, button_label text not null default 'Chat Zalo ngay', price_label text, turnaround_label text, support_hours text,
  use_global_fallback boolean not null default true, updated_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);

create table public.store_settings (
  singleton boolean primary key default true check (singleton), global_zalo_url text,
  global_zalo_label text not null default 'Chat Zalo với 1giaovien', support_hours text,
  updated_by uuid references auth.users(id), updated_at timestamptz not null default now()
);

create table public.store_banners (
  id uuid primary key default gen_random_uuid(), name text not null, headline text not null, subheadline text not null, body text,
  cta_label text not null, cta_href text not null, desktop_asset_id uuid not null references public.store_assets(id),
  mobile_asset_id uuid references public.store_assets(id), theme text not null default 'BLUE_GOLD' check (theme = 'BLUE_GOLD'),
  sort_order integer not null default 0, active_from timestamptz, active_until timestamptz, is_active boolean not null default false,
  created_by uuid not null references auth.users(id), updated_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check (active_until is null or active_from is null or active_until > active_from)
);

create table public.store_featured_collections (
  id uuid primary key default gen_random_uuid(), key text not null unique check (key ~ '^[A-Z][A-Z0-9_]{1,63}$'), title text not null,
  is_active boolean not null default false, active_from timestamptz, active_until timestamptz,
  created_by uuid not null references auth.users(id), updated_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check (active_until is null or active_from is null or active_until > active_from)
);

create table public.store_featured_collection_items (
  collection_id uuid not null references public.store_featured_collections(id) on delete cascade,
  item_id uuid not null references public.store_items(id) on delete cascade, position integer not null check (position >= 0),
  created_by uuid not null references auth.users(id), created_at timestamptz not null default now(),
  primary key (collection_id, item_id), unique (collection_id, position)
);

create table public.store_events (
  id uuid primary key default gen_random_uuid(), item_id uuid not null references public.store_items(id) on delete restrict,
  version_id uuid references public.store_item_versions(id) on delete set null, user_id uuid references auth.users(id) on delete set null,
  event_type text not null check (event_type in ('VIEW','DEMO_OPEN','DOWNLOAD','PREVIEW_OPEN','CONTACT_ZALO','UPGRADE_CLICK')),
  dedupe_key text, metadata jsonb not null default '{}', created_at timestamptz not null default now()
);

create table public.store_item_stats (
  item_id uuid primary key references public.store_items(id) on delete cascade, view_count bigint not null default 0 check (view_count >= 0),
  demo_open_count bigint not null default 0 check (demo_open_count >= 0), download_count bigint not null default 0 check (download_count >= 0),
  preview_open_count bigint not null default 0 check (preview_open_count >= 0), contact_zalo_count bigint not null default 0 check (contact_zalo_count >= 0),
  upgrade_click_count bigint not null default 0 check (upgrade_click_count >= 0), updated_at timestamptz not null default now()
);

create function public.store_items_set_search_vector() returns trigger language plpgsql security invoker set search_path = '' as $fn$
begin
  new.search_vector := setweight(to_tsvector('simple', extensions.unaccent(coalesce(new.title, ''))), 'A') ||
    setweight(to_tsvector('simple', extensions.unaccent(coalesce(new.summary, ''))), 'B') ||
    setweight(to_tsvector('simple', extensions.unaccent(coalesce(new.description_markdown, ''))), 'C') ||
    setweight(to_tsvector('simple', extensions.unaccent(coalesce(array_to_string(new.tags, ' '), ''))), 'B') ||
    setweight(to_tsvector('simple', extensions.unaccent(coalesce(array_to_string(new.subjects, ' '), ''))), 'B') ||
    setweight(to_tsvector('simple', extensions.unaccent(coalesce(array_to_string(new.grade_levels, ' '), ''))), 'B');
  return new;
end;
$fn$;
create trigger store_items_search_vector_before_write before insert or update of title, summary, description_markdown, tags, subjects, grade_levels on public.store_items for each row execute function public.store_items_set_search_vector();

create function public.store_events_update_item_stats() returns trigger language plpgsql security invoker set search_path = '' as $fn$
begin
  insert into public.store_item_stats (item_id, view_count, demo_open_count, download_count, preview_open_count, contact_zalo_count, upgrade_click_count, updated_at)
  values (new.item_id, case when new.event_type = 'VIEW' then 1 else 0 end, case when new.event_type = 'DEMO_OPEN' then 1 else 0 end,
    case when new.event_type = 'DOWNLOAD' then 1 else 0 end, case when new.event_type = 'PREVIEW_OPEN' then 1 else 0 end,
    case when new.event_type = 'CONTACT_ZALO' then 1 else 0 end, case when new.event_type = 'UPGRADE_CLICK' then 1 else 0 end, now())
  on conflict (item_id) do update set view_count = public.store_item_stats.view_count + excluded.view_count,
    demo_open_count = public.store_item_stats.demo_open_count + excluded.demo_open_count,
    download_count = public.store_item_stats.download_count + excluded.download_count,
    preview_open_count = public.store_item_stats.preview_open_count + excluded.preview_open_count,
    contact_zalo_count = public.store_item_stats.contact_zalo_count + excluded.contact_zalo_count,
    upgrade_click_count = public.store_item_stats.upgrade_click_count + excluded.upgrade_click_count, updated_at = now();
  return new;
end;
$fn$;
create trigger store_events_update_item_stats_after_insert after insert on public.store_events for each row execute function public.store_events_update_item_stats();

create index store_items_search_vector_idx on public.store_items using gin (search_vector);
create unique index store_events_dedupe_key_idx on public.store_events (item_id, event_type, dedupe_key) where dedupe_key is not null;
create unique index store_item_versions_one_published_idx on public.store_item_versions (item_id) where status = 'PUBLISHED';
create index store_items_catalog_order_idx on public.store_items (lifecycle_state, category_id, item_type, access_type, sort_order, published_at desc);

create function public.store_search_published_item_ids(p_query text, p_types text[], p_category_key text, p_access_type text, p_offset integer, p_limit integer)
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
  order by matched.rank desc, matched.sort_order, matched.download_count desc, matched.published_at desc, matched.id
  offset greatest(p_offset, 0) limit least(greatest(p_limit, 1), 24)
$fn$;

revoke all on function public.store_items_set_search_vector() from public, anon, authenticated, service_role;
revoke all on function public.store_events_update_item_stats() from public, anon, authenticated, service_role;
revoke all on function public.store_search_published_item_ids(text, text[], text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.store_search_published_item_ids(text, text[], text, text, integer, integer) to service_role;

revoke all on public.store_categories, public.store_items, public.store_item_versions, public.store_assets,
  public.store_item_contacts, public.store_settings, public.store_banners, public.store_featured_collections,
  public.store_featured_collection_items, public.store_events, public.store_item_stats from anon, authenticated, service_role;
grant select on public.store_categories, public.store_items, public.store_item_versions, public.store_banners,
  public.store_featured_collections, public.store_featured_collection_items to authenticated;
grant select, insert, update, delete on public.store_categories, public.store_items, public.store_item_versions, public.store_assets,
  public.store_item_contacts, public.store_settings, public.store_banners, public.store_featured_collections,
  public.store_featured_collection_items, public.store_events, public.store_item_stats to service_role;

alter table public.store_categories enable row level security;
alter table public.store_items enable row level security;
alter table public.store_item_versions enable row level security;
alter table public.store_assets enable row level security;
alter table public.store_item_contacts enable row level security;
alter table public.store_settings enable row level security;
alter table public.store_banners enable row level security;
alter table public.store_featured_collections enable row level security;
alter table public.store_featured_collection_items enable row level security;
alter table public.store_events enable row level security;
alter table public.store_item_stats enable row level security;

create policy store_categories_read_active on public.store_categories for select to authenticated using (is_active);
create policy store_items_read_published on public.store_items for select to authenticated using (lifecycle_state = 'PUBLISHED' and exists (select 1 from public.store_categories category where category.id = category_id and category.is_active));
create policy store_versions_read_published on public.store_item_versions for select to authenticated using (status = 'PUBLISHED' and exists (select 1 from public.store_items item where item.id = item_id and item.lifecycle_state = 'PUBLISHED'));
create policy store_banners_read_active on public.store_banners for select to authenticated using (is_active and (active_from is null or active_from <= now()) and (active_until is null or active_until > now()));
create policy store_collections_read_active on public.store_featured_collections for select to authenticated using (is_active and (active_from is null or active_from <= now()) and (active_until is null or active_until > now()));
create policy store_collection_items_read_active on public.store_featured_collection_items for select to authenticated using (exists (select 1 from public.store_featured_collections collection where collection.id = collection_id and collection.is_active) and exists (select 1 from public.store_items item where item.id = item_id and item.lifecycle_state = 'PUBLISHED'));

insert into public.plan_entitlements (plan_id, feature_key, access_mode)
select plan.id, entitlement.feature_key, entitlement.access_mode from public.billing_plans plan
join (values ('LITE', 'store.pro_included', 'DISABLED'), ('STANDARD', 'store.pro_included', 'DISABLED'), ('PRO', 'store.pro_included', 'ENABLED'), ('TEAM', 'store.pro_included', 'ENABLED')) as entitlement(plan_key, feature_key, access_mode) on entitlement.plan_key = plan.key
on conflict (plan_id, feature_key) do update set access_mode = excluded.access_mode;

insert into public.store_categories (key, name, icon_key, item_type, sort_order) values
  ('MINI_GAME', 'Mini Game', 'gamepad', 'MINI_APP', 10), ('TEMPLATE', 'Template', 'file-text', 'TEMPLATE', 20),
  ('RESOURCE', 'Tài nguyên', 'library', 'RESOURCE', 30), ('SERVICE', 'Dịch vụ', 'message-square', 'SERVICE', 40)
on conflict (key) do update set name = excluded.name, icon_key = excluded.icon_key, item_type = excluded.item_type,
  sort_order = excluded.sort_order, is_active = true;
