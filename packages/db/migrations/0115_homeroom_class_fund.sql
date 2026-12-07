-- Thu quỹ lớp.
--
-- Khoản thu (quỹ lớp, quỹ Đội, đồng phục...) và từng lần học sinh nộp. Tách hai
-- bảng vì một khoản thu được nhiều học sinh nộp làm nhiều lần; gộp một bảng thì
-- không đối chiếu được "còn thiếu bao nhiêu".
--
-- Tiền lưu bằng `numeric(12,2)` chứ không phải float: VND không có phần lẻ
-- nhưng float vẫn làm sai tổng khi cộng dồn hàng chục dòng.

create table if not exists public.homeroom_fund_items (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.homeroom_classes(id) on delete cascade,
  name text not null,
  amount numeric(12,2) not null default 0,
  due_date date,
  note text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint homeroom_fund_items_amount_check check (amount >= 0)
);

create index if not exists homeroom_fund_items_class_idx
  on public.homeroom_fund_items (class_id, created_at desc);

create table if not exists public.homeroom_fund_payments (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.homeroom_fund_items(id) on delete cascade,
  student_id uuid not null references public.homeroom_students(id) on delete cascade,
  paid_amount numeric(12,2) not null default 0,
  paid_at date not null default current_date,
  note text,
  recorded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint homeroom_fund_payments_unique unique (item_id, student_id),
  constraint homeroom_fund_payments_amount_check check (paid_amount >= 0)
);

create index if not exists homeroom_fund_payments_item_idx
  on public.homeroom_fund_payments (item_id);

drop trigger if exists homeroom_fund_items_touch on public.homeroom_fund_items;
create trigger homeroom_fund_items_touch before update on public.homeroom_fund_items
  for each row execute function set_updated_at();
drop trigger if exists homeroom_fund_payments_touch on public.homeroom_fund_payments;
create trigger homeroom_fund_payments_touch before update on public.homeroom_fund_payments
  for each row execute function set_updated_at();

alter table public.homeroom_fund_items enable row level security;
alter table public.homeroom_fund_payments enable row level security;
grant select, insert, update, delete on public.homeroom_fund_items to authenticated;
grant select, insert, update, delete on public.homeroom_fund_payments to authenticated;

drop policy if exists hfi_read on public.homeroom_fund_items;
drop policy if exists hfi_insert on public.homeroom_fund_items;
drop policy if exists hfi_update on public.homeroom_fund_items;
drop policy if exists hfi_delete on public.homeroom_fund_items;
create policy hfi_read on public.homeroom_fund_items for select
  using (private.homeroom_can_read_class(class_id));
create policy hfi_insert on public.homeroom_fund_items for insert
  with check (private.homeroom_can_manage_class(class_id));
create policy hfi_update on public.homeroom_fund_items for update
  using (private.homeroom_can_manage_class(class_id))
  with check (private.homeroom_can_manage_class(class_id));
create policy hfi_delete on public.homeroom_fund_items for delete
  using (private.homeroom_can_manage_class(class_id));

-- Khoản nộp gate theo lớp của khoản thu cha, giống cách homeroom_grade_entries
-- gate qua gradebook.
drop policy if exists hfp_read on public.homeroom_fund_payments;
drop policy if exists hfp_insert on public.homeroom_fund_payments;
drop policy if exists hfp_update on public.homeroom_fund_payments;
drop policy if exists hfp_delete on public.homeroom_fund_payments;
create policy hfp_read on public.homeroom_fund_payments for select using (exists (
  select 1 from public.homeroom_fund_items i where i.id = item_id and private.homeroom_can_read_class(i.class_id)));
create policy hfp_insert on public.homeroom_fund_payments for insert with check (exists (
  select 1 from public.homeroom_fund_items i where i.id = item_id and private.homeroom_can_manage_class(i.class_id)));
create policy hfp_update on public.homeroom_fund_payments for update using (exists (
  select 1 from public.homeroom_fund_items i where i.id = item_id and private.homeroom_can_manage_class(i.class_id)));
create policy hfp_delete on public.homeroom_fund_payments for delete using (exists (
  select 1 from public.homeroom_fund_items i where i.id = item_id and private.homeroom_can_manage_class(i.class_id)));

comment on table public.homeroom_fund_items is 'Khoản thu quỹ lớp.';
comment on table public.homeroom_fund_payments is 'Một dòng cho mỗi (khoản thu, học sinh); paid_amount là tổng đã nộp.';

notify pgrst, 'reload schema';
