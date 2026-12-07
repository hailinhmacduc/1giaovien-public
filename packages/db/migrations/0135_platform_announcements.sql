-- Thông báo toàn hệ thống: Admin Console soạn, mọi giáo viên đọc qua chuông
-- thông báo trên thanh header. Bảng chỉ mở cho service_role — API của web đã
-- kiểm tra phiên đăng nhập trước khi đọc/ghi, giống các bề mặt Admin khác.
create table if not exists public.platform_announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null
    constraint platform_announcements_title_check
    check (pg_catalog.char_length(pg_catalog.btrim(title)) between 1 and 160),
  body text not null
    constraint platform_announcements_body_check
    check (pg_catalog.char_length(pg_catalog.btrim(body)) between 1 and 4000),
  level text not null default 'info'
    constraint platform_announcements_level_check
    check (level in ('info', 'success', 'warning', 'critical')),
  link_url text
    constraint platform_announcements_link_url_check
    check (link_url is null or pg_catalog.char_length(link_url) between 1 and 500),
  link_label text
    constraint platform_announcements_link_label_check
    check (link_label is null or pg_catalog.char_length(pg_catalog.btrim(link_label)) between 1 and 80),
  pinned boolean not null default false,
  status text not null default 'draft'
    constraint platform_announcements_status_check
    check (status in ('draft', 'published', 'archived')),
  -- Thời điểm bắt đầu hiển thị. Bản nháp chưa có; bản đăng luôn có (mặc định là
  -- lúc bấm đăng), nên hẹn giờ chỉ là đẩy mốc này về tương lai.
  publish_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  created_by uuid not null references auth.users(id) on delete restrict,
  updated_by uuid references auth.users(id) on delete set null,
  constraint platform_announcements_publish_at_check
    check (status <> 'published' or publish_at is not null),
  constraint platform_announcements_window_check
    check (expires_at is null or publish_at is null or expires_at > publish_at),
  constraint platform_announcements_link_pair_check
    check (link_label is null or link_url is not null)
);

-- Chuông lọc theo (status, publish_at) rồi mới xếp ghim lên đầu.
create index if not exists platform_announcements_feed_idx
  on public.platform_announcements (status, publish_at desc);

create index if not exists platform_announcements_created_at_idx
  on public.platform_announcements (created_at desc);

alter table public.platform_announcements enable row level security;
revoke all on table public.platform_announcements from public, anon, authenticated;
grant select, insert, update, delete on table public.platform_announcements to service_role;

-- Một hàng = một giáo viên đã đọc một thông báo. Không có hàng nghĩa là chưa đọc,
-- nên badge trên chuông là phép đếm phần bù chứ không cần cột trạng thái.
create table if not exists public.platform_announcement_reads (
  announcement_id uuid not null references public.platform_announcements(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  read_at timestamptz not null default pg_catalog.now(),
  primary key (announcement_id, user_id)
);

create index if not exists platform_announcement_reads_user_idx
  on public.platform_announcement_reads (user_id, read_at desc);

alter table public.platform_announcement_reads enable row level security;
revoke all on table public.platform_announcement_reads from public, anon, authenticated;
grant select, insert, delete on table public.platform_announcement_reads to service_role;

notify pgrst, 'reload schema';
