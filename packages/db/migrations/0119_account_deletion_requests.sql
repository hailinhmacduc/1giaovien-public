-- Xóa tài khoản trở thành hai bước: đặt vào hàng chờ, rồi bộ dọn xử lý sau 7
-- ngày. Có hàng ở đây nghĩa là tài khoản đang chờ xóa; khôi phục thì xóa hàng,
-- purge xong thì hàng tự đi theo auth.users.
create table if not exists public.account_deletion_requests (
  user_id uuid primary key references auth.users(id) on delete cascade,
  requested_by uuid references auth.users(id) on delete set null,
  requested_at timestamptz not null default pg_catalog.clock_timestamp(),
  purge_after timestamptz not null,
  constraint account_deletion_requests_window_check check (purge_after > requested_at)
);

create index if not exists account_deletion_requests_purge_after_idx
  on public.account_deletion_requests (purge_after);

alter table public.account_deletion_requests enable row level security;
revoke all on table public.account_deletion_requests from public, anon, authenticated;
grant select, insert, delete on table public.account_deletion_requests to service_role;

notify pgrst, 'reload schema';
