-- Bộ tiêu chuẩn chấm giáo án, do từng giáo viên tự cài theo form của trường.
--
-- Nhiều trường KHÔNG theo Công văn 5512: form riêng, mã checklist riêng, có cột
-- "Tg thực" riêng. Nên bộ tiêu chí phải là dữ liệu sửa được, không phải mấy câu
-- if nằm trong mã nguồn.
--
-- owner_user_id NULL = bộ mẫu của hệ thống (5512, 5555, "Form tự do"). Ai cũng
-- đọc được, không ai ghi được — một giáo viên sửa mà cả nước đổi theo thì hỏng.
-- Giáo viên bấm "Tạo bản riêng" là sinh một hàng mới thuộc về mình.
--
-- Đánh số 0173: 0171 là homeroom_class_theme, 0172 là exam_matrix (nhánh đề
-- kiểm tra đã merge và đổi số của nó từ 0170 sang 0172). 0170 vẫn là khoảng
-- trống trong ledger — không được lấp.
create table if not exists public.lesson_rubrics (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid references public.organizations(id) on delete cascade,
  owner_user_id uuid references auth.users(id) on delete cascade,
  name text not null
    constraint lesson_rubrics_name_check
    check (pg_catalog.char_length(pg_catalog.btrim(name)) between 1 and 120),
  description text
    constraint lesson_rubrics_description_check
    check (description is null or pg_catalog.char_length(description) <= 500),
  -- Khoá của bộ mẫu đã sao chép ra ('cv5512', 'cv5555', 'tu-do'), để sau này
  -- bộ mẫu đổi thì biết bản nào của giáo viên đã cũ.
  source_key text
    constraint lesson_rubrics_source_key_check
    check (source_key is null or source_key ~ '^[a-z][a-z0-9-]{1,40}$'),
  is_builtin boolean not null default false,
  -- Gắn với một form cụ thể: các phép kiểm trỏ tới mục theo id trong form đó.
  form_id uuid references public.lesson_forms(id) on delete set null,
  definition jsonb not null
    constraint lesson_rubrics_definition_check
    check (
      pg_catalog.jsonb_typeof(definition) = 'object'
      and definition ->> 'schemaVersion' = 'lesson-rubric-v1'
      and pg_catalog.jsonb_typeof(definition -> 'groups') = 'array'
      and pg_catalog.jsonb_array_length(definition -> 'groups') between 1 and 8
      and pg_catalog.octet_length(definition::text) <= 262144
    ),
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  deleted_at timestamptz,
  -- Bộ mẫu thì không có chủ; bộ của giáo viên thì bắt buộc có.
  constraint lesson_rubrics_owner_check
    check ((is_builtin and owner_user_id is null) or (not is_builtin and owner_user_id is not null))
);

create index if not exists lesson_rubrics_owner_idx
  on public.lesson_rubrics (owner_user_id, created_at desc)
  where deleted_at is null;

create unique index if not exists lesson_rubrics_builtin_key_idx
  on public.lesson_rubrics (source_key)
  where is_builtin;

alter table public.lesson_rubrics enable row level security;

revoke all on table public.lesson_rubrics from public, anon, authenticated;
grant select on table public.lesson_rubrics to authenticated;
grant insert (id, organization_id, owner_user_id, name, description, source_key, form_id, definition) on table public.lesson_rubrics to authenticated;
grant update (name, description, form_id, definition, updated_at, deleted_at) on table public.lesson_rubrics to authenticated;
grant select, insert, update, delete on table public.lesson_rubrics to service_role;

-- Đọc: bộ mẫu của hệ thống, cộng bộ của chính mình.
drop policy if exists lesson_rubrics_read on public.lesson_rubrics;
create policy lesson_rubrics_read on public.lesson_rubrics
  for select to authenticated
  using (deleted_at is null and (is_builtin or owner_user_id = (select auth.uid())));

-- Tạo: chỉ tạo được bộ của chính mình, và không tự phong cho nó là bộ mẫu.
drop policy if exists lesson_rubrics_insert_own on public.lesson_rubrics;
create policy lesson_rubrics_insert_own on public.lesson_rubrics
  for insert to authenticated
  with check (owner_user_id = (select auth.uid()) and not is_builtin);

drop policy if exists lesson_rubrics_update_own on public.lesson_rubrics;
create policy lesson_rubrics_update_own on public.lesson_rubrics
  for update to authenticated
  using (owner_user_id = (select auth.uid()) and not is_builtin and deleted_at is null)
  with check (owner_user_id = (select auth.uid()) and not is_builtin);

-- Kết quả chấm gắn vào từng giáo án.
--
-- quality_reviewed_revision là giá trị working_revision mà AI đã đọc. Khác
-- working_revision hiện tại nghĩa là giáo viên đã sửa từ lần chấm gần nhất, và
-- giao diện phải nói thẳng "phần AI chưa cập nhật" thay vì để điểm cũ trôi qua
-- như thể vẫn còn đúng.
alter table public.lesson_plans
  add column if not exists rubric_id uuid references public.lesson_rubrics(id) on delete set null,
  add column if not exists quality_report jsonb,
  add column if not exists quality_reviewed_revision integer;

alter table public.lesson_plans
  drop constraint if exists lesson_plans_quality_report_check;
alter table public.lesson_plans
  add constraint lesson_plans_quality_report_check
  check (
    quality_report is null or (
      pg_catalog.jsonb_typeof(quality_report) = 'object'
      and pg_catalog.octet_length(quality_report::text) <= 262144
    )
  );
