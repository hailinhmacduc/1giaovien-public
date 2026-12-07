-- 0111 mở 10 cột sơ yếu lý lịch và 0112 đã cho hàm THÊM học sinh ghi chúng,
-- nhưng hàm SỬA hồ sơ (định nghĩa ở 0036) vẫn chỉ UPDATE 9 cột cũ: giáo viên
-- sửa dân tộc, nơi sinh, hộ khẩu, cha mẹ, sức khoẻ, diện chính sách, Đội/Đoàn
-- thì được báo "đã lưu" mà tải lại trang thấy trống.
--
-- Cùng hàm đó chỉ thêm/cập nhật phụ huynh, không bao giờ xoá, nên phụ huynh bị
-- bỏ khỏi form hiện lại sau khi tải trang. Bản này xoá phụ huynh không còn
-- trong danh sách gửi lên.
--
-- Giữ nguyên chữ ký, kiểu trả về, security invoker và search_path của 0036;
-- CREATE OR REPLACE giữ nguyên quyền execute đã cấp ở 0036/0037.
--
-- Hàm chạy bằng quyền người gọi, mà 0036 chỉ cấp UPDATE theo từng cột cho bộ
-- cột cũ. Thiếu grant dưới đây thì chỉ thêm cột vào câu UPDATE sẽ làm MỌI lần
-- sửa hồ sơ hỏng vì "permission denied". Phạm vi dòng vẫn do policy RLS
-- update của homeroom_students giới hạn như cũ.
grant update (ethnicity, birth_place, permanent_address, father_name, father_occupation,
              mother_name, mother_occupation, health_note, policy_group, youth_union_status)
  on table public.homeroom_students to authenticated;

create or replace function public.homeroom_save_student_profile(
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
  v_kept_guardian_ids uuid[];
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
        contact_address = nullif(p_profile->>'contact_address', ''),
        ethnicity = nullif(p_profile->>'ethnicity', ''),
        birth_place = nullif(p_profile->>'birth_place', ''),
        permanent_address = nullif(p_profile->>'permanent_address', ''),
        father_name = nullif(p_profile->>'father_name', ''),
        father_occupation = nullif(p_profile->>'father_occupation', ''),
        mother_name = nullif(p_profile->>'mother_name', ''),
        mother_occupation = nullif(p_profile->>'mother_occupation', ''),
        health_note = nullif(p_profile->>'health_note', ''),
        policy_group = nullif(p_profile->>'policy_group', ''),
        youth_union_status = nullif(p_profile->>'youth_union_status', '')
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

  -- The profile form sends the student's whole guardian list, so a guardian
  -- missing from it was removed by the teacher. Only a payload that carries
  -- the list at all is treated as authoritative: a caller that omits
  -- "guardians" leaves them untouched. A guardian already named on a leave
  -- request or a parent notification is history and is refused explicitly
  -- rather than removed or silently kept.
  if p_profile ? 'guardians' then
    select coalesce(array_agg(nullif(guardian->>'id', '')::uuid), '{}')
      into v_kept_guardian_ids
      from jsonb_array_elements(p_profile->'guardians') guardian
      where nullif(guardian->>'id', '') is not null;

    if exists (
      select 1
        from homeroom_guardians guardian_record
        where guardian_record.student_id = p_student_id
          and guardian_record.organization_id = v_org_id
          and guardian_record.id <> all (v_kept_guardian_ids)
          and (
            exists (select 1 from homeroom_leave_requests request where request.guardian_id = guardian_record.id)
            or exists (select 1 from homeroom_parent_notification_logs log where log.guardian_id = guardian_record.id)
          )
    ) then
      raise exception 'homeroom_guardian_in_use' using errcode = '23503';
    end if;

    delete from homeroom_guardians
      where student_id = p_student_id
        and organization_id = v_org_id
        and id <> all (v_kept_guardian_ids);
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
