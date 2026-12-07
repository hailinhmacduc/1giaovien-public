-- Run as the database owner after creating and confirming the account in Supabase Auth.
-- psql "$DATABASE_URL" -v admin_email='admin@example.test' -f packages/db/scripts/bootstrap-admin.sql
\set ON_ERROR_STOP on
begin;
select set_config('app.bootstrap_admin_email', :'admin_email', true);

do $$
declare
  selected_user uuid;
  bound_user uuid;
begin
  select id into strict selected_user
    from auth.users
    where lower(email) = lower(current_setting('app.bootstrap_admin_email'))
      and email_confirmed_at is not null
    for update;

  lock table private.platform_root_admin in exclusive mode;
  select user_id into bound_user from private.platform_root_admin where singleton;
  if bound_user is not null and bound_user <> selected_user then
    raise exception 'A root administrator is already configured';
  end if;

  insert into private.platform_root_admin (singleton, user_id)
    values (true, selected_user)
    on conflict (singleton) do nothing;

  insert into public.platform_user_roles (user_id, role)
    values (selected_user, 'content_admin'::public.platform_role)
    on conflict (user_id) do update set role = excluded.role;
end
$$;
commit;
