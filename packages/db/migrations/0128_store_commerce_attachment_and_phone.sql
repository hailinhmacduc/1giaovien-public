-- Store items are ordinary product/service listings. A contact may be a phone
-- number, a Zalo URL, or both; a private attachment may use any MIME type.
alter table public.store_item_contacts
  alter column destination_url drop not null;

update storage.buckets
set allowed_mime_types = null
where id = 'store-private-downloads';
