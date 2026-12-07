import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  getAdminAccountForActor: vi.fn(),
  updateAdminAccount: vi.fn(),
  withAdminAccountMutationLease: vi.fn(),
  createServerSupabase: vi.fn(),
  createServiceSupabase: vi.fn(),
  getAdminManagementApiAccess: vi.fn(),
}));

vi.mock("../lib/admin/admin-account-service.js", () => ({
  AdminAccountServiceError: class AdminAccountServiceError extends Error {
    code: string;
    constructor(code: string) { super(code); this.code = code; }
  },
  getAdminAccountForActor: mocks.getAdminAccountForActor,
  updateAdminAccount: mocks.updateAdminAccount,
  withAdminAccountMutationLease: mocks.withAdminAccountMutationLease,
}));
vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: mocks.createServiceSupabase }));
vi.mock("../lib/admin/admin-access.js", () => ({ getAdminManagementApiAccess: mocks.getAdminManagementApiAccess }));

import type { AdminAccount } from "../lib/admin/admin-account-service.js";
import { bulkRenewPatch } from "../lib/admin/bulk-renew-plan.js";
import { parseAdminBulkRenewInput, renewAdminAccounts } from "../lib/admin/admin-account-bulk-renew.js";
import { POST } from "../app/api/admin/accounts/bulk-renew/route.js";

const NOW = new Date("2026-09-13T09:49:00.000Z");
const ID_A = "11111111-1111-4111-8111-111111111111";
const ID_B = "22222222-2222-4222-8222-222222222222";
const ID_C = "33333333-3333-4333-8333-333333333333";

function account(overrides: Partial<AdminAccount>): AdminAccount {
  return {
    id: ID_A,
    email: "a@example.test",
    fullName: "Cô A",
    school: null,
    role: "Giáo viên",
    plan: "pro",
    subscriptionStatus: "active",
    startsAt: "2026-08-30T14:26:30.000Z",
    expiresAt: "2026-09-30T14:26:30.000Z",
    accountStatus: "active",
    createdAt: "2026-08-01T00:00:00.000Z",
    lastSignInAt: null,
    deletionRequestedAt: null,
    purgeAfter: null,
    ...overrides,
  };
}

describe("bulk renew rules", () => {
  it("extends a running plan from its own expiry and keeps the activation day", () => {
    expect(bulkRenewPatch(account({}), { userIds: [], mode: "extend", months: 3 }, NOW)).toEqual({
      subscriptionStatus: "active",
      expiresAt: "2026-12-30T16:59:59.000Z",
    });
  });

  it("re-activates a lapsed plan from today so its monthly quota restarts", () => {
    const lapsed = account({ expiresAt: "2026-08-01T00:00:00.000Z", subscriptionStatus: "expired" });
    expect(bulkRenewPatch(lapsed, { userIds: [], mode: "extend", months: 1 }, NOW)).toEqual({
      subscriptionStatus: "active",
      startsAt: "2026-09-12T17:00:00.000Z",
      expiresAt: "2026-10-13T16:59:59.000Z",
    });
  });

  it("sets one shared expiry day and refuses a day not after activation", () => {
    expect(bulkRenewPatch(account({}), { userIds: [], mode: "set", expiresOn: "2027-06-30" }, NOW)).toEqual({
      subscriptionStatus: "active",
      expiresAt: "2027-06-30T16:59:59.000Z",
    });
    expect(bulkRenewPatch(account({}), { userIds: [], mode: "set", expiresOn: "2026-08-30" }, NOW)).toBe("expiry_before_start");
  });

  it("skips accounts without a plan or waiting for deletion", () => {
    expect(bulkRenewPatch(account({ plan: "free" }), { userIds: [], mode: "extend", months: 1 }, NOW)).toBe("free_plan");
    expect(bulkRenewPatch(account({ purgeAfter: "2026-09-20T00:00:00.000Z" }), { userIds: [], mode: "extend", months: 1 }, NOW)).toBe("pending_deletion");
  });

  it("accepts only a bounded id list with exactly one rule", () => {
    expect(parseAdminBulkRenewInput({ userIds: [ID_A, ID_A.toUpperCase(), ID_B], mode: "extend", months: 6 })).toEqual({ userIds: [ID_A, ID_B], mode: "extend", months: 6 });
    expect(parseAdminBulkRenewInput({ userIds: [ID_A], mode: "set", expiresOn: "2027-01-31" })).toEqual({ userIds: [ID_A], mode: "set", expiresOn: "2027-01-31" });
    for (const bad of [
      { userIds: [], mode: "extend", months: 1 },
      { userIds: ["not-a-uuid"], mode: "extend", months: 1 },
      { userIds: [ID_A], mode: "extend", months: 2 },
      { userIds: [ID_A], mode: "extend", months: 1, expiresOn: "2027-01-31" },
      { userIds: [ID_A], mode: "set", expiresOn: "31/01/2027" },
      { userIds: [ID_A], mode: "extend", months: 1, plan: "max" },
      { userIds: Array.from({ length: 201 }, () => ID_A), mode: "extend", months: 1 },
    ]) {
      expect(() => parseAdminBulkRenewInput(bad)).toThrowError(expect.objectContaining({ code: "invalid_input" }));
    }
  });
});

