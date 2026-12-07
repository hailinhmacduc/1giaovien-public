-- Bind destructive Storage maintenance to one Supabase project and make every
-- object name have exactly one durable textbook owner.

create table private.textbook_storage_project_binding (
  singleton boolean primary key default true check (singleton),
  binding_id uuid not null default gen_random_uuid() unique,
  project_ref text,
  configured_at timestamptz,
  check (project_ref is null or project_ref = 'local' or project_ref ~ '^[a-z0-9-]{10,64}$'),
  check ((project_ref is null and configured_at is null) or (project_ref is not null and configured_at is not null))
);
insert into private.textbook_storage_project_binding (singleton) values (true);
revoke all on private.textbook_storage_project_binding from public, anon, authenticated, service_role;

do $$
begin
  if exists (
    with owners as (
      select storage_path as object_name from public.textbook_files
      union all select rendered_image_path from public.textbook_pages where rendered_image_path is not null
      union all select storage_path from public.textbook_assets where storage_path is not null
    )
    select 1 from owners group by object_name having count(*) > 1
  ) then
    raise exception 'textbook_storage_owner_backfill_collision';
  end if;
end;
$$;

alter table public.textbook_pages
  add column rendered_image_size_bytes bigint,
  add column rendered_image_sha256 text,
  add constraint textbook_pages_rendered_image_metadata check (
    (rendered_image_path is null and rendered_image_size_bytes is null and rendered_image_sha256 is null)
    or (rendered_image_path is not null and rendered_image_size_bytes > 0
      and rendered_image_sha256 ~ '^[a-f0-9]{64}$')
  );

create table public.textbook_storage_objects (
  bucket_id text not null default 'textbooks' check (bucket_id = 'textbooks'),
  object_name text primary key,
  owner_kind text not null check (owner_kind in ('file', 'page', 'asset')),
  owner_id uuid not null,
  edition_id uuid not null references public.textbook_editions(id),
  ingestion_run_id uuid references public.textbook_ingestion_runs(id),
  mime_type text not null check (mime_type in ('application/pdf', 'image/png')),
  size_bytes bigint check (size_bytes is null or size_bytes > 0),
  content_sha256 text check (content_sha256 is null or content_sha256 ~ '^[a-f0-9]{64}$'),
  state text not null check (state in ('pending', 'bound', 'abandoned')),
  pending_expires_at timestamptz,
  bound_at timestamptz,
  abandoned_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_kind, owner_id),
  check ((state = 'pending' and pending_expires_at is not null and bound_at is null and abandoned_at is null)
      or (state = 'bound' and pending_expires_at is null and bound_at is not null and abandoned_at is null)
      or (state = 'abandoned' and abandoned_at is not null)),
  check ((owner_kind = 'file' and mime_type = 'application/pdf' and ingestion_run_id is null)
      or (owner_kind in ('page', 'asset') and mime_type = 'image/png' and ingestion_run_id is not null))
);
create index textbook_storage_objects_state_idx
  on public.textbook_storage_objects (state, pending_expires_at, abandoned_at, object_name);
create index textbook_storage_objects_edition_idx on public.textbook_storage_objects (edition_id);
create index textbook_storage_objects_run_idx on public.textbook_storage_objects (ingestion_run_id);
alter table public.textbook_storage_objects enable row level security;
revoke all on public.textbook_storage_objects from public, anon, authenticated;

insert into public.textbook_storage_objects
  (object_name, owner_kind, owner_id, edition_id, mime_type, size_bytes, content_sha256,
   state, pending_expires_at, bound_at, abandoned_at)
select file.storage_path, 'file', file.id, file.edition_id, 'application/pdf', file.size_bytes,
       case when file.sha256 ~ '^[a-f0-9]{64}$' then file.sha256 else null end,
       case when file.upload_state = 'abandoned' then 'abandoned'
            when file.extraction_status <> 'pending' or file.upload_state = 'uploaded' then 'bound'
            else 'pending' end,
       case when file.upload_state <> 'abandoned' and file.extraction_status = 'pending'
            and file.upload_state <> 'uploaded' then file.reservation_expires_at end,
       case when file.extraction_status <> 'pending' or file.upload_state = 'uploaded'
            then coalesce(file.uploaded_at, file.created_at) end,
       case when file.upload_state = 'abandoned' then coalesce(file.abandoned_at, file.updated_at) end
  from public.textbook_files file;

insert into public.textbook_storage_objects
  (object_name, owner_kind, owner_id, edition_id, ingestion_run_id, mime_type,
   size_bytes, content_sha256, state, bound_at)
select page.rendered_image_path, 'page', page.id, page.edition_id, page.ingestion_run_id,
       'image/png', page.rendered_image_size_bytes, page.rendered_image_sha256, 'bound', now()
  from public.textbook_pages page where page.rendered_image_path is not null;

insert into public.textbook_storage_objects
  (object_name, owner_kind, owner_id, edition_id, ingestion_run_id, mime_type,
   content_sha256, state, bound_at)
