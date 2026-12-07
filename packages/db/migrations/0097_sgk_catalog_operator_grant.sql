-- The remote SGK catalog operator is pinned to the postgres backend role. Give
-- that role only the two privileges needed to append and verify immutable,
-- content-free catalog provenance. Integrity remains enforced by the existing
-- trigger; no public/API role receives private-table access.

do $block$
begin
  if pg_catalog.to_regrole('postgres') is null then
    raise exception 'sgk_catalog_operator_role_missing';
  end if;
end
$block$;

revoke update, delete, truncate, references, trigger
on table private.textbook_system_catalog_entries
from postgres;

grant select, insert on table private.textbook_system_catalog_entries to postgres;

notify pgrst, 'reload schema';
