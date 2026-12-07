import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createServerSupabase: vi.fn(),
  createServiceSupabase: vi.fn(),
  getAdminPanelApiAccess: vi.fn(),
  getAdminManagementApiAccess: vi.fn(),
  createAdminAccount: vi.fn(),
  listAdminAccounts: vi.fn(),
  updateAdminAccount: vi.fn(),
  getAdminAccountForActor: vi.fn(),
  deleteAdminAccount: vi.fn(),
  withAdminAccountDeletionLease: vi.fn(),
  withAdminAccountMutationLease: vi.fn(),
  requestAccountDeletion: vi.fn(),
  restoreAccount: vi.fn(),
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: mocks.createServiceSupabase }));
vi.mock("../lib/admin/admin-access.js", () => ({
  getAdminPanelApiAccess: mocks.getAdminPanelApiAccess,
  getAdminManagementApiAccess: mocks.getAdminManagementApiAccess,
}));
vi.mock("../lib/admin/admin-account-service.js", () => ({
  AdminAccountServiceError: class AdminAccountServiceError extends Error {
    code: string;
    constructor(code: string) { super(code); this.code = code; }
  },
  createAdminAccount: mocks.createAdminAccount,
  listAdminAccountPage: mocks.listAdminAccounts,
  getAdminAccountForActor: mocks.getAdminAccountForActor,
  parseAdminAccountPatch: (value: unknown) => value,
  updateAdminAccount: mocks.updateAdminAccount,
  deleteAdminAccount: mocks.deleteAdminAccount,
  withAdminAccountDeletionLease: mocks.withAdminAccountDeletionLease,
  withAdminAccountMutationLease: mocks.withAdminAccountMutationLease,
}));
vi.mock("../lib/admin/admin-account-deletion.js", () => ({
  requestAccountDeletion: mocks.requestAccountDeletion,
  restoreAccount: mocks.restoreAccount,
}));

import { GET, POST } from "../app/api/admin/accounts/route.js";
import { DELETE, GET as GET_ACCOUNT, PATCH } from "../app/api/admin/accounts/[userId]/route.js";
import { POST as RESTORE } from "../app/api/admin/accounts/[userId]/restore/route.js";

const account = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "teacher@example.test",
  fullName: "Cô Mai",
  school: "THPT Nguyễn Trãi",
  role: "Giáo viên",
  plan: "pro",
  subscriptionStatus: "active",
  expiresAt: null,
  accountStatus: "active",
  createdAt: "2026-08-01T00:00:00.000Z",
  lastSignInAt: null,
  deletionRequestedAt: null,
  purgeAfter: null,
};

const context = { params: Promise.resolve({ userId: account.id }) };

