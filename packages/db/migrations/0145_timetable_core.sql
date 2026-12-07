-- Thời khoá biểu dạy học — lõi.
--
-- Lịch dạy thuộc về CÁ NHÂN giáo viên chứ không thuộc tổ chức: một giáo viên
-- có thể dạy ở nhiều nơi, và resolveAuthenticatedOrganizationId fail-closed
-- khi giáo viên thuộc từ 2 tổ chức trở lên. Vì vậy mọi bảng ở đây gate bằng
-- owner_user_id = auth.uid(), không dùng private.is_org_member.
--
-- Mô hình: timetable_entries là MẪU LẶP hàng tuần (thứ + tiết + khoảng hiệu
-- lực), timetable_overrides là NGOẠI LỆ của đúng một buổi. Tiết dạy bù một
-- lần không cần bảng riêng — đó là mẫu lặp có effective_from = effective_to.

-- ---------------------------------------------------------------------------
-- Học kỳ: giới hạn phạm vi điều hướng tuần
-- ---------------------------------------------------------------------------
create table if not exists public.timetable_terms (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  name text not null
    constraint timetable_terms_name_check
    check (pg_catalog.char_length(pg_catalog.btrim(name)) between 1 and 120),
  school_year text
    constraint timetable_terms_school_year_check
    check (school_year is null or pg_catalog.char_length(school_year) between 1 and 40),
  start_date date not null,
  end_date date not null,
  is_current boolean not null default false,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint timetable_terms_range_check check (end_date >= start_date)
);

-- Mỗi giáo viên chỉ có tối đa một học kỳ đang chọn.
create unique index if not exists timetable_terms_one_current_idx
  on public.timetable_terms (owner_user_id) where is_current;

create index if not exists timetable_terms_owner_idx
  on public.timetable_terms (owner_user_id, start_date desc);

-- ---------------------------------------------------------------------------
-- Khung giờ tiết. Là bảng riêng chứ không tính bằng công thức vì có nghỉ trưa
-- giữa tiết 5 (kết thúc 11:20) và tiết 6 (bắt đầu 13:30).
-- ---------------------------------------------------------------------------
create table if not exists public.timetable_periods (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  position smallint not null
    constraint timetable_periods_position_check check (position between 1 and 20),
  label text not null
    constraint timetable_periods_label_check
    check (pg_catalog.char_length(pg_catalog.btrim(label)) between 1 and 40),
  start_time time not null,
  end_time time not null,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint timetable_periods_time_check check (end_time > start_time),
  constraint timetable_periods_owner_position_key unique (owner_user_id, position)
);

-- ---------------------------------------------------------------------------
-- Mẫu lặp hàng tuần
-- ---------------------------------------------------------------------------
create table if not exists public.timetable_entries (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  term_id uuid not null references public.timetable_terms(id) on delete cascade,
  -- 2 = Thứ Hai … 7 = Thứ Bảy. Chủ nhật không có trong lưới.
  day_of_week smallint not null
    constraint timetable_entries_day_check check (day_of_week between 2 and 7),
  period_id uuid not null references public.timetable_periods(id) on delete cascade,
  kind text not null default 'lesson'
    constraint timetable_entries_kind_check
    check (kind in ('lesson', 'other', 'homeroom', 'exam', 'tutoring', 'review')),
  title text not null
    constraint timetable_entries_title_check
    check (pg_catalog.char_length(pg_catalog.btrim(title)) between 1 and 120),
  subject_id uuid references public.subjects(id) on delete set null,
  subject_label text
    constraint timetable_entries_subject_label_check
    check (subject_label is null or pg_catalog.char_length(subject_label) between 1 and 120),
  class_label text
    constraint timetable_entries_class_label_check
    check (class_label is null or pg_catalog.char_length(class_label) between 1 and 60),
  room text
    constraint timetable_entries_room_check
    check (room is null or pg_catalog.char_length(room) between 1 and 60),
  note text
    constraint timetable_entries_note_check
    check (note is null or pg_catalog.char_length(note) <= 1000),
  -- Không cho null: "cả học kỳ" là một khoảng đóng tường minh, nhờ vậy hàm
  -- dựng lưới không có nhánh xử lý null — chỗ lỗi lệch-một-ngày hay nấp.
  effective_from date not null,
  effective_to date not null,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint timetable_entries_range_check check (effective_to >= effective_from)
);

create index if not exists timetable_entries_week_idx
  on public.timetable_entries (owner_user_id, term_id, day_of_week);
create index if not exists timetable_entries_period_idx
  on public.timetable_entries (period_id);
create index if not exists timetable_entries_term_idx
  on public.timetable_entries (term_id);
create index if not exists timetable_entries_subject_idx
  on public.timetable_entries (subject_id);

