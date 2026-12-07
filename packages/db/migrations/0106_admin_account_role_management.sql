-- Establish one immutable application root administrator and make all other
-- Admin Console accounts either read-only reviewers or ordinary teachers.

create schema if not exists private;

create table private.platform_root_admin (
  singleton boolean primary key default true check (singleton),
  user_id uuid not null unique references auth.users(id) on delete restrict,
  established_at timestamptz not null default pg_catalog.clock_timestamp()
);

revoke all on table private.platform_root_admin from public, anon, authenticated;

create or replace function private.enforce_primary_admin_identity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1
      from private.platform_root_admin root_admin
     where root_admin.singleton
       and root_admin.user_id = old.id
  ) and (
    new.id <> old.id
    or lower(new.email) is distinct from lower(old.email)
  ) then
    raise exception 'primary_admin_identity_protected' using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke all on function private.enforce_primary_admin_identity() from public, anon, authenticated;

create trigger auth_users_primary_admin_identity_guard
before update of id, email on auth.users
for each row execute function private.enforce_primary_admin_identity();

create unique index platform_user_roles_one_role_per_user
  on public.platform_user_roles (user_id);

create or replace function private.enforce_primary_admin_role()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.role = 'content_admin'::public.platform_role
       and exists (
         select 1
           from private.platform_root_admin root_admin
          where root_admin.singleton
            and root_admin.user_id = old.user_id
       ) then
      raise exception 'primary_admin_role_protected' using errcode = '42501';
    end if;
    return old;
  end if;

  if new.role = 'content_admin'::public.platform_role
     and not exists (
       select 1
         from private.platform_root_admin root_admin
        where root_admin.singleton
          and root_admin.user_id = new.user_id
     ) then
    raise exception 'non_primary_admin_role_forbidden' using errcode = '42501';
  end if;

  if tg_op = 'UPDATE'
     and old.role = 'content_admin'::public.platform_role
     and exists (
       select 1
         from private.platform_root_admin root_admin
        where root_admin.singleton
          and root_admin.user_id = old.user_id
     )
     and (new.user_id <> old.user_id or new.role <> old.role) then
    raise exception 'primary_admin_role_protected' using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke all on function private.enforce_primary_admin_role() from public, anon, authenticated;

create trigger platform_user_roles_primary_admin_guard
before insert or update or delete on public.platform_user_roles
for each row execute function private.enforce_primary_admin_role();

create or replace function private.is_primary_admin_id(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from private.platform_root_admin root_admin
      join auth.users auth_user
        on auth_user.id = root_admin.user_id
      join public.platform_user_roles role
        on role.user_id = root_admin.user_id
       and role.role = 'content_admin'::public.platform_role
     where root_admin.singleton
       and root_admin.user_id = p_user_id
  )
$$;

revoke all on function private.is_primary_admin_id(uuid) from public, anon, authenticated;

create or replace function public.is_primary_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_primary_admin_id(auth.uid())
$$;

revoke all on function public.is_primary_admin() from public, anon;
grant execute on function public.is_primary_admin() to authenticated, service_role;

create table public.admin_account_mutation_leases (
  token uuid primary key default gen_random_uuid(),
  actor_id uuid not null references auth.users(id) on delete cascade,
  target_user_id uuid references auth.users(id) on delete cascade,
  kind text not null default 'mutation' check (kind in ('mutation', 'account_delete')),
  expires_at timestamptz not null default (pg_catalog.clock_timestamp() + interval '10 minutes')
);

create index admin_account_mutation_leases_actor_idx
  on public.admin_account_mutation_leases (actor_id, expires_at);

alter table public.admin_account_mutation_leases enable row level security;
revoke all on table public.admin_account_mutation_leases from public, anon, authenticated, service_role;

