-- SePay invoices are the routing boundary for the shared merchant IPN.
-- 1giaovien uses 1GV_; legacy 1zalo uses ZGM_.
create unique index if not exists billing_orders_provider_reference_unique
  on public.billing_orders (provider_order_reference)
  where provider_order_reference is not null;

comment on column public.billing_orders.provider_order_reference is
  'Provider invoice/order reference. SePay 1giaovien orders use the 1GV_ namespace so a shared merchant IPN cannot cross-activate 1zalo orders.';