select asset.storage_path, 'asset', asset.id, page.edition_id, page.ingestion_run_id,
       'image/png', case when asset.content_hash ~ '^[a-f0-9]{64}$' then asset.content_hash end,
       'bound', now()
  from public.textbook_assets asset
  join public.textbook_pages page on page.id = asset.page_id
 where asset.storage_path is not null;

create or replace function private.sync_textbook_storage_owner()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  storage_name text;
  owner_type text := case tg_table_name when 'textbook_files' then 'file'
                        when 'textbook_pages' then 'page' else 'asset' end;
  owner_uuid uuid;
  edition_uuid uuid;
  run_id uuid;
  mime text := case when tg_table_name = 'textbook_files' then 'application/pdf' else 'image/png' end;
  size_bytes bigint;
  sha text;
  desired_state text;
  pending_until timestamptz;
  abandoned_time timestamptz;
begin
  if tg_op = 'DELETE' then
    storage_name := case when tg_table_name = 'textbook_pages' then to_jsonb(old) ->> 'rendered_image_path'
                        else to_jsonb(old) ->> 'storage_path' end;
    owner_uuid := old.id;
    if storage_name is not null then
      delete from public.textbook_storage_objects registry
       where registry.object_name = storage_name and registry.owner_kind = owner_type and registry.owner_id = owner_uuid;
    end if;
    return old;
  end if;

  storage_name := case when tg_table_name = 'textbook_pages' then to_jsonb(new) ->> 'rendered_image_path'
                      else to_jsonb(new) ->> 'storage_path' end;
  owner_uuid := new.id;
  if storage_name is null then return new; end if;
  if tg_table_name = 'textbook_files' then
    edition_uuid := new.edition_id;
    size_bytes := new.size_bytes;
    sha := case when new.sha256 ~ '^[a-f0-9]{64}$' then new.sha256 else null end;
    desired_state := case when new.upload_state = 'abandoned' then 'abandoned'
                          when new.upload_state = 'uploaded' or new.extraction_status <> 'pending' then 'bound'
                          else 'pending' end;
    pending_until := new.reservation_expires_at;
    abandoned_time := new.abandoned_at;
  elsif tg_table_name = 'textbook_pages' then
    edition_uuid := new.edition_id;
    run_id := new.ingestion_run_id;
    size_bytes := new.rendered_image_size_bytes;
    sha := new.rendered_image_sha256;
    desired_state := 'bound';
  else
    select page.edition_id, page.ingestion_run_id into edition_uuid, run_id
      from public.textbook_pages page where page.id = new.page_id;
    sha := case when new.content_hash ~ '^[a-f0-9]{64}$' then new.content_hash end;
    desired_state := 'bound';
  end if;

  insert into public.textbook_storage_objects
    (object_name, owner_kind, owner_id, edition_id, ingestion_run_id, mime_type,
     size_bytes, content_sha256, state, pending_expires_at, bound_at, abandoned_at)
  values
    (storage_name, owner_type, owner_uuid, edition_uuid, run_id, mime, size_bytes, sha, desired_state,
     case when desired_state = 'pending' then coalesce(pending_until, now() + interval '24 hours') end,
     case when desired_state = 'bound' then now() end,
     case when desired_state = 'abandoned' then coalesce(abandoned_time, now()) end)
  on conflict (object_name) do update
    set state = excluded.state, size_bytes = excluded.size_bytes,
        content_sha256 = excluded.content_sha256,
        pending_expires_at = excluded.pending_expires_at, bound_at = excluded.bound_at,
        abandoned_at = excluded.abandoned_at, updated_at = now()
  where public.textbook_storage_objects.owner_kind = excluded.owner_kind
    and public.textbook_storage_objects.owner_id = excluded.owner_id
    and public.textbook_storage_objects.edition_id = excluded.edition_id
    and public.textbook_storage_objects.ingestion_run_id is not distinct from excluded.ingestion_run_id
    and public.textbook_storage_objects.mime_type = excluded.mime_type;
  if not found then raise exception 'textbook_storage_owner_conflict'; end if;
  return new;
end;
$$;
revoke all on function private.sync_textbook_storage_owner() from public, anon, authenticated, service_role;

create trigger u_textbook_files_storage_owner after insert or update of upload_state, extraction_status on public.textbook_files
  for each row execute function private.sync_textbook_storage_owner();
create trigger u_textbook_files_storage_owner_delete after delete on public.textbook_files
  for each row execute function private.sync_textbook_storage_owner();
create trigger u_textbook_pages_storage_owner after insert on public.textbook_pages
  for each row when (new.rendered_image_path is not null) execute function private.sync_textbook_storage_owner();
create trigger u_textbook_pages_storage_owner_delete after delete on public.textbook_pages
  for each row when (old.rendered_image_path is not null) execute function private.sync_textbook_storage_owner();
create trigger u_textbook_assets_storage_owner after insert on public.textbook_assets
  for each row when (new.storage_path is not null) execute function private.sync_textbook_storage_owner();
create trigger u_textbook_assets_storage_owner_delete after delete on public.textbook_assets
  for each row when (old.storage_path is not null) execute function private.sync_textbook_storage_owner();

