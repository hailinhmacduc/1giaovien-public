-- Admin Console: xem và ngắt các kết nối bot Zalo.
--
-- Vì sao phải là RPC security-definer chứ không phải một câu truy vấn thẳng từ
-- Admin Console:
--
--   1. Email nằm ở `auth.users`, mà PostgREST KHÔNG phơi schema `auth`. Không
--      có RPC thì Admin Console phải gọi Auth Admin API cho từng hàng một.
--   2. RLS trên `timetable_zalo_links` (migration 0145) gate bằng
--      `owner_user_id = auth.uid()` — cố ý, vì lịch dạy thuộc về cá nhân giáo
--      viên chứ không thuộc tổ chức. Hệ quả: quản trị viên không phải chủ hàng
--      thì thấy đúng con số không, và đó là hành vi ĐÚNG của bảng đó. Chỗ duy
--      nhất được phép nhìn xuyên qua là một hàm security-definer có kiểm quyền
--      riêng — đúng khuôn `admin_account_page` (0129/0134).
--
-- Cách chặn quyền sao chép nguyên `admin_account_page`: `security definer`,
-- `set search_path = ''`, rồi thu hồi quyền của public/anon/authenticated và
-- chỉ cấp cho `service_role`. Các route Admin đã xác thực phiên bằng
-- `getAdminPanelApiAccess` TRƯỚC, rồi mới đọc bằng `createServiceSupabase()`.
-- KHÔNG cấp cho `authenticated`: hàm này trả email của mọi giáo viên đã kết
-- nối, nên một quyền `execute` cho `authenticated` sẽ biến nó thành đường vòng
-- cho bất kỳ ai đăng nhập gọi thẳng qua PostgREST.

-- ---------------------------------------------------------------------------
-- Đọc: mỗi kết nối một hàng, đã ghép email và tuỳ chọn nhận tin
-- ---------------------------------------------------------------------------
-- `left join` sang `timetable_notification_prefs`: hàng tuỳ chọn chỉ được gieo
-- khi giáo viên đụng vào phần cài đặt, nên một kết nối hoàn toàn có thể chưa có
-- hàng nào. Mặc định trả về ở đây phải TRÙNG mặc định của bảng (0145) và của
-- `loadNotificationPrefs` phía ứng dụng — bật, 06:00 — nếu không thì Admin
-- Console sẽ nói "Tắt" về một giáo viên vẫn đang nhận tin mỗi sáng.
create or replace function public.admin_zalo_connections()
returns table (
  owner_user_id uuid,
  email text,
  chat_id text,
  linked_at timestamptz,
  digest_enabled boolean,
  digest_send_at time,
  last_digest_sent_on date
)
language sql stable security definer set search_path = ''
as $$
  select
    l.owner_user_id,
    coalesce(u.email, '') as email,
    l.chat_id,
    l.linked_at,
    coalesce(p.zalo_digest_enabled, true) as digest_enabled,
    coalesce(p.digest_send_at, '06:00'::time) as digest_send_at,
    p.last_digest_sent_on
  from public.timetable_zalo_links l
  left join auth.users u on u.id = l.owner_user_id
  left join public.timetable_notification_prefs p on p.owner_user_id = l.owner_user_id
  order by l.linked_at desc, l.owner_user_id;
$$;

revoke all on function public.admin_zalo_connections() from public, anon, authenticated;
grant execute on function public.admin_zalo_connections() to service_role;

-- ---------------------------------------------------------------------------
-- Ngắt kết nối: xoá hàng liên kết của một người
-- ---------------------------------------------------------------------------
-- Chỉ xoá `timetable_zalo_links`. KHÔNG đụng tới tài khoản người dùng (đó là
-- việc của mục "Tài khoản"), và KHÔNG đụng `timetable_notification_prefs` —
-- giữ đúng ngữ nghĩa mà nút ngắt kết nối phía giáo viên (`unlinkZalo`) đang
-- dùng: nối lại thì giờ nhận tin đã chọn vẫn còn nguyên. Vòng lặp bản tin đã
-- tự bỏ qua người không có `chat_id`, nên một hàng tuỳ chọn "mồ côi" vô hại.
--
-- Trả về SỐ HÀNG ĐÃ XOÁ chứ không phải void: người gọi cần phân biệt "đã ngắt
-- xong" với "không có gì để ngắt" (ai đó vừa ngắt trước, hoặc id sai) để trả
-- 404 thay vì báo thành công cho một việc chưa từng xảy ra.
create or replace function public.admin_unlink_zalo(p_user_id uuid)
returns integer
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_deleted integer;
begin
  if p_user_id is null then
    raise exception 'admin_unlink_zalo_invalid_input' using errcode = '22023';
  end if;
  delete from public.timetable_zalo_links where owner_user_id = p_user_id;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function public.admin_unlink_zalo(uuid) from public, anon, authenticated;
grant execute on function public.admin_unlink_zalo(uuid) to service_role;

notify pgrst, 'reload schema';
