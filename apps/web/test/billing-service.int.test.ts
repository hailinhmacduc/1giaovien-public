import { config } from "dotenv";
config({ path: new URL("../../../.env", import.meta.url).pathname });

import { afterAll, describe, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
vi.mock("server-only", () => ({}));
import { cancelSubscription, createBillingOrder, getBillingMe, quoteBilling, schedulePlanChange, verifyAndActivatePayment } from "../lib/billing/service.js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
const enabled = Boolean(process.env.DATABASE_URL && url && serviceKey && anon);
const userIds: string[] = [];
const organizationIds: string[] = [];

describe.skipIf(!enabled)("billing service with the local Supabase stack", () => {
  it("quotes a promo from the server catalog and activates exactly once", async () => {
    const email = `billing_service_${Date.now()}@example.test`;
    const created = await admin.auth.admin.createUser({ email, password: "Passw0rd!", email_confirm: true });
    if (created.error) throw created.error;
    const userId = created.data.user!.id;
    userIds.push(userId);
    const organization = await admin.from("organizations").insert({ name: "Billing service test" }).select("id").single();
    if (organization.error) throw organization.error;
    organizationIds.push(organization.data.id);
    const membership = await admin.from("organization_members").insert({ organization_id: organization.data.id, user_id: userId, role: "owner" });
    if (membership.error) throw membership.error;

    const quote = await quoteBilling(admin, { planKey: "PRO", billingCycle: "MONTHLY", promoCode: "teacher10" }, userId);
    expect(quote).toMatchObject({ base_amount: 99000, discount_amount: 9900, final_amount: 89100, promo: { code: "TEACHER10", valid: true } });

    const order = await createBillingOrder(admin, userId, { planKey: "PRO", billingCycle: "MONTHLY", promoCode: "TEACHER10", idempotencyKey: `billing-service-${Date.now()}` });
    expect(order.status).toBe("PENDING");
    expect(await getBillingMe(admin, userId)).toBeNull();
    await expect(verifyAndActivatePayment({ provider: "test", providerEventId: `billing-service-wrong-${Date.now()}`, orderId: order.orderId, eventType: "PAID", amount: 1, currency: "VND", payload: {} })).rejects.toMatchObject({ code: "PAYMENT_AMOUNT_MISMATCH" });
    await expect(verifyAndActivatePayment({ provider: "test", providerEventId: `billing-service-currency-${Date.now()}`, orderId: order.orderId, eventType: "PAID", amount: 224100, currency: "USD", payload: {} })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    const stillPending = await admin.from("billing_orders").select("status").eq("id", order.orderId).single();
    expect(stillPending.data?.status).toBe("PENDING");
    expect(await getBillingMe(admin, userId)).toBeNull();
    const payload = { event_id: `billing-service-event-${Date.now()}`, order_id: order.orderId, status: "PAID", amount: 224100, currency: "VND" };
    const activated = await verifyAndActivatePayment({ provider: "test", providerEventId: payload.event_id, orderId: payload.order_id, eventType: payload.status, amount: payload.amount, currency: payload.currency, payload });
    expect(activated).toMatchObject({ ok: true, activated: true, plan_key: "PRO" });
    const duplicate = await verifyAndActivatePayment({ provider: "test", providerEventId: payload.event_id, orderId: payload.order_id, eventType: payload.status, amount: payload.amount, currency: payload.currency, payload });
    expect(duplicate).toMatchObject({ ok: true, duplicate: true });

    const subscription = await admin.from("subscriptions").select("status, billing_cycle, current_period_start, current_period_end, plan_id").eq("team_id", organization.data.id).single();
    if (subscription.error) throw subscription.error;
    const plan = await admin.from("billing_plans").select("key").eq("id", subscription.data.plan_id).single();
    if (plan.error) throw plan.error;
    expect(plan.data.key).toBe("PRO");
    expect(subscription.data.status).toBe("ACTIVE");
    expect(new Date(subscription.data.current_period_end).getUTCDate()).toBe(new Date(subscription.data.current_period_start).getUTCDate());
  });

  it("requires a paid order before scheduling a downgrade and preserves the active plan", async () => {
    const email = `billing_change_${Date.now()}@example.test`;
    const created = await admin.auth.admin.createUser({ email, password: "Passw0rd!", email_confirm: true });
    if (created.error) throw created.error;
    const userId = created.data.user!.id;
    userIds.push(userId);
    const organization = await admin.from("organizations").insert({ name: "Billing change test" }).select("id").single();
    if (organization.error) throw organization.error;
    organizationIds.push(organization.data.id);
    const membership = await admin.from("organization_members").insert({ organization_id: organization.data.id, user_id: userId, role: "owner" });
    if (membership.error) throw membership.error;
    const order = await createBillingOrder(admin, userId, { planKey: "TEAM", billingCycle: "MONTHLY", idempotencyKey: `billing-change-${Date.now()}` });
    await verifyAndActivatePayment({ provider: "test", providerEventId: `billing-change-event-${Date.now()}`, orderId: order.orderId, eventType: "PAID", amount: 199000, currency: "VND", payload: {} });
    const annualUpgrade = await schedulePlanChange(admin, userId, "TEAM", "ANNUAL");
    expect(annualUpgrade).toMatchObject({ requires_checkout: true, current_plan: "TEAM", current_cycle: "MONTHLY", target_plan: "TEAM", target_cycle: "ANNUAL" });
    const downgrade = await schedulePlanChange(admin, userId, "PRO", "ANNUAL");
    expect(downgrade).toMatchObject({ requires_checkout: true, activation_timing: "NEXT_PERIOD", current_plan: "TEAM", target_plan: "PRO" });
    await expect(createBillingOrder(admin, userId, { planKey: "STANDARD", billingCycle: "ANNUAL", idempotencyKey: `billing-paused-${Date.now()}` })).rejects.toMatchObject({ code: "PLAN_SALES_PAUSED" });
    const downgradeOrder = await createBillingOrder(admin, userId, { planKey: "PRO", billingCycle: "ANNUAL", idempotencyKey: `billing-downgrade-${Date.now()}` });
    const scheduled = await verifyAndActivatePayment({ provider: "test", providerEventId: `billing-downgrade-event-${Date.now()}`, orderId: downgradeOrder.orderId, eventType: "PAID", amount: 950_000, currency: "VND", payload: {} });
    expect(scheduled).toMatchObject({ ok: true, scheduled: true, plan_key: "PRO" });
    const beforeCancel = await getBillingMe(admin, userId);
    expect(beforeCancel?.plan).toBe("TEAM");
    expect(beforeCancel?.scheduledPlan).toBe("PRO");
    expect(beforeCancel?.scheduledOrderId).toBe(downgradeOrder.orderId);
    await expect(cancelSubscription(admin, userId)).rejects.toMatchObject({ code: "PLAN_CHANGE_PENDING" });
  });

  it("expires an unpaid order before activation and never creates a subscription", async () => {
    const email = `billing_expired_${Date.now()}@example.test`;
    const created = await admin.auth.admin.createUser({ email, password: "Passw0rd!", email_confirm: true });
    if (created.error) throw created.error;
    const userId = created.data.user!.id;
    userIds.push(userId);
    const organization = await admin.from("organizations").insert({ name: "Billing expired test" }).select("id").single();
    if (organization.error) throw organization.error;
    organizationIds.push(organization.data.id);
    const membership = await admin.from("organization_members").insert({ organization_id: organization.data.id, user_id: userId, role: "owner" });
    if (membership.error) throw membership.error;
    const order = await createBillingOrder(admin, userId, { planKey: "PRO", billingCycle: "MONTHLY", idempotencyKey: `billing-expired-${Date.now()}` });
    const expired = await admin.from("billing_orders").update({ expires_at: new Date(Date.now() - 60_000).toISOString() }).eq("id", order.orderId);
    if (expired.error) throw expired.error;
    await expect(verifyAndActivatePayment({ provider: "test", providerEventId: `billing-expired-event-${Date.now()}`, orderId: order.orderId, eventType: "PAID", amount: 99000, currency: "VND", payload: {} })).rejects.toMatchObject({ code: "ORDER_EXPIRED" });
    const persisted = await admin.from("billing_orders").select("status").eq("id", order.orderId).single();
    expect(persisted.data?.status).toBe("EXPIRED");
  });

  it("records a failed provider event without activating the target plan", async () => {
    const email = `billing_failed_${Date.now()}@example.test`;
    const created = await admin.auth.admin.createUser({ email, password: "Passw0rd!", email_confirm: true });
    if (created.error) throw created.error;
    const userId = created.data.user!.id;
    userIds.push(userId);
    const organization = await admin.from("organizations").insert({ name: "Billing failed payment test" }).select("id").single();
    if (organization.error) throw organization.error;
    organizationIds.push(organization.data.id);
    const membership = await admin.from("organization_members").insert({ organization_id: organization.data.id, user_id: userId, role: "owner" });
    if (membership.error) throw membership.error;
    const order = await createBillingOrder(admin, userId, { planKey: "PRO", billingCycle: "MONTHLY", idempotencyKey: `billing-failed-${Date.now()}` });
    const failed = await verifyAndActivatePayment({ provider: "test", providerEventId: `billing-failed-event-${Date.now()}`, orderId: order.orderId, eventType: "FAILED", amount: 99000, currency: "VND", payload: { reason: "declined" } });
    expect(failed).toMatchObject({ ok: false, failed: true, order_status: "FAILED" });
    expect(await getBillingMe(admin, userId)).toBeNull();
    const persisted = await admin.from("billing_orders").select("status, failure_reason").eq("id", order.orderId).single();
    expect(persisted.data).toMatchObject({ status: "FAILED", failure_reason: "FAILED" });
  });

  it("rejects an unknown order without recording a payment event", async () => {
    const orderId = crypto.randomUUID();
    await expect(verifyAndActivatePayment({ provider: "test", providerEventId: `billing-unknown-event-${Date.now()}`, orderId, eventType: "PAID", amount: 99000, currency: "VND", payload: {} })).rejects.toMatchObject({ code: "ORDER_NOT_FOUND" });
    const events = await admin.from("payment_events").select("id", { count: "exact", head: true }).eq("billing_order_id", orderId);
    expect(events.error).toBeNull();
    expect(events.count).toBe(0);
  });
});

afterAll(async () => {
  if (organizationIds.length) await admin.from("organizations").delete().in("id", organizationIds);
  for (const userId of userIds) await admin.auth.admin.deleteUser(userId);
});
