-- Teacher avatars: a profile photo the teacher uploads in Cài đặt, shown in the
-- header user cluster and next to their name on shared library cards.
--
-- The bucket is deliberately PUBLIC: an avatar is displayed to other teachers
-- browsing "Thư viện chia sẻ", where signing a URL per contributor per page
-- would cost a round trip per card and defeat CDN caching. Nothing private is
-- stored here — only the image the teacher chose to publish under their name.
--
-- teacher_profiles stays client-immutable (0028), so pointing a profile at a
-- freshly uploaded object needs its own SECURITY DEFINER RPC. The RPC accepts
-- only a path inside the caller's own folder, so a compromised client cannot
-- claim another teacher's object as its avatar.
--
-- Rollback before use: drop the function, drop the column, and delete the
-- bucket's objects; no other table references avatar_path.

alter table public.teacher_profiles
  add column if not exists avatar_path text;

-- Uploads always transcode to WebP before they reach Storage, so the bucket
-- accepts nothing else; the size limit is a backstop behind the route's own.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'avatars',
  'avatars',
  true,
  2097152,
  array['image/webp']::text[]
)
on conflict (id) do update
  set public = true,
      file_size_limit = 2097152,
      allowed_mime_types = excluded.allowed_mime_types;

-- Returns the path being replaced so the caller can delete the old object
-- after the pointer has moved. Passing null clears the avatar.
create or replace function public.set_teacher_avatar_path(p_path text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  v_previous_path text;
begin
  if current_user_id is null then
    raise exception 'settings_unauthorized' using errcode = '42501';
  end if;

  if p_path is not null and p_path !~ (
    '^teachers/' || current_user_id::text
    || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$'
  ) then
    raise exception 'settings_invalid_input' using errcode = '22023';
  end if;

  select profile.avatar_path into v_previous_path
    from public.teacher_profiles profile
    where profile.user_id = current_user_id
    for update;

  update public.teacher_profiles set avatar_path = p_path where user_id = current_user_id;
  if not found then
    insert into public.teacher_profiles (user_id, avatar_path) values (current_user_id, p_path);
  end if;

  return v_previous_path;
end;
$$;

revoke all on function public.set_teacher_avatar_path(text) from public, anon, authenticated, service_role;
grant execute on function public.set_teacher_avatar_path(text) to authenticated, service_role;
