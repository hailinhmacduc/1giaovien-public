-- Xóa hẳn một tài khoản sau khi hết ân hạn. Chạy trọn trong một transaction:
-- hoặc sạch hoàn toàn, hoặc không đụng gì.
--
-- Vòng quét theo pg_constraint thay vì danh sách bảng viết tay: auth.users đang
-- bị khoảng 70 khóa ngoại trỏ vào, và danh sách đó còn dài ra. Lặp nhiều vòng
-- để tự gỡ được thứ tự phụ thuộc giữa các bảng.
create or replace function public.admin_purge_account(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  root_admin_id uuid;
  root_org_id uuid;
  reference record;
  sole_org record;
  pass integer;
  removed bigint;
  removed_in_pass bigint;
begin
  if p_user_id is null then
    raise exception 'admin_purge_invalid_input' using errcode = '22023';
  end if;

  select user_id into root_admin_id from private.platform_root_admin where singleton;
  if root_admin_id is null then
    raise exception 'admin_purge_no_root_admin' using errcode = '23503';
  end if;
  if p_user_id = root_admin_id then
    raise exception 'admin_purge_root_admin_protected' using errcode = '23503';
  end if;

  select member.organization_id
    into root_org_id
    from public.organization_members member
   where member.user_id = root_admin_id
   limit 1;
  if root_org_id is null then
    raise exception 'admin_purge_no_root_organization' using errcode = '23503';
  end if;

  -- 1. Mẫu riêng thì xóa; mẫu đã công khai thì giao lại cho quản trị gốc.
  --    Phải chuyển CẢ organization_id: lesson_templates cascade từ
  --    organizations, nên bỏ sót cột này là mẫu công khai vẫn bị cuốn theo khi
  --    tổ chức bị xóa ở bước 3.
  delete from public.lesson_templates
   where owner_user_id = p_user_id
     and visibility <> 'PUBLIC';

  update public.lesson_templates
     set owner_user_id = root_admin_id,
         organization_id = root_org_id
   where owner_user_id = p_user_id;

  update public.lesson_template_revisions
     set created_by = root_admin_id
   where created_by = p_user_id;

  update public.store_items set created_by = root_admin_id where created_by = p_user_id;
  update public.store_items set updated_by = root_admin_id where updated_by = p_user_id;
  update public.store_items set published_by = root_admin_id where published_by = p_user_id;
  update public.store_item_versions set created_by = root_admin_id where created_by = p_user_id;
  update public.store_item_versions set published_by = root_admin_id where published_by = p_user_id;

  -- 2. Quét mọi bảng trỏ auth.users mà không cascade.
  for pass in 1..5 loop
    removed_in_pass := 0;
    for reference in
      select namespace.nspname as schema_name,
             child.relname as table_name,
             attribute.attname as column_name
        from pg_catalog.pg_constraint constraint_row
        join pg_catalog.pg_class child on child.oid = constraint_row.conrelid
        join pg_catalog.pg_namespace namespace on namespace.oid = child.relnamespace
        join pg_catalog.pg_class parent on parent.oid = constraint_row.confrelid
        join pg_catalog.pg_namespace parent_namespace on parent_namespace.oid = parent.relnamespace
        join pg_catalog.unnest(constraint_row.conkey) as key(attnum) on true
        join pg_catalog.pg_attribute attribute
          on attribute.attrelid = constraint_row.conrelid
         and attribute.attnum = key.attnum
       where constraint_row.contype = 'f'
         and parent_namespace.nspname = 'auth'
         and parent.relname = 'users'
         and constraint_row.confdeltype in ('a', 'r')
         and not (namespace.nspname = 'private' and child.relname = 'platform_root_admin')
         and not (namespace.nspname = 'public' and child.relname in ('lesson_templates', 'lesson_template_revisions'))
         and not (namespace.nspname = 'public' and child.relname like 'store\_%')
    loop
      execute pg_catalog.format(
        'delete from %I.%I where %I = $1',
        reference.schema_name, reference.table_name, reference.column_name
      ) using p_user_id;
      get diagnostics removed = row_count;
      removed_in_pass := removed_in_pass + removed;
    end loop;
    exit when removed_in_pass = 0;
    if pass = 5 then
      raise exception 'admin_purge_incomplete' using errcode = '23503';
    end if;
  end loop;

  -- 3. Dữ liệu của tổ chức chỉ đi theo khi đây là thành viên cuối cùng. 19 bảng
  --    mang organization_id đều cascade từ organizations, nên xóa tổ chức là
  --    đủ; riêng subscriptions/billing_orders là RESTRICT nên phải dọn tay.
  for sole_org in select organization_id from private.account_sole_organizations(p_user_id) loop
    delete from public.subscriptions where team_id = sole_org.organization_id;
    delete from public.billing_orders where team_id = sole_org.organization_id;
    delete from public.organizations where id = sole_org.organization_id;
  end loop;

  delete from public.organization_members where user_id = p_user_id;

  -- 4. Xóa thẳng trong database, không qua GoTrue: endpoint admin của GoTrue
  --    trả 500 với body rỗng khi khóa ngoại từ chối, và nó nằm ngoài
  --    transaction này.
  delete from auth.users where id = p_user_id;
end;
$$;

revoke all on function public.admin_purge_account(uuid) from public, anon, authenticated;
grant execute on function public.admin_purge_account(uuid) to service_role;

notify pgrst, 'reload schema';
