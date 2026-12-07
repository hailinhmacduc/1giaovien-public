import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createServerSupabase: vi.fn(),
  createServiceSupabase: vi.fn(),
  getAdminPanelApiAccess: vi.fn(),
  getAdminActivationCodeIssuerApiAccess: vi.fn(),
  getAdminManagementApiAccess: vi.fn(),
  insert: vi.fn(),
  listAdminActivationCodes: vi.fn(),
  updateAdminActivationCode: vi.fn(),
  revokeAdminActivationCode: vi.fn(),
  parseAdminActivationCodePatch: vi.fn((value: unknown) => value),
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: mocks.createServiceSupabase }));
vi.mock("../lib/admin/admin-access.js", () => ({
  getAdminPanelApiAccess: mocks.getAdminPanelApiAccess,
  getAdminActivationCodeIssuerApiAccess: mocks.getAdminActivationCodeIssuerApiAccess,
  getAdminManagementApiAccess: mocks.getAdminManagementApiAccess,
}));
vi.mock("../lib/admin/admin-activation-code-service.js", () => ({
  AdminActivationCodeServiceError: class AdminActivationCodeServiceError extends Error {
    code: string;
    constructor(code: string) { super(code); this.code = code; }
  },
  listAdminActivationCodes: mocks.listAdminActivationCodes,
  updateAdminActivationCode: mocks.updateAdminActivationCode,
  revokeAdminActivationCode: mocks.revokeAdminActivationCode,
  parseAdminActivationCodePatch: mocks.parseAdminActivationCodePatch,
}));

import { DELETE, GET, PATCH, POST } from "../app/api/admin/activation-codes/route.js";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createServerSupabase.mockResolvedValue({});
  mocks.getAdminPanelApiAccess.mockResolvedValue({ access: { userId: "admin-1", role: "content_admin", canManagePlatform: true } });
  mocks.getAdminActivationCodeIssuerApiAccess.mockResolvedValue({ access: { userId: "admin-1", role: "content_admin", canManagePlatform: true, canIssueActivationCodes: true } });
  mocks.getAdminManagementApiAccess.mockResolvedValue({ access: { userId: "admin-1", role: "content_admin", canManagePlatform: true } });
  mocks.createServiceSupabase.mockReturnValue({
    from: vi.fn(() => ({
      insert: vi.fn(() => ({
        select: vi.fn(() => ({ single: mocks.insert })),
      })),
    })),
  });
  mocks.insert.mockResolvedValue({ data: { plan: "pro", duration_days: 30, expires_at: null, created_at: "2026-08-29T00:00:00.000Z" }, error: null });
  mocks.listAdminActivationCodes.mockResolvedValue([]);
  mocks.updateAdminActivationCode.mockResolvedValue({ codeHash: "a".repeat(64), codeLabel: "Mã ••••aaaaaaaa", plan: "pro", durationDays: 30, status: "available", redeemedCount: 0 });
  mocks.revokeAdminActivationCode.mockResolvedValue({ codeHash: "a".repeat(64), codeLabel: "Mã ••••aaaaaaaa", plan: "pro", durationDays: 30, status: "revoked", redeemedCount: 0 });
});