alter table public.textbook_files
  drop constraint textbook_files_upload_state_shape,
  add column adopted_at timestamptz,
  add column adopted_by_user_id uuid references auth.users(id) on delete set null,
  add column abandoned_by_user_id uuid references auth.users(id) on delete set null,
  add column abandonment_reason text,
  add constraint textbook_files_upload_state_shape
    check (upload_state in ('adoption_required', 'reserved', 'uploaded', 'abandoned'));

update public.textbook_files
   set upload_state = case
         when upload_state = 'abandoned' then 'abandoned'
         when extraction_status <> 'pending' or current_ingestion_run_id is not null then 'uploaded'
         when reservation_actor_user_id is null or reservation_key like 'legacy:%' then 'adoption_required'
         when reservation_expires_at <= now() then 'abandoned'
         else 'reserved' end,
       uploaded_at = case when extraction_status <> 'pending' or current_ingestion_run_id is not null
                          then coalesce(uploaded_at, created_at) else uploaded_at end,
       abandoned_at = case when extraction_status = 'pending' and current_ingestion_run_id is null
                               and upload_state <> 'abandoned' and reservation_expires_at <= now()
                            then now() else abandoned_at end,
       abandonment_reason = case when extraction_status = 'pending' and current_ingestion_run_id is null
                                      and upload_state <> 'abandoned' and reservation_expires_at <= now()
                                   then 'reservation_expired' else abandonment_reason end;

alter table public.textbook_files
  drop constraint textbook_files_uploaded_state_coherence,
  drop constraint textbook_files_abandon_before_processing,
  add constraint textbook_files_uploaded_state_coherence check (
    (upload_state = 'uploaded' and uploaded_at is not null and abandoned_at is null)
    or (upload_state in ('reserved', 'adoption_required') and uploaded_at is null and abandoned_at is null)
    or (upload_state = 'abandoned' and uploaded_at is null and abandoned_at is not null)
  ),
  add constraint textbook_files_reservation_actor_coherence check (
    (upload_state = 'adoption_required' and reservation_actor_user_id is null)
    or (upload_state = 'reserved' and reservation_actor_user_id is not null)
    or upload_state in ('uploaded', 'abandoned')
  ),
  add constraint textbook_files_adoption_coherence check (
    (adopted_at is null and adopted_by_user_id is null)
    or (adopted_at is not null and adopted_by_user_id is not null)
  ),
  add constraint textbook_files_abandonment_coherence check (
    (upload_state <> 'abandoned' and abandoned_by_user_id is null and abandonment_reason is null)
    or (upload_state = 'abandoned' and abandonment_reason is not null)
  );

alter table public.textbook_files drop constraint textbook_files_sha256_key;
create unique index textbook_files_active_sha256_idx on public.textbook_files (sha256)
  where upload_state <> 'abandoned';
create index textbook_files_adopted_by_idx on public.textbook_files (adopted_by_user_id);
create index textbook_files_abandoned_by_idx on public.textbook_files (abandoned_by_user_id);

create or replace function private.enforce_textbook_reservation_lifecycle()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.extraction_status <> 'pending' and new.upload_state in ('reserved', 'adoption_required') then
    new.upload_state := 'uploaded';
    new.uploaded_at := coalesce(new.uploaded_at, statement_timestamp());
    new.abandoned_at := null;
    new.abandoned_by_user_id := null;
    new.abandonment_reason := null;
  end if;
  if new.upload_state = 'reserved' and (new.reservation_actor_user_id is null or not exists (
    select 1 from public.platform_user_roles role
     where role.user_id = new.reservation_actor_user_id and role.role = 'content_admin'
  )) then
    raise exception 'textbook_reservation_actor_invalid';
  end if;
  if new.adopted_at is not null and (new.adopted_by_user_id is distinct from new.reservation_actor_user_id
    or not exists (select 1 from public.platform_user_roles role
                    where role.user_id = new.adopted_by_user_id and role.role = 'content_admin')) then
    raise exception 'textbook_reservation_adoption_actor_invalid';
  end if;
  if tg_op = 'UPDATE' and old.upload_state <> 'abandoned' and new.upload_state = 'abandoned'
    and new.abandoned_by_user_id is not null and (new.abandoned_by_user_id is distinct from old.reservation_actor_user_id
      or not exists (select 1 from public.platform_user_roles role
                      where role.user_id = new.abandoned_by_user_id and role.role = 'content_admin')) then
    raise exception 'textbook_reservation_abandon_actor_invalid';
  end if;
  if new.upload_state = 'reserved' and new.reservation_expires_at <= statement_timestamp()
    and (tg_op = 'INSERT' or old.upload_state <> 'reserved' or new.reservation_expires_at is not distinct from old.reservation_expires_at) then
    raise exception 'textbook_reservation_expired';
  end if;
  return new;
end;
$$;
revoke all on function private.enforce_textbook_reservation_lifecycle() from public, anon, authenticated, service_role;
create trigger v_textbook_files_reservation_lifecycle
  before insert or update on public.textbook_files
  for each row execute function private.enforce_textbook_reservation_lifecycle();