describe("admin account APIs", () => {
  beforeEach(() => {
    mocks.createServerSupabase.mockReset();
    mocks.createServiceSupabase.mockReset();
    mocks.getAdminPanelApiAccess.mockReset();
    mocks.getAdminManagementApiAccess.mockReset();
    mocks.createAdminAccount.mockReset();
    mocks.listAdminAccounts.mockReset();
    mocks.updateAdminAccount.mockReset();
    mocks.getAdminAccountForActor.mockReset();
    mocks.deleteAdminAccount.mockReset();
    mocks.requestAccountDeletion.mockReset();
    mocks.restoreAccount.mockReset();
    mocks.withAdminAccountDeletionLease.mockReset();
    mocks.withAdminAccountDeletionLease.mockImplementation(async (_db: unknown, _actorId: string, _targetUserId: string, work: () => Promise<unknown>) => work());
    mocks.withAdminAccountMutationLease.mockReset();
    mocks.withAdminAccountMutationLease.mockImplementation(async (_db: unknown, _actorId: string, work: () => Promise<unknown>) => work());
    mocks.createServerSupabase.mockResolvedValue({ auth: { getUser: vi.fn() } });
    mocks.createServiceSupabase.mockReturnValue({ auth: { admin: { getUserById: vi.fn() } } });
    mocks.getAdminPanelApiAccess.mockResolvedValue({ access: { userId: "admin-1", role: "content_admin", canManagePlatform: true } });
    mocks.getAdminManagementApiAccess.mockResolvedValue({ access: { userId: "admin-1", role: "content_admin", canManagePlatform: true } });
  });

  it("returns real account rows only after the cookie-bound admin guard passes", async () => {
    mocks.listAdminAccounts.mockResolvedValue({ accounts: [account], total: 125, page: 1, pageSize: 20, summary: { total: 125, active: 124, needsAttention: 1 } });

    const response = await GET(new Request("https://app.test/api/admin/accounts"));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ accounts: [account], total: 125, page: 1, pageSize: 20, summary: { total: 125, active: 124, needsAttention: 1 } });
    expect(mocks.getAdminPanelApiAccess).toHaveBeenCalledWith(await mocks.createServerSupabase.mock.results[0]?.value);
    expect(mocks.listAdminAccounts).toHaveBeenCalledWith(await mocks.createServiceSupabase.mock.results[0]?.value, { page: 1, pageSize: 20, search: "", status: "all", plan: "all", sort: "recent" });
  });

  it("lets any Admin Console role read one account with its canonical plan dates", async () => {
    mocks.getAdminPanelApiAccess.mockResolvedValue({ access: { userId: "reviewer-1", role: "content_reviewer", canManagePlatform: false } });
    const detailed = { ...account, plan: "pro", startsAt: "2026-08-30T14:26:30Z", expiresAt: "2026-09-30T14:26:30Z", billingCycle: "MONTHLY", activationSource: "MANUAL" };
    mocks.getAdminAccountForActor.mockResolvedValue(detailed);

    const response = await GET_ACCOUNT(new Request(`http://localhost/api/admin/accounts/${account.id}`), context);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ account: detailed });
    expect(mocks.getAdminAccountForActor).toHaveBeenCalledWith(await mocks.createServiceSupabase.mock.results[0]?.value, account.id);
    expect(mocks.getAdminManagementApiAccess).not.toHaveBeenCalled();
  });

  it("guards the single-account read and answers 404 for an unknown account", async () => {
    mocks.getAdminAccountForActor.mockResolvedValue(null);
    expect((await GET_ACCOUNT(new Request(`http://localhost/api/admin/accounts/${account.id}`), context)).status).toBe(404);

    mocks.getAdminPanelApiAccess.mockResolvedValue({ error: "unauthorized" });
    mocks.createServiceSupabase.mockClear();
    expect((await GET_ACCOUNT(new Request(`http://localhost/api/admin/accounts/${account.id}`), context)).status).toBe(401);
    expect(mocks.createServiceSupabase).not.toHaveBeenCalled();
  });

  it("creates a login account through the guarded service-role route", async () => {
    const created = { ...account, id: "22222222-2222-4222-8222-222222222222", email: "new.teacher@example.test" };
    const input = { email: created.email, password: "Passw0rd!", plan: "pro", role: "teacher" };
    mocks.createAdminAccount.mockResolvedValue(created);

    const response = await POST(new Request("http://localhost/api/admin/accounts", { method: "POST", body: JSON.stringify(input) }));

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({ account: created });
    expect(mocks.createAdminAccount).toHaveBeenCalledWith(await mocks.createServiceSupabase.mock.results[0]?.value, "admin-1", input);
    expect(mocks.withAdminAccountMutationLease).toHaveBeenCalledWith(expect.anything(), "admin-1", expect.any(Function));
  });

  it("lets a reviewer list accounts but denies every account mutation before service construction", async () => {
    mocks.getAdminPanelApiAccess.mockResolvedValue({ access: { userId: "reviewer-1", role: "content_reviewer", canManagePlatform: false } });
    mocks.getAdminManagementApiAccess.mockResolvedValue({ error: "forbidden" });
    mocks.listAdminAccounts.mockResolvedValue([account]);

    expect((await GET(new Request("https://app.test/api/admin/accounts"))).status).toBe(200);
    mocks.createServiceSupabase.mockClear();

    const responses = await Promise.all([
      POST(new Request("http://localhost/api/admin/accounts", { method: "POST", body: JSON.stringify({ email: "new@example.test", password: "Passw0rd!", plan: "free", role: "teacher" }) })),
      PATCH(new Request("http://localhost/api/admin/accounts/user-1", { method: "PATCH", body: JSON.stringify({ role: "teacher" }) }), context),
      DELETE(new Request("http://localhost/api/admin/accounts/user-1", { method: "DELETE", body: JSON.stringify({ confirmEmail: account.email }) }), context),
    ]);

    expect(responses.map((response) => response.status)).toEqual([403, 403, 403]);
    expect(mocks.createServiceSupabase).not.toHaveBeenCalled();
    expect(mocks.createAdminAccount).not.toHaveBeenCalled();
    expect(mocks.updateAdminAccount).not.toHaveBeenCalled();
    expect(mocks.deleteAdminAccount).not.toHaveBeenCalled();
  });

  it("rejects a delayed create request when the database lease finds a demoted actor", async () => {
    const RoleChangeError = (await import("../lib/admin/admin-account-service.js")).AdminAccountServiceError;
    mocks.withAdminAccountMutationLease.mockRejectedValue(new RoleChangeError("role_change_forbidden"));

    const response = await POST(new Request("http://localhost/api/admin/accounts", {
      method: "POST",
      body: JSON.stringify({ email: "blocked@example.test", password: "Passw0rd!", plan: "free", role: "content_admin" }),
    }));

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({ error: "role_change_forbidden" });
    expect(mocks.createAdminAccount).not.toHaveBeenCalled();
  });

  it("forwards an allowlisted patch with the authenticated admin identity", async () => {
    mocks.updateAdminAccount.mockResolvedValue({ ...account, plan: "medium" });

    const response = await PATCH(new Request("http://localhost/api/admin/accounts/user-1", { method: "PATCH", body: JSON.stringify({ plan: "medium" }) }), context);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ account: { ...account, plan: "medium" } });
    expect(mocks.updateAdminAccount).toHaveBeenCalledWith(expect.anything(), "admin-1", account.id, { plan: "medium" });
  });

  it("returns a stable conflict when an admin tries to demote their current session", async () => {
    const SelfRoleChangeError = (await import("../lib/admin/admin-account-service.js")).AdminAccountServiceError;
    mocks.updateAdminAccount.mockRejectedValue(new SelfRoleChangeError("self_role_change"));

    const response = await PATCH(new Request("http://localhost/api/admin/accounts/user-1", { method: "PATCH", body: JSON.stringify({ role: "teacher" }) }), context);

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({ error: "self_role_change" });
  });

  it("returns a stable conflict when the primary administrator tries to lock itself", async () => {
    const PrimaryAdminProtectedError = (await import("../lib/admin/admin-account-service.js")).AdminAccountServiceError;
    mocks.updateAdminAccount.mockRejectedValue(new PrimaryAdminProtectedError("primary_admin_protected"));

    const response = await PATCH(new Request("http://localhost/api/admin/accounts/user-1", { method: "PATCH", body: JSON.stringify({ accountStatus: "locked" }) }), context);

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({ error: "primary_admin_protected" });
  });

  it("rejects a stale role-changing request after the actor loses Admin authority", async () => {
    const RoleChangeError = (await import("../lib/admin/admin-account-service.js")).AdminAccountServiceError;
    mocks.updateAdminAccount.mockRejectedValue(new RoleChangeError("role_change_forbidden"));

    const response = await PATCH(new Request("http://localhost/api/admin/accounts/user-1", { method: "PATCH", body: JSON.stringify({ role: "teacher" }) }), context);

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({ error: "role_change_forbidden" });
  });

  it("xếp hàng chờ 7 ngày thay vì xóa ngay, và vẫn bắt gõ đúng email", async () => {
    const queued = { ...account, purgeAfter: "2026-09-12T00:00:00.000Z", deletionRequestedAt: "2026-09-05T00:00:00.000Z" };
    const getUserById = vi.fn().mockResolvedValue({ data: { user: { id: account.id, email: account.email } }, error: null });
    mocks.createServiceSupabase.mockReturnValue({ auth: { admin: { getUserById } } });
    mocks.requestAccountDeletion.mockResolvedValue(queued);

    const response = await DELETE(new Request("http://localhost/api/admin/accounts/user-1", { method: "DELETE", body: JSON.stringify({ confirmEmail: account.email }) }), context);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ account: queued });
    expect(mocks.requestAccountDeletion).toHaveBeenCalledWith(expect.anything(), "admin-1", account.id);
    expect(mocks.deleteAdminAccount).not.toHaveBeenCalled();
  });

  it("khôi phục tài khoản đang chờ xóa", async () => {
    mocks.restoreAccount.mockResolvedValue(account);

    const response = await RESTORE(new Request("http://localhost/api/admin/accounts/user-1/restore", { method: "POST" }), context);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ account });
  });

  it("trả 404 khi khôi phục tài khoản không nằm trong hàng chờ", async () => {
    const NotFound = (await import("../lib/admin/admin-account-service.js")).AdminAccountServiceError;
    mocks.restoreAccount.mockRejectedValue(new NotFound("not_found"));

    const response = await RESTORE(new Request("http://localhost/api/admin/accounts/user-1/restore", { method: "POST" }), context);

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ error: "not_found" });
  });

  it.each([
    ["anonymous", "unauthorized", 401],
    ["ordinary user", "forbidden", 403],
  ] as const)("returns stable %s errors before constructing a service client", async (_label, error, status) => {
    mocks.getAdminPanelApiAccess.mockResolvedValue({ error });
    mocks.getAdminManagementApiAccess.mockResolvedValue({ error });

    const getResponse = await GET(new Request("https://app.test/api/admin/accounts"));
    const patchResponse = await PATCH(new Request("http://localhost/api/admin/accounts/user-1", { method: "PATCH", body: JSON.stringify({ plan: "medium" }) }), context);
    const deleteResponse = await DELETE(new Request("http://localhost/api/admin/accounts/user-1", { method: "DELETE", body: JSON.stringify({ confirmEmail: account.email }) }), context);

    for (const response of [getResponse, patchResponse, deleteResponse]) {
      expect(response.status).toBe(status);
      await expect(response.json()).resolves.toEqual({ error });
    }
    expect(mocks.createServiceSupabase).not.toHaveBeenCalled();
  });

  it("maps a missing Auth user during delete confirmation to not_found", async () => {
    const getUserById = vi.fn().mockResolvedValue({ data: { user: null }, error: { status: 404, message: "User not found" } });
    mocks.createServiceSupabase.mockReturnValue({ auth: { admin: { getUserById } } });

    const response = await DELETE(new Request("http://localhost/api/admin/accounts/user-1", { method: "DELETE", body: JSON.stringify({ confirmEmail: account.email }) }), context);

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ error: "not_found" });
    expect(mocks.deleteAdminAccount).not.toHaveBeenCalled();
  });
});
