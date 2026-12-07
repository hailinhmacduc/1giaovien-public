-- Cấu hình GA4/Search Console nhập từ Admin Console. Một hàng duy nhất: đây là
-- cấu hình cấp nền tảng, không theo tổ chức. Tính singleton ép ở tầng schema
-- bằng check (id = 1) chứ không bằng quy ước, để không bao giờ có hàng thứ hai
-- mà không ai biết hàng nào đang có hiệu lực.
create table if not exists public.google_integration_settings (
  id smallint primary key default 1 check (id = 1),
  measurement_id text,
  site_verification text,
  ga4_property_id text,
  search_console_site_url text,
  service_account_email text,
  -- Bản mã AES-256-GCM của private key. Đọc được database KHÔNG đủ để dùng khoá.
  service_account_key_encrypted text,
  updated_at timestamptz not null default pg_catalog.now(),
  updated_by uuid references auth.users(id) on delete set null
);

alter table public.google_integration_settings enable row level security;
revoke all on table public.google_integration_settings from public, anon, authenticated;
grant select, insert, update on table public.google_integration_settings to service_role;

notify pgrst, 'reload schema';
