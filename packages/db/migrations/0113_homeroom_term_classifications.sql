-- Xếp loại cuối kỳ / cuối năm (Thông tư 22, Điều 8 & Điều 9).
--
-- Kết quả học tập tính được từ bảng điểm nên không cần lưu để hiển thị, nhưng
-- GVCN vẫn phải chốt được kết quả rèn luyện và giữ quyền ghi đè kết quả học
-- tập khi có căn cứ ngoài sổ (bảng điểm môn chuyên, học sinh chuyển đến...).
-- Vì vậy bảng này lưu **quyết định của giáo viên**, không lưu số máy tính ra.

create table if not exists public.homeroom_term_classifications (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.homeroom_classes(id) on delete cascade,
  student_id uuid not null references public.homeroom_students(id) on delete cascade,
  school_year text not null,
  term text not null,
  learning_result text,
  conduct_result text,
  note text,
  decided_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint homeroom_term_classifications_unique unique (class_id, student_id, school_year, term),
  constraint homeroom_term_classifications_term_check
    check (term in ('HK1', 'HK2', 'CN')),
  constraint homeroom_term_classifications_learning_check
    check (learning_result is null or learning_result in ('TOT', 'KHA', 'DAT', 'CHUA_DAT')),
  constraint homeroom_term_classifications_conduct_check
    check (conduct_result is null or conduct_result in ('TOT', 'KHA', 'DAT', 'CHUA_DAT'))
);

create index if not exists homeroom_term_classifications_class_term_idx
  on public.homeroom_term_classifications (class_id, school_year, term);

drop trigger if exists homeroom_term_classifications_touch on public.homeroom_term_classifications;
create trigger homeroom_term_classifications_touch
  before update on public.homeroom_term_classifications
  for each row execute function set_updated_at();

alter table public.homeroom_term_classifications enable row level security;
grant select, insert, update, delete on public.homeroom_term_classifications to authenticated;

drop policy if exists htc_read on public.homeroom_term_classifications;
drop policy if exists htc_insert on public.homeroom_term_classifications;
drop policy if exists htc_update on public.homeroom_term_classifications;
drop policy if exists htc_delete on public.homeroom_term_classifications;

create policy htc_read on public.homeroom_term_classifications for select
  using (private.homeroom_can_read_class(class_id));
create policy htc_insert on public.homeroom_term_classifications for insert
  with check (private.homeroom_can_manage_class(class_id));
create policy htc_update on public.homeroom_term_classifications for update
  using (private.homeroom_can_manage_class(class_id))
  with check (private.homeroom_can_manage_class(class_id));
create policy htc_delete on public.homeroom_term_classifications for delete
  using (private.homeroom_can_manage_class(class_id));

comment on table public.homeroom_term_classifications is
  'Xếp loại học tập / rèn luyện do GVCN chốt cho một học kỳ hoặc cả năm (TT22).';

notify pgrst, 'reload schema';
