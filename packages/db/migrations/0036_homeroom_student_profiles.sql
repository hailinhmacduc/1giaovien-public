-- Detailed student intake and private profile photos.
--
-- This migration is additive. The JSON payloads are validated by the domain
-- boundary before they reach these manager-gated RPCs; the SQL still enforces
-- class ownership, active membership, organization scope, and group scope.

alter table public.homeroom_students
  add column nickname text,
  add column identifying_features text,
  add column contact_address text,
  add column photo_path text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'homeroom',
  'homeroom',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']::text[]
)
on conflict (id) do update
  set public = false,
      file_size_limit = 5242880,
      allowed_mime_types = excluded.allowed_mime_types;

-- RLS predicates and security-invoker homeroom RPCs resolve three audited
-- private helpers. Authenticated gets schema lookup only; function EXECUTE
-- remains individually allowlisted and anon/service_role retain no USAGE.
grant usage on schema private to authenticated;

-- Insert a new student only for an authenticated manager of the supplied
-- class. This is deliberately private and SECURITY DEFINER because a new
-- student cannot satisfy an active-membership RLS predicate until after this
-- insert; it independently repeats the public RPC's auth/class checks.
create or replace function private.homeroom_insert_student_for_managed_class(
  p_class_id uuid,
  p_profile jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_org_id uuid;
  v_student_id uuid;
begin
  if v_uid is null then
    raise exception 'homeroom_unauthorized' using errcode = '42501';
  end if;
  if not private.homeroom_can_manage_class(p_class_id) then
    raise exception 'homeroom_class_forbidden' using errcode = '42501';
  end if;

  select organization_id into v_org_id
    from public.homeroom_classes
    where id = p_class_id;
  if v_org_id is null then
    raise exception 'homeroom_class_not_found' using errcode = 'P0002';
  end if;

  insert into public.homeroom_students (
    organization_id, student_code, full_name, gender, date_of_birth, email, phone,
    nickname, identifying_features, contact_address
  ) values (
    v_org_id,
    nullif(p_profile->>'student_code', ''),
    coalesce(p_profile->>'full_name', ''),
    nullif(p_profile->>'gender', ''),
    nullif(p_profile->>'date_of_birth', '')::date,
    nullif(p_profile->>'email', ''),
    nullif(p_profile->>'phone', ''),
    nullif(p_profile->>'nickname', ''),
    nullif(p_profile->>'identifying_features', ''),
    nullif(p_profile->>'contact_address', '')
  ) returning id into v_student_id;

  return v_student_id;
end;
$$;
revoke all on function private.homeroom_insert_student_for_managed_class(uuid, jsonb) from public, anon;
grant execute on function private.homeroom_insert_student_for_managed_class(uuid, jsonb) to authenticated, service_role;

-- The original class wizard and CSV import both predate the detailed-profile
-- RPC and also create a student before its class membership exists. Preserve
-- their security-invoker boundary while routing those writes through the same
-- independently manager-checked helper, rather than leaving a direct INSERT
-- policy open to every organization member.
create or replace function public.homeroom_create_class(payload jsonb)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_org uuid;
  v_class_id uuid;
  v_group jsonb;
  v_student jsonb;
  v_rule jsonb;
  v_setting jsonb;
  v_student_id uuid;
  v_group_id uuid;
begin
  if v_uid is null then
    raise exception 'homeroom_unauthorized' using errcode = '42501';
  end if;

  select organization_id into v_org
    from organization_members where user_id = v_uid
    order by created_at asc limit 1;
  if v_org is null then
    raise exception 'homeroom_no_organization' using errcode = '42501';
  end if;

  insert into homeroom_classes (
    organization_id, name, grade_level, education_level, school_year, room,
    homeroom_teacher_id, status, notes
  ) values (
    v_org,
    coalesce(payload->>'name', ''),
    payload->>'grade_level',
    payload->>'education_level',
    coalesce(payload->>'school_year', ''),
    payload->>'room',
    v_uid,
    coalesce(payload->>'status', 'active'),
    payload->>'notes'
  ) returning id into v_class_id;

  for v_group in select * from jsonb_array_elements(coalesce(payload->'groups', '[]'::jsonb))
  loop
    insert into homeroom_groups (class_id, name, color_token, sort_order)
    values (
      v_class_id,
      v_group->>'name',
      v_group->>'color_token',
      coalesce((v_group->>'sort_order')::int, 0)
    );
  end loop;

  for v_student in select * from jsonb_array_elements(coalesce(payload->'students', '[]'::jsonb))
  loop
    select private.homeroom_insert_student_for_managed_class(v_class_id, v_student)
      into v_student_id;

    insert into homeroom_class_memberships (class_id, student_id)
    values (v_class_id, v_student_id);

    if nullif(v_student->>'group', '') is not null then
      select id into v_group_id from homeroom_groups
        where class_id = v_class_id and name = v_student->>'group';
      if v_group_id is not null then
        insert into homeroom_group_memberships (group_id, student_id, created_by)
        values (v_group_id, v_student_id, v_uid);
      end if;
    end if;

    if nullif(v_student->>'guardian_name', '') is not null then
      insert into homeroom_guardians (organization_id, student_id, full_name, phone, is_primary)
      values (v_org, v_student_id, v_student->>'guardian_name', nullif(v_student->>'guardian_phone', ''), true);
    end if;

    if nullif(v_student->>'role_code', '') is not null then
      insert into homeroom_role_assignments (class_id, student_id, role_code, created_by)
      values (v_class_id, v_student_id, v_student->>'role_code', v_uid);
    end if;
  end loop;

  for v_rule in select * from jsonb_array_elements(coalesce(payload->'competition_rules', '[]'::jsonb))
  loop
    insert into homeroom_competition_rules (
      organization_id, class_id, name, category, allowed_scope, default_points
    ) values (
      v_org, v_class_id,
      v_rule->>'name', v_rule->>'category',
      coalesce(v_rule->>'allowed_scope', 'both'),
      coalesce((v_rule->>'default_points')::numeric, 0)
    );
  end loop;

  for v_setting in select * from jsonb_array_elements(coalesce(payload->'settings', '[]'::jsonb))
  loop
    insert into homeroom_settings (organization_id, class_id, key, value, updated_by)
    values (v_org, v_class_id, v_setting->>'key', v_setting->'value', v_uid);
  end loop;

  insert into homeroom_audit_logs (organization_id, class_id, actor_id, entity_type, entity_id, action, after_data)
  values (v_org, v_class_id, v_uid, 'class', v_class_id::text, 'create', jsonb_build_object('name', payload->>'name'));

  return v_class_id;
end;
$$;

create or replace function public.homeroom_import_students(p_class_id uuid, p_rows jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_org uuid;
  v_row jsonb;
  v_student_id uuid;
  v_group_id uuid;
  v_count int := 0;
begin
  if v_uid is null or not private.homeroom_can_manage_class(p_class_id) then
    raise exception 'homeroom_class_forbidden' using errcode = '42501';
  end if;

  select organization_id into v_org from homeroom_classes where id = p_class_id;
  if v_org is null then
    raise exception 'homeroom_class_not_found' using errcode = 'P0002';
  end if;

  for v_row in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb))
  loop
    select private.homeroom_insert_student_for_managed_class(p_class_id, v_row)
      into v_student_id;

    insert into homeroom_class_memberships (class_id, student_id)
    values (p_class_id, v_student_id)
    on conflict (class_id, student_id) do nothing;

    if nullif(v_row->>'group', '') is not null then
      select id into v_group_id from homeroom_groups where class_id = p_class_id and name = v_row->>'group';
      if v_group_id is not null then
        insert into homeroom_group_memberships (group_id, student_id, created_by)
        values (v_group_id, v_student_id, v_uid);
      end if;
    end if;

    if nullif(v_row->>'guardian_name', '') is not null then
      insert into homeroom_guardians (organization_id, student_id, full_name, phone, is_primary)
      values (v_org, v_student_id, v_row->>'guardian_name', nullif(v_row->>'guardian_phone', ''), true);
    end if;

    v_count := v_count + 1;
  end loop;

  return jsonb_build_object('imported', v_count);