describe("POST /api/admin/activation-codes", () => {
  it("requires activation-code issuing capability", async () => {
    mocks.getAdminActivationCodeIssuerApiAccess.mockResolvedValue({ error: "forbidden" });
    const response = await POST(new Request("http://localhost/api/admin/activation-codes", { method: "POST", body: JSON.stringify({ plan: "pro" }) }));
    expect(response.status).toBe(403);
  });

  it("returns a one-time plaintext code while persisting only its hash", async () => {
    const response = await POST(new Request("http://localhost/api/admin/activation-codes", { method: "POST", body: JSON.stringify({ plan: "pro", durationDays: 30 }) }));
    expect(response.status).toBe(201);
    const payload = await response.json() as { code: string; plan: string };
    expect(payload.code).toMatch(/^1GV-PRO-[A-F0-9]{18}$/);
    expect(payload.plan).toBe("pro");
    const insertCall = (mocks.createServiceSupabase.mock.results[0]?.value.from as ReturnType<typeof vi.fn>).mock.results[0]?.value.insert as ReturnType<typeof vi.fn>;
    expect(insertCall).toHaveBeenCalledWith(expect.objectContaining({ plan: "pro", duration_days: 30, code_hash: expect.stringMatching(/^[a-f0-9]{64}$/) }));
    expect(insertCall.mock.calls[0]?.[0]?.code_hash).not.toBe(payload.code);
  });

  it("lists summaries only after the admin guard passes", async () => {
    mocks.listAdminActivationCodes.mockResolvedValue([{ codeHash: "a".repeat(64), codeLabel: "Mã ••••aaaaaaaa", redeemedCount: 1 }]);
    const response = (await GET())!;
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ activationCodes: [{ codeHash: "a".repeat(64), codeLabel: "Mã ••••aaaaaaaa", redeemedCount: 1 }] });
  });

  it("lets a reviewer list codes but denies create, patch and revoke", async () => {
    mocks.getAdminPanelApiAccess.mockResolvedValue({ access: { userId: "reviewer-1", role: "content_reviewer", canManagePlatform: false } });
    mocks.getAdminActivationCodeIssuerApiAccess.mockResolvedValue({ error: "forbidden" });
    mocks.getAdminManagementApiAccess.mockResolvedValue({ error: "forbidden" });

    expect((await GET())!.status).toBe(200);
    mocks.createServiceSupabase.mockClear();
    const hash = "a".repeat(64);
    const responses = await Promise.all([
      POST(new Request("http://localhost/api/admin/activation-codes", { method: "POST", body: JSON.stringify({ plan: "pro" }) })),
      PATCH(new Request("http://localhost/api/admin/activation-codes", { method: "PATCH", body: JSON.stringify({ codeHash: hash, plan: "max" }) })),
      DELETE(new Request("http://localhost/api/admin/activation-codes", { method: "DELETE", body: JSON.stringify({ codeHash: hash }) })),
    ]);
    expect(responses.map((response) => response!.status)).toEqual([403, 403, 403]);
    expect(mocks.createServiceSupabase).not.toHaveBeenCalled();
    expect(mocks.updateAdminActivationCode).not.toHaveBeenCalled();
    expect(mocks.revokeAdminActivationCode).not.toHaveBeenCalled();
  });

  it("patches and revokes a code through the authenticated admin identity", async () => {
    const hash = "a".repeat(64);
    const patchResponse = (await PATCH(new Request("http://localhost/api/admin/activation-codes", { method: "PATCH", body: JSON.stringify({ codeHash: hash, plan: "max" }) })))!;
    expect(patchResponse.status).toBe(200);
    expect(mocks.updateAdminActivationCode).toHaveBeenCalledWith(expect.anything(), hash, { plan: "max" });

    const deleteResponse = (await DELETE(new Request("http://localhost/api/admin/activation-codes", { method: "DELETE", body: JSON.stringify({ codeHash: hash }) })))!;
    expect(deleteResponse.status).toBe(200);
    expect(mocks.revokeAdminActivationCode).toHaveBeenCalledWith(expect.anything(), hash);
  });

  it.each([["unauthorized", 401], ["forbidden", 403]] as const)("keeps %s responses stable for management APIs", async (error, status) => {
    mocks.getAdminPanelApiAccess.mockResolvedValue({ error });
    mocks.getAdminManagementApiAccess.mockResolvedValue({ error });
    for (const response of [
      (await GET())!,
      (await PATCH(new Request("http://localhost/api/admin/activation-codes", { method: "PATCH", body: JSON.stringify({ codeHash: "a".repeat(64), plan: "max" }) })))!,
      (await DELETE(new Request("http://localhost/api/admin/activation-codes", { method: "DELETE", body: JSON.stringify({ codeHash: "a".repeat(64) }) })))!,
    ]) {
      expect(response.status).toBe(status);
      await expect(response.json()).resolves.toEqual({ error });
    }
  });
});
