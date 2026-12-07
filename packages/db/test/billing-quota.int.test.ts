import { config } from "dotenv";
config({ path: new URL("../../../.env", import.meta.url).pathname });

import { afterAll, describe, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
vi.mock("server-only", () => ({}));
import { createBillingOrder, getTeamUsage, verifyAndActivatePayment } from "../../../apps/web/lib/billing/service.js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const enabled = Boolean(url && anonKey && serviceKey && process.env.DATABASE_URL);
const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
const userIds: string[] = [];
const organizationIds: string[] = [];

describe.skipIf(!enabled)("Team shared quota", () => {
  it("consumes one shared pool atomically under concurrent requests", async () => {
    const users: string[] = [];
    for (const suffix of ["owner", "member-a", "member-b"]) {
      const created = await admin.auth.admin.createUser({ email: `billing_team_${suffix}_${Date.now()}_${Math.random().toString(36).slice(2)}@example.test`, password: "Passw0rd!", email_confirm: true });
      if (created.error) throw created.error;
      users.push(created.data.user!.id);
      userIds.push(created.data.user!.id);
    }
    const organization = await admin.from("organizations").insert({ name: "Billing Team quota" }).select("id").single();
    if (organization.error) throw organization.error;
    organizationIds.push(organization.data.id);
    for (const [index, userId] of users.entries()) {
      const membership = await admin.from("organization_members").insert({ organization_id: organization.data.id, user_id: userId, role: index === 0 ? "owner" : "teacher" });
      if (membership.error) throw membership.error;
    }
    const order = await createBillingOrder(admin, users[0]!, { planKey: "TEAM", billingCycle: "MONTHLY", idempotencyKey: `billing-team-${Date.now()}` });
    await verifyAndActivatePayment({ provider: "test", providerEventId: `billing-team-event-${Date.now()}`, orderId: order.orderId, eventType: "PAID", amount: 199000, currency: "VND", payload: {} });
    const subscription = await admin.from("subscriptions").select("id").eq("team_id", organization.data.id).single();
    if (subscription.error) throw subscription.error;
    const extraEmail = `billing_team_extra_${Date.now()}@example.test`;
    const extra = await admin.auth.admin.createUser({ email: extraEmail, password: "Passw0rd!", email_confirm: true });
    if (extra.error) throw extra.error;
    userIds.push(extra.data.user!.id);
    const rejectedSeat = await admin.from("organization_members").insert({ organization_id: organization.data.id, user_id: extra.data.user!.id, role: "teacher" });
    expect(rejectedSeat.error?.message).toContain("TEAM_SEAT_LIMIT");

    const attempts = await Promise.all(Array.from({ length: 105 }, (_, index) => admin.rpc("billing_consume_quota", { p_subscription_id: subscription.data.id, p_user_id: users[index % users.length]!, p_meter_key: "lesson_plan_ai", p_units: 1, p_idempotency_key: `billing-team-consume-${Date.now()}-${index}` })));
    const successful = attempts.filter((attempt) => !attempt.error);
    const exhausted = attempts.filter((attempt) => attempt.error?.message?.includes("QUOTA_EXHAUSTED"));
    expect(successful).toHaveLength(100);
    expect(exhausted).toHaveLength(5);
    const period = await admin.from("subscription_periods").select("id").eq("subscription_id", subscription.data.id).order("period_start", { ascending: false }).limit(1).single();
    if (period.error) throw period.error;
    const bucket = await admin.from("quota_buckets").select("used_units, limit_units, scope").eq("subscription_period_id", period.data.id).eq("meter_key", "lesson_plan_ai").is("user_id", null).single();
    if (bucket.error) throw bucket.error;
    expect(bucket.data).toEqual({ used_units: 100, limit_units: 100, scope: "TEAM" });
    const usage = await getTeamUsage(admin, users[1]!);
    expect(usage.members).toHaveLength(3);
    expect((usage.members as Array<{ usage: Record<string, number> }>).reduce((total, member) => total + (member.usage.lesson_plan_ai ?? 0), 0)).toBe(100);
  });
});

afterAll(async () => {
  if (organizationIds.length) await admin.from("organizations").delete().in("id", organizationIds);
  for (const userId of userIds) await admin.auth.admin.deleteUser(userId);
});
