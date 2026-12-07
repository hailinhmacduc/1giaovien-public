-- 0111 mở 10 cột sơ yếu lý lịch, nhưng hàm chèn học sinh (định nghĩa ở 0036)
-- vẫn chỉ ghi bộ cột cũ, nên thêm học sinh mới sẽ âm thầm bỏ mất dân tộc, nơi
-- sinh, hộ khẩu, thông tin cha mẹ, diện chính sách, Đội/Đoàn và ghi chú sức
-- khoẻ. Giữ nguyên chữ ký, security definer và search_path của hàm gốc.

create or replace function private.homeroom_insert_student_for_managed_class(p_class_id uuid, p_profile jsonb)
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
    nickname, identifying_features, contact_address,
    ethnicity, birth_place, permanent_address,
    father_name, father_occupation, mother_name, mother_occupation,
    health_note, policy_group, youth_union_status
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
    nullif(p_profile->>'contact_address', ''),
    nullif(p_profile->>'ethnicity', ''),
    nullif(p_profile->>'birth_place', ''),
    nullif(p_profile->>'permanent_address', ''),
    nullif(p_profile->>'father_name', ''),
    nullif(p_profile->>'father_occupation', ''),
    nullif(p_profile->>'mother_name', ''),
    nullif(p_profile->>'mother_occupation', ''),
    nullif(p_profile->>'health_note', ''),
    nullif(p_profile->>'policy_group', ''),
    nullif(p_profile->>'youth_union_status', '')
  ) returning id into v_student_id;

  return v_student_id;
end;
$$;

notify pgrst, 'reload schema';
