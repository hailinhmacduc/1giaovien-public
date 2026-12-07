-- Harden billing ACLs on self-hosted Supabase.
-- Migration 0080 created the tables as the database owner while the normal
-- application role may not own them, so repeat the grants as the owner and
-- make the mutation boundary explicit.

revoke all on public.billing_plans, public.billing_prices, public.plan_entitlements, public.plan_quotas,
  public.subscriptions, public.subscription_periods, public.quota_buckets, public.quota_events,
  public.promo_codes, public.billing_orders, public.promo_reservations, public.promo_redemptions,
  public.payment_events, public.billing_audit_logs
from public, anon, authenticated;

grant select on public.billing_plans, public.billing_prices, public.plan_entitlements, public.plan_quotas
to anon, authenticated;
grant select on public.subscriptions, public.subscription_periods, public.quota_buckets,
  public.quota_events, public.billing_orders, public.billing_audit_logs
to authenticated;
grant all on public.billing_plans, public.billing_prices, public.plan_entitlements, public.plan_quotas,
  public.subscriptions, public.subscription_periods, public.quota_buckets, public.quota_events,
  public.promo_codes, public.billing_orders, public.promo_reservations, public.promo_redemptions,
  public.payment_events, public.billing_audit_logs
to service_role;

revoke all on function public.billing_consume_quota(uuid, uuid, text, bigint, text, uuid),
  public.billing_refund_quota(uuid, uuid, text, bigint, text, uuid),
  public.billing_reserve_promo(uuid, uuid, uuid, timestamptz),
  public.billing_activate_order(uuid, text, text, text, text, bigint, text, jsonb, timestamptz)
from public, anon, authenticated;
grant execute on function public.billing_consume_quota(uuid, uuid, text, bigint, text, uuid),
  public.billing_refund_quota(uuid, uuid, text, bigint, text, uuid),
  public.billing_reserve_promo(uuid, uuid, uuid, timestamptz),
  public.billing_activate_order(uuid, text, text, text, text, bigint, text, jsonb, timestamptz)
to service_role;
