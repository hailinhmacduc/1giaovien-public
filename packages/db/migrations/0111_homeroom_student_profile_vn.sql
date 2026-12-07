-- Sơ yếu lý lịch học sinh theo mẫu sổ chủ nhiệm Việt Nam.
--
-- 0036 đã thêm nickname/identifying_features/contact_address, nhưng hồ sơ vẫn
-- thiếu các mục nhà trường bắt buộc khi lập danh sách lớp: dân tộc, nơi sinh,
-- hộ khẩu thường trú, họ tên và nghề nghiệp cha mẹ, diện chính sách, tình
-- trạng Đội/Đoàn, ghi chú sức khoẻ. Chỉ mở cột trống, không chèn giá trị nào.

alter table public.homeroom_students
  add column if not exists ethnicity text,
  add column if not exists birth_place text,
  add column if not exists permanent_address text,
  add column if not exists father_name text,
  add column if not exists father_occupation text,
  add column if not exists mother_name text,
  add column if not exists mother_occupation text,
  add column if not exists health_note text,
  add column if not exists policy_group text,
  add column if not exists youth_union_status text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'homeroom_students_policy_group_check') then
    alter table public.homeroom_students
      add constraint homeroom_students_policy_group_check
      check (policy_group is null or policy_group in ('none', 'poor', 'near_poor', 'disability', 'martyr_child', 'other'));
  end if;

  if not exists (select 1 from pg_constraint where conname = 'homeroom_students_youth_union_status_check') then
    alter table public.homeroom_students
      add constraint homeroom_students_youth_union_status_check
      check (youth_union_status is null or youth_union_status in ('none', 'doi_vien', 'doan_vien'));
  end if;
end
$$;

comment on column public.homeroom_students.policy_group is 'Diện chính sách: none|poor|near_poor|disability|martyr_child|other';
comment on column public.homeroom_students.youth_union_status is 'Đội viên / Đoàn viên: none|doi_vien|doan_vien';

notify pgrst, 'reload schema';
