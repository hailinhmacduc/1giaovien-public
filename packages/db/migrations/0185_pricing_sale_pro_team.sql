-- Đợt ưu đãi giá: Pro 99.000đ/tháng · 950.000đ/năm, Team 199.000đ/tháng · 1.910.000đ/năm.
-- Giá gốc (249.000 / 2.390.000 / 499.000 / 4.790.000) chỉ còn ở catalog.ts để hiển thị gạch ngang.
-- Lite và Standard KHÔNG đổi giá ở đây: chúng bị chặn bán bằng quoteBilling (PLAN_SALES_PAUSED).
-- Đơn đã tạo trước migration giữ nguyên số tiền đã chốt trong billing_orders.
-- Pro-rata đổi gói đọc subscription_periods.paid_amount trước, nên người đã trả giá cũ không mất phần còn lại.
-- Quay về giá cũ: một migration mới đặt lại 4 con số trên.

do $$
declare
  changed integer;
begin
  with targets(plan_key, cycle, new_amount) as (
    values
      ('PRO',  'MONTHLY',   99000::bigint),
      ('PRO',  'ANNUAL',   950000::bigint),
      ('TEAM', 'MONTHLY',  199000::bigint),
      ('TEAM', 'ANNUAL',  1910000::bigint)
  )
  update public.billing_prices pr
     set amount = t.new_amount
    from targets t
    join public.billing_plans p on p.key = t.plan_key
   where pr.plan_id = p.id
     and pr.billing_cycle = t.cycle
     and pr.currency = 'VND';
  get diagnostics changed = row_count;
  if changed <> 4 then
    raise exception 'expected to reprice 4 billing_prices rows, touched %', changed;
  end if;
end
$$;
