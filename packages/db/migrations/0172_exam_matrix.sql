-- Đề kiểm tra theo ma trận.
--
-- Vì sao không tái dùng `derivative_outputs`: khoá duy nhất của bảng đó là
-- (organization_id, lesson_plan_version_id, kind, config_hash) với
-- lesson_plan_version_id NOT NULL, tức một đề chỉ gắn được ĐÚNG MỘT bài. Đề
-- giữa kì/cuối kì trải trên nhiều bài nên không nhét vừa. Luồng quiz-theo-bài
-- cũ giữ nguyên, không đụng tới.
--
-- Vì sao gate bằng owner_user_id chứ không phải organization_id: người dùng đã
-- chốt ngân hàng câu hỏi là RIÊNG từng giáo viên. Ngoài ra
-- resolveAuthenticatedOrganizationId fail-closed khi giáo viên thuộc từ 2 tổ
-- chức trở lên — cùng lý do thời khoá biểu và việc cần làm đã bỏ org.

-- ---------------------------------------------------------------------------
-- Đề tham khảo giáo viên tải lên
-- ---------------------------------------------------------------------------
create table if not exists public.exam_papers (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  filename text not null
    constraint exam_papers_filename_check
    check (pg_catalog.char_length(pg_catalog.btrim(filename)) between 1 and 255),
  mime_type text not null
    constraint exam_papers_mime_check
    check (mime_type in (
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'image/jpeg',
      'image/png'
    )),
  size_bytes bigint not null
    constraint exam_papers_size_check check (size_bytes > 0 and size_bytes <= 20971520),
  storage_path text not null unique,
  status text not null default 'pending'
    constraint exam_papers_status_check check (status in ('pending', 'processing', 'ready', 'failed')),
  grade_id smallint references public.grades(id),
  subject_id uuid references public.subjects(id),
  page_count int constraint exam_papers_page_count_check check (page_count is null or page_count > 0),
  -- Đếm để hiện "Đã bóc 16 câu" mà không phải count() bảng câu hỏi mỗi lần vẽ.
  extracted_question_count int not null default 0
    constraint exam_papers_extracted_count_check check (extracted_question_count >= 0),
  skipped_duplicate_count int not null default 0
    constraint exam_papers_skipped_count_check check (skipped_duplicate_count >= 0),
  error_code text
    constraint exam_papers_error_code_check
    check (error_code is null or pg_catalog.char_length(error_code) <= 120),
  -- Lease giống extract-material: job chạy lại được mà không bóc trùng.
  attempts int not null default 0 constraint exam_papers_attempts_check check (attempts >= 0),
  lease_token uuid,
  lease_expires_at timestamptz,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now()
);

create index if not exists exam_papers_owner_updated_idx
  on public.exam_papers (owner_user_id, updated_at desc);
create index if not exists exam_papers_owner_status_idx
  on public.exam_papers (owner_user_id, status);

-- ---------------------------------------------------------------------------
-- Ngân hàng câu hỏi
-- ---------------------------------------------------------------------------
create table if not exists public.exam_questions (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  -- Xoá đề tham khảo thì mọi câu bóc ra từ đề đó biến mất theo, đúng như đã hứa
  -- với giáo viên. Câu do giáo viên tự nhập hoặc AI viết thì cột này null.
  exam_paper_id uuid references public.exam_papers(id) on delete cascade,
  topic text not null
    constraint exam_questions_topic_check
    check (pg_catalog.char_length(pg_catalog.btrim(topic)) between 1 and 200),
  cognitive_level text not null
    constraint exam_questions_level_check
    check (cognitive_level in ('M1', 'M2', 'M3', 'NB', 'TH', 'VD', 'VDC')),
  format text not null
    constraint exam_questions_format_check
    check (format in ('multiple_choice', 'true_false_group', 'short_answer', 'essay')),
  points numeric(5, 2) not null
    constraint exam_questions_points_check
    check (points > 0 and (points * 100)::int % 25 = 0),
  -- Toàn bộ ExamQuestionV1. Các cột phía trên là bản sao để lọc/đếm nhanh; nguồn
  -- sự thật là body, và domain luôn validate lại bằng zod trước khi dùng.
  body jsonb not null
    constraint exam_questions_body_check check (pg_catalog.jsonb_typeof(body) = 'object'),
  source_page int constraint exam_questions_source_page_check check (source_page is null or source_page > 0),
  review_status text not null default 'needs_review'
    constraint exam_questions_review_check
    check (review_status in ('needs_review', 'approved', 'rejected')),
  -- comparableText(prompt) do domain tính. Chặn ngay ở tầng DB để hai lần tải
  -- cùng một đề không nhân đôi ngân hàng; worker dùng ON CONFLICT DO NOTHING và
  -- đếm số câu bị bỏ qua.
  dedupe_key text not null
    constraint exam_questions_dedupe_key_check
    check (pg_catalog.char_length(dedupe_key) between 1 and 600),
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint exam_questions_owner_dedupe_unique unique (owner_user_id, dedupe_key)
);

