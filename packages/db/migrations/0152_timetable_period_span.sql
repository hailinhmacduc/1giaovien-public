-- Tiết đôi / tiết ba: một tiết học kéo dài qua nhiều tiết liền nhau.
--
-- Nhiều môn xếp 2 tiết liền (Ngữ văn tiết 2–3, thực hành…). Trước migration
-- này mỗi hàng chỉ chiếm đúng MỘT tiết, nên giáo viên phải tạo hai tiết rời rồi
-- sửa/xoá/dời từng cái. `period_span` là số tiết liền nhau tính từ `period_id`
-- (tiết bắt đầu). Khối không vắt qua ranh giới buổi — luật đó nằm ở
-- packages/domain/src/timetable/period-span.ts, không ở đây, vì số tiết của
-- một buổi do giáo viên tự đổi được bất cứ lúc nào.
--
-- Chỉ THÊM cột có mặc định: mọi hàng đang có thành một tiết đơn (1), đúng như
-- trước. Trần 10 là rào an toàn, không phải luật nghiệp vụ.

begin;

alter table public.timetable_entries
  add column if not exists period_span smallint not null default 1;

alter table public.timetable_entries
  drop constraint if exists timetable_entries_period_span_check;

alter table public.timetable_entries
  add constraint timetable_entries_period_span_check
  check (period_span between 1 and 10);

-- Ngoại lệ một buổi cũng mang được số tiết riêng ("chỉ buổi này học 2 tiết").
-- null = theo mẫu lặp.
alter table public.timetable_overrides
  add column if not exists period_span smallint;

alter table public.timetable_overrides
  drop constraint if exists timetable_overrides_period_span_check;

alter table public.timetable_overrides
  add constraint timetable_overrides_period_span_check
  check (period_span is null or period_span between 1 and 10);

comment on column public.timetable_entries.period_span is
  'Số tiết liền nhau tính từ period_id (tiết bắt đầu). 1 = tiết đơn.';
comment on column public.timetable_overrides.period_span is
  'Số tiết riêng cho buổi này; null = theo timetable_entries.period_span.';

commit;
