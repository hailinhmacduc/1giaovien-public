-- Harden preference writes after 0023: authenticated clients read only;
-- all profile/preference mutations pass through the validated RPC below.
-- Rollback before use: restore the previous application write path only after
-- reviewing 0023 data; do not drop teacher_preferences or teacher_profiles.

revoke insert, update, delete on table teacher_preferences from anon, authenticated;

drop function if exists save_teacher_settings(text, smallint, uuid, int, boolean, boolean, boolean, text);

create function save_teacher_settings(p_patch jsonb)
returns table (
  full_name text,
  school text,
  default_grade_id smallint,
  default_subject_id uuid,
  default_duration_minutes int,
  remind_lesson boolean,
  curriculum_updates boolean,
  material_suggestions boolean,
  theme text,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  current_user_id uuid := auth.uid();
  v_profile_touched boolean := false;
  v_preferences_touched boolean := false;
  v_display_name text;
  v_default_grade_id smallint;
  v_default_subject_id uuid;
  v_default_duration_minutes int;
  v_remind_lesson boolean;
  v_curriculum_updates boolean;
  v_material_suggestions boolean;
  v_theme text;
begin
  if current_user_id is null then
    raise exception 'settings_unauthorized' using errcode = '42501';
  end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object'
     or p_patch - array['profile', 'preferences']::text[] <> '{}'::jsonb
     or (not (p_patch ? 'profile') and not (p_patch ? 'preferences')) then
    raise exception 'settings_invalid_input' using errcode = '22023';
  end if;

  -- Serializes the first upsert too; FOR UPDATE below protects existing rows.
  perform pg_advisory_xact_lock(hashtextextended('teacher_preferences:' || current_user_id::text, 0));

  select profile.full_name into v_display_name
    from teacher_profiles profile where profile.user_id = current_user_id for update;

  select preferences.default_grade_id, preferences.default_subject_id, preferences.default_duration_minutes,
         preferences.remind_lesson, preferences.curriculum_updates, preferences.material_suggestions, preferences.theme
    into v_default_grade_id, v_default_subject_id, v_default_duration_minutes,
         v_remind_lesson, v_curriculum_updates, v_material_suggestions, v_theme
    from teacher_preferences preferences where preferences.user_id = current_user_id for update;
  if not found then
    v_default_grade_id := null;
    v_default_subject_id := null;
    v_default_duration_minutes := 45;
    v_remind_lesson := true;
    v_curriculum_updates := true;
    v_material_suggestions := false;
    v_theme := 'light';
  end if;

  if p_patch ? 'profile' then
    if jsonb_typeof(p_patch->'profile') <> 'object'
       or not ((p_patch->'profile') ? 'displayName')
       or ((p_patch -> 'profile') - 'displayName') <> '{}'::jsonb
       or jsonb_typeof(p_patch->'profile'->'displayName') <> 'string' then
      raise exception 'settings_invalid_input' using errcode = '22023';
    end if;
    v_display_name := btrim(p_patch->'profile'->>'displayName');
    if char_length(v_display_name) not between 1 and 120 then
      raise exception 'settings_invalid_input' using errcode = '22023';
    end if;
    v_profile_touched := true;
  end if;

  if p_patch ? 'preferences' then
    if jsonb_typeof(p_patch->'preferences') <> 'object'
       or ((p_patch -> 'preferences') - array[
         'defaultGradeId', 'defaultSubjectId', 'defaultDurationMinutes',
         'remindLesson', 'curriculumUpdates', 'materialSuggestions', 'theme'
       ]::text[]) <> '{}'::jsonb then
      raise exception 'settings_invalid_input' using errcode = '22023';
    end if;
    v_preferences_touched := true;

    if (p_patch->'preferences') ? 'defaultGradeId' then
      if jsonb_typeof(p_patch->'preferences'->'defaultGradeId') = 'null' then
        v_default_grade_id := null;
      elsif jsonb_typeof(p_patch->'preferences'->'defaultGradeId') = 'number' then
        begin
          v_default_grade_id := (p_patch->'preferences'->>'defaultGradeId')::smallint;
        exception when others then
          raise exception 'settings_invalid_input' using errcode = '22023';
        end;
        if v_default_grade_id not between 1 and 12 then
          raise exception 'settings_invalid_input' using errcode = '22023';
        end if;
      else
        raise exception 'settings_invalid_input' using errcode = '22023';
      end if;
    end if;

    if (p_patch->'preferences') ? 'defaultSubjectId' then
      if jsonb_typeof(p_patch->'preferences'->'defaultSubjectId') = 'null' then
        v_default_subject_id := null;
      elsif jsonb_typeof(p_patch->'preferences'->'defaultSubjectId') = 'string' then
        begin
          v_default_subject_id := (p_patch->'preferences'->>'defaultSubjectId')::uuid;
        exception when others then
          raise exception 'settings_invalid_input' using errcode = '22023';
        end;
      else
        raise exception 'settings_invalid_input' using errcode = '22023';
      end if;
    end if;

    if (p_patch->'preferences') ? 'defaultDurationMinutes' then
      if jsonb_typeof(p_patch->'preferences'->'defaultDurationMinutes') <> 'number' then
        raise exception 'settings_invalid_input' using errcode = '22023';
      end if;
      begin
        v_default_duration_minutes := (p_patch->'preferences'->>'defaultDurationMinutes')::int;
      exception when others then
        raise exception 'settings_invalid_input' using errcode = '22023';
      end;
      if v_default_duration_minutes not between 1 and 600 then
        raise exception 'settings_invalid_input' using errcode = '22023';
      end if;
    end if;

    if (p_patch->'preferences') ? 'remindLesson' then
      if jsonb_typeof(p_patch->'preferences'->'remindLesson') <> 'boolean' then raise exception 'settings_invalid_input' using errcode = '22023'; end if;
      v_remind_lesson := (p_patch->'preferences'->>'remindLesson')::boolean;
    end if;
    if (p_patch->'preferences') ? 'curriculumUpdates' then
      if jsonb_typeof(p_patch->'preferences'->'curriculumUpdates') <> 'boolean' then raise exception 'settings_invalid_input' using errcode = '22023'; end if;
      v_curriculum_updates := (p_patch->'preferences'->>'curriculumUpdates')::boolean;
    end if;
    if (p_patch->'preferences') ? 'materialSuggestions' then
      if jsonb_typeof(p_patch->'preferences'->'materialSuggestions') <> 'boolean' then raise exception 'settings_invalid_input' using errcode = '22023'; end if;
      v_material_suggestions := (p_patch->'preferences'->>'materialSuggestions')::boolean;
    end if;
    if (p_patch->'preferences') ? 'theme' then
      if jsonb_typeof(p_patch->'preferences'->'theme') <> 'string' then raise exception 'settings_invalid_input' using errcode = '22023'; end if;
      v_theme := p_patch->'preferences'->>'theme';
      if v_theme not in ('light', 'system') then raise exception 'settings_invalid_input' using errcode = '22023'; end if;
    end if;
  end if;

  if (v_default_grade_id is null) <> (v_default_subject_id is null) then
    raise exception 'settings_invalid_catalog_pair' using errcode = '22023';
  end if;
  if v_default_grade_id is not null and not exists (select 1 from grades where id = v_default_grade_id) then
    raise exception 'settings_invalid_grade' using errcode = '22023';
  end if;
  if v_default_subject_id is not null and not exists (select 1 from subjects where id = v_default_subject_id) then
    raise exception 'settings_invalid_subject' using errcode = '22023';
  end if;
  if v_default_grade_id is not null and not exists (
    select 1 from curriculum_outcomes where grade_id = v_default_grade_id and subject_id = v_default_subject_id
  ) then
    raise exception 'settings_invalid_catalog_pair' using errcode = '22023';
  end if;

  if v_profile_touched then
    update teacher_profiles set full_name = v_display_name where user_id = current_user_id;
    if not found then insert into teacher_profiles (user_id, full_name) values (current_user_id, v_display_name); end if;
  end if;
  if v_preferences_touched then
    insert into teacher_preferences (
      user_id, default_grade_id, default_subject_id, default_duration_minutes,
      remind_lesson, curriculum_updates, material_suggestions, theme
    ) values (
      current_user_id, v_default_grade_id, v_default_subject_id, v_default_duration_minutes,
      v_remind_lesson, v_curriculum_updates, v_material_suggestions, v_theme
    ) on conflict (user_id) do update set
      default_grade_id = excluded.default_grade_id,
      default_subject_id = excluded.default_subject_id,
      default_duration_minutes = excluded.default_duration_minutes,
      remind_lesson = excluded.remind_lesson,
      curriculum_updates = excluded.curriculum_updates,
      material_suggestions = excluded.material_suggestions,
      theme = excluded.theme;
  end if;

  return query
  select profile.full_name, profile.school,
         preferences.default_grade_id, preferences.default_subject_id,
         preferences.default_duration_minutes, preferences.remind_lesson,
         preferences.curriculum_updates, preferences.material_suggestions,
         preferences.theme, preferences.updated_at
    from (select current_user_id as user_id) actor
    left join teacher_profiles profile on profile.user_id = actor.user_id
    left join teacher_preferences preferences on preferences.user_id = actor.user_id;
end;
$$;

revoke all on function save_teacher_settings(jsonb) from public, anon, authenticated;
grant execute on function save_teacher_settings(jsonb) to authenticated;
