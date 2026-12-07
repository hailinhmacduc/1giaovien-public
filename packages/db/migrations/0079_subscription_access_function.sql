-- Central server-side access check for the trial-mode license gate.
-- The function exposes only a boolean and never returns subscription details.

create or replace function public.has_active_account_subscription()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
begin
  if current_user_id is null then
    return false;
  end if;

  if exists (
    select 1
      from public.platform_user_roles
     where user_id = current_user_id
       and role = 'content_admin'
  ) then
    return true;
  end if;

  return exists (
    select 1
      from public.account_subscriptions
     where user_id = current_user_id
       and plan <> 'free'
       and status = 'active'
       and (expires_at is null or expires_at > pg_catalog.now())
  );
end;
$$;

revoke all on function public.has_active_account_subscription() from public, anon, authenticated, service_role;
grant execute on function public.has_active_account_subscription() to authenticated, service_role;

notify pgrst, 'reload schema';
