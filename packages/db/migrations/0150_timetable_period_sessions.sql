-- Buổi học cho bộ tiết: sáng / chiều / tối.
--
-- Trước migration này bộ tiết là một dãy phẳng "Tiết 1..8", trong đó tiết 6-8
-- vốn đã là giờ chiều (13:30 trở đi) nhưng vẫn mang số của cả ngày. Giáo viên
-- Việt Nam không đọc lịch như vậy: họ nói "tiết 2 buổi chiều", và số tiết đánh
-- lại từ 1 ở mỗi buổi. Thiếu điều đó thì không diễn đạt nổi một ngày dạy sáng
-- tiết 1,3,4 và chiều tiết 2,5.
--
-- `position` GIỮ NGUYÊN vai trò cũ: thứ tự trong ngày, duy nhất theo giáo viên
-- (ràng buộc `timetable_periods_owner_position_key`). Chỉ `label` đổi nghĩa —
-- nay là số tiết trong buổi. Nhờ vậy không phải đụng ràng buộc nào, và
-- `timetable_entries.period_id` trỏ theo `id` vốn không đổi ⇒ **không tiết dạy
-- nào mất**.

begin;

alter table public.timetable_periods
  add column if not exists session text not null default 'morning';

alter table public.timetable_periods
  drop constraint if exists timetable_periods_session_check;

alter table public.timetable_periods
  add constraint timetable_periods_session_check
  check (session in ('morning', 'afternoon', 'evening'));

-- Gán buổi cho bộ tiết đã có, suy từ giờ vào tiết. Cùng ngưỡng với
-- `sessionFromStartTime` trong packages/domain/src/timetable/period-plan.ts —
-- hai chỗ phải khớp nhau; sửa một bên thì sửa cả bên kia.
update public.timetable_periods
set session = case
  when start_time < time '12:00' then 'morning'
  when start_time < time '18:00' then 'afternoon'
  else 'evening'
end;

-- Đánh lại nhãn: "Tiết N" tính từ 1 trong từng buổi, theo thứ tự trong ngày.
-- Chỉ đụng nhãn do máy sinh (dạng "Tiết <số>"); ai đã đặt tên riêng cho tiết
-- thì giữ nguyên, vì đó là chủ ý của họ.
with renumbered as (
  select
    id,
    'Tiết ' || row_number() over (
      partition by owner_user_id, session order by position
    ) as next_label
  from public.timetable_periods
)
update public.timetable_periods as p
set label = r.next_label
from renumbered as r
where p.id = r.id
  and p.label ~ '^Tiết [0-9]+$'
  and p.label <> r.next_label;

comment on column public.timetable_periods.session is
  'Buổi học: morning | afternoon | evening. Số tiết hiển thị (label) đánh lại từ 1 trong mỗi buổi; position vẫn là thứ tự trong cả ngày.';

commit;
