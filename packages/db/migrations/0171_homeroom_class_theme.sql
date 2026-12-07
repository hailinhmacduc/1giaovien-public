-- Màu chủ đạo của từng lớp trong Sổ chủ nhiệm.
--
-- Giáo viên chủ nhiệm nhiều lớp thì mọi màn đều giống hệt nhau; một tông màu
-- riêng cho mỗi lớp là dấu hiệu nhanh nhất để biết mình đang đứng ở lớp nào
-- trước khi điểm danh hay cộng điểm nhầm lớp.
--
-- Sáu tông khớp đúng với HOMEROOM_ACCENTS trong
-- packages/domain/src/homeroom/appearance.ts. Thêm tông mới thì phải sửa CẢ HAI
-- chỗ, và web vẫn chuẩn hoá lại một lần nữa qua normalizeHomeroomAccent() nên
-- một giá trị lạ lọt vào DB chỉ làm lớp đó về xanh biển chứ không vỡ giao diện.
--
-- 0170 đã thuộc về nhánh đề kiểm tra theo ma trận (feat/exam-matrix-generation,
-- chưa merge), nên migration này lấy số 0171.

alter table public.homeroom_classes
  add column if not exists theme_accent text not null default 'blue';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.homeroom_classes'::regclass
      and conname = 'homeroom_classes_theme_accent_check'
  ) then
    alter table public.homeroom_classes
      add constraint homeroom_classes_theme_accent_check
      check (theme_accent in ('rose', 'green', 'amber', 'orange', 'red', 'blue'));
  end if;
end $$;

comment on column public.homeroom_classes.theme_accent is
  'Tông màu chủ đạo của lớp trong Sổ chủ nhiệm; khớp HOMEROOM_ACCENTS ở packages/domain/src/homeroom/appearance.ts.';