-- ---------------------------------------------------------------------------
-- Ngoại lệ của đúng một buổi
-- ---------------------------------------------------------------------------
create table if not exists public.timetable_overrides (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  entry_id uuid not null references public.timetable_entries(id) on delete cascade,
  occurs_on date not null,
  action text not null
    constraint timetable_overrides_action_check
    check (action in ('cancelled', 'modified', 'moved')),
  kind text
    constraint timetable_overrides_kind_check
    check (kind is null or kind in ('lesson', 'other', 'homeroom', 'exam', 'tutoring', 'review')),
  title text
    constraint timetable_overrides_title_check
    check (title is null or pg_catalog.char_length(pg_catalog.btrim(title)) between 1 and 120),
  subject_id uuid references public.subjects(id) on delete set null,
  subject_label text,
  class_label text,
  room text,
  note text,
  moved_to_date date,
  moved_to_period_id uuid references public.timetable_periods(id) on delete cascade,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint timetable_overrides_entry_date_key unique (entry_id, occurs_on),
  -- Dời tiết thì phải nói dời đi đâu; huỷ tiết thì không được mang đích đến.
  constraint timetable_overrides_moved_target_check
    check (action <> 'moved' or moved_to_date is not null or moved_to_period_id is not null),
  constraint timetable_overrides_cancelled_clean_check
    check (action <> 'cancelled' or (moved_to_date is null and moved_to_period_id is null))
);

create index if not exists timetable_overrides_entry_idx
  on public.timetable_overrides (entry_id, occurs_on);
-- Lưới một tuần phải tìm được cả ngoại lệ DỜI VÀO tuần đó từ tuần khác.
create index if not exists timetable_overrides_moved_to_idx
  on public.timetable_overrides (owner_user_id, moved_to_date)
  where moved_to_date is not null;
create index if not exists timetable_overrides_owner_date_idx
  on public.timetable_overrides (owner_user_id, occurs_on);

-- ---------------------------------------------------------------------------
-- RLS: chủ sở hữu là chính giáo viên đó, không qua tổ chức
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'timetable_terms', 'timetable_periods', 'timetable_entries', 'timetable_overrides'
  ] loop
    execute pg_catalog.format('alter table public.%I enable row level security', t);
    execute pg_catalog.format('revoke all on table public.%I from public, anon', t);
    execute pg_catalog.format(
      'grant select, insert, update, delete on table public.%I to authenticated, service_role', t);

    execute pg_catalog.format(
      'create policy %I on public.%I for select using (owner_user_id = (select auth.uid()))',
      t || '_select', t);
    execute pg_catalog.format(
      'create policy %I on public.%I for insert with check (owner_user_id = (select auth.uid()))',
      t || '_insert', t);
    execute pg_catalog.format(
      'create policy %I on public.%I for update using (owner_user_id = (select auth.uid())) '
      || 'with check (owner_user_id = (select auth.uid()))',
      t || '_update', t);
    execute pg_catalog.format(
      'create policy %I on public.%I for delete using (owner_user_id = (select auth.uid()))',
      t || '_delete', t);
  end loop;
end $$;

-- Chặn ghép chéo chủ sở hữu: RLS ở trên chỉ kiểm cột owner_user_id của chính
-- hàng đang ghi, nên nếu không có trigger dưới đây, một client hợp lệ vẫn có
-- thể trỏ entry của mình vào period/term của giáo viên khác.
create or replace function public.timetable_assert_owned_parents()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'timetable_entries' then
    if not exists (select 1 from public.timetable_terms t
                    where t.id = new.term_id and t.owner_user_id = new.owner_user_id) then
      raise exception 'timetable_term_not_owned' using errcode = '42501';
    end if;
    if not exists (select 1 from public.timetable_periods p
                    where p.id = new.period_id and p.owner_user_id = new.owner_user_id) then
      raise exception 'timetable_period_not_owned' using errcode = '42501';
    end if;
  else
    if not exists (select 1 from public.timetable_entries e
                    where e.id = new.entry_id and e.owner_user_id = new.owner_user_id) then
      raise exception 'timetable_entry_not_owned' using errcode = '42501';
    end if;
    if new.moved_to_period_id is not null
       and not exists (select 1 from public.timetable_periods p
                        where p.id = new.moved_to_period_id and p.owner_user_id = new.owner_user_id) then
      raise exception 'timetable_period_not_owned' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

revoke all on function public.timetable_assert_owned_parents() from public, anon;

create trigger timetable_entries_owned_parents
  before insert or update on public.timetable_entries
  for each row execute function public.timetable_assert_owned_parents();

create trigger timetable_overrides_owned_parents
  before insert or update on public.timetable_overrides
  for each row execute function public.timetable_assert_owned_parents();

notify pgrst, 'reload schema';
