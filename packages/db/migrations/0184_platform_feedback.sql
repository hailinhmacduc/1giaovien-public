-- Góp ý của giáo viên gửi từ nút "Góp ý" neo ở mọi trang trong app.
-- Bảng chỉ mở cho service_role: API của web xác thực phiên rồi mới ghi bằng
-- service client, giống platform_announcements (0135). Telegram chỉ là kênh
-- báo cho Admin; hàng trong bảng này mới là bản lưu để tra lại sau.

-- Mã hiển thị cho giáo viên (GY-2026-0001). Dùng sequence để hai góp ý gửi
-- cùng lúc không bao giờ trùng mã — đếm hàng rồi +1 thì có đua.
create sequence if not exists public.platform_feedback_code_seq as bigint start 1;

create table if not exists public.platform_feedback (
  id uuid primary key default gen_random_uuid(),
  code text not null unique
    default 'GY-' || pg_catalog.to_char(pg_catalog.now(), 'YYYY') || '-'
      || pg_catalog.lpad(pg_catalog.nextval('public.platform_feedback_code_seq')::text, 4, '0'),

  -- bug = báo lỗi, idea = đề xuất tính năng, other = góp ý khác.
  -- Ba loại có bộ trường khác nhau nên các ràng buộc dưới đây ép đúng loại nào
  -- được mang trường nào, thay vì để cột thừa lẫn lộn giữa các loại.
  kind text not null
    constraint platform_feedback_kind_check check (kind in ('bug', 'idea', 'other')),
  severity text
    constraint platform_feedback_severity_check
    check (severity is null or severity in ('minor', 'slows_work', 'blocking')),
  idea_kind text
    constraint platform_feedback_idea_kind_check
    check (idea_kind is null or idea_kind in ('new_feature', 'improve_existing')),
  area text
    constraint platform_feedback_area_check
    check (area is null or pg_catalog.char_length(pg_catalog.btrim(area)) between 1 and 120),
  title text
    constraint platform_feedback_title_check
    check (title is null or pg_catalog.char_length(pg_catalog.btrim(title)) between 1 and 80),
  body text not null
    constraint platform_feedback_body_check
    check (pg_catalog.char_length(pg_catalog.btrim(body)) between 15 and 4000),
  contact text
    constraint platform_feedback_contact_check
    check (contact is null or pg_catalog.char_length(pg_catalog.btrim(contact)) between 1 and 80),

  constraint platform_feedback_bug_shape_check
    check (kind = 'bug' or (severity is null and area is null)),
  constraint platform_feedback_idea_shape_check
    check (kind = 'idea' or idea_kind is null),
  -- "Góp ý khác" chỉ có một ô nội dung, nên không mang tiêu đề lẫn liên hệ.
  constraint platform_feedback_other_shape_check
    check (kind <> 'other' or (title is null and contact is null)),
  constraint platform_feedback_title_required_check
    check (kind = 'other' or title is not null),

  -- [{ "path": "...", "name": "...", "size": 12345, "mimeType": "image/png" }]
  attachments jsonb not null default '[]'::jsonb
    constraint platform_feedback_attachments_check
    check (pg_catalog.jsonb_typeof(attachments) = 'array' and pg_catalog.jsonb_array_length(attachments) <= 3),

  -- Bối cảnh app tự đính kèm, giáo viên không phải gõ.
  page_path text
    constraint platform_feedback_page_path_check
    check (page_path is null or pg_catalog.char_length(page_path) between 1 and 300),
  user_agent text
    constraint platform_feedback_user_agent_check
    check (user_agent is null or pg_catalog.char_length(user_agent) <= 400),
  viewport text
    constraint platform_feedback_viewport_check
    check (viewport is null or pg_catalog.char_length(viewport) <= 40),

  -- Ai gửi. Xoá tài khoản thì giữ lại góp ý (set null) vì nội dung vẫn còn giá trị.
  user_id uuid references auth.users(id) on delete set null,
  organization_id uuid references public.organizations(id) on delete set null,
  user_name text,
  user_email text,
  user_plan text,

  -- Trạng thái đẩy sang nhóm Telegram. Ghi hàng trước, gửi sau: Telegram hỏng
  -- thì giáo viên vẫn gửi được và Admin đọc lại được từ bảng này.
  telegram_status text not null default 'pending'
    constraint platform_feedback_telegram_status_check
    check (telegram_status in ('pending', 'sent', 'failed', 'not_configured')),
  telegram_error text,
  telegram_message_id bigint,

  -- Vòng đời xử lý của Admin.
  status text not null default 'new'
    constraint platform_feedback_status_check
    check (status in ('new', 'triaged', 'done', 'declined')),
  admin_note text,

  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now()
);

create index if not exists platform_feedback_created_at_idx
  on public.platform_feedback (created_at desc);

-- Hạn mức 5 góp ý/ngày đếm theo (người gửi, thời điểm).
create index if not exists platform_feedback_user_created_idx
  on public.platform_feedback (user_id, created_at desc);

create index if not exists platform_feedback_status_idx
  on public.platform_feedback (status, created_at desc);

alter table public.platform_feedback enable row level security;
revoke all on table public.platform_feedback from public, anon, authenticated;
grant select, insert, update, delete on table public.platform_feedback to service_role;
revoke all on sequence public.platform_feedback_code_seq from public, anon, authenticated;
grant usage on sequence public.platform_feedback_code_seq to service_role;

-- Ảnh chụp màn hình gửi kèm. Bucket riêng tư: chỉ server đọc bằng service key
-- rồi tải thẳng lên Telegram, không phát link công khai.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'feedback',
  'feedback',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif']::text[]
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

notify pgrst, 'reload schema';
