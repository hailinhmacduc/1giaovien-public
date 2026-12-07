import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createServerSupabase: vi.fn(),
  createServiceSupabase: vi.fn(),
  getAdminPanelApiAccess: vi.fn(),
  getAdminManagementApiAccess: vi.fn(),
  getActivationPromotionAdminView: vi.fn(),
  updateActivationPromotion: vi.fn(),
  getPublicActivationPromotion: vi.fn(),
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: mocks.createServiceSupabase }));
vi.mock("../lib/admin/admin-access.js", () => ({
  getAdminPanelApiAccess: mocks.getAdminPanelApiAccess,
  getAdminManagementApiAccess: mocks.getAdminManagementApiAccess,
}));
vi.mock("../lib/admin/activation-promotion-service.js", () => ({
  ActivationPromotionServiceError: class ActivationPromotionServiceError extends Error {
    code: string;
    status: number;
    constructor(code: string, status = 500) { super(code); this.code = code; this.status = status; }
  },
  getActivationPromotionAdminView: mocks.getActivationPromotionAdminView,
  updateActivationPromotion: mocks.updateActivationPromotion,
  getPublicActivationPromotion: mocks.getPublicActivationPromotion,
}));

import { GET as adminGET, PUT as adminPUT } from "../app/api/admin/activation-promotion/route.js";
import { GET as publicGET } from "../app/api/activation-promotion/route.js";

const view = {
  revision: 3,
  enabled: true,
  stage: "live",
  name: "Ưu đãi tháng 9",
  startDate: "2026-09-10",
  endDate: "2026-09-30",
  headline: "MIỄN PHÍ MÃ KÍCH HOẠT",
  description: "Dùng thử có hạn.",
  primaryCta: "Nhận mã",
  primaryCtaUrl: "https://zalo.me/g/demo-community",
  communityCta: "Cộng đồng Zalo",
  communityCtaUrl: "https://zalo.me/g/demo-community",
  facebookCta: "Nhóm Facebook",
  facebookCtaUrl: "https://www.facebook.com/groups/demo-community",
  adminCta: "Liên hệ Admin qua Zalo",
  adminCtaUrl: "https://zalo.me/0900000000",
  contactCtaEnabled: true,
  contactCtaHeading: "CHƯA CÓ MÃ? LIÊN HỆ VỚI CHÚNG TÔI",
  timezone: "Asia/Ho_Chi_Minh",
  updatedAt: "2026-09-17T00:00:00.000Z",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createServerSupabase.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "teacher-1" } }, error: null }) } });
  mocks.createServiceSupabase.mockReturnValue({});
  mocks.getAdminPanelApiAccess.mockResolvedValue({ access: { userId: "admin-1", role: "content_admin" } });
  mocks.getAdminManagementApiAccess.mockResolvedValue({ access: { userId: "admin-1", role: "content_admin" } });
  mocks.getActivationPromotionAdminView.mockResolvedValue(view);
  mocks.updateActivationPromotion.mockResolvedValue({ ...view, revision: 4 });
  mocks.getPublicActivationPromotion.mockResolvedValue(view);
});

describe("activation promotion routes", () => {
  it("guards admin reads and writes with the existing role boundary", async () => {
    const read = await adminGET();
    expect(read.status).toBe(200);
    await expect(read.json()).resolves.toEqual({ promotion: view });

    mocks.getAdminManagementApiAccess.mockResolvedValue({ error: "forbidden" });
    const denied = await adminPUT(new Request("https://app.test/api/admin/activation-promotion", { method: "PUT", body: JSON.stringify({ revision: 3 }) }));
    expect(denied.status).toBe(403);
    expect(mocks.updateActivationPromotion).not.toHaveBeenCalled();
  });

  it("passes the actor, expected revision and draft to the update service", async () => {
    const response = await adminPUT(new Request("https://app.test/api/admin/activation-promotion", {
      method: "PUT",
      body: JSON.stringify({ revision: 3, enabled: true, name: "Ưu đãi mới", startDate: "2026-09-10", endDate: "2026-09-30", headline: "NHẬN MÃ", description: "Dùng thử", primaryCta: "Nhận mã", primaryCtaUrl: "https://example.com/cta", communityCta: "Zalo", communityCtaUrl: "https://example.com/zalo", facebookCta: "Facebook", facebookCtaUrl: "https://example.com/fb", adminCta: "Admin", adminCtaUrl: "https://example.com/admin", contactCtaEnabled: true, contactCtaHeading: "Liên hệ" }),
    }));
    expect(response.status).toBe(200);
    expect(mocks.updateActivationPromotion).toHaveBeenCalledWith(expect.anything(), "admin-1", 3, expect.objectContaining({ name: "Ưu đãi mới" }));
  });

  it("returns stable 400/409 service errors and rejects malformed JSON", async () => {
    mocks.updateActivationPromotion.mockRejectedValueOnce(Object.assign(new Error("bad"), { code: "invalid_input", status: 400 }));
    expect((await adminPUT(new Request("https://app.test/api/admin/activation-promotion", { method: "PUT", body: "{}" }))).status).toBe(400);
    mocks.updateActivationPromotion.mockReset();
    mocks.updateActivationPromotion.mockRejectedValueOnce(Object.assign(new Error("conflict"), { code: "conflict", status: 409 }));
    expect((await adminPUT(new Request("https://app.test/api/admin/activation-promotion", { method: "PUT", body: JSON.stringify({ revision: 3 }) }))).status).toBe(409);
    expect((await adminPUT(new Request("https://app.test/api/admin/activation-promotion", { method: "PUT", body: "{" }))).status).toBe(400);
  });

  it("requires a signed-in user and exposes only the public display contract", async () => {
    const response = await publicGET();
    expect(response.status).toBe(200);
    const body = await response.json() as { promotion: Record<string, unknown> };
    expect(body.promotion).toEqual(view);
    expect(body.promotion).not.toHaveProperty("updatedBy");

    mocks.createServerSupabase.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null }, error: new Error("no session") }) } });
    expect((await publicGET()).status).toBe(401);
  });
});
