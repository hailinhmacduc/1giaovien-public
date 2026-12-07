-- Machine vision output is kept separate from a human reviewer attestation.
-- It is immutable, bound to the exact rendered page bytes, and can be used by
-- a later publication policy only when the consensus status is `verified`.

create table public.textbook_machine_visual_validations (
  id uuid primary key default gen_random_uuid(),
  page_id uuid not null references public.textbook_pages(id) on delete cascade,
  validation_version text not null check (char_length(trim(validation_version)) between 1 and 100),
  source_page_content_hash text not null check (source_page_content_hash ~ '^[a-f0-9]{64}$'),
  source_rendered_image_sha256 text not null check (source_rendered_image_sha256 ~ '^[a-f0-9]{64}$'),
  status text not null check (status in ('verified', 'unresolved')),
  assets jsonb not null default '[]'::jsonb check (jsonb_typeof(assets) = 'array'),
  validation_hash text not null check (validation_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default clock_timestamp(),
  unique (page_id, validation_version, source_page_content_hash, source_rendered_image_sha256)
);

alter table public.textbook_machine_visual_validations enable row level security;
revoke all on table public.textbook_machine_visual_validations from public, anon, authenticated, service_role;
grant select, insert on table public.textbook_machine_visual_validations to service_role;
create index textbook_machine_visual_validations_current_idx
  on public.textbook_machine_visual_validations (page_id, source_page_content_hash, source_rendered_image_sha256)
  where status = 'verified';

create or replace function private.enforce_textbook_machine_visual_validation()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  page_content_hash text;
  page_image_hash text;
  expected_hash text;
begin
  if tg_op = 'UPDATE' then raise exception 'textbook_machine_visual_validation_immutable'; end if;
  if tg_op = 'DELETE' then
    if pg_catalog.pg_trigger_depth() = 1 then raise exception 'textbook_machine_visual_validation_immutable'; end if;
    return old;
  end if;
  select page.content_hash, page.rendered_image_sha256
    into page_content_hash, page_image_hash
    from public.textbook_pages page
   where page.id = new.page_id
   for share;
  if not found or page_image_hash is null
    or new.source_page_content_hash is distinct from page_content_hash
    or new.source_rendered_image_sha256 is distinct from page_image_hash then
    raise exception 'textbook_machine_visual_validation_source_invalid';
  end if;
  if exists (
    select 1
      from jsonb_array_elements(new.assets) asset
     where jsonb_typeof(asset) <> 'object'
        or asset ->> 'assetType' not in ('formula', 'image', 'table', 'diagram', 'callout')
        or coalesce(nullif(pg_catalog.btrim(asset ->> 'text'), ''), '') = ''
        or jsonb_typeof(asset -> 'bbox') <> 'object'
        or not (asset -> 'bbox' ?& array['x', 'y', 'width', 'height'])
  ) then
    raise exception 'textbook_machine_visual_validation_assets_invalid';
  end if;
  if new.status = 'unresolved' and new.assets <> '[]'::jsonb then
    raise exception 'textbook_machine_visual_validation_unresolved_assets';
  end if;
  expected_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(pg_catalog.jsonb_build_object(
      'version', 1,
      'pageId', new.page_id,
      'validationVersion', new.validation_version,
      'sourcePageContentHash', new.source_page_content_hash,
      'sourceRenderedImageSha256', new.source_rendered_image_sha256,
      'status', new.status,
      'assets', new.assets
    )::text, 'utf8'), 'sha256'), 'hex');
  new.validation_hash := expected_hash;
  return new;
end;
$$;
revoke all on function private.enforce_textbook_machine_visual_validation() from public, anon, authenticated, service_role;

create trigger z_textbook_machine_visual_validations_integrity
  before insert or update or delete on public.textbook_machine_visual_validations
  for each row execute function private.enforce_textbook_machine_visual_validation();

notify pgrst, 'reload schema';
