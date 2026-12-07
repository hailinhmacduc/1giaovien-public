import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  getAdminAccountForActor: vi.fn(),
  withAdminAccountDeletionLease: vi.fn(),
  requestAccountDeletion: vi.fn(),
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
  withAdminAccountDeletionLease: mocks.withAdminAccountDeletionLease,
}));
vi.mock("../lib/admin/admin-account-deletion.js", () => ({ requestAccountDeletion: mocks.requestAccountDeletion }));
vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: mocks.createServiceSupabase }));
vi.mock("../lib/admin/admin-access.js", () => ({ getAdminManagementApiAccess: mocks.getAdminManagementApiAccess }));

import { AdminAccountServiceError, type AdminAccount } from "../lib/admin/admin-account-service.js";
import { isBulkDeleteConfirmation } from "../lib/admin/bulk-delete-plan.js";
import { parseAdminBulkDeleteInput, requestAccountDeletions } from "../lib/admin/admin-account-bulk-delete.js";
import { POST } from "../app/api/admin/accounts/bulk-delete/route.js";

const ADMIN = "99999999-9999-4999-8999-999999999999";
const ID_A = "11111111-1111-4111-8111-111111111111";
const ID_B = "22222222-2222-4222-8222-222222222222";
const ID_C = "33333333-3333-4333-8333-333333333333";
const ID_D = "44444444-4444-4444-8444-444444444444";

function account(overrides: Partial<AdminAccount>): AdminAccount {
  return {
    id: ID_A, email: "a@example.test", fullName: "Cô A", school: null, role: "Giáo viên", plan: "pro",
    subscriptionStatus: "active", expiresAt: "2026-10-01T00:00:00.000Z", accountStatus: "active",
    createdAt: "2026-08-01T00:00:00.000Z", lastSignInAt: null, deletionRequestedAt: null, purgeAfter: null,
    ...overrides,
  };
}

describe("bulk delete input", () => {
  it("accepts XOA typed with or without diacritics, in any case", () => {
    for (const value of ["XOA", "xoa", " Xóa ", "XÓA"]) expect(isBulkDeleteConfirmation(value)).toBe(true);
    for (const value of ["", "XO", "delete", "XOA XOA"]) expect(isBulkDeleteConfirmation(value)).toBe(false);
  });

  it("requires the typed confirmation and the exact count the admin was shown", () => {
    expect(parseAdminBulkDeleteInput({ userIds: [ID_A, ID_B], confirmation: "xóa", confirmCount: 2 })).toEqual({ userIds: [ID_A, ID_B] });
    expect(() => parseAdminBulkDeleteInput({ userIds: [ID_A, ID_B], confirmation: "XOA", confirmCount: 1 })).toThrowError(expect.objectContaining({ code: "confirmation_mismatch" }));
    expect(() => parseAdminBulkDeleteInput({ userIds: [ID_A], confirmation: "ok", confirmCount: 1 })).toThrowError(expect.objectContaining({ code: "confirmation_mismatch" }));
    expect(() => parseAdminBulkDeleteInput({ userIds: ["nope"], confirmation: "XOA", confirmCount: 1 })).toThrowError(expect.objectContaining({ code: "invalid_input" }));
    expect(() => parseAdminBulkDeleteInput({ userIds: [ID_A], confirmation: "XOA", confirmCount: 1, purgeNow: true })).toThrowError(expect.objectContaining({ code: "invalid_input" }));
    expect(() => parseAdminBulkDeleteInput({ userIds: Array.from({ length: 201 }, (_, i) => `${String(i).padStart(8, "0")}-1111-4111-8111-111111111111`), confirmation: "XOA", confirmCount: 201 })).toThrowError(expect.objectContaining({ code: "invalid_input" }));
  });
});

