-- Preschool is intentionally outside the general-education enum/catalog.
-- Old SGK/grade/assessment contracts keep their three education levels.
create table public.teacher_workspace_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  preschool_enabled boolean not null default false,
  age_groups text[] not null default '{}',
  default_workspace text not null default 'general' check (default_workspace in ('general','preschool')),
  updated_at timestamptz not null default now(),
  check (age_groups <@ array['nursery','3-4','4-5','5-6']::text[] and cardinality(age_groups) <= 4),
  check (not preschool_enabled or cardinality(age_groups) > 0),
  check (default_workspace <> 'preschool' or preschool_enabled)
);
alter table public.teacher_workspace_settings enable row level security;
revoke all on public.teacher_workspace_settings from public, anon, authenticated, service_role;
grant select on public.teacher_workspace_settings to authenticated;
grant select, insert, update, delete on public.teacher_workspace_settings to service_role;
create policy workspace_self_read on public.teacher_workspace_settings for select to authenticated using (user_id = (select auth.uid()));

-- One transaction preserves the established validated settings writer, including
-- its grade/subject checks and per-teacher lock, while adding preschool settings.
create function public.save_teacher_settings_v2(p_patch jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  old_patch jsonb := p_patch;
  profile_patch jsonb := p_patch->'profile';
  result jsonb;
  enabled boolean;
  ages text[];
  target text;
  general_levels jsonb;
  general_count integer;
begin
  if actor is null then raise exception 'settings_unauthorized' using errcode='42501'; end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then raise exception 'settings_invalid_input' using errcode='22023'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('teacher_preferences:' || actor::text, 0));
  select w.preschool_enabled, w.age_groups, w.default_workspace into enabled, ages, target
    from public.teacher_workspace_settings w where w.user_id=actor;
  enabled := coalesce(enabled,false); ages := coalesce(ages,'{}'); target := coalesce(target,'general');
  if profile_patch is not null then
    if jsonb_typeof(profile_patch) <> 'object' then raise exception 'settings_invalid_input' using errcode='22023'; end if;
    if profile_patch ? 'levels' then
      if jsonb_typeof(profile_patch->'levels') <> 'array' or jsonb_array_length(profile_patch->'levels') > 4 then raise exception 'settings_invalid_input' using errcode='22023'; end if;
      if exists(select 1 from jsonb_array_elements(profile_patch->'levels') e where jsonb_typeof(e) <> 'string' or e #>> '{}' not in ('preschool','primary','lower_secondary','upper_secondary')) then raise exception 'settings_invalid_input' using errcode='22023'; end if;
      enabled := (profile_patch->'levels') ? 'preschool';
      select coalesce(jsonb_agg(distinct e),'[]') into general_levels from jsonb_array_elements(profile_patch->'levels') e where e <> '"preschool"'::jsonb;
      old_patch := jsonb_set(old_patch,'{profile,levels}',general_levels);
    end if;
    if profile_patch ? 'ageGroups' then
      if jsonb_typeof(profile_patch->'ageGroups') <> 'array' or jsonb_array_length(profile_patch->'ageGroups') > 4 then raise exception 'settings_invalid_input' using errcode='22023'; end if;
      if exists(select 1 from jsonb_array_elements(profile_patch->'ageGroups') e where jsonb_typeof(e) <> 'string' or e #>> '{}' not in ('nursery','3-4','4-5','5-6')) then raise exception 'settings_invalid_input' using errcode='22023'; end if;
      select coalesce(array_agg(distinct e),'{}') into ages from jsonb_array_elements_text(profile_patch->'ageGroups') e;
    end if;
    if profile_patch ? 'defaultWorkspace' then
      if jsonb_typeof(profile_patch->'defaultWorkspace') <> 'string' or profile_patch->>'defaultWorkspace' not in ('general','preschool') then raise exception 'settings_invalid_input' using errcode='22023'; end if;
      target := profile_patch->>'defaultWorkspace';
    end if;
    old_patch := old_patch #- '{profile,ageGroups}' #- '{profile,defaultWorkspace}';
  end if;
  if enabled and cardinality(ages)=0 then raise exception 'settings_age_required' using errcode='22023'; end if;
  select to_jsonb(saved) into result from public.save_teacher_settings(old_patch) saved;
  select cardinality(p.levels) into general_count from public.teacher_profiles p where p.user_id=actor;
  if not enabled then target := 'general';
  elsif coalesce(general_count,0)=0 then target := 'preschool'; end if;
  insert into public.teacher_workspace_settings(user_id,preschool_enabled,age_groups,default_workspace)
    values(actor,enabled,ages,target)
    on conflict(user_id) do update set preschool_enabled=excluded.preschool_enabled,age_groups=excluded.age_groups,default_workspace=excluded.default_workspace,updated_at=now();
  return result;
end;
$$;
revoke all on function public.save_teacher_settings_v2(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.save_teacher_settings_v2(jsonb) to authenticated,service_role;

create function public.complete_teacher_workspace_profile(p_username text,p_full_name text,p_levels jsonb,p_age_groups jsonb,p_default_workspace text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  if auth.uid() is null then raise exception 'profile_unauthorized' using errcode='42501'; end if;
  if p_levels is null or jsonb_typeof(p_levels)<>'array' or jsonb_array_length(p_levels)=0 then raise exception 'profile_level_required' using errcode='22023'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('teacher_preferences:' || auth.uid()::text, 0));
  select to_jsonb(p) into result from public.complete_teacher_profile(p_username,p_full_name) p;
  perform public.save_teacher_settings_v2(jsonb_build_object('profile',jsonb_build_object('displayName',p_full_name,'levels',p_levels,'ageGroups',p_age_groups,'defaultWorkspace',p_default_workspace)));
  return result;
end;
$$;
revoke all on function public.complete_teacher_workspace_profile(text,text,jsonb,jsonb,text) from public,anon,authenticated,service_role;
grant execute on function public.complete_teacher_workspace_profile(text,text,jsonb,jsonb,text) to authenticated,service_role;

create table public.preschool_plans (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 160),
  age_group text not null check (age_group in ('nursery','3-4','4-5','5-6')),
  kind text not null check (kind in ('activity','week')),
  content jsonb not null check (jsonb_typeof(content)='object' and content->>'schemaVersion'='preschool-plan-v1' and octet_length(content::text)<=65536),
  scheduled_date date,
  scheduled_time time,
  archived boolean not null default false,
  revision integer not null default 1 check(revision>0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index preschool_plans_owner_updated_idx on public.preschool_plans(user_id,updated_at desc,id);
alter table public.preschool_plans enable row level security;
revoke all on public.preschool_plans from public,anon,authenticated,service_role;
grant select,insert,update on public.preschool_plans to authenticated;
grant select,insert,update,delete on public.preschool_plans to service_role;
create policy preschool_plan_read on public.preschool_plans for select to authenticated using(user_id=(select auth.uid()));
create policy preschool_plan_insert on public.preschool_plans for insert to authenticated with check(user_id=(select auth.uid()) and exists(select 1 from public.teacher_workspace_settings w where w.user_id=(select auth.uid()) and w.preschool_enabled));
create policy preschool_plan_update on public.preschool_plans for update to authenticated using(user_id=(select auth.uid())) with check(user_id=(select auth.uid()));
create function private.preschool_plan_revision() returns trigger language plpgsql set search_path='' as $$
begin
  if new.id<>old.id or new.user_id<>old.user_id then raise exception 'preschool_plan_identity_immutable'; end if;
  new.revision := old.revision+1; new.updated_at := now(); new.created_at := old.created_at; return new;
end;
$$;
revoke all on function private.preschool_plan_revision() from public,anon,authenticated,service_role;
create trigger preschool_plan_revision before update on public.preschool_plans for each row execute function private.preschool_plan_revision();
