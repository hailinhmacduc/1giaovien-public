import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createServerSupabase: vi.fn(),
  redeemPromotionCode: vi.fn(),
  getAccountEntitlement: vi.fn(),
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/licensing/promotion-code-service.js", () => ({
  redeemPromotionCode: mocks.redeemPromotionCode,
  PromotionCodeRedemptionError: class PromotionCodeRedemptionError extends Error {
    constructor(readonly code: string) { super(code); }
  },
}));
vi.mock("../lib/licensing/account-entitlement.js", async () => {
  const actual = await vi.importActual<typeof import("../lib/licensing/account-entitlement.js")>("../lib/licensing/account-entitlement.js");
  return { ...actual, getAccountEntitlement: mocks.getAccountEntitlement };
});

import { POST } from "../app/api/license/promotion-redeem/route.js";

const user = { id: "user-1", email: "teacher@example.test" };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createServerSupabase.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user } }) } });
  mocks.redeemPromotionCode.mockResolvedValue({ code: "1GV-PRO-EVENT", plan: "pro", durationDays: 30, startsAt: "2026-09-17T00:00:00.000Z", expiresAt: "2026-10-17T00:00:00.000Z" });
  mocks.getAccountEntitlement.mockResolvedValue({ userId: user.id, plan: "pro", status: "active", startsAt: "2026-09-01T00:00:00.000Z", expiresAt: "2026-10-17T00:00:00.000Z", hasAccess: true, isAdmin: false });
});

describe("POST /api/license/promotion-redeem", () => {
  it("requires an authenticated teacher", async () => {
    mocks.createServerSupabase.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null } }) } });
    const response = await POST(new Request("http://localhost/api/license/promotion-redeem", { method: "POST", body: JSON.stringify({ code: "1GV-PRO-EVENT" }) }));
    expect(response.status).toBe(401);
    expect(mocks.redeemPromotionCode).not.toHaveBeenCalled();
  });

  it("normalizes the code and returns the additive entitlement", async () => {
    const response = await POST(new Request("http://localhost/api/license/promotion-redeem", { method: "POST", body: JSON.stringify({ code: " 1gv-pro-event " }) }));
    expect(response.status).toBe(200);
    expect(mocks.redeemPromotionCode).toHaveBeenCalledWith(expect.anything(), user.id, "1GV-PRO-EVENT");
    expect(JSON.stringify(mocks.redeemPromotionCode.mock.calls[0])).not.toContain(" 1gv-pro-event ");
    await expect(response.json()).resolves.toMatchObject({ ok: true, plan: "pro", expiresAt: "2026-10-17T00:00:00.000Z" });
  });

  it.each([
    ["promotion_account_not_activated", 409],
    ["promotion_code_already_used", 409],
    ["promotion_code_invalid", 409],
  ] as const)("maps %s to a stable conflict response", async (code, status) => {
    mocks.redeemPromotionCode.mockRejectedValue(new (class extends Error { constructor() { super(code); } })());
    const response = await POST(new Request("http://localhost/api/license/promotion-redeem", { method: "POST", body: JSON.stringify({ code: "1GV-PRO-EVENT" }) }));
    expect(response.status).toBe(status);
    await expect(response.json()).resolves.toEqual({ error: code });
  });
});