describe("requestAccountDeletions", () => {
  beforeEach(() => {
    mocks.getAdminAccountForActor.mockReset();
    mocks.requestAccountDeletion.mockReset();
    mocks.withAdminAccountDeletionLease.mockReset();
    mocks.withAdminAccountDeletionLease.mockImplementation(async (_db: unknown, _actor: string, _target: string, work: () => Promise<unknown>) => work());
  });

  it("queues each account under its own deletion lease and skips what must not be deleted", async () => {
    mocks.getAdminAccountForActor.mockImplementation(async (_db: unknown, id: string) => ({
      [ID_A]: account({ id: ID_A }),
      [ID_B]: account({ id: ID_B, email: "pending@example.test", purgeAfter: "2026-09-20T00:00:00.000Z" }),
      [ID_C]: account({ id: ID_C, email: "c@example.test" }),
      [ADMIN]: account({ id: ADMIN, email: "root@example.test", role: "Quản trị viên cao nhất" }),
    } as Record<string, AdminAccount>)[id] ?? null);
    mocks.requestAccountDeletion.mockImplementation(async (_db: unknown, _actor: string, id: string) => {
      if (id === ID_C) throw new Error("gotrue_down");
      return account({ id, purgeAfter: "2026-09-20T00:00:00.000Z", accountStatus: "locked" });
    });
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const results = await requestAccountDeletions({} as never, ADMIN, { userIds: [ID_A, ID_B, ID_C, ADMIN, ID_D] });

    expect(mocks.withAdminAccountDeletionLease).toHaveBeenCalledTimes(2);
    expect(mocks.withAdminAccountDeletionLease).toHaveBeenCalledWith({}, ADMIN, ID_A, expect.any(Function));
    expect(results).toEqual([
      { userId: ID_A, status: "queued", account: expect.objectContaining({ purgeAfter: "2026-09-20T00:00:00.000Z" }) },
      { userId: ID_B, status: "skipped", reason: "already_pending", email: "pending@example.test" },
      { userId: ID_C, status: "failed", email: "c@example.test" },
      { userId: ADMIN, status: "skipped", reason: "primary_admin", email: "root@example.test" },
      { userId: ID_D, status: "skipped", reason: "not_found" },
    ]);
  });

  it("reports a database refusal to delete the primary Admin as a skip", async () => {
    mocks.getAdminAccountForActor.mockResolvedValue(account({}));
    mocks.withAdminAccountDeletionLease.mockRejectedValue(new AdminAccountServiceError("self_delete"));
    await expect(requestAccountDeletions({} as never, ADMIN, { userIds: [ID_A] })).resolves.toEqual([
      { userId: ID_A, status: "skipped", reason: "primary_admin", email: "a@example.test" },
    ]);
  });
});

describe("POST /api/admin/accounts/bulk-delete", () => {
  beforeEach(() => {
    mocks.createServerSupabase.mockResolvedValue({});
    mocks.createServiceSupabase.mockReset();
    mocks.createServiceSupabase.mockReturnValue({ service: true });
    mocks.getAdminManagementApiAccess.mockReset();
    mocks.getAdminAccountForActor.mockReset();
    mocks.requestAccountDeletion.mockReset();
    mocks.withAdminAccountDeletionLease.mockReset();
    mocks.withAdminAccountDeletionLease.mockImplementation(async (_db: unknown, _actor: string, _target: string, work: () => Promise<unknown>) => work());
  });

  it("denies a reviewer before touching the service client", async () => {
    mocks.getAdminManagementApiAccess.mockResolvedValue({ error: "forbidden" });
    const response = await POST(new Request("http://localhost/api/admin/accounts/bulk-delete", { method: "POST", body: JSON.stringify({ userIds: [ID_A], confirmation: "XOA", confirmCount: 1 }) }));
    expect(response.status).toBe(403);
    expect(mocks.createServiceSupabase).not.toHaveBeenCalled();
  });

  it("refuses a missing confirmation without deleting anything, then queues a confirmed batch", async () => {
    mocks.getAdminManagementApiAccess.mockResolvedValue({ access: { userId: ADMIN, role: "content_admin", canManagePlatform: true } });
    const refused = await POST(new Request("http://localhost/api/admin/accounts/bulk-delete", { method: "POST", body: JSON.stringify({ userIds: [ID_A], confirmation: "", confirmCount: 1 }) }));
    expect(refused.status).toBe(400);
    await expect(refused.json()).resolves.toEqual({ error: "confirmation_mismatch" });
    expect(mocks.requestAccountDeletion).not.toHaveBeenCalled();

    mocks.getAdminAccountForActor.mockResolvedValue(account({}));
    mocks.requestAccountDeletion.mockResolvedValue(account({ purgeAfter: "2026-09-20T00:00:00.000Z" }));
    const response = await POST(new Request("http://localhost/api/admin/accounts/bulk-delete", { method: "POST", body: JSON.stringify({ userIds: [ID_A], confirmation: "XOA", confirmCount: 1 }) }));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ results: [{ userId: ID_A, status: "queued" }] });
    expect(mocks.requestAccountDeletion).toHaveBeenCalledWith({ service: true }, ADMIN, ID_A);
  });
});
