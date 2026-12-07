-- Thêm mã container Google Tag Manager vào cấu hình theo dõi cấp nền tảng đã
-- có ở migration 0138. Cột để trống (null) là trạng thái hợp lệ — chưa cấu
-- hình GTM không phải sự cố.
alter table public.google_integration_settings
  add column if not exists gtm_container_id text;

notify pgrst, 'reload schema';
