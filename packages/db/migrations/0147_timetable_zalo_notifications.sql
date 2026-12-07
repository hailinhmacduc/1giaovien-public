-- Nhận thông báo lịch dạy qua Zalo Bot.
--
-- Zalo KHÔNG có API tra danh sách chat_id: chỉ khi người dùng chủ động nhắn
-- cho bot thì hệ thống mới biết được chat_id của họ. Vì vậy luồng kết nối bắt
-- buộc đi qua một mã dùng một lần — giáo viên lấy mã trong ứng dụng rồi nhắn
-- mã đó cho bot, tiến trình nền đọc tin nhắn, khớp mã, và từ đó mới ghi được
-- chat_id. Không có đường tắt nào khác.
--
-- Mỗi ngày giáo viên nhận đúng MỘT bản tin liệt kê cả ngày (không nhắc từng
-- tiết), vào giờ do chính họ đặt (mặc định 06:00 giờ Việt Nam).
--
-- Như mọi bảng Thời khoá biểu khác (0138), RLS gate bằng owner_user_id chứ
-- không qua tổ chức: lịch dạy thuộc về cá nhân giáo viên, và
-- resolveAuthenticatedOrganizationId fail-closed với giáo viên thuộc ≥2 tổ chức.
--
-- KHÔNG có bảng con trỏ đọc ở đây, và đó là chủ ý. Đo thật ngày 2026-09-09:
-- getUpdates của Zalo trả đúng MỘT update, KHÔNG có `update_id`, và không có
-- cơ chế xác nhận — đọc là mất. Không có gì để ghi nhớ vị trí, nên thứ duy
-- nhất cần lưu là "tin nhắn cuối đã xử lý" (timetable_zalo_links.last_message_id)
-- để một update lặp lại không bị xử lý hai lần.

-- ---------------------------------------------------------------------------
-- Liên kết giáo viên ↔ cuộc trò chuyện Zalo
-- ---------------------------------------------------------------------------
create table if not exists public.timetable_zalo_links (
  id uuid primary key default gen_random_uuid(),
  -- Unique: một giáo viên chỉ có một nơi nhận tin. Nối lại từ máy khác thì
  -- ghi đè chat_id chứ không tạo hàng thứ hai.
  owner_user_id uuid not null unique references auth.users(id) on delete cascade,
  chat_id text not null
    constraint timetable_zalo_links_chat_id_check
    check (pg_catalog.char_length(pg_catalog.btrim(chat_id)) between 1 and 200),
  -- message_id (chuỗi hex do Zalo cấp) của tin nhắn đã tạo ra liên kết này.
  -- Chống xử lý trùng: tiến trình nền có thể chết giữa lúc nhận và lúc ghi,
  -- và Zalo không có cách nào để "hoàn tin về hàng đợi".
  last_message_id text
    constraint timetable_zalo_links_last_message_id_check
    check (last_message_id is null or pg_catalog.char_length(last_message_id) between 1 and 200),
  linked_at timestamptz not null default pg_catalog.now(),
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now()
);

-- Tra "tin nhắn này đã xử lý chưa" — chạy đúng một lần cho mỗi tin nhắn đến.
create index if not exists timetable_zalo_links_last_message_idx
  on public.timetable_zalo_links (last_message_id)
  where last_message_id is not null;

-- ---------------------------------------------------------------------------
-- Mã dùng một lần để nhận diện người nhắn
-- ---------------------------------------------------------------------------
create table if not exists public.timetable_zalo_link_codes (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  code text not null
    constraint timetable_zalo_link_codes_code_check
    check (pg_catalog.char_length(pg_catalog.btrim(code)) between 4 and 40),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint timetable_zalo_link_codes_code_key unique (code)
);

-- Tra cứu nóng của tiến trình nền: một tin nhắn đến ⇒ một lần tìm theo code.
create index if not exists timetable_zalo_link_codes_code_idx
  on public.timetable_zalo_link_codes (code);
-- Màn hình "Đồng bộ & Thông báo" hỏi "mã nào của tôi còn dùng được".
create index if not exists timetable_zalo_link_codes_owner_idx
  on public.timetable_zalo_link_codes (owner_user_id, consumed_at);

-- ---------------------------------------------------------------------------
-- Tuỳ chọn nhận tin
-- ---------------------------------------------------------------------------
create table if not exists public.timetable_notification_prefs (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null unique references auth.users(id) on delete cascade,
  zalo_digest_enabled boolean not null default true,
  -- Giờ địa phương Việt Nam (UTC+7, không có giờ mùa hè). Cột `time` không
  -- mang múi giờ đúng là điều mong muốn ở đây: "6 giờ sáng" là 6 giờ sáng
  -- theo đồng hồ của giáo viên, không phải một mốc UTC.
  digest_send_at time not null default '06:00',
  -- Chốt chống gửi trùng trong ngày. Là `date` chứ không phải timestamptz vì
  -- câu hỏi duy nhất cần trả lời là "hôm nay đã gửi chưa".
  last_digest_sent_on date,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now()
);

-- Tiến trình nền quét mỗi phút: "ai đã tới giờ mà hôm nay chưa nhận tin".
create index if not exists timetable_notification_prefs_due_idx
  on public.timetable_notification_prefs (digest_send_at, last_digest_sent_on)
  where zalo_digest_enabled;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['timetable_zalo_links', 'timetable_notification_prefs'] loop
    execute pg_catalog.format('alter table public.%I enable row level security', t);
    execute pg_catalog.format('revoke all on table public.%I from public, anon', t);
    execute pg_catalog.format(
      'grant select, insert, update, delete on table public.%I to authenticated, service_role', t);

    execute pg_catalog.format(
      'create policy %I on public.%I for select using (owner_user_id = (select auth.uid()))',
      t || '_select', t);
    execute pg_catalog.format(
      'create policy %I on public.%I for insert with check (owner_user_id = (select auth.uid()))',
      t || '_insert', t);
    execute pg_catalog.format(
      'create policy %I on public.%I for update using (owner_user_id = (select auth.uid())) '
      || 'with check (owner_user_id = (select auth.uid()))',
      t || '_update', t);
    execute pg_catalog.format(
      'create policy %I on public.%I for delete using (owner_user_id = (select auth.uid()))',
      t || '_delete', t);
  end loop;
end $$;

-- Mã kết nối: giáo viên được TẠO và ĐỌC mã của mình, nhưng KHÔNG được sửa hay
-- xoá. "Đã dùng" (consumed_at) là sự thật do tiến trình nền ghi sau khi đã
-- thực sự khớp một tin nhắn Zalo; nếu client tự đặt được thì mã dùng một lần
-- không còn là dùng một lần nữa.
alter table public.timetable_zalo_link_codes enable row level security;
revoke all on table public.timetable_zalo_link_codes from public, anon;
grant select, insert on table public.timetable_zalo_link_codes to authenticated;
grant select, insert, update, delete on table public.timetable_zalo_link_codes to service_role;

create policy timetable_zalo_link_codes_select on public.timetable_zalo_link_codes
  for select using (owner_user_id = (select auth.uid()));
create policy timetable_zalo_link_codes_insert on public.timetable_zalo_link_codes
  for insert with check (owner_user_id = (select auth.uid()));

notify pgrst, 'reload schema';