end;
$$;

-- Create a detailed student, their active class membership, optional active
-- group membership, and submitted guardians as one transaction.
create function public.homeroom_add_student(p_class_id uuid, p_profile jsonb)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_org_id uuid;
  v_student_id uuid;
  v_group_id uuid := nullif(p_profile->>'group_id', '')::uuid;
  v_guardian jsonb;
  v_primary_count int;
begin
  if v_uid is null then
    raise exception 'homeroom_unauthorized' using errcode = '42501';
  end if;
  if not private.homeroom_can_manage_class(p_class_id) then
    raise exception 'homeroom_class_forbidden' using errcode = '42501';
  end if;

  select organization_id into v_org_id
    from homeroom_classes
    where id = p_class_id;
  if v_org_id is null then
    raise exception 'homeroom_class_not_found' using errcode = 'P0002';
  end if;

  select count(*) into v_primary_count
    from jsonb_array_elements(coalesce(p_profile->'guardians', '[]'::jsonb)) guardian
    where coalesce((guardian->>'is_primary')::boolean, false);
  if v_primary_count > 1 then
    raise exception 'homeroom_multiple_primary_guardians' using errcode = '22023';
  end if;

  if v_group_id is not null and not exists (
    select 1 from homeroom_groups where id = v_group_id and class_id = p_class_id
  ) then
    raise exception 'homeroom_group_not_in_class' using errcode = '22023';
  end if;

  select private.homeroom_insert_student_for_managed_class(p_class_id, p_profile)
    into v_student_id;

  insert into homeroom_class_memberships (class_id, student_id, status)
  values (p_class_id, v_student_id, 'active');

  if v_group_id is not null then
    insert into homeroom_group_memberships (group_id, student_id, created_by)
    values (v_group_id, v_student_id, v_uid);
  end if;

  for v_guardian in select * from jsonb_array_elements(coalesce(p_profile->'guardians', '[]'::jsonb))
  loop
    insert into homeroom_guardians (
      organization_id, student_id, full_name, relationship, phone, email, address,
      preferred_channel, is_primary, is_emergency
    ) values (
      v_org_id,
      v_student_id,
      coalesce(v_guardian->>'full_name', ''),
      nullif(v_guardian->>'relationship', ''),
      nullif(v_guardian->>'phone', ''),
      nullif(v_guardian->>'email', ''),
      nullif(v_guardian->>'address', ''),
      nullif(v_guardian->>'preferred_channel', ''),
      coalesce((v_guardian->>'is_primary')::boolean, false),
      coalesce((v_guardian->>'is_emergency')::boolean, false)
    );
  end loop;

  return v_student_id;