describe("renewAdminAccounts", () => {
  beforeEach(() => {
    mocks.getAdminAccountForActor.mockReset();
    mocks.updateAdminAccount.mockReset();
  });

  it("renews each account through the single-account write and reports skips and failures without stopping", async () => {
    mocks.getAdminAccountForActor.mockImplementation(async (_db: unknown, id: string) => {
      if (id === ID_A) return account({ id: ID_A });
      if (id === ID_B) return account({ id: ID_B, email: "free@example.test", plan: "free" });
      return account({ id: ID_C, email: "c@example.test" });
    });
    mocks.updateAdminAccount.mockImplementation(async (_db: unknown, _actor: string, id: string, patch: { expiresAt: string }) => {
      if (id === ID_C) throw new Error("database_down");
      return account({ id, expiresAt: patch.expiresAt });
    });
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const results = await renewAdminAccounts({} as never, "admin-1", { userIds: [ID_A, ID_B, ID_C], mode: "extend", months: 1 }, NOW);

    expect(mocks.updateAdminAccount).toHaveBeenCalledWith({}, "admin-1", ID_A, { subscriptionStatus: "active", expiresAt: "2026-10-30T16:59:59.000Z" });
    expect(results).toEqual([
      { userId: ID_A, status: "renewed", account: expect.objectContaining({ expiresAt: "2026-10-30T16:59:59.000Z" }), previousExpiresAt: "2026-09-30T14:26:30.000Z" },
      { userId: ID_B, status: "skipped", reason: "free_plan", email: "free@example.test" },
      { userId: ID_C, status: "failed", email: "c@example.test" },
    ]);
  });
});

describe("POST /api/admin/accounts/bulk-renew", () => {
  beforeEach(() => {
    mocks.createServerSupabase.mockResolvedValue({});
    mocks.createServiceSupabase.mockReset();
    mocks.createServiceSupabase.mockReturnValue({ service: true });
    mocks.getAdminManagementApiAccess.mockReset();
    mocks.withAdminAccountMutationLease.mockReset();
    mocks.withAdminAccountMutationLease.mockImplementation(async (_db: unknown, _actor: string, work: () => Promise<unknown>) => work());
    mocks.getAdminAccountForActor.mockReset();
    mocks.updateAdminAccount.mockReset();
  });

  it("denies a reviewer before touching the service client", async () => {
    mocks.getAdminManagementApiAccess.mockResolvedValue({ error: "forbidden" });
    const response = await POST(new Request("http://localhost/api/admin/accounts/bulk-renew", { method: "POST", body: JSON.stringify({ userIds: [ID_A], mode: "extend", months: 1 }) }));
    expect(response.status).toBe(403);
    expect(mocks.createServiceSupabase).not.toHaveBeenCalled();
  });

  it("rejects an invalid rule and runs a valid batch under one Admin lease", async () => {
    mocks.getAdminManagementApiAccess.mockResolvedValue({ access: { userId: "admin-1", role: "content_admin", canManagePlatform: true } });
    expect((await POST(new Request("http://localhost/api/admin/accounts/bulk-renew", { method: "POST", body: JSON.stringify({ userIds: [ID_A], mode: "extend", months: 2 }) }))).status).toBe(400);

    mocks.getAdminAccountForActor.mockResolvedValue(account({}));
    mocks.updateAdminAccount.mockResolvedValue(account({ expiresAt: "2026-12-30T16:59:59.000Z" }));
    const response = await POST(new Request("http://localhost/api/admin/accounts/bulk-renew", { method: "POST", body: JSON.stringify({ userIds: [ID_A], mode: "extend", months: 3 }) }));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ results: [{ userId: ID_A, status: "renewed" }] });
    expect(mocks.withAdminAccountMutationLease).toHaveBeenCalledTimes(1);
    expect(mocks.withAdminAccountMutationLease).toHaveBeenCalledWith({ service: true }, "admin-1", expect.any(Function));
  });
});
