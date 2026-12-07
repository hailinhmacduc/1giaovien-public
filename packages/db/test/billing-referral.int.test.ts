import { config } from "dotenv";
config({ path: new URL("../../../.env", import.meta.url).pathname });

import { afterAll, describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { seedActiveSubscription } from "./helpers.js";
import { getOrCreateReferralCode, quoteBilling, createBillingOrder, verifyAndActivatePayment } from "../../../apps/web/lib/billing/service.js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const enabled = Boolean(process.env.DATABASE_URL && url && serviceKey);
const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
const userIds: string[] = [];
const organizationIds: string[] = [];

describe.skipIf(!enabled)("billing referral reward", () => {
  it("stores the referral on the order and grants exactly one Pro month after PAID", async () => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const referrer = await admin.auth.admin.createUser({ email: `referrer-${suffix}@example.test`, password: "Passw0rd!", email_confirm: true });
    const referred = await admin.auth.admin.createUser({ email: `referred-${suffix}@example.test`, password: "Passw0rd!", email_confirm: true });
    if (referrer.error) throw referrer.error;
    if (referred.error) throw referred.error;
    const referrerId = referrer.data.user!.id;
    const referredId = referred.data.user!.id;
    userIds.push(referrerId, referredId);

    const referrerOrg = await admin.from("organizations").insert({ name: `Referral owner ${suffix}` }).select("id").single();
    const referredOrg = await admin.from("organizations").insert({ name: `Referral buyer ${suffix}` }).select("id").single();
    if (referrerOrg.error) throw referrerOrg.error;
    if (referredOrg.error) throw referredOrg.error;
    organizationIds.push(referrerOrg.data.id, referredOrg.data.id);
    for (const [organizationId, userId] of [[referrerOrg.data.id, referrerId], [referredOrg.data.id, referredId]] as const) {
      const membership = await admin.from("organization_members").insert({ organization_id: organizationId, user_id: userId, role: "owner" });
      if (membership.error) throw membership.error;
    }
    // The referral reward extends an existing plan, so the referrer must
    // already be licensed; signing up alone no longer grants one.
    await seedActiveSubscription(referrerOrg.data.id, referrerId);

    const concurrentCodes = await Promise.all(Array.from(
      { length: 8 },
      () => getOrCreateReferralCode(admin, referrerId),
    ));
    const code = concurrentCodes[0];
    expect(code).toMatch(/^1GV-[A-Z0-9]{10}$/u);
    expect(new Set(concurrentCodes)).toEqual(new Set([code]));
    expect(await getOrCreateReferralCode(admin, referrerId)).toBe(code);

    const quote = await quoteBilling(admin, { planKey: "PRO", billingCycle: "MONTHLY", promoCode: code }, referredId);
    expect(quote).toMatchObject({ final_amount: 99000, discount_amount: 0, promo: null, referral: { code, valid: true } });

    const order = await createBillingOrder(admin, referredId, { planKey: "PRO", billingCycle: "MONTHLY", promoCode: code, idempotencyKey: `referral-${suffix}` });
    expect(order.quote.referral).toEqual({ code, valid: true });
    const referrerBeforePaid = await admin.from("subscriptions").select("plan_id, current_period_end").eq("team_id", referrerOrg.data.id).single();
    if (referrerBeforePaid.error) throw referrerBeforePaid.error;
    const oldReferrerPlan = await admin.from("billing_plans").select("key").eq("id", referrerBeforePaid.data.plan_id).single();
    if (oldReferrerPlan.error) throw oldReferrerPlan.error;
    expect(oldReferrerPlan.data.key).toBe("LITE");
    const beforePaid = await admin.from("billing_referral_rewards").select("id").eq("billing_order_id", order.orderId);
    expect(beforePaid.error).toBeNull();
    expect(beforePaid.data).toEqual([]);

    const activated = await verifyAndActivatePayment({ provider: "test", providerEventId: `referral-event-${suffix}`, orderId: order.orderId, eventType: "PAID", amount: 99000, currency: "VND", payload: {} });
    expect(activated).toMatchObject({ ok: true, activated: true, plan_key: "PRO" });

    const reward = await admin.from("billing_referral_rewards").select("billing_order_id, referrer_user_id, referred_user_id, reward_months").eq("billing_order_id", order.orderId).single();
    if (reward.error) throw reward.error;
    expect(reward.data).toEqual({ billing_order_id: order.orderId, referrer_user_id: referrerId, referred_user_id: referredId, reward_months: 1 });
    const referrerSubscription = await admin.from("subscriptions").select("id, plan_id, scheduled_plan_id, current_period_start, current_period_end").eq("team_id", referrerOrg.data.id).single();
    if (referrerSubscription.error) throw referrerSubscription.error;
    const referrerPlan = await admin.from("billing_plans").select("key").eq("id", referrerSubscription.data.plan_id).single();
    if (referrerPlan.error) throw referrerPlan.error;
    expect(referrerPlan.data.key).toBe("PRO");
    expect(referrerSubscription.data.scheduled_plan_id).toBe(referrerBeforePaid.data.plan_id);
    expect(new Date(referrerSubscription.data.current_period_end).getTime()).toBeGreaterThan(new Date(referrerBeforePaid.data.current_period_end).getTime());
    expect(new Date(referrerSubscription.data.current_period_end).getTime()).toBeGreaterThan(Date.now());

    const endBeforeRetry = referrerSubscription.data.current_period_end;
    const retry = await admin.rpc("billing_grant_referral_reward", { p_billing_order_id: order.orderId });
    expect(retry.error).toBeNull();
    expect(retry.data).toMatchObject({ ok: true, duplicate: true });
    const afterRetry = await admin.from("subscriptions").select("current_period_end").eq("team_id", referrerOrg.data.id).single();
    if (afterRetry.error) throw afterRetry.error;
    expect(afterRetry.data.current_period_end).toBe(endBeforeRetry);
  });
});

afterAll(async () => {
  if (organizationIds.length) await admin.from("organizations").delete().in("id", organizationIds);
  for (const userId of userIds) await admin.auth.admin.deleteUser(userId);
});