end;
$$;
revoke all on function public.homeroom_add_student(uuid, jsonb) from public;
grant execute on function public.homeroom_add_student(uuid, jsonb) to authenticated;

-- Save scalar profile fields, replace the active group only after validating
-- its class scope, and update/insert guardians only under this student.
create function public.homeroom_save_student_profile(
  p_class_id uuid,
  p_student_id uuid,
  p_profile jsonb
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_org_id uuid;
  v_student_org_id uuid;
  v_requested_group_id uuid := nullif(p_profile->>'group_id', '')::uuid;
  v_current_group_id uuid;
  v_guardian jsonb;
  v_guardian_id uuid;
  v_primary_count int;
begin
  if v_uid is null then
    raise exception 'homeroom_unauthorized' using errcode = '42501';
  end if;
  if not private.homeroom_can_manage_class(p_class_id) then
    raise exception 'homeroom_class_forbidden' using errcode = '42501';
  end if;

  select organization_id into v_org_id
    from homeroom_classes
    where id = p_class_id;
  if v_org_id is null then
    raise exception 'homeroom_class_not_found' using errcode = 'P0002';
  end if;

  select count(*) into v_primary_count
    from jsonb_array_elements(coalesce(p_profile->'guardians', '[]'::jsonb)) guardian
    where coalesce((guardian->>'is_primary')::boolean, false);
  if v_primary_count > 1 then
    raise exception 'homeroom_multiple_primary_guardians' using errcode = '22023';
  end if;

  select student.organization_id into v_student_org_id
    from homeroom_class_memberships membership
    join homeroom_students student on student.id = membership.student_id
    where membership.class_id = p_class_id
      and membership.student_id = p_student_id
      and membership.status = 'active'
      and membership.left_at is null;
  if v_student_org_id is null or v_student_org_id <> v_org_id then
    raise exception 'homeroom_active_membership_not_found' using errcode = 'P0002';
  end if;

  if v_requested_group_id is not null and not exists (
    select 1 from homeroom_groups where id = v_requested_group_id and class_id = p_class_id
  ) then
    raise exception 'homeroom_group_not_in_class' using errcode = '22023';
  end if;

  update homeroom_students
    set student_code = nullif(p_profile->>'student_code', ''),
        full_name = coalesce(p_profile->>'full_name', ''),
        gender = nullif(p_profile->>'gender', ''),
        date_of_birth = nullif(p_profile->>'date_of_birth', '')::date,
        email = nullif(p_profile->>'email', ''),
        phone = nullif(p_profile->>'phone', ''),
        nickname = nullif(p_profile->>'nickname', ''),
        identifying_features = nullif(p_profile->>'identifying_features', ''),
        contact_address = nullif(p_profile->>'contact_address', '')
    where id = p_student_id
      and organization_id = v_org_id;
  if not found then
    raise exception 'homeroom_student_not_found' using errcode = 'P0002';
  end if;

  -- Group membership is class-scoped. A student can have only one active
  -- group globally today, so an active group from another class is corrupt
  -- state for this save request and must never be silently closed here.
  perform 1
    from homeroom_group_memberships membership
    join homeroom_groups group_record on group_record.id = membership.group_id
    where membership.student_id = p_student_id
      and membership.ended_at is null
      and group_record.class_id <> p_class_id
    for update of membership;
  if found then
    raise exception 'homeroom_active_group_outside_class' using errcode = '23514';
  end if;

  select membership.group_id into v_current_group_id
    from homeroom_group_memberships membership
    join homeroom_groups group_record on group_record.id = membership.group_id
    where membership.student_id = p_student_id
      and membership.ended_at is null
      and group_record.class_id = p_class_id
    for update of membership;

  if v_current_group_id is distinct from v_requested_group_id then
    update homeroom_group_memberships membership
      set ended_at = now()
      from homeroom_groups group_record
      where membership.group_id = group_record.id
        and membership.student_id = p_student_id
        and membership.ended_at is null
        and group_record.class_id = p_class_id;

    if v_requested_group_id is not null then
      insert into homeroom_group_memberships (group_id, student_id, created_by)
      values (v_requested_group_id, p_student_id, v_uid);
    end if;
  end if;

  -- Demote before the row-by-row updates below. This lets a complete profile
  -- payload choose a different existing or new primary guardian without a
  -- transient collision with the partial unique index.
  if v_primary_count = 1 then
    update homeroom_guardians
      set is_primary = false
      where student_id = p_student_id
        and organization_id = v_org_id
        and is_primary;
  end if;

  for v_guardian in select * from jsonb_array_elements(coalesce(p_profile->'guardians', '[]'::jsonb))
  loop
    v_guardian_id := nullif(v_guardian->>'id', '')::uuid;
    if v_guardian_id is null then
      insert into homeroom_guardians (
        organization_id, student_id, full_name, relationship, phone, email, address,
        preferred_channel, is_primary, is_emergency
      ) values (
        v_org_id,
        p_student_id,
        coalesce(v_guardian->>'full_name', ''),
        nullif(v_guardian->>'relationship', ''),
        nullif(v_guardian->>'phone', ''),
        nullif(v_guardian->>'email', ''),
        nullif(v_guardian->>'address', ''),
        nullif(v_guardian->>'preferred_channel', ''),
        coalesce((v_guardian->>'is_primary')::boolean, false),
        coalesce((v_guardian->>'is_emergency')::boolean, false)
      );
    else
      update homeroom_guardians
        set full_name = coalesce(v_guardian->>'full_name', ''),
            relationship = nullif(v_guardian->>'relationship', ''),
            phone = nullif(v_guardian->>'phone', ''),
            email = nullif(v_guardian->>'email', ''),
            address = nullif(v_guardian->>'address', ''),
            preferred_channel = nullif(v_guardian->>'preferred_channel', ''),
            is_primary = coalesce((v_guardian->>'is_primary')::boolean, false),
            is_emergency = coalesce((v_guardian->>'is_emergency')::boolean, false)
        where id = v_guardian_id
          and student_id = p_student_id
          and organization_id = v_org_id;
      if not found then
        raise exception 'homeroom_guardian_not_found' using errcode = 'P0002';
      end if;
    end if;
  end loop;
end;
$$;
revoke all on function public.homeroom_save_student_profile(uuid, uuid, jsonb) from public;
grant execute on function public.homeroom_save_student_profile(uuid, uuid, jsonb) to authenticated;

-- Return the former private object path after replacing it. Storage object
-- lifecycle remains in the authorized BFF, which deletes the former path only
-- after this transaction succeeds.
create or replace function public.homeroom_set_student_photo_path(
  p_class_id uuid,
  p_student_id uuid,
  p_photo_path text
)
returns text
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_org_id uuid;
  v_previous_photo_path text;
begin
  if v_uid is null then
    raise exception 'homeroom_unauthorized' using errcode = '42501';
  end if;
  select organization_id into v_org_id
    from homeroom_classes
    where id = p_class_id;
  if v_org_id is null then
    raise exception 'homeroom_class_not_found' using errcode = 'P0002';
  end if;
  if not exists (
    select 1
      from homeroom_classes class_record
      where class_record.id = p_class_id
        and (
          class_record.homeroom_teacher_id = v_uid
          or exists (
            select 1 from organization_members member
             where member.organization_id = v_org_id
               and member.user_id = v_uid
               and member.role in ('owner', 'admin')
          )
        )
  ) then
    raise exception 'homeroom_class_forbidden' using errcode = '42501';
  end if;

  select student.photo_path into v_previous_photo_path
    from homeroom_class_memberships membership
    join homeroom_students student on student.id = membership.student_id
    where membership.class_id = p_class_id
      and membership.student_id = p_student_id
      and membership.status = 'active'
      and membership.left_at is null
      and student.organization_id = v_org_id
    for update of student;
  if not found then
    raise exception 'homeroom_active_membership_not_found' using errcode = 'P0002';
  end if;

  update homeroom_students
    set photo_path = p_photo_path
    where id = p_student_id
      and organization_id = v_org_id;

  return v_previous_photo_path;
end;
$$;
revoke all on function public.homeroom_set_student_photo_path(uuid, uuid, text) from public;
grant execute on function public.homeroom_set_student_photo_path(uuid, uuid, text) to authenticated;

-- The public invoker RPC needs the same RLS-scoped photo_path right as a
-- manager's direct update. The trigger below validates every write, whether it
-- originated in that RPC or directly from an authenticated manager.
revoke update on table public.homeroom_students from anon, authenticated;
grant update (student_code, full_name, gender, date_of_birth, email, phone, nickname, identifying_features, contact_address, photo_path)
  on table public.homeroom_students to authenticated;

create or replace function public.homeroom_enforce_student_photo_path()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if new.photo_path is null or new.photo_path !~ (
    '^students/' || new.organization_id::text || '/' || new.id::text ||
    '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|png|webp)$'
  ) then
    raise exception 'homeroom_invalid_photo_path' using errcode = '22023';
  end if;
  return new;
end;
$$;

drop trigger if exists t_homeroom_students_photo_path_owned on public.homeroom_students;
create trigger t_homeroom_students_photo_path_owned
  before update of photo_path on public.homeroom_students
  for each row execute function public.homeroom_enforce_student_photo_path();

-- This preflight is deliberately session-bound and repeats the class/student
-- checks before the BFF constructs its service-role Storage client. The later
-- path-setting RPC remains authoritative, so a concurrent membership/role
-- change is still rejected after an upload and triggers BFF compensation.
create or replace function public.homeroom_preflight_student_photo_update(
  p_class_id uuid,
  p_student_id uuid
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_org_id uuid;
begin
  if v_uid is null then
    raise exception 'homeroom_unauthorized' using errcode = '42501';
  end if;
  if not private.homeroom_can_manage_class(p_class_id) then
    raise exception 'homeroom_class_forbidden' using errcode = '42501';
  end if;

  select organization_id into v_org_id
    from homeroom_classes
    where id = p_class_id;
  if v_org_id is null then
    raise exception 'homeroom_class_not_found' using errcode = 'P0002';
  end if;

  perform 1
    from homeroom_class_memberships membership
    join homeroom_students student on student.id = membership.student_id
    where membership.class_id = p_class_id
      and membership.student_id = p_student_id
      and membership.status = 'active'
      and membership.left_at is null
      and student.organization_id = v_org_id;
  if not found then
    raise exception 'homeroom_active_membership_not_found' using errcode = 'P0002';
  end if;

  return v_org_id;
end;
$$;
revoke all on function public.homeroom_preflight_student_photo_update(uuid, uuid) from public;
grant execute on function public.homeroom_preflight_student_photo_update(uuid, uuid) to authenticated;

-- Direct profile and guardian edits are allowed only to a manager of a class
-- containing the active student. The create-student RPC still needs the
-- pre-membership student INSERT policy from 0032; guardian inserts occur only
-- after the membership exists and are therefore manager-scoped too.
drop policy if exists hs_update on public.homeroom_students;
create policy hs_update on public.homeroom_students for update
  using (exists (
    select 1
      from public.homeroom_class_memberships membership
      join public.homeroom_classes class_record on class_record.id = membership.class_id
      where membership.student_id = homeroom_students.id
        and membership.status = 'active'
        and membership.left_at is null
        and class_record.organization_id = homeroom_students.organization_id
        and private.homeroom_can_manage_class(membership.class_id)
  ))
  with check (exists (
    select 1
      from public.homeroom_class_memberships membership
      join public.homeroom_classes class_record on class_record.id = membership.class_id
      where membership.student_id = homeroom_students.id
        and membership.status = 'active'
        and membership.left_at is null
        and class_record.organization_id = homeroom_students.organization_id
        and private.homeroom_can_manage_class(membership.class_id)
  ));

-- A student row has no class key until its manager-gated RPC creates the
-- membership. Close the direct INSERT surface instead of retaining the broad
-- org-member policy from 0032; the private helper above carries and rechecks
-- the class context before bypassing this policy.
drop policy if exists hs_insert on public.homeroom_students;
create policy hs_insert on public.homeroom_students for insert
  with check (false);

drop policy if exists hg_insert on public.homeroom_guardians;
create policy hg_insert on public.homeroom_guardians for insert
  with check (exists (
    select 1
      from public.homeroom_class_memberships membership
      join public.homeroom_classes class_record on class_record.id = membership.class_id
      where membership.student_id = homeroom_guardians.student_id
        and membership.status = 'active'
        and membership.left_at is null
        and class_record.organization_id = homeroom_guardians.organization_id
        and private.homeroom_can_manage_class(membership.class_id)
  ));

drop policy if exists hg_update on public.homeroom_guardians;
create policy hg_update on public.homeroom_guardians for update
  using (exists (
    select 1
      from public.homeroom_class_memberships membership
      join public.homeroom_classes class_record on class_record.id = membership.class_id
      where membership.student_id = homeroom_guardians.student_id
        and membership.status = 'active'
        and membership.left_at is null
        and class_record.organization_id = homeroom_guardians.organization_id
        and private.homeroom_can_manage_class(membership.class_id)
  ))
  with check (exists (
    select 1
      from public.homeroom_class_memberships membership
      join public.homeroom_classes class_record on class_record.id = membership.class_id
      where membership.student_id = homeroom_guardians.student_id
        and membership.status = 'active'
        and membership.left_at is null
        and class_record.organization_id = homeroom_guardians.organization_id
        and private.homeroom_can_manage_class(membership.class_id)
  ));

drop policy if exists hg_delete on public.homeroom_guardians;
create policy hg_delete on public.homeroom_guardians for delete
  using (exists (
    select 1
      from public.homeroom_class_memberships membership
      join public.homeroom_classes class_record on class_record.id = membership.class_id
      where membership.student_id = homeroom_guardians.student_id
        and membership.status = 'active'
        and membership.left_at is null
        and class_record.organization_id = homeroom_guardians.organization_id
        and private.homeroom_can_manage_class(membership.class_id)
  ));

-- Existing installations may predate this invariant. Preserve every guardian
-- but deterministically demote duplicate primaries before installing the
-- partial unique index, favoring a verified then oldest record.
with ranked_primaries as (
  select id,
         row_number() over (
           partition by student_id
           order by (verified_at is not null) desc, created_at asc, id asc
         ) as primary_rank
    from public.homeroom_guardians
    where is_primary
)
update public.homeroom_guardians guardian
  set is_primary = false
  from ranked_primaries ranked
  where guardian.id = ranked.id
    and ranked.primary_rank > 1;

create unique index homeroom_guardians_one_primary_per_student_uq
  on public.homeroom_guardians (student_id)
  where is_primary;

-- The standalone manager guardian editor promotes a single row directly.
-- Serialize promotions per student and demote the former primary in a BEFORE
-- trigger so its normal one-row update remains compatible with the invariant.
create or replace function private.homeroom_demote_prior_primary_guardian()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.is_primary and (
    tg_op = 'INSERT'
    or not old.is_primary
    or new.student_id is distinct from old.student_id
  ) then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('homeroom_guardian_primary:' || new.student_id::text, 0)
    );
    update public.homeroom_guardians
      set is_primary = false
      where student_id = new.student_id
        and id <> new.id
        and is_primary;
  end if;
  return new;
end;
$$;
revoke all on function private.homeroom_demote_prior_primary_guardian() from public, anon, authenticated, service_role;

drop trigger if exists t_homeroom_guardian_single_primary on public.homeroom_guardians;
create trigger t_homeroom_guardian_single_primary
  before insert or update of is_primary, student_id on public.homeroom_guardians
  for each row execute function private.homeroom_demote_prior_primary_guardian();
