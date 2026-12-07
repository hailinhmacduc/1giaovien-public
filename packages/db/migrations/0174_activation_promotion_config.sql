-- Singleton configuration for the activation-gate promotion. The web BFF
-- checks the existing Admin role before using the service-role client; no
-- teacher can read or mutate this table through the Data API directly.
create table if not exists public.activation_promotion_configs (
  id smallint primary key default 1
    constraint activation_promotion_configs_singleton_check check (id = 1),
  enabled boolean not null default false,
  name text not null
    constraint activation_promotion_configs_name_check
    check (pg_catalog.char_length(pg_catalog.btrim(name)) between 1 and 120),
  start_at timestamptz not null,
  end_at timestamptz not null,
  timezone text not null default 'Asia/Ho_Chi_Minh'
    constraint activation_promotion_configs_timezone_check
    check (timezone = 'Asia/Ho_Chi_Minh'),
  headline text not null
    constraint activation_promotion_configs_headline_check
    check (pg_catalog.char_length(pg_catalog.btrim(headline)) between 1 and 160),
  description text not null
    constraint activation_promotion_configs_description_check
    check (pg_catalog.char_length(pg_catalog.btrim(description)) between 1 and 1000),
  primary_cta text not null
    constraint activation_promotion_configs_primary_cta_check
    check (pg_catalog.char_length(pg_catalog.btrim(primary_cta)) between 1 and 120),
  primary_cta_url text not null
    constraint activation_promotion_configs_primary_cta_url_check
    check (pg_catalog.char_length(primary_cta_url) between 1 and 500),
  community_cta text not null
    constraint activation_promotion_configs_community_cta_check
    check (pg_catalog.char_length(pg_catalog.btrim(community_cta)) between 1 and 120),
  community_cta_url text not null
    constraint activation_promotion_configs_community_cta_url_check
    check (pg_catalog.char_length(community_cta_url) between 1 and 500),
  facebook_cta text not null
    constraint activation_promotion_configs_facebook_cta_check
    check (pg_catalog.char_length(pg_catalog.btrim(facebook_cta)) between 1 and 120),
  facebook_cta_url text not null
    constraint activation_promotion_configs_facebook_cta_url_check
    check (pg_catalog.char_length(facebook_cta_url) between 1 and 500),
  admin_cta text not null
    constraint activation_promotion_configs_admin_cta_check
    check (pg_catalog.char_length(pg_catalog.btrim(admin_cta)) between 1 and 120),
  admin_cta_url text not null
    constraint activation_promotion_configs_admin_cta_url_check
    check (pg_catalog.char_length(admin_cta_url) between 1 and 500),
  contact_cta_enabled boolean not null default true,
  contact_cta_heading text not null
    constraint activation_promotion_configs_contact_heading_check
    check (pg_catalog.char_length(pg_catalog.btrim(contact_cta_heading)) between 1 and 180),
  revision integer not null default 1
    constraint activation_promotion_configs_revision_check check (revision >= 1),
  updated_at timestamptz not null default pg_catalog.now(),
  updated_by uuid references auth.users(id) on delete set null,
  constraint activation_promotion_configs_window_check check (end_at >= start_at)
);

create table if not exists public.activation_promotion_config_audit (
  id uuid primary key default gen_random_uuid(),
  config_id smallint not null references public.activation_promotion_configs(id) on delete cascade,
  revision integer not null check (revision >= 1),
  event text not null check (event in ('seed', 'update')),
  actor_id uuid references auth.users(id) on delete set null,
  snapshot jsonb not null,
  created_at timestamptz not null default pg_catalog.now()
);

create index if not exists activation_promotion_config_audit_created_idx
  on public.activation_promotion_config_audit (config_id, created_at desc);

alter table public.activation_promotion_configs enable row level security;
alter table public.activation_promotion_config_audit enable row level security;
revoke all on table public.activation_promotion_configs from public, anon, authenticated;
revoke all on table public.activation_promotion_config_audit from public, anon, authenticated;
grant select, insert, update on table public.activation_promotion_configs to service_role;
grant select, insert on table public.activation_promotion_config_audit to service_role;

