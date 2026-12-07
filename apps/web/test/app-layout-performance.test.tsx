import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ getUser: vi.fn(), profile: vi.fn(), workspace: vi.fn(), entitlement: vi.fn(), billing: vi.fn(), referral: vi.fn() }));
vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: async () => ({ auth: { getUser: mocks.getUser }, from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mocks.profile }) }) }) }) }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: () => ({}) }));
vi.mock("../lib/auth/ensure-workspace.js", () => ({ ensureUserWorkspace: mocks.workspace }));
vi.mock("../lib/licensing/account-entitlement.js", () => ({ getAccountEntitlement: mocks.entitlement }));
vi.mock("../lib/billing/service.js", () => ({ getBillingMe: mocks.billing, getReferralCodeForAppShell: mocks.referral }));
vi.mock("next/navigation", () => ({ redirect: (href: string) => { throw new Error(`redirect:${href}`); } }));
vi.mock("../components/app-shell.js", () => ({ AppShell: () => null }));
vi.mock("../components/query-provider.js", () => ({ AppQueryProvider: () => null }));
import AppLayout from "../app/(app)/layout.js";

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.resetAllMocks();
  mocks.getUser.mockResolvedValue({ data: { user: { id: "teacher-a", email: "a@test.local" } }, error: null });
  mocks.profile.mockResolvedValue({ data: { full_name: "Giáo viên A" }, error: null });
  mocks.workspace.mockResolvedValue({ organizationId: "org-a", needsProfileSetup: false });
  mocks.entitlement.mockResolvedValue({ plan: "pro", hasAccess: true, expiresAt: "2027-01-01" });
  mocks.billing.mockRejectedValue(new Error("optional quota unavailable"));
  mocks.referral.mockResolvedValue(null);
});
afterEach(() => vi.unstubAllGlobals());

describe("authenticated layout critical path", () => {
  it("renders authorized shell props without reading optional quota/referral data", async () => {
    const tree = await AppLayout({ children: "lesson content" });
    expect(tree.props.children.props).toMatchObject({ userName: "Giáo viên A", needsSubscription: false, subscriptionPlan: "pro", subscriptionHasAccess: true });
    expect(mocks.billing).not.toHaveBeenCalled();
    expect(mocks.referral).not.toHaveBeenCalled();
  });

  it("starts the independent profile read while workspace bootstrap is pending, but waits for bootstrap before entitlement", async () => {
    let finish!: (value: { organizationId: string; needsProfileSetup: boolean }) => void;
    mocks.workspace.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    mocks.profile.mockResolvedValue({ data: null });
    const rendering = AppLayout({ children: "lesson content" });
    await vi.waitFor(() => expect(mocks.profile).toHaveBeenCalledOnce());
    expect(mocks.entitlement).not.toHaveBeenCalled();
    finish({ organizationId: "new-org", needsProfileSetup: true });
    const tree = await rendering;
    expect(tree.props.children.props).toMatchObject({ userName: "", needsProfileSetup: true });
  });

  it.each(["missing", "expired"])("keeps %s entitlement blocked even when a supplemental display snapshot exists", async (status) => {
    mocks.entitlement.mockResolvedValue({ plan: "free", status, hasAccess: false, expiresAt: null });
    mocks.billing.mockResolvedValue({ plan: "PRO", currentPeriodEnd: "2027-01-01" });
    const tree = await AppLayout({ children: "private content" });
    expect(tree.props.children.props).toMatchObject({ needsSubscription: true, subscriptionHasAccess: false });
  });

  it.each([null, { id: "teacher-a" }])("rejects current auth failure before workspace or access reads", async (user) => {
    mocks.getUser.mockResolvedValue({ data: { user }, error: { message: "invalid session" } });
    await expect(AppLayout({ children: "private content" })).rejects.toThrow("redirect:/login");
    expect(mocks.workspace).not.toHaveBeenCalled();
  });

  it("never reuses an authorization result across separate layout requests", async () => {
    await AppLayout({ children: "first" });
    mocks.entitlement.mockResolvedValue({ plan: "free", hasAccess: false, expiresAt: null });
    mocks.getUser.mockResolvedValue({ data: { user: { id: "teacher-b" } }, error: null });
    const second = await AppLayout({ children: "second" });
    expect(second.props.userId).toBe("teacher-b");
    expect(second.props.children.props.subscriptionHasAccess).toBe(false);
    expect(mocks.entitlement.mock.calls.map(([id]) => id)).toEqual(["teacher-a", "teacher-b"]);
  });
});
