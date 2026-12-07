-- Integrity triggers take row locks while the catalog operator deliberately
-- has no UPDATE privilege. Run only the fully-qualified trigger bodies with
-- the migration owner, and keep both functions uncallable by application roles.

do $block$
begin
  if not exists (
    select 1 from pg_catalog.pg_roles
     where rolname='supabase_admin' and rolsuper and rolcanlogin
  ) then raise exception 'sgk_catalog_trigger_owner_invalid'; end if;
end
$block$;

alter function private.enforce_textbook_system_catalog_entry()
owner to supabase_admin;
alter function private.enforce_textbook_system_catalog_entry()
security definer;
alter function private.enforce_textbook_system_catalog_entry()
set search_path = '';

alter function private.enforce_textbook_vietocr_catalog_revalidation()
owner to supabase_admin;
alter function private.enforce_textbook_vietocr_catalog_revalidation()
security definer;
alter function private.enforce_textbook_vietocr_catalog_revalidation()
set search_path = '';

revoke all on function private.enforce_textbook_system_catalog_entry()
from public,anon,authenticated,service_role,postgres,sgk_vietocr_operator;
revoke all on function private.enforce_textbook_vietocr_catalog_revalidation()
from public,anon,authenticated,service_role,postgres,sgk_vietocr_operator;

notify pgrst,'reload schema';
