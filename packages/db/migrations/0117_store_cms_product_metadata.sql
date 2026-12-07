alter table public.store_items
  add column if not exists price_amount bigint not null default 0;

alter table public.store_items
  add column if not exists demo_video_url text;

alter table public.store_items
  add column if not exists website_url text;

alter table public.store_item_contacts
  add column if not exists phone text;

do $constraints$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'store_items_price_amount_nonnegative'
      and conrelid = 'public.store_items'::regclass
      and contype = 'c'
  ) then
    alter table public.store_items
      add constraint store_items_price_amount_nonnegative check (price_amount >= 0);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'store_items_demo_video_url_https'
      and conrelid = 'public.store_items'::regclass
      and contype = 'c'
  ) then
    alter table public.store_items
      add constraint store_items_demo_video_url_https
      check (demo_video_url is null or demo_video_url ~ '^https://[^[:space:]]+$');
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'store_items_website_url_https'
      and conrelid = 'public.store_items'::regclass
      and contype = 'c'
  ) then
    alter table public.store_items
      add constraint store_items_website_url_https
      check (website_url is null or website_url ~ '^https://[^[:space:]]+$');
  end if;
end;
$constraints$;
