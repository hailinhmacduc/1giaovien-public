import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createServerSupabase: vi.fn(),
  getAccountEntitlement: vi.fn(),
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/licensing/account-entitlement.js", async () => {
  const actual = await vi.importActual<typeof import("../lib/licensing/account-entitlement.js")>("../lib/licensing/account-entitlement.js");
  return { ...actual, getAccountEntitlement: mocks.getAccountEntitlement };
});

import { GET } from "../app/api/license/route.js";
import { POST } from "../app/api/license/redeem/route.js";
import { hashActivationCode } from "../lib/licensing/account-entitlement.js";

const user = { id: "user-1", email: "teacher@example.test" };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getAccountEntitlement.mockResolvedValue({
    userId: user.id,
    plan: "free",
    status: "missing",
    startsAt: null,
    expiresAt: null,
    hasAccess: false,
    isAdmin: false,
  });
});

describe("license API", () => {
  it("returns 401 when there is no authenticated session", async () => {
    mocks.createServerSupabase.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null } }) } });
    const response = await GET();
    expect(response.status).toBe(401);
  });

  it("returns the entitlement belonging to the authenticated account", async () => {
    mocks.createServerSupabase.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user } }) } });
    mocks.getAccountEntitlement.mockResolvedValue({ userId: user.id, plan: "medium", status: "active", startsAt: "2026-08-01T00:00:00.000Z", expiresAt: "2026-09-01T00:00:00.000Z", hasAccess: true, isAdmin: false });
    const response = await GET();
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ userId: user.id, plan: "medium", hasAccess: true });
    expect(mocks.getAccountEntitlement).toHaveBeenCalledWith(user.id);
  });

  it("rejects malformed activation input before calling the database", async () => {
    const rpc = vi.fn();
    mocks.createServerSupabase.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user } }) }, rpc });
    const response = await POST(new Request("http://localhost/api/license/redeem", { method: "POST", body: JSON.stringify({ code: "bad!" }) }));
    expect(response.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("sends only the SHA-256 hash to the redemption RPC", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: [{ plan: "pro", status: "active", starts_at: "2026-08-29T00:00:00.000Z", expires_at: "2026-09-28T00:00:00.000Z" }], error: null });
    mocks.createServerSupabase.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user } }) }, rpc });
    mocks.getAccountEntitlement.mockResolvedValue({ userId: user.id, plan: "pro", status: "active", startsAt: "2026-08-29T00:00:00.000Z", expiresAt: "2026-09-28T00:00:00.000Z", hasAccess: true, isAdmin: false });

    const rawCode = "1gv-pro-ABC123";
    const response = await POST(new Request("http://localhost/api/license/redeem", { method: "POST", body: JSON.stringify({ code: rawCode }) }));

    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("redeem_account_activation_code", { p_code_hash: hashActivationCode("1GV-PRO-ABC123") });
    expect(JSON.stringify(rpc.mock.calls[0])).not.toContain(rawCode);
    await expect(response.json()).resolves.toMatchObject({ ok: true, plan: "pro", hasAccess: true });
  });
});