insert into public.activation_promotion_configs (
  id, enabled, name, start_at, end_at, timezone, headline, description,
  primary_cta, primary_cta_url, community_cta, community_cta_url,
  facebook_cta, facebook_cta_url, admin_cta, admin_cta_url,
  contact_cta_enabled, contact_cta_heading
) values (
  1, false, 'Ưu đãi khai giảng 2026',
  '2026-09-09T17:00:00.000Z', '2026-09-30T16:59:59.999Z', 'Asia/Ho_Chi_Minh',
  'MIỄN PHÍ MÃ KÍCH HOẠT',
  'Dùng thử có hạn toàn bộ công cụ soạn bài. Tham gia cộng đồng hoặc liên hệ Admin để nhận mã.',
  'Nhận mã kích hoạt miễn phí', 'https://zalo.me/g/demo-community',
  'Cộng đồng Zalo', 'https://zalo.me/g/demo-community',
  'Nhóm Facebook', 'https://www.facebook.com/groups/demo-community',
  'Liên hệ Admin qua Zalo', 'https://zalo.me/0900000000',
  true, 'CHƯA CÓ MÃ? LIÊN HỆ VỚI CHÚNG TÔI'
) on conflict (id) do nothing;

insert into public.activation_promotion_config_audit (config_id, revision, event, snapshot)
select id, revision, 'seed', to_jsonb(config)
  from public.activation_promotion_configs as config
 where id = 1
   and not exists (
     select 1 from public.activation_promotion_config_audit as audit
      where audit.config_id = config.id and audit.event = 'seed'
   );

create or replace function public.update_activation_promotion_config(
  p_expected_revision integer,
  p_actor_id uuid,
  p_config jsonb
)
returns public.activation_promotion_configs
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_config public.activation_promotion_configs;
  updated_config public.activation_promotion_configs;
begin
  if p_expected_revision is null or p_expected_revision < 1 or p_actor_id is null or p_config is null then
    raise exception 'activation_promotion_invalid_input' using errcode = '22023';
  end if;

  select * into current_config
    from public.activation_promotion_configs
   where id = 1
   for update;

  if not found then
    raise exception 'activation_promotion_unavailable' using errcode = 'P0001';
  end if;
  if current_config.revision <> p_expected_revision then
    raise exception 'activation_promotion_conflict' using errcode = '40001';
  end if;

  update public.activation_promotion_configs
     set enabled = (p_config->>'enabled')::boolean,
         name = pg_catalog.btrim(p_config->>'name'),
         start_at = (p_config->>'start_at')::timestamptz,
         end_at = (p_config->>'end_at')::timestamptz,
         timezone = p_config->>'timezone',
         headline = pg_catalog.btrim(p_config->>'headline'),
         description = pg_catalog.btrim(p_config->>'description'),
         primary_cta = pg_catalog.btrim(p_config->>'primary_cta'),
         primary_cta_url = p_config->>'primary_cta_url',
         community_cta = pg_catalog.btrim(p_config->>'community_cta'),
         community_cta_url = p_config->>'community_cta_url',
         facebook_cta = pg_catalog.btrim(p_config->>'facebook_cta'),
         facebook_cta_url = p_config->>'facebook_cta_url',
         admin_cta = pg_catalog.btrim(p_config->>'admin_cta'),
         admin_cta_url = p_config->>'admin_cta_url',
         contact_cta_enabled = (p_config->>'contact_cta_enabled')::boolean,
         contact_cta_heading = pg_catalog.btrim(p_config->>'contact_cta_heading'),
         revision = current_config.revision + 1,
         updated_at = pg_catalog.now(),
         updated_by = p_actor_id
   where id = 1
   returning * into updated_config;

  insert into public.activation_promotion_config_audit (config_id, revision, event, actor_id, snapshot)
  values (updated_config.id, updated_config.revision, 'update', p_actor_id, to_jsonb(updated_config));

  return updated_config;
end;
$$;

revoke all on function public.update_activation_promotion_config(integer, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.update_activation_promotion_config(integer, uuid, jsonb) to service_role;

notify pgrst, 'reload schema';
