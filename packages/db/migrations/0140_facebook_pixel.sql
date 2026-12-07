-- Thêm mã Facebook Pixel vào bảng cấu hình theo dõi cấp nền tảng. Bảng vẫn mang
-- tên google_integration_settings vì đổi tên là migration phá vỡ tương thích cho
-- hàng chục chỗ đọc; ở đây coi nó là "bảng cấu hình theo dõi". Cột để trống
-- (null) là trạng thái hợp lệ — chưa cấu hình Pixel không phải sự cố.
alter table public.google_integration_settings
  add column if not exists facebook_pixel_id text;

notify pgrst, 'reload schema';
