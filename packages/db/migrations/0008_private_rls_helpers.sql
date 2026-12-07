-- Harden legacy tenant RLS helpers after all policies that reference their
-- function OIDs have been created. SET SCHEMA preserves those dependencies.

-- The local reset runner recreates only `public`; an earlier reset can leave
-- the UUID-only helper in `private` after its public policies were dropped.
-- Remove only that orphan so the newly recreated public helper can move back.
drop function if exists private.is_org_member(uuid);
drop function if exists private.has_org_role(uuid, public.org_role[]);

alter function public.is_org_member(uuid) set schema private;
alter function public.has_org_role(uuid, public.org_role[]) set schema private;

create or replace function private.is_org_member(org uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.organization_members m
     where m.organization_id = org
       and m.user_id = (select auth.uid())
  );
$$;

create or replace function private.has_org_role(org uuid, roles public.org_role[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.organization_members m
     where m.organization_id = org
       and m.user_id = (select auth.uid())
       and m.role = any(roles)
  );
$$;

revoke all on function private.is_org_member(uuid) from public, anon;
revoke all on function private.has_org_role(uuid, public.org_role[]) from public, anon;
grant execute on function private.is_org_member(uuid) to authenticated, service_role;
grant execute on function private.has_org_role(uuid, public.org_role[]) to authenticated, service_role;
