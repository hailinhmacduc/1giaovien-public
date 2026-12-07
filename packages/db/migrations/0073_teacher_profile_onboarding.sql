-- Collect the minimum profile data after a new OAuth/email account is created.
-- Existing profiles remain usable; only rows explicitly marked for onboarding
-- are routed through the setup screen.

alter table public.teacher_profiles
  add column if not exists username text,
  add column if not exists onboarding_required boolean not null default false,
  add column if not exists profile_completed_at timestamptz;

do $$
begin
  if not exists (
    select 1
      from pg_catalog.pg_constraint
     where conrelid = 'public.teacher_profiles'::pg_catalog.regclass
       and conname = 'teacher_profiles_username_format'
  ) then
    alter table public.teacher_profiles
      add constraint teacher_profiles_username_format
      check (username is null or username ~ '^[a-z][a-z0-9._-]{2,31}$');
  end if;
end;
$$;

create unique index if not exists teacher_profiles_username_lower_idx
  on public.teacher_profiles (lower(username))
  where username is not null;

-- A pre-existing empty profile is also incomplete. Profiles with a real name
-- are intentionally not forced through onboarding after this migration.
update public.teacher_profiles
   set onboarding_required = true
 where onboarding_required = false
   and pg_catalog.btrim(coalesce(full_name, '')) = '';

drop function if exists public.complete_teacher_profile(text, text);

create or replace function public.complete_teacher_profile(
  p_username text,
  p_full_name text
)
returns table (
  username text,
  full_name text,
  onboarding_required boolean,
  profile_completed_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  v_username text := pg_catalog.lower(pg_catalog.btrim(p_username));
  v_full_name text := pg_catalog.btrim(p_full_name);
  v_completed_at timestamptz := now();
begin
  if current_user_id is null then
    raise exception 'profile_unauthorized' using errcode = '42501';
  end if;
  if pg_catalog.char_length(v_username) not between 3 and 32
     or v_username !~ '^[a-z][a-z0-9._-]{2,31}$' then
    raise exception 'profile_invalid_username' using errcode = '22023';
  end if;
  if pg_catalog.char_length(v_full_name) not between 1 and 120 then
    raise exception 'profile_invalid_name' using errcode = '22023';
  end if;

  update public.teacher_profiles
     set username = v_username,
         full_name = v_full_name,
         onboarding_required = false,
         profile_completed_at = v_completed_at,
         updated_at = v_completed_at
   where user_id = current_user_id;

  if not found then
    insert into public.teacher_profiles (
      user_id, username, full_name, onboarding_required, profile_completed_at, updated_at
    ) values (
      current_user_id, v_username, v_full_name, false, v_completed_at, v_completed_at
    );
  end if;

  return query
  select profile.username, profile.full_name, profile.onboarding_required, profile.profile_completed_at
    from public.teacher_profiles profile
   where profile.user_id = current_user_id;
exception
  when unique_violation then
    raise exception 'profile_username_taken' using errcode = '23505';
end;
$$;

revoke all on function public.complete_teacher_profile(text, text) from public, anon, authenticated, service_role;
grant execute on function public.complete_teacher_profile(text, text) to authenticated, service_role;
