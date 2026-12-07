-- 0036 revokes PUBLIC but the self-hosted cluster has direct default EXECUTE
-- grants for anon. Remove that inherited grant explicitly: these are BFF-only
-- student mutation RPCs and must never be PostgREST-callable without a user.

revoke all on function public.homeroom_add_student(uuid, jsonb) from public, anon;
grant execute on function public.homeroom_add_student(uuid, jsonb) to authenticated;

revoke all on function public.homeroom_save_student_profile(uuid, uuid, jsonb) from public, anon;
grant execute on function public.homeroom_save_student_profile(uuid, uuid, jsonb) to authenticated;

revoke all on function public.homeroom_set_student_photo_path(uuid, uuid, text) from public, anon;
grant execute on function public.homeroom_set_student_photo_path(uuid, uuid, text) to authenticated;

revoke all on function public.homeroom_preflight_student_photo_update(uuid, uuid) from public, anon;
grant execute on function public.homeroom_preflight_student_photo_update(uuid, uuid) to authenticated;
