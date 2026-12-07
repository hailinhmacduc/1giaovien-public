-- Persist per-teacher UI preferences without changing teacher_profiles,
-- which remains the authoritative source for full_name and school.
--
-- Numbering note: the original Task 7 plan reserved 0021, but this branch
-- already applied 0021_material_lifecycle_hardening.sql and
-- 0022_material_recovery_ownership.sql. This is therefore the next additive
-- migration. Rollback before use: drop function save_teacher_settings(...) and
-- table teacher_preferences only; do not alter teacher_profiles or catalog data.

create table teacher_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  default_grade_id smallint references grades(id),
  default_subject_id uuid references subjects(id),
  default_duration_minutes int not null default 45 check (default_duration_minutes between 1 and 600),
  remind_lesson boolean not null default true,
  curriculum_updates boolean not null default true,
  material_suggestions boolean not null default false,
  theme text not null default 'light' check (theme in ('light', 'system')),
  updated_at timestamptz not null default now(),
  check ((default_grade_id is null) = (default_subject_id is null))
);

create trigger t_teacher_preferences_updated before update on teacher_preferences
  for each row execute function set_updated_at();

alter table teacher_preferences enable row level security;

create policy teacher_preferences_self_read on teacher_preferences
  for select using (user_id = auth.uid());
create policy teacher_preferences_self_insert on teacher_preferences
  for insert with check (user_id = auth.uid());
create policy teacher_preferences_self_update on teacher_preferences
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());

grant select, insert, update on teacher_preferences to authenticated;

-- The function keeps the profile and preference update in one database
-- transaction. It never accepts a user id: auth.uid() is the only owner.
create function save_teacher_settings(
  p_display_name text,
  p_default_grade_id smallint,
  p_default_subject_id uuid,
  p_default_duration_minutes int,
  p_remind_lesson boolean,
  p_curriculum_updates boolean,
  p_material_suggestions boolean,
  p_theme text
)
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
security invoker
set search_path = public
as $$
declare
  current_user_id uuid := auth.uid();
begin
  if current_user_id is null then
    raise exception 'settings_unauthorized' using errcode = '42501';
  end if;

  if (p_default_grade_id is null) <> (p_default_subject_id is null) then
    raise exception 'settings_invalid_catalog_pair' using errcode = '22023';
  end if;

  if p_default_grade_id is not null and not exists (
    select 1 from grades where id = p_default_grade_id
  ) then
    raise exception 'settings_invalid_grade' using errcode = '22023';
  end if;

  if p_default_subject_id is not null and not exists (
    select 1 from subjects where id = p_default_subject_id
  ) then
    raise exception 'settings_invalid_subject' using errcode = '22023';
  end if;

  if p_default_grade_id is not null and not exists (
    select 1
      from curriculum_outcomes
     where grade_id = p_default_grade_id
       and subject_id = p_default_subject_id
  ) then
    raise exception 'settings_invalid_catalog_pair' using errcode = '22023';
  end if;

  update teacher_profiles
     set full_name = p_display_name
   where user_id = current_user_id;
  if not found then
    insert into teacher_profiles (user_id, full_name)
    values (current_user_id, p_display_name);
  end if;

  insert into teacher_preferences (
    user_id, default_grade_id, default_subject_id, default_duration_minutes,
    remind_lesson, curriculum_updates, material_suggestions, theme
  ) values (
    current_user_id, p_default_grade_id, p_default_subject_id, p_default_duration_minutes,
    p_remind_lesson, p_curriculum_updates, p_material_suggestions, p_theme
  )
  on conflict (user_id) do update set
    default_grade_id = excluded.default_grade_id,
    default_subject_id = excluded.default_subject_id,
    default_duration_minutes = excluded.default_duration_minutes,
    remind_lesson = excluded.remind_lesson,
    curriculum_updates = excluded.curriculum_updates,
    material_suggestions = excluded.material_suggestions,
    theme = excluded.theme;

  return query
  select profile.full_name, profile.school,
         preferences.default_grade_id, preferences.default_subject_id,
         preferences.default_duration_minutes, preferences.remind_lesson,
         preferences.curriculum_updates, preferences.material_suggestions,
         preferences.theme, preferences.updated_at
    from teacher_profiles profile
    join teacher_preferences preferences on preferences.user_id = profile.user_id
   where profile.user_id = current_user_id;
end;
$$;

revoke all on function save_teacher_settings(text, smallint, uuid, int, boolean, boolean, boolean, text) from public;
grant execute on function save_teacher_settings(text, smallint, uuid, int, boolean, boolean, boolean, text) to authenticated;