create or replace function public.admin_set_account_role(
  p_actor_id uuid,
  p_target_user_id uuid,
  p_role text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  primary_admin_id uuid;
begin
  if p_actor_id is null
     or p_target_user_id is null
     or p_role is null
     or p_role not in ('teacher', 'content_reviewer') then
    raise exception 'admin_role_invalid_input' using errcode = '22023';
  end if;

  select user_id
    into primary_admin_id
    from private.platform_root_admin
   where singleton
   for update;

  if primary_admin_id is null
     or p_actor_id <> primary_admin_id
     or not private.is_primary_admin_id(p_actor_id) then
    raise exception 'admin_role_actor_forbidden' using errcode = '42501';
  end if;

  if p_target_user_id = primary_admin_id then
    raise exception 'admin_primary_admin_protected' using errcode = '42501';
  end if;

  if not exists (select 1 from auth.users where id = p_target_user_id) then
    raise exception 'admin_role_target_not_found' using errcode = 'P0002';
  end if;

  delete from public.admin_account_mutation_leases
   where expires_at <= pg_catalog.clock_timestamp();

  if exists (
    select 1
      from public.admin_account_mutation_leases
     where actor_id = p_target_user_id
  ) then
    raise exception 'admin_role_target_busy' using errcode = 'P0001';
  end if;

  delete from public.platform_user_roles
   where user_id = p_target_user_id;

  if p_role = 'content_reviewer' then
    insert into public.platform_user_roles (user_id, role)
    values (p_target_user_id, 'content_reviewer'::public.platform_role);
  end if;

  return p_role;
end;
$$;

revoke all on function public.admin_set_account_role(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.admin_set_account_role(uuid, uuid, text) to service_role;

create or replace function public.admin_begin_account_mutation(p_actor_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  lease_token uuid;
  primary_admin_id uuid;
begin
  if p_actor_id is null then
    raise exception 'admin_role_invalid_input' using errcode = '22023';
  end if;

  delete from public.admin_account_mutation_leases
   where expires_at <= pg_catalog.clock_timestamp();

  select user_id
    into primary_admin_id
    from private.platform_root_admin
   where singleton
   for update;

  if primary_admin_id is null
     or p_actor_id <> primary_admin_id
     or not private.is_primary_admin_id(p_actor_id) then
    raise exception 'admin_role_actor_forbidden' using errcode = '42501';
  end if;

  if exists (
    select 1
      from public.admin_account_mutation_leases
     where kind = 'account_delete'
       and target_user_id = p_actor_id
  ) then
    raise exception 'admin_account_delete_in_progress' using errcode = 'P0001';
  end if;

  insert into public.admin_account_mutation_leases (actor_id, kind)
  values (p_actor_id, 'mutation')
  returning token into lease_token;

  return lease_token;
end;
$$;

create or replace function public.admin_begin_account_deletion(
  p_actor_id uuid,
  p_target_user_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  lease_token uuid;
  primary_admin_id uuid;
begin
  if p_actor_id is null or p_target_user_id is null then
    raise exception 'admin_role_invalid_input' using errcode = '22023';
  end if;

  select user_id
    into primary_admin_id
    from private.platform_root_admin
   where singleton
   for update;

  if primary_admin_id is null
     or p_actor_id <> primary_admin_id
     or not private.is_primary_admin_id(p_actor_id) then
    raise exception 'admin_role_actor_forbidden' using errcode = '42501';
  end if;

  if p_target_user_id = primary_admin_id then
    raise exception 'admin_account_self_delete' using errcode = '42501';
  end if;

  if not exists (select 1 from auth.users where id = p_target_user_id) then
    raise exception 'admin_role_target_not_found' using errcode = 'P0002';
  end if;

  delete from public.admin_account_mutation_leases
   where expires_at <= pg_catalog.clock_timestamp();

  if exists (
    select 1
      from public.admin_account_mutation_leases
     where actor_id = p_target_user_id
        or (kind = 'account_delete' and target_user_id = p_target_user_id)
  ) then
    raise exception 'admin_role_target_busy' using errcode = 'P0001';
  end if;

  insert into public.admin_account_mutation_leases (actor_id, target_user_id, kind)
  values (p_actor_id, p_target_user_id, 'account_delete')
  returning token into lease_token;

  return lease_token;
end;
$$;

create or replace function public.admin_finish_account_mutation(
  p_actor_id uuid,
  p_token uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  removed_count integer;
begin
  delete from public.admin_account_mutation_leases
   where token = p_token
     and actor_id = p_actor_id;
  get diagnostics removed_count = row_count;
  return removed_count = 1;
end;
$$;

revoke all on function public.admin_begin_account_mutation(uuid) from public, anon, authenticated;
revoke all on function public.admin_begin_account_deletion(uuid, uuid) from public, anon, authenticated;
revoke all on function public.admin_finish_account_mutation(uuid, uuid) from public, anon, authenticated;
grant execute on function public.admin_begin_account_mutation(uuid) to service_role;
grant execute on function public.admin_begin_account_deletion(uuid, uuid) to service_role;
grant execute on function public.admin_finish_account_mutation(uuid, uuid) to service_role;

notify pgrst, 'reload schema';
