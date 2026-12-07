-- "Soạn theo form giáo án mẫu": khung giáo án dựng từ file mẫu giáo viên tải lên.
--
-- Form thuộc về CÁ NHÂN giáo viên (giống thời khoá biểu): RLS gate bằng
-- owner_user_id = auth.uid(). organization_id vẫn được lưu vì job phân tích
-- chạy trên queue AI tương tác (kiểm membership + ghi ai_usage_events theo tổ chức).
--
-- Vòng đời: web tạo hàng 'analyzing' bằng service role → worker ghi 'ready'
-- (structure = lesson-form-v1) hoặc 'failed' (error_code). Giáo viên chỉ được
-- đổi tên, sửa khung và xoá mềm — không tự đặt status/kết quả phân tích.
create table if not exists public.lesson_forms (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  name text not null
    constraint lesson_forms_name_check
    check (pg_catalog.char_length(pg_catalog.btrim(name)) between 1 and 120),
  status text not null default 'analyzing'
    constraint lesson_forms_status_check
    check (status in ('analyzing', 'ready', 'failed')),
  error_code text
    constraint lesson_forms_error_code_check
    check (error_code is null or error_code ~ '^[a-z][a-z0-9_]{2,63}$'),
  source_file_name text not null
    constraint lesson_forms_source_file_name_check
    check (pg_catalog.char_length(source_file_name) between 1 and 255),
  source_mime_type text not null
    constraint lesson_forms_source_mime_type_check
    check (source_mime_type in (
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    )),
  source_storage_path text not null
    constraint lesson_forms_source_storage_path_check
    check (pg_catalog.char_length(source_storage_path) between 1 and 512),
  structure jsonb
    constraint lesson_forms_structure_check
    check (structure is null or (
      pg_catalog.jsonb_typeof(structure) = 'object'
      and structure ->> 'schemaVersion' = 'lesson-form-v1'
      and pg_catalog.octet_length(structure::text) <= 1048576
    )),
  analysis_mode text
    constraint lesson_forms_analysis_mode_check
    check (analysis_mode is null or analysis_mode in ('ai', 'fallback')),
  analysis_job_id text
    constraint lesson_forms_analysis_job_id_check
    check (analysis_job_id is null or pg_catalog.char_length(analysis_job_id) <= 120),
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  deleted_at timestamptz,
  constraint lesson_forms_ready_has_structure_check
    check (status <> 'ready' or structure is not null)
);

create index if not exists lesson_forms_owner_idx
  on public.lesson_forms (owner_user_id, created_at desc)
  where deleted_at is null;

alter table public.lesson_forms enable row level security;

revoke all on table public.lesson_forms from public, anon, authenticated;
grant select on table public.lesson_forms to authenticated;
-- Chỉ các cột giáo viên được sửa; status/kết quả phân tích do service role ghi.
grant update (name, structure, updated_at, deleted_at) on table public.lesson_forms to authenticated;
grant select, insert, update, delete on table public.lesson_forms to service_role;

drop policy if exists lesson_forms_owner_select on public.lesson_forms;
create policy lesson_forms_owner_select on public.lesson_forms
  for select to authenticated
  using (owner_user_id = (select auth.uid()));

drop policy if exists lesson_forms_owner_update on public.lesson_forms;
create policy lesson_forms_owner_update on public.lesson_forms
  for update to authenticated
  using (owner_user_id = (select auth.uid()) and deleted_at is null)
  with check (owner_user_id = (select auth.uid()));
