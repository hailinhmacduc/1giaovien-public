-- Thời khoá biểu có Chủ Nhật.
--
-- 0145 giới hạn `day_of_week` ở 2..7 (Thứ Hai … Thứ Bảy) với lý do "Chủ nhật
-- không có trong lưới". Thực tế nhiều giáo viên có lịch Chủ Nhật — dạy thêm,
-- chuyên đề, họp — mà không ghi được vào đâu. Mã hoá giữ nguyên quy ước của
-- `dayOfWeekOf` (packages/domain/src/timetable/week-dates.ts): 8 = Chủ Nhật,
-- để 2..8 vẫn liền mạch và sắp xếp được từ Thứ Hai.
--
-- Chỉ NỚI ràng buộc: mọi hàng đang có (2..7) vẫn hợp lệ, không dữ liệu nào đổi.
-- `timetable_overrides` không có ràng buộc thứ trên `moved_to_date`, nên dời
-- một buổi sang Chủ Nhật không cần sửa gì thêm.

begin;

alter table public.timetable_entries
  drop constraint if exists timetable_entries_day_check;

alter table public.timetable_entries
  add constraint timetable_entries_day_check
  check (day_of_week between 2 and 8);

comment on column public.timetable_entries.day_of_week is
  '2 = Thứ Hai … 7 = Thứ Bảy, 8 = Chủ Nhật.';

commit;
