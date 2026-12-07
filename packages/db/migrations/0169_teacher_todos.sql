-- Việc cần làm của giáo viên.
--
-- Giống thời khoá biểu, việc thuộc về CÁ NHÂN giáo viên chứ không thuộc tổ
-- chức: resolveAuthenticatedOrganizationId fail-closed khi giáo viên ở từ 2 tổ
-- chức trở lên, nên gate bằng owner_user_id = auth.uid().
--
-- Một việc có thể gắn vào ĐÚNG MỘT BUỔI dạy: (timetable_entry_id, occurs_on).
-- timetable_entries là mẫu lặp hàng tuần nên chỉ entry_id thì không biết buổi
-- nào; cặp (entry, ngày) cũng chính là khoá mà timetable_overrides dùng.

create table if not exists public.teacher_todos (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  title text not null
    constraint teacher_todos_title_check
    check (pg_catalog.char_length(pg_catalog.btrim(title)) between 1 and 200),
  notes text
    constraint teacher_todos_notes_check
    check (notes is null or pg_catalog.char_length(notes) <= 4000),
  status text not null default 'todo'
    constraint teacher_todos_status_check
    check (status in ('todo', 'doing', 'done')),
  priority text not null default 'medium'
    constraint teacher_todos_priority_check
    check (priority in ('high', 'medium', 'low')),
  category text not null default 'other'
    constraint teacher_todos_category_check
    check (category in ('teaching', 'homeroom', 'professional', 'grading', 'other')),
  due_date date,
  due_time time,
  class_label text
    constraint teacher_todos_class_label_check
    check (class_label is null or pg_catalog.char_length(class_label) between 1 and 60),
  -- Xoá mẫu lặp chỉ làm việc mất liên kết, không xoá việc của giáo viên.
  timetable_entry_id uuid references public.timetable_entries(id) on delete set null,
  occurs_on date,
  subtasks jsonb not null default '[]'::jsonb
    constraint teacher_todos_subtasks_check
    check (pg_catalog.jsonb_typeof(subtasks) = 'array' and pg_catalog.jsonb_array_length(subtasks) <= 30),
  completed_at timestamptz,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  -- Giờ hạn không có ngày hạn là vô nghĩa.
  constraint teacher_todos_due_time_check check (due_time is null or due_date is not null),
  -- Có entry thì phải biết buổi nào. Chiều ngược lại (occurs_on còn, entry đã
  -- null vì mẫu lặp bị xoá) là hợp lệ, nên KHÔNG viết thành tương đương.
  constraint teacher_todos_occurrence_check check (timetable_entry_id is null or occurs_on is not null)
);

create index if not exists teacher_todos_owner_status_due_idx
  on public.teacher_todos (owner_user_id, status, due_date);
create index if not exists teacher_todos_owner_occurrence_idx
  on public.teacher_todos (owner_user_id, timetable_entry_id, occurs_on)
  where timetable_entry_id is not null;
create index if not exists teacher_todos_entry_idx
  on public.teacher_todos (timetable_entry_id)
  where timetable_entry_id is not null;

alter table public.teacher_todos enable row level security;
revoke all on table public.teacher_todos from public, anon;
grant select, insert, update, delete on table public.teacher_todos to authenticated, service_role;

create policy teacher_todos_select on public.teacher_todos
  for select using (owner_user_id = (select auth.uid()));
create policy teacher_todos_insert on public.teacher_todos
  for insert with check (owner_user_id = (select auth.uid()));
create policy teacher_todos_update on public.teacher_todos
  for update using (owner_user_id = (select auth.uid()))
  with check (owner_user_id = (select auth.uid()));
create policy teacher_todos_delete on public.teacher_todos
  for delete using (owner_user_id = (select auth.uid()));

-- RLS ở trên chỉ kiểm owner_user_id của chính hàng đang ghi; không có trigger
-- này, một client hợp lệ vẫn trỏ việc của mình vào buổi dạy của người khác.
-- Cùng trigger giữ completed_at và updated_at đúng mà client không phải lo.
create or replace function public.teacher_todos_before_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.timetable_entry_id is not null
     and (tg_op = 'INSERT' or new.timetable_entry_id is distinct from old.timetable_entry_id)
     and not exists (select 1 from public.timetable_entries e
                      where e.id = new.timetable_entry_id and e.owner_user_id = new.owner_user_id) then
    raise exception 'teacher_todo_entry_not_owned' using errcode = '42501';
  end if;

  if tg_op = 'UPDATE' then
    if new.owner_user_id <> old.owner_user_id then
      raise exception 'teacher_todo_owner_immutable' using errcode = '42501';
    end if;
    new.created_at := old.created_at;
  end if;

  if new.status = 'done' then
    if tg_op = 'INSERT' or old.status <> 'done' or new.completed_at is null then
      new.completed_at := pg_catalog.now();
    end if;
  else
    new.completed_at := null;
  end if;

  new.updated_at := pg_catalog.now();
  return new;
end $$;

revoke all on function public.teacher_todos_before_write() from public, anon;

create trigger teacher_todos_before_write
  before insert or update on public.teacher_todos
  for each row execute function public.teacher_todos_before_write();

notify pgrst, 'reload schema';
