-- Personalise the teacher profile: add a nullable `gender` used to pick the
-- Vietnamese honorific (Thầy/Cô) in the dashboard greeting, and let the
-- validated settings RPC persist both `gender` and the teaching `levels`
-- (Tiểu học / THCS / THPT) that already exist on teacher_profiles.
-- teacher_profiles stays client-immutable (0028) — save_teacher_settings is
-- still the sole authenticated write path, so it grows to cover the new fields
-- while preserving anything the caller omits.
-- Rollback before use: restore the 0025 function body and drop the gender
-- column only after retaining teacher_profiles data.

alter table public.teacher_profiles
  add column if not exists gender text
  check (gender is null or gender in ('male', 'female', 'other'));

-- The RETURNS TABLE gains `gender` and `levels`, which changes the function's
-- result type — CREATE OR REPLACE cannot do that, so drop the 0025 version
-- first. PostgREST re-discovers the new signature on the next schema reload.
drop function if exists public.save_teacher_settings(jsonb);

create or replace function public.save_teacher_settings(p_patch jsonb)
returns table (
  full_name text, school text, gender text, levels text[],
  default_grade_id smallint, default_subject_id uuid,
  default_duration_minutes int, remind_lesson boolean, curriculum_updates boolean,
  material_suggestions boolean, theme text, updated_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  v_profile_touched boolean := false;
  v_preferences_touched boolean := false;
  v_display_name text;
  v_gender text;
  v_levels public.education_level_code[];
  v_level_text text;
  v_default_grade_id smallint;
  v_default_subject_id uuid;
  v_default_duration_minutes int;
  v_remind_lesson boolean;
  v_curriculum_updates boolean;
  v_material_suggestions boolean;
  v_theme text;
begin
  if current_user_id is null then raise exception 'settings_unauthorized' using errcode = '42501'; end if;
  if p_patch is null or pg_catalog.jsonb_typeof(p_patch) <> 'object'
     or p_patch - array['profile', 'preferences']::text[] <> '{}'::jsonb
     or (not (p_patch ? 'profile') and not (p_patch ? 'preferences')) then
    raise exception 'settings_invalid_input' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('teacher_preferences:' || current_user_id::text, 0));
  select profile.full_name, profile.gender, profile.levels into v_display_name, v_gender, v_levels
    from public.teacher_profiles profile where profile.user_id = current_user_id for update;
  if v_levels is null then v_levels := '{}'::public.education_level_code[]; end if;
  select preferences.default_grade_id, preferences.default_subject_id, preferences.default_duration_minutes,
         preferences.remind_lesson, preferences.curriculum_updates, preferences.material_suggestions, preferences.theme
    into v_default_grade_id, v_default_subject_id, v_default_duration_minutes,
         v_remind_lesson, v_curriculum_updates, v_material_suggestions, v_theme
    from public.teacher_preferences preferences where preferences.user_id = current_user_id for update;
  if not found then
    v_default_grade_id := null; v_default_subject_id := null; v_default_duration_minutes := 45;
    v_remind_lesson := true; v_curriculum_updates := true; v_material_suggestions := false; v_theme := 'light';
  end if;

  if p_patch ? 'profile' then
    if pg_catalog.jsonb_typeof(p_patch->'profile') <> 'object'
       or not ((p_patch->'profile') ? 'displayName')
       or ((p_patch -> 'profile') - array['displayName', 'gender', 'levels']::text[]) <> '{}'::jsonb
       or pg_catalog.jsonb_typeof(p_patch->'profile'->'displayName') <> 'string' then
      raise exception 'settings_invalid_input' using errcode = '22023';
    end if;
    v_display_name := pg_catalog.btrim(p_patch->'profile'->>'displayName');
    if pg_catalog.char_length(v_display_name) not between 1 and 120 then raise exception 'settings_invalid_input' using errcode = '22023'; end if;

    if (p_patch->'profile') ? 'gender' then
      if pg_catalog.jsonb_typeof(p_patch->'profile'->'gender') = 'null' then v_gender := null;
      elsif pg_catalog.jsonb_typeof(p_patch->'profile'->'gender') = 'string' then
        v_gender := p_patch->'profile'->>'gender';
        if v_gender not in ('male', 'female', 'other') then raise exception 'settings_invalid_input' using errcode = '22023'; end if;
      else raise exception 'settings_invalid_input' using errcode = '22023'; end if;
    end if;

    if (p_patch->'profile') ? 'levels' then
      if pg_catalog.jsonb_typeof(p_patch->'profile'->'levels') <> 'array' then raise exception 'settings_invalid_input' using errcode = '22023'; end if;
      v_levels := '{}'::public.education_level_code[];
      for v_level_text in select pg_catalog.jsonb_array_elements_text(p_patch->'profile'->'levels') loop
        if v_level_text not in ('primary', 'lower_secondary', 'upper_secondary') then raise exception 'settings_invalid_input' using errcode = '22023'; end if;
        if not (v_level_text::public.education_level_code = any (v_levels)) then
          v_levels := v_levels || v_level_text::public.education_level_code;
        end if;
      end loop;
    end if;

    v_profile_touched := true;
  end if;

  if p_patch ? 'preferences' then
    if pg_catalog.jsonb_typeof(p_patch->'preferences') <> 'object'
       or ((p_patch -> 'preferences') - array['defaultGradeId', 'defaultSubjectId', 'defaultDurationMinutes', 'remindLesson', 'curriculumUpdates', 'materialSuggestions', 'theme']::text[]) <> '{}'::jsonb then
      raise exception 'settings_invalid_input' using errcode = '22023';
    end if;
    v_preferences_touched := true;
    if (p_patch->'preferences') ? 'defaultGradeId' then
      if pg_catalog.jsonb_typeof(p_patch->'preferences'->'defaultGradeId') = 'null' then v_default_grade_id := null;
      elsif pg_catalog.jsonb_typeof(p_patch->'preferences'->'defaultGradeId') = 'number' then
        begin v_default_grade_id := (p_patch->'preferences'->>'defaultGradeId')::smallint; exception when others then raise exception 'settings_invalid_input' using errcode = '22023'; end;
        if v_default_grade_id not between 1 and 12 then raise exception 'settings_invalid_input' using errcode = '22023'; end if;
      else raise exception 'settings_invalid_input' using errcode = '22023'; end if;
    end if;
    if (p_patch->'preferences') ? 'defaultSubjectId' then
      if pg_catalog.jsonb_typeof(p_patch->'preferences'->'defaultSubjectId') = 'null' then v_default_subject_id := null;
      elsif pg_catalog.jsonb_typeof(p_patch->'preferences'->'defaultSubjectId') = 'string' then
        begin v_default_subject_id := (p_patch->'preferences'->>'defaultSubjectId')::uuid; exception when others then raise exception 'settings_invalid_input' using errcode = '22023'; end;
      else raise exception 'settings_invalid_input' using errcode = '22023'; end if;
    end if;
    if (p_patch->'preferences') ? 'defaultDurationMinutes' then
      if pg_catalog.jsonb_typeof(p_patch->'preferences'->'defaultDurationMinutes') <> 'number' then raise exception 'settings_invalid_input' using errcode = '22023'; end if;
      begin v_default_duration_minutes := (p_patch->'preferences'->>'defaultDurationMinutes')::int; exception when others then raise exception 'settings_invalid_input' using errcode = '22023'; end;
      if v_default_duration_minutes not between 1 and 600 then raise exception 'settings_invalid_input' using errcode = '22023'; end if;
    end if;
    if (p_patch->'preferences') ? 'remindLesson' then if pg_catalog.jsonb_typeof(p_patch->'preferences'->'remindLesson') <> 'boolean' then raise exception 'settings_invalid_input' using errcode = '22023'; end if; v_remind_lesson := (p_patch->'preferences'->>'remindLesson')::boolean; end if;
    if (p_patch->'preferences') ? 'curriculumUpdates' then if pg_catalog.jsonb_typeof(p_patch->'preferences'->'curriculumUpdates') <> 'boolean' then raise exception 'settings_invalid_input' using errcode = '22023'; end if; v_curriculum_updates := (p_patch->'preferences'->>'curriculumUpdates')::boolean; end if;
    if (p_patch->'preferences') ? 'materialSuggestions' then if pg_catalog.jsonb_typeof(p_patch->'preferences'->'materialSuggestions') <> 'boolean' then raise exception 'settings_invalid_input' using errcode = '22023'; end if; v_material_suggestions := (p_patch->'preferences'->>'materialSuggestions')::boolean; end if;
    if (p_patch->'preferences') ? 'theme' then if pg_catalog.jsonb_typeof(p_patch->'preferences'->'theme') <> 'string' then raise exception 'settings_invalid_input' using errcode = '22023'; end if; v_theme := p_patch->'preferences'->>'theme'; if v_theme not in ('light', 'system') then raise exception 'settings_invalid_input' using errcode = '22023'; end if; end if;
  end if;

  if (v_default_grade_id is null) <> (v_default_subject_id is null) then raise exception 'settings_invalid_catalog_pair' using errcode = '22023'; end if;
  if v_default_grade_id is not null and not exists (select 1 from public.grades where id = v_default_grade_id) then raise exception 'settings_invalid_grade' using errcode = '22023'; end if;
  if v_default_subject_id is not null and not exists (select 1 from public.subjects where id = v_default_subject_id) then raise exception 'settings_invalid_subject' using errcode = '22023'; end if;
  if v_default_grade_id is not null and not exists (select 1 from public.curriculum_outcomes where grade_id = v_default_grade_id and subject_id = v_default_subject_id) then raise exception 'settings_invalid_catalog_pair' using errcode = '22023'; end if;

  if v_profile_touched then
    update public.teacher_profiles set full_name = v_display_name, gender = v_gender, levels = v_levels where user_id = current_user_id;
    if not found then insert into public.teacher_profiles (user_id, full_name, gender, levels) values (current_user_id, v_display_name, v_gender, v_levels); end if;
  end if;
  if v_preferences_touched then
    insert into public.teacher_preferences (user_id, default_grade_id, default_subject_id, default_duration_minutes, remind_lesson, curriculum_updates, material_suggestions, theme)
    values (current_user_id, v_default_grade_id, v_default_subject_id, v_default_duration_minutes, v_remind_lesson, v_curriculum_updates, v_material_suggestions, v_theme)
    on conflict (user_id) do update set default_grade_id = excluded.default_grade_id, default_subject_id = excluded.default_subject_id,
      default_duration_minutes = excluded.default_duration_minutes, remind_lesson = excluded.remind_lesson,
      curriculum_updates = excluded.curriculum_updates, material_suggestions = excluded.material_suggestions, theme = excluded.theme;
  end if;

  return query select profile.full_name, profile.school, profile.gender::text, profile.levels::text[],
    preferences.default_grade_id, preferences.default_subject_id,
    preferences.default_duration_minutes, preferences.remind_lesson, preferences.curriculum_updates,
    preferences.material_suggestions, preferences.theme, preferences.updated_at
    from (select current_user_id as user_id) actor
    left join public.teacher_profiles profile on profile.user_id = actor.user_id
    left join public.teacher_preferences preferences on preferences.user_id = actor.user_id;
end;
$$;

revoke all on function public.save_teacher_settings(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_teacher_settings(jsonb) to authenticated, service_role;
