import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createServerSupabase: vi.fn(),
  createServiceSupabase: vi.fn(),
  getAdminPanelApiAccess: vi.fn(),
  getAdminManagementApiAccess: vi.fn(),
  listAdminPromotionCodes: vi.fn(),
  createAdminPromotionCode: vi.fn(),
  updateAdminPromotionCode: vi.fn(),
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: mocks.createServiceSupabase }));
vi.mock("../lib/admin/admin-access.js", () => ({
  getAdminPanelApiAccess: mocks.getAdminPanelApiAccess,
  getAdminManagementApiAccess: mocks.getAdminManagementApiAccess,
}));
vi.mock("../lib/admin/admin-promotion-code-service.js", () => ({
  AdminPromotionCodeServiceError: class AdminPromotionCodeServiceError extends Error {
    constructor(readonly code: string) { super(code); }
  },
  listAdminPromotionCodes: mocks.listAdminPromotionCodes,
  createAdminPromotionCode: mocks.createAdminPromotionCode,
  updateAdminPromotionCode: mocks.updateAdminPromotionCode,
}));

import { GET, PATCH, POST } from "../app/api/admin/promotion-codes/route.js";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createServerSupabase.mockResolvedValue({});
  mocks.createServiceSupabase.mockReturnValue({});
  mocks.getAdminPanelApiAccess.mockResolvedValue({ access: { userId: "admin-1", canManagePlatform: true } });
  mocks.getAdminManagementApiAccess.mockResolvedValue({ access: { userId: "admin-1", canManagePlatform: true } });
  mocks.listAdminPromotionCodes.mockResolvedValue([{ id: "code-1", name: "Tặng Pro", plan: "pro", durationDays: 30, status: "active", redeemedCount: 2 }]);
  mocks.createAdminPromotionCode.mockResolvedValue({ promotionCode: { id: "code-1", name: "Tặng Pro", plan: "pro", durationDays: 30, status: "active" }, code: "1GV-PROMO-ABC123" });
  mocks.updateAdminPromotionCode.mockResolvedValue({ id: "code-1", status: "disabled" });
});

describe("/api/admin/promotion-codes", () => {
  it("lists only after the Admin panel guard", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ promotionCodes: [{ id: "code-1", redeemedCount: 2 }] });
    expect(mocks.listAdminPromotionCodes).toHaveBeenCalledWith(expect.anything());
  });

  it("creates a reusable Pro code with the authenticated Admin actor", async () => {
    const response = await POST(new Request("http://localhost/api/admin/promotion-codes", { method: "POST", body: JSON.stringify({ name: "Tặng Pro", plan: "pro", durationDays: 30 }) }));
    expect(response.status).toBe(201);
    expect(mocks.createAdminPromotionCode).toHaveBeenCalledWith(expect.anything(), "admin-1", expect.objectContaining({ name: "Tặng Pro", plan: "pro", durationDays: 30 }));
    await expect(response.json()).resolves.toMatchObject({ code: "1GV-PROMO-ABC123" });
  });

  it("requires the primary management capability for disabling a code", async () => {
    mocks.getAdminManagementApiAccess.mockResolvedValue({ error: "forbidden" });
    const response = await PATCH(new Request("http://localhost/api/admin/promotion-codes", { method: "PATCH", body: JSON.stringify({ id: "code-1", status: "disabled" }) }));
    expect(response.status).toBe(403);
    expect(mocks.updateAdminPromotionCode).not.toHaveBeenCalled();
  });
});
