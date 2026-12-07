import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { ensureUserWorkspaceWith } from "../lib/auth/ensure-workspace.js";
import { getAccountEntitlement } from "../lib/licensing/account-entitlement.js";

// Real service logic and SDK, with the network replaced at the REST boundary.
// These characterize unchanged gates; no real environment or database is read.
function database(reply: (request: Request) => unknown | Promise<unknown>) {
  return createClient("https://test.supabase.test", "test-service", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => new Response(JSON.stringify(await reply(new Request(input, init))), { status: 200 }) },
  });
}

describe("workspace onboarding retained by shell overlap", () => {
  it.each([
    [null, true],
    [{ onboarding_required: true }, true],
    [{ onboarding_required: false }, false],
  ])("uses authoritative profile setup state for an existing membership", async (profile, needsProfileSetup) => {
    const db = database((request) => {
      expect(request.method).toBe("GET");
      const url = new URL(request.url);
      expect(url.searchParams.get("user_id")).toBe("eq.teacher-a");
      return url.pathname.endsWith("organization_members") ? { organization_id: "org-a" } : profile;
    });
    expect(await ensureUserWorkspaceWith(db, "teacher-a")).toEqual({ organizationId: "org-a", needsProfileSetup });
  });

  it("creates first-time membership and keeps new profile onboarding required", async () => {
    const writes: Array<{ table: string; body: unknown }> = [];
    const db = database(async (request) => {
      const table = new URL(request.url).pathname.split("/").at(-1)!;
      if (request.method === "GET") return null;
      writes.push({ table, body: await request.json() });
      return table === "organizations" ? { id: "new-org" } : null;
    });
    expect(await ensureUserWorkspaceWith(db, "teacher-a")).toEqual({ organizationId: "new-org", needsProfileSetup: true });
    expect(writes).toEqual([
      { table: "organizations", body: { name: "Không gian cá nhân" } },
      { table: "organization_members", body: { organization_id: "new-org", user_id: "teacher-a", role: "owner" } },
      { table: "teacher_profiles", body: { user_id: "teacher-a", onboarding_required: true } },
    ]);
  });
});

describe("mandatory billing entitlement remains current", () => {
  it.each([
    ["TEAM", "ACTIVE", true, "max"],
    ["PRO", "ACTIVE", false, "free"],
    ["TEAM", "EXPIRED", false, "max"],
  ])("organization member inherits only active TEAM: %s %s", async (plan, status, access, expectedPlan) => {
    const db = database((request) => {
      const url = new URL(request.url);
      const table = url.pathname.split("/").at(-1);
      if (table === "organization_members") return [{ organization_id: "org-a" }];
      if (table === "platform_user_roles") return null;
      if (table === "account_promotion_grants") return [];
      if (table === "account_subscriptions") return { plan: "pro", status: "active", starts_at: "2020-01-01", expires_at: null };
      if (table === "billing_plans") return { key: plan };
      if (table === "subscriptions") {
        if (url.searchParams.has("owner_user_id")) return null;
        return { id: "subscription-a", owner_user_id: "other-owner", team_id: "org-a", plan_id: "plan-a", status, current_period_start: "2020-01-01", current_period_end: status === "EXPIRED" ? "2020-02-01" : "2099-01-01" };
      }
      throw new Error(`Unexpected table ${table}`);
    });
    expect(await getAccountEntitlement("teacher-a", db)).toMatchObject({ userId: "teacher-a", hasAccess: access, plan: expectedPlan });
  });

  it("does not restore legacy access when canonical subscriptions are missing", async () => {
    const db = database((request) => {
      const table = new URL(request.url).pathname.split("/").at(-1);
      if (table === "organization_members") return [];
      if (table === "account_subscriptions") return { plan: "pro", status: "active", starts_at: "2020-01-01", expires_at: null };
      return null;
    });
    expect(await getAccountEntitlement("teacher-a", db)).toMatchObject({ hasAccess: false, status: "missing", plan: "free" });
  });
});