create index if not exists exam_questions_owner_cell_idx
  on public.exam_questions (owner_user_id, topic, cognitive_level, format)
  where review_status <> 'rejected';
create index if not exists exam_questions_paper_idx
  on public.exam_questions (exam_paper_id)
  where exam_paper_id is not null;
create index if not exists exam_questions_owner_review_idx
  on public.exam_questions (owner_user_id, review_status, created_at desc);

-- ---------------------------------------------------------------------------
-- Ma trận đề
-- ---------------------------------------------------------------------------
create table if not exists public.exam_blueprints (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  title text not null
    constraint exam_blueprints_title_check
    check (pg_catalog.char_length(pg_catalog.btrim(title)) between 1 and 200),
  grade_id smallint not null references public.grades(id),
  subject_id uuid not null references public.subjects(id),
  education_level_code public.education_level_code not null,
  assessment_type text not null
    constraint exam_blueprints_assessment_check
    check (assessment_type in ('regular', 'midterm', 'final')),
  duration_minutes int not null
    constraint exam_blueprints_duration_check check (duration_minutes between 1 and 180),
  total_points numeric(5, 2) not null default 10
    constraint exam_blueprints_total_points_check check (total_points > 0 and total_points <= 10),
  -- Toàn bộ ExamBlueprintV1 (topics + cells). Domain validate bằng zod trước khi
  -- ghi; DB chỉ giữ hình dạng thô để không có hàng rác.
  content jsonb not null
    constraint exam_blueprints_content_check check (pg_catalog.jsonb_typeof(content) = 'object'),
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now()
);

create index if not exists exam_blueprints_owner_updated_idx
  on public.exam_blueprints (owner_user_id, updated_at desc);

-- Phạm vi bài học của ma trận. Tách thành bảng riêng thay vì nhét mảng uuid vào
-- jsonb, để trigger phía dưới chặn được việc trỏ sang giáo án của người khác —
-- nhét trong jsonb thì không có chỗ nào chặn, và worker chạy bằng service role
-- sẽ đọc thẳng nội dung đó ra.
create table if not exists public.exam_blueprint_lessons (
  blueprint_id uuid not null references public.exam_blueprints(id) on delete cascade,
  lesson_plan_version_id uuid not null references public.lesson_plan_versions(id) on delete cascade,
  primary key (blueprint_id, lesson_plan_version_id)
);

create table if not exists public.exam_blueprint_papers (
  blueprint_id uuid not null references public.exam_blueprints(id) on delete cascade,
  exam_paper_id uuid not null references public.exam_papers(id) on delete cascade,
  primary key (blueprint_id, exam_paper_id)
);

-- ---------------------------------------------------------------------------
-- Đề đã sinh
-- ---------------------------------------------------------------------------
create table if not exists public.exam_outputs (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  blueprint_id uuid not null references public.exam_blueprints(id) on delete cascade,
  status text not null default 'queued'
    constraint exam_outputs_status_check check (status in ('queued', 'processing', 'ready', 'failed')),
  generation_mode text not null
    constraint exam_outputs_mode_check
    check (generation_mode in ('bank_random', 'ai_rewrite', 'whole_paper', 'ai_authored')),
  variant_count int not null default 1
    constraint exam_outputs_variant_count_check check (variant_count between 1 and 8),
  -- Seed quyết định lượt bốc. Giữ lại thì in lại vẫn ra đúng đề cũ; "bốc lại"
  -- chỉ là tạo hàng mới với seed khác.
  seed text not null
    constraint exam_outputs_seed_check check (pg_catalog.char_length(seed) between 1 and 120),
  shuffle_questions boolean not null default true,
  shuffle_choices boolean not null default true,
  -- ExamV1 đầy đủ: các mã đề, hướng dẫn chấm, bản đặc tả, danh sách ô thiếu câu.
  content jsonb,
  storage_path text,
  error_code text
    constraint exam_outputs_error_code_check
    check (error_code is null or pg_catalog.char_length(error_code) <= 120),
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now()
);

create index if not exists exam_outputs_owner_updated_idx
  on public.exam_outputs (owner_user_id, updated_at desc);
create index if not exists exam_outputs_blueprint_idx
  on public.exam_outputs (blueprint_id, created_at desc);

