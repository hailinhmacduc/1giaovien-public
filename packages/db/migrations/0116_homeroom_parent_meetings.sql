-- Họp phụ huynh: lịch họp, điểm danh phụ huynh, biên bản.
--
-- Điểm danh lưu bằng jsonb `{ "<student_id>": "present"|"absent"|"proxy" }`
-- thay vì bảng con: mỗi năm chỉ 2–3 buổi họp, không truy vấn chéo theo phụ
-- huynh, nên một bảng con chỉ thêm join chứ không thêm khả năng nào.

create table if not exists public.homeroom_parent_meetings (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.homeroom_classes(id) on delete cascade,
  meeting_date date not null,
  title text,
  agenda text,
  minutes text,
  attendance_json jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint homeroom_parent_meetings_attendance_check check (jsonb_typeof(attendance_json) = 'object')
);

create index if not exists homeroom_parent_meetings_class_date_idx
  on public.homeroom_parent_meetings (class_id, meeting_date desc);

drop trigger if exists homeroom_parent_meetings_touch on public.homeroom_parent_meetings;
create trigger homeroom_parent_meetings_touch
  before update on public.homeroom_parent_meetings
  for each row execute function set_updated_at();

alter table public.homeroom_parent_meetings enable row level security;
grant select, insert, update, delete on public.homeroom_parent_meetings to authenticated;

drop policy if exists hpm_read on public.homeroom_parent_meetings;
drop policy if exists hpm_insert on public.homeroom_parent_meetings;
drop policy if exists hpm_update on public.homeroom_parent_meetings;
drop policy if exists hpm_delete on public.homeroom_parent_meetings;
create policy hpm_read on public.homeroom_parent_meetings for select
  using (private.homeroom_can_read_class(class_id));
create policy hpm_insert on public.homeroom_parent_meetings for insert
  with check (private.homeroom_can_manage_class(class_id));
create policy hpm_update on public.homeroom_parent_meetings for update
  using (private.homeroom_can_manage_class(class_id))
  with check (private.homeroom_can_manage_class(class_id));
create policy hpm_delete on public.homeroom_parent_meetings for delete
  using (private.homeroom_can_manage_class(class_id));

comment on column public.homeroom_parent_meetings.attendance_json is
  'Điểm danh phụ huynh: { "<student_id>": "present" | "absent" | "proxy" }';

notify pgrst, 'reload schema';
