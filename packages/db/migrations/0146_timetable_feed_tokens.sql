-- Mã đăng ký lịch (ICS feed) cho Thời khoá biểu.
--
-- Một calendar app (Google Calendar, Apple Calendar, Outlook) không có phiên
-- đăng nhập — nó chỉ định kỳ gọi một URL. Bảng này giữ mã token không đoán
-- được thay cho phiên: ai cầm URL đọc được TKB của giáo viên đó mà không cần
-- đăng nhập, nên mỗi giáo viên chỉ có tối đa MỘT token đang hoạt động, và thu
-- hồi (revoked_at) phải có hiệu lực ngay — xem apps/web/lib/timetable/feed-token.ts.
create table if not exists public.timetable_feed_tokens (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  token text not null
    constraint timetable_feed_tokens_token_check
    check (pg_catalog.char_length(token) between 20 and 200),
  created_at timestamptz not null default pg_catalog.now(),
  revoked_at timestamptz,
  last_fetched_at timestamptz,
  constraint timetable_feed_tokens_token_key unique (token)
);

-- Mỗi giáo viên chỉ có tối đa một token đang hoạt động (revoked_at is null).
create unique index if not exists timetable_feed_tokens_one_active_idx
  on public.timetable_feed_tokens (owner_user_id) where revoked_at is null;

create index if not exists timetable_feed_tokens_owner_idx
  on public.timetable_feed_tokens (owner_user_id);

-- ---------------------------------------------------------------------------
-- RLS: chủ sở hữu tự quản lý token của mình. Route ICS công khai (không có
-- phiên đăng nhập) dùng service-role, không đi qua RLS này.
-- ---------------------------------------------------------------------------
alter table public.timetable_feed_tokens enable row level security;
revoke all on table public.timetable_feed_tokens from public, anon;
grant select, insert, update, delete on table public.timetable_feed_tokens to authenticated, service_role;

create policy timetable_feed_tokens_select on public.timetable_feed_tokens
  for select using (owner_user_id = (select auth.uid()));
create policy timetable_feed_tokens_insert on public.timetable_feed_tokens
  for insert with check (owner_user_id = (select auth.uid()));
create policy timetable_feed_tokens_update on public.timetable_feed_tokens
  for update using (owner_user_id = (select auth.uid())) with check (owner_user_id = (select auth.uid()));
create policy timetable_feed_tokens_delete on public.timetable_feed_tokens
  for delete using (owner_user_id = (select auth.uid()));

notify pgrst, 'reload schema';