-- ---------------------------------------------------------------------------
-- RLS: owner-only trên cả bốn bảng, kể cả select
-- ---------------------------------------------------------------------------
alter table public.exam_papers enable row level security;
alter table public.exam_questions enable row level security;
alter table public.exam_blueprints enable row level security;
alter table public.exam_blueprint_lessons enable row level security;
alter table public.exam_blueprint_papers enable row level security;
alter table public.exam_outputs enable row level security;

revoke all on table public.exam_papers from public, anon;
revoke all on table public.exam_questions from public, anon;
revoke all on table public.exam_blueprints from public, anon;
revoke all on table public.exam_blueprint_lessons from public, anon;
revoke all on table public.exam_blueprint_papers from public, anon;
revoke all on table public.exam_outputs from public, anon;

grant select, insert, update, delete on table public.exam_papers to authenticated, service_role;
grant select, insert, update, delete on table public.exam_questions to authenticated, service_role;
grant select, insert, update, delete on table public.exam_blueprints to authenticated, service_role;
grant select, insert, update, delete on table public.exam_blueprint_lessons to authenticated, service_role;
grant select, insert, update, delete on table public.exam_blueprint_papers to authenticated, service_role;
grant select, insert, update, delete on table public.exam_outputs to authenticated, service_role;

create policy exam_papers_select on public.exam_papers
  for select using (owner_user_id = (select auth.uid()));
create policy exam_papers_insert on public.exam_papers
  for insert with check (owner_user_id = (select auth.uid()));
create policy exam_papers_update on public.exam_papers
  for update using (owner_user_id = (select auth.uid()))
  with check (owner_user_id = (select auth.uid()));
create policy exam_papers_delete on public.exam_papers
  for delete using (owner_user_id = (select auth.uid()));

create policy exam_questions_select on public.exam_questions
  for select using (owner_user_id = (select auth.uid()));
create policy exam_questions_insert on public.exam_questions
  for insert with check (owner_user_id = (select auth.uid()));
create policy exam_questions_update on public.exam_questions
  for update using (owner_user_id = (select auth.uid()))
  with check (owner_user_id = (select auth.uid()));
create policy exam_questions_delete on public.exam_questions
  for delete using (owner_user_id = (select auth.uid()));

create policy exam_blueprints_select on public.exam_blueprints
  for select using (owner_user_id = (select auth.uid()));
create policy exam_blueprints_insert on public.exam_blueprints
  for insert with check (owner_user_id = (select auth.uid()));
create policy exam_blueprints_update on public.exam_blueprints
  for update using (owner_user_id = (select auth.uid()))
  with check (owner_user_id = (select auth.uid()));
create policy exam_blueprints_delete on public.exam_blueprints
  for delete using (owner_user_id = (select auth.uid()));

create policy exam_outputs_select on public.exam_outputs
  for select using (owner_user_id = (select auth.uid()));
create policy exam_outputs_insert on public.exam_outputs
  for insert with check (owner_user_id = (select auth.uid()));
create policy exam_outputs_update on public.exam_outputs
  for update using (owner_user_id = (select auth.uid()))
  with check (owner_user_id = (select auth.uid()));
create policy exam_outputs_delete on public.exam_outputs
  for delete using (owner_user_id = (select auth.uid()));

-- Bảng nối không có owner_user_id riêng; quyền đi theo ma trận cha.
create policy exam_blueprint_lessons_all on public.exam_blueprint_lessons
  for all using (exists (
    select 1 from public.exam_blueprints b
    where b.id = blueprint_id and b.owner_user_id = (select auth.uid())))
  with check (exists (
    select 1 from public.exam_blueprints b
    where b.id = blueprint_id and b.owner_user_id = (select auth.uid())));

create policy exam_blueprint_papers_all on public.exam_blueprint_papers
  for all using (exists (
    select 1 from public.exam_blueprints b
    where b.id = blueprint_id and b.owner_user_id = (select auth.uid())))
  with check (exists (
    select 1 from public.exam_blueprints b
    where b.id = blueprint_id and b.owner_user_id = (select auth.uid())));

-- ---------------------------------------------------------------------------
-- Trigger: giữ updated_at, và chặn trỏ sang tài nguyên của người khác
-- ---------------------------------------------------------------------------
create or replace function public.exams_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'UPDATE' then
    new.created_at := old.created_at;
    if new.owner_user_id <> old.owner_user_id then
      raise exception 'exam_owner_immutable' using errcode = '42501';
    end if;
  end if;
  new.updated_at := pg_catalog.now();
  return new;
end $$;

revoke all on function public.exams_touch_updated_at() from public, anon;

