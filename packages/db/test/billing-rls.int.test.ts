import { config } from "dotenv";
config({ path: new URL("../../../.env", import.meta.url).pathname });

import { afterAll, describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { seedActiveSubscription } from "./helpers.js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const enabled = Boolean(url && anonKey && serviceKey && process.env.DATABASE_URL);
const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
const anon = createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
const userIds: string[] = [];
const organizationIds: string[] = [];

describe.skipIf(!enabled)("billing RLS and mutation boundaries", () => {
  it("allows catalog reads but rejects client billing mutations", async () => {
    const catalog = await anon.from("billing_plans").select("key").order("sort_order");
    expect(catalog.error).toBeNull();
    expect(catalog.data?.map((row) => row.key)).toEqual(["LITE", "STANDARD", "PRO", "TEAM"]);

    const mutation = await anon.from("billing_plans").update({ seat_limit: 99 }).eq("key", "PRO");
    expect(mutation.error).toBeNull();
    expect(mutation.count ?? 0).toBe(0);
    const orderMutation = await anon.from("billing_orders").insert({ user_id: "00000000-0000-0000-0000-000000000000", team_id: "00000000-0000-0000-0000-000000000000", target_plan_id: "00000000-0000-0000-0000-000000000000", target_price_id: "00000000-0000-0000-0000-000000000000", billing_cycle: "MONTHLY", currency: "VND", base_amount: 1, final_amount: 1, idempotency_key: "unauthorized" });
    expect(orderMutation.error).toBeTruthy();
  });

  it("leaves a brand-new workspace unlicensed until a code or a payment", async () => {
    const email = `billing_new_account_${Date.now()}@example.test`;
    const created = await admin.auth.admin.createUser({ email, password: "Passw0rd!", email_confirm: true });
    if (created.error) throw created.error;
    const userId = created.data.user!.id;
    userIds.push(userId);
    const organization = await admin.from("organizations").insert({ name: "Billing new account" }).select("id").single();
    if (organization.error) throw organization.error;
    organizationIds.push(organization.data.id);
    const membership = await admin.from("organization_members").insert({ organization_id: organization.data.id, user_id: userId, role: "owner" });
    if (membership.error) throw membership.error;

    const subscriptions = await admin.from("subscriptions").select("id").eq("team_id", organization.data.id);
    expect(subscriptions.error).toBeNull();
    expect(subscriptions.data).toEqual([]);
    const legacy = await admin.from("account_subscriptions").select("plan, status").eq("user_id", userId);
    expect(legacy.error).toBeNull();
    expect(legacy.data).toEqual([]);
    const client = createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const signIn = await client.auth.signInWithPassword({ email, password: "Passw0rd!" });
    if (signIn.error) throw signIn.error;
    const allowed = await client.rpc("has_active_billing_subscription");
    expect(allowed.error).toBeNull();
    expect(allowed.data).toBe(false);

    // Minting a workspace is a service-role operation. A teacher who could do
    // it from the browser would be able to reach a plan without paying.
    const selfOrg = await client.from("organizations").insert({ name: "Self serve" }).select("id");
    expect(selfOrg.error).toBeTruthy();
    const selfSeat = await client.from("organization_members").insert({ organization_id: organization.data.id, user_id: userId, role: "owner" }).select("user_id");
    expect(selfSeat.error).toBeTruthy();
  });

  it("does not expose subscription or quota mutation to a signed-in teacher", async () => {
    const email = `billing_rls_${Date.now()}@example.test`;
    const created = await admin.auth.admin.createUser({ email, password: "Passw0rd!", email_confirm: true });
    if (created.error) throw created.error;
    const userId = created.data.user!.id;
    userIds.push(userId);
    const organization = await admin.from("organizations").insert({ name: "Billing RLS" }).select("id").single();
    if (organization.error) throw organization.error;
    organizationIds.push(organization.data.id);
    const membership = await admin.from("organization_members").insert({ organization_id: organization.data.id, user_id: userId, role: "owner" });
    if (membership.error) throw membership.error;
    await seedActiveSubscription(organization.data.id, userId);
    const client = createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const signIn = await client.auth.signInWithPassword({ email, password: "Passw0rd!" });
    if (signIn.error) throw signIn.error;
    const subscription = await client.from("subscriptions").select("id").eq("team_id", organization.data.id).single();
    expect(subscription.error).toBeNull();
    const update = await client.from("subscriptions").update({ status: "ACTIVE" }).eq("id", subscription.data!.id);
    expect(update.error).toBeNull();
    expect(update.count ?? 0).toBe(0);
    const quota = await client.from("quota_buckets").update({ used_units: 999 }).eq("subscription_period_id", "00000000-0000-0000-0000-000000000000");
    expect(quota.error).toBeNull();
    expect(quota.count ?? 0).toBe(0);

    const memberEmail = `billing_rls_member_${Date.now()}@example.test`;
    const memberCreated = await admin.auth.admin.createUser({ email: memberEmail, password: "Passw0rd!", email_confirm: true });
    if (memberCreated.error) throw memberCreated.error;
    const memberId = memberCreated.data.user!.id;
    userIds.push(memberId);
    const memberInsert = await admin.from("organization_members").insert({ organization_id: organization.data.id, user_id: memberId, role: "teacher" });
    if (memberInsert.error) throw memberInsert.error;
    const memberClient = createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const memberSignIn = await memberClient.auth.signInWithPassword({ email: memberEmail, password: "Passw0rd!" });
    if (memberSignIn.error) throw memberSignIn.error;
    const memberSubscription = await memberClient.from("subscriptions").select("id").eq("team_id", organization.data.id);
    expect(memberSubscription.error).toBeNull();
    expect(memberSubscription.data).toEqual([]);
    const allowed = await memberClient.rpc("has_active_billing_subscription");
    expect(allowed.data).toBe(false);
  });
});

afterAll(async () => {
  if (organizationIds.length) await admin.from("organizations").delete().in("id", organizationIds);
  for (const userId of userIds) await admin.auth.admin.deleteUser(userId);
});
