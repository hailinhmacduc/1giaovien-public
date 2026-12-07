-- Some Store products are not a file to download but a place to go: a shared
-- sheet, a web tool, a form. Admins had nowhere to put that address, so they
-- pasted it into the description where no call-to-action could reach it and the
-- product detail page offered "Tải về" for something that has no file at all.
-- This column holds that destination; the storefront turns it into a
-- "Truy cập ngay" button under the same price and Pro gate as a download.
alter table public.store_items
  add column if not exists external_access_url text;

do $constraints$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'store_items_external_access_url_https'
      and conrelid = 'public.store_items'::regclass
      and contype = 'c'
  ) then
    alter table public.store_items
      add constraint store_items_external_access_url_https
      check (external_access_url is null or external_access_url ~ '^https://[^[:space:]]+$');
  end if;
end;
$constraints$;

comment on column public.store_items.external_access_url is
  'HTTPS destination for products delivered as a link instead of a file. Read by the storefront only when the price and access gates allow it.';
