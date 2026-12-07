-- Sổ đầu bài.
--
-- Mỗi tiết học giáo viên bộ môn ghi: dạy bài gì, sĩ số, xếp loại tiết (A/B/C).
-- Cuối tuần GVCN cộng lại để xếp thi đua. Đây là sổ bắt buộc ở mọi lớp phổ
-- thông nhưng phần mềm chưa có chỗ nào ghi, nên GVCN vẫn phải giữ sổ giấy.

create table if not exists public.homeroom_class_journal_entries (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.homeroom_classes(id) on delete cascade,
  entry_date date not null,
  period_no int not null,
  subject_id uuid references public.subjects(id) on delete set null,
  teacher_name text,
  lesson_title text,
  attendance_summary text,
  discipline_rating text,
  note text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint homeroom_class_journal_unique unique (class_id, entry_date, period_no),
  constraint homeroom_class_journal_period_check check (period_no between 1 and 10),
  constraint homeroom_class_journal_rating_check
    check (discipline_rating is null or discipline_rating in ('A', 'B', 'C'))
);

create index if not exists homeroom_class_journal_class_date_idx
  on public.homeroom_class_journal_entries (class_id, entry_date desc, period_no);

drop trigger if exists homeroom_class_journal_touch on public.homeroom_class_journal_entries;
create trigger homeroom_class_journal_touch
  before update on public.homeroom_class_journal_entries
  for each row execute function set_updated_at();

alter table public.homeroom_class_journal_entries enable row level security;
grant select, insert, update, delete on public.homeroom_class_journal_entries to authenticated;

drop policy if exists hcj_read on public.homeroom_class_journal_entries;
drop policy if exists hcj_insert on public.homeroom_class_journal_entries;
drop policy if exists hcj_update on public.homeroom_class_journal_entries;
drop policy if exists hcj_delete on public.homeroom_class_journal_entries;

-- Đọc: cả tổ bộ môn trong workspace (giáo viên bộ môn cũng phải xem được).
-- Ghi: GVCN hoặc owner/admin, giống mọi bảng sổ chủ nhiệm khác.
create policy hcj_read on public.homeroom_class_journal_entries for select
  using (private.homeroom_can_read_class(class_id));
create policy hcj_insert on public.homeroom_class_journal_entries for insert
  with check (private.homeroom_can_manage_class(class_id));
create policy hcj_update on public.homeroom_class_journal_entries for update
  using (private.homeroom_can_manage_class(class_id))
  with check (private.homeroom_can_manage_class(class_id));
create policy hcj_delete on public.homeroom_class_journal_entries for delete
  using (private.homeroom_can_manage_class(class_id));

comment on table public.homeroom_class_journal_entries is
  'Sổ đầu bài: một dòng cho mỗi tiết học (lớp, ngày, tiết).';

notify pgrst, 'reload schema';
