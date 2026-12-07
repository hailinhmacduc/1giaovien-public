-- Ảnh học sinh và nhiều dữ liệu khác gắn vào organization_id chứ không gắn vào
-- người dùng. Gói Team cho 3 giáo viên dùng chung một tổ chức, nên chỉ được coi
-- dữ liệu tổ chức là của một người khi người đó là thành viên cuối cùng.
create or replace function private.account_sole_organizations(p_user_id uuid)
returns table (organization_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select member.organization_id
    from public.organization_members member
   where member.user_id = p_user_id
     and not exists (
       select 1
         from public.organization_members other
        where other.organization_id = member.organization_id
          and other.user_id <> p_user_id
     )
$$;

-- Bộ dọn phải xóa file trên storage TRƯỚC khi xóa hàng trong database: xóa hàng
-- rồi thì không còn đường dẫn nào để lần ra file, đĩa không bao giờ được giải
-- phóng. Bucket textbooks không có ở đây vì SGK là tài sản dùng chung.
create or replace function public.admin_account_storage_objects(p_user_id uuid)
returns table (bucket_id text, storage_path text)
language sql
stable
security definer
set search_path = ''
as $$
  select 'materials'::text, doc.storage_path
    from public.source_documents doc
   where doc.uploaded_by_user_id = p_user_id
     and doc.storage_path is not null
  union all
  select 'derivatives'::text, derivative.storage_path
    from public.derivative_outputs derivative
   where derivative.created_by_user_id = p_user_id
     and derivative.storage_path is not null
  union all
  select 'artifacts'::text, artifact.storage_path
    from public.artifacts artifact
    join public.lesson_plan_versions version on version.id = artifact.lesson_plan_version_id
    join public.lesson_plans plan on plan.id = version.lesson_plan_id
   where plan.owner_user_id = p_user_id
     and artifact.storage_path is not null
  union all
  select 'worksheets'::text, export.storage_path
    from public.worksheet_exports export
    join public.worksheets sheet on sheet.id = export.worksheet_id
   where sheet.created_by_user_id = p_user_id
     and export.storage_path is not null
  union all
  select 'homeroom'::text, snapshot.storage_path
    from public.homeroom_report_snapshots snapshot
   where snapshot.created_by = p_user_id
     and snapshot.storage_path is not null
  union all
  select 'homeroom'::text, student.photo_path
    from public.homeroom_students student
   where student.photo_path is not null
     and student.organization_id in (
       select sole.organization_id from private.account_sole_organizations(p_user_id) sole
     )
$$;

revoke all on function private.account_sole_organizations(uuid) from public, anon, authenticated;
revoke all on function public.admin_account_storage_objects(uuid) from public, anon, authenticated;
grant execute on function public.admin_account_storage_objects(uuid) to service_role;

notify pgrst, 'reload schema';
