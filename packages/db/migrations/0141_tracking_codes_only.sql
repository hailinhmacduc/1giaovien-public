-- Bảng cấu hình theo dõi rút về đúng một việc: chứa mã để gắn lên trang. Phần
-- đọc số liệu về admin đã bỏ — người vận hành xem số liệu thẳng trong GA4 và
-- Search Console, nên bốn cột phục vụ việc gọi API của Google không còn ai đọc.
--
-- Bỏ cột là thao tác không lùi lại được, nên đã đối chiếu trước trên production:
-- cả bốn cột đang rỗng, không mất dữ liệu nào. Cột khoá riêng tư cũng rỗng, tức
-- chưa từng có private key nào được lưu ở đây.
alter table public.google_integration_settings
  add column if not exists custom_code_top text,
  add column if not exists custom_code_bottom text;

alter table public.google_integration_settings
  drop column if exists ga4_property_id,
  drop column if exists search_console_site_url,
  drop column if exists service_account_email,
  drop column if exists service_account_key_encrypted;

notify pgrst, 'reload schema';