create trigger exam_papers_touch before insert or update on public.exam_papers
  for each row execute function public.exams_touch_updated_at();
create trigger exam_questions_touch before insert or update on public.exam_questions
  for each row execute function public.exams_touch_updated_at();
create trigger exam_blueprints_touch before insert or update on public.exam_blueprints
  for each row execute function public.exams_touch_updated_at();
create trigger exam_outputs_touch before insert or update on public.exam_outputs
  for each row execute function public.exams_touch_updated_at();

-- exam_questions.exam_paper_id và exam_outputs.blueprint_id đều trỏ sang bảng
-- khác. RLS chỉ kiểm owner_user_id của CHÍNH hàng đang ghi, nên không có trigger
-- này thì một client hợp lệ vẫn gắn được câu hỏi của mình vào đề tham khảo của
-- người khác — và qua đó đọc ké nội dung đề đó.
create or replace function public.exam_questions_before_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.exam_paper_id is not null
     and not exists (select 1 from public.exam_papers p
                      where p.id = new.exam_paper_id and p.owner_user_id = new.owner_user_id) then
    raise exception 'exam_paper_not_owned' using errcode = '42501';
  end if;
  return new;
end $$;

revoke all on function public.exam_questions_before_write() from public, anon;

create trigger exam_questions_before_write
  before insert or update on public.exam_questions
  for each row execute function public.exam_questions_before_write();

create or replace function public.exam_outputs_before_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.exam_blueprints b
                  where b.id = new.blueprint_id and b.owner_user_id = new.owner_user_id) then
    raise exception 'exam_blueprint_not_owned' using errcode = '42501';
  end if;
  return new;
end $$;

revoke all on function public.exam_outputs_before_write() from public, anon;

create trigger exam_outputs_before_write
  before insert or update on public.exam_outputs
  for each row execute function public.exam_outputs_before_write();

-- Phạm vi bài học: chặn ma trận trỏ sang giáo án của giáo viên khác. Đây là chỗ
-- rò rỉ chéo tenant nguy hiểm nhất của tính năng, vì worker đọc các phiên bản
-- này bằng service role và nhét nội dung vào đề.
create or replace function public.exam_blueprint_lessons_before_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  blueprint_owner uuid;
begin
  select b.owner_user_id into blueprint_owner
    from public.exam_blueprints b where b.id = new.blueprint_id;
  if blueprint_owner is null then
    raise exception 'exam_blueprint_not_found' using errcode = '42501';
  end if;
  if not exists (
    select 1
      from public.lesson_plan_versions v
      join public.lesson_plans l on l.id = v.lesson_plan_id
     where v.id = new.lesson_plan_version_id and l.owner_user_id = blueprint_owner
  ) then
    raise exception 'exam_lesson_not_owned' using errcode = '42501';
  end if;
  return new;
end $$;

revoke all on function public.exam_blueprint_lessons_before_write() from public, anon;

create trigger exam_blueprint_lessons_before_write
  before insert or update on public.exam_blueprint_lessons
  for each row execute function public.exam_blueprint_lessons_before_write();

create or replace function public.exam_blueprint_papers_before_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  blueprint_owner uuid;
begin
  select b.owner_user_id into blueprint_owner
    from public.exam_blueprints b where b.id = new.blueprint_id;
  if blueprint_owner is null then
    raise exception 'exam_blueprint_not_found' using errcode = '42501';
  end if;
  if not exists (select 1 from public.exam_papers p
                  where p.id = new.exam_paper_id and p.owner_user_id = blueprint_owner) then
    raise exception 'exam_paper_not_owned' using errcode = '42501';
  end if;
  return new;
end $$;

revoke all on function public.exam_blueprint_papers_before_write() from public, anon;

create trigger exam_blueprint_papers_before_write
  before insert or update on public.exam_blueprint_papers
  for each row execute function public.exam_blueprint_papers_before_write();

-- ---------------------------------------------------------------------------
-- Storage
-- ---------------------------------------------------------------------------
-- Cả hai bucket PRIVATE: đề tham khảo là tài liệu riêng của giáo viên, đề đã
-- sinh chứa đáp án. Truy cập đi qua API route bằng signed URL, giống bucket
-- `derivatives`. Khai mime + size limit ngay từ đầu — bucket không khai thì
-- upload sai loại chỉ hỏng lặng lẽ lúc chạy thật.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'exam-papers',
  'exam-papers',
  false,
  20971520,
  array[
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'image/jpeg',
    'image/png'
  ]::text[]
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'exam-outputs',
  'exam-outputs',
  false,
  20971520,
  array[
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/zip'
  ]::text[]
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

notify pgrst, 'reload schema';
