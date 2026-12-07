-- 0168_preschool_photos_bucket.sql
-- Public bucket for stock photos (Pexels) attached to preschool plans.
-- Stock photos carry no child data, so a public bucket lets plans render and
-- print without signed URLs (same reasoning as `avatars`). Only the service
-- role writes; objects live under `{user_id}/pexels-{photo_id}.jpg`.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'preschool-photos',
  'preschool-photos',
  true,
  2097152,
  array['image/jpeg']::text[]
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
