import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createServerSupabase: vi.fn(),
  createServiceSupabase: vi.fn(),
  getAdminPanelApiAccess: vi.fn(),
  getAdminManagementApiAccess: vi.fn(),
  createAdminTrialCampaign: vi.fn(),
  listAdminTrialCampaigns: vi.fn(),
  getAdminTrialCampaign: vi.fn(),
  parseAdminTrialCampaignPatch: vi.fn((value: unknown) => value),
  updateAdminTrialCampaign: vi.fn(),
  revokeAdminTrialCampaign: vi.fn(),
  deleteAdminTrialCampaign: vi.fn(),
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: mocks.createServiceSupabase }));
vi.mock("../lib/admin/admin-access.js", () => ({
  getAdminPanelApiAccess: mocks.getAdminPanelApiAccess,
  getAdminManagementApiAccess: mocks.getAdminManagementApiAccess,
}));
vi.mock("../lib/admin/admin-trial-campaign-service.js", () => ({
  AdminTrialCampaignServiceError: class AdminTrialCampaignServiceError extends Error {
    code: string;
    constructor(code: string) { super(code); this.code = code; }
  },
  createAdminTrialCampaign: mocks.createAdminTrialCampaign,
  listAdminTrialCampaigns: mocks.listAdminTrialCampaigns,
  getAdminTrialCampaign: mocks.getAdminTrialCampaign,
  parseAdminTrialCampaignPatch: mocks.parseAdminTrialCampaignPatch,
  updateAdminTrialCampaign: mocks.updateAdminTrialCampaign,
  revokeAdminTrialCampaign: mocks.revokeAdminTrialCampaign,
  deleteAdminTrialCampaign: mocks.deleteAdminTrialCampaign,
}));

import { GET as listGET, POST } from "../app/api/admin/trial-campaigns/route.js";
import { DELETE, GET as detailGET, PATCH } from "../app/api/admin/trial-campaigns/[campaignId]/route.js";
import { POST as revokePOST } from "../app/api/admin/trial-campaigns/[campaignId]/revoke/route.js";

const campaign = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Dùng thử",
  plan: "lite",
  durationDays: 30,
  codeCount: 2,
  status: "active",
  totalCount: 2,
  availableCount: 2,
  redeemedCount: 0,
  revokedCount: 0,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createServerSupabase.mockResolvedValue({});
  mocks.createServiceSupabase.mockReturnValue({});
  mocks.getAdminPanelApiAccess.mockResolvedValue({ access: { userId: "11111111-1111-4111-8111-111111111111", role: "content_admin", canManagePlatform: true } });
  mocks.getAdminManagementApiAccess.mockResolvedValue({ access: { userId: "11111111-1111-4111-8111-111111111111", role: "content_admin", canManagePlatform: true } });
  mocks.createAdminTrialCampaign.mockResolvedValue({ campaign, codes: [{ code: "1GV-LITE-ABC", codeHash: "a".repeat(64) }] });
  mocks.listAdminTrialCampaigns.mockResolvedValue({ campaigns: [campaign], page: 1, pageSize: 20, total: 1 });
  mocks.getAdminTrialCampaign.mockResolvedValue({ campaign, codes: [], page: 1, pageSize: 25, total: 0 });
  mocks.updateAdminTrialCampaign.mockResolvedValue(campaign);
  mocks.revokeAdminTrialCampaign.mockResolvedValue({ ...campaign, status: "revoked" });
  mocks.deleteAdminTrialCampaign.mockResolvedValue({ id: campaign.id, deletedCodeCount: 2, keptCodeCount: 0 });
});

describe("admin trial campaign routes", () => {
  it("guards create and returns the one-time plaintext batch only on success", async () => {
    const response = await POST(new Request("http://localhost/api/admin/trial-campaigns", { method: "POST", body: JSON.stringify({ name: "Dùng thử", plan: "lite", durationDays: 30, codeCount: 1 }) }));
    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({ campaign, codes: [{ code: "1GV-LITE-ABC", codeHash: "a".repeat(64) }] });
    expect(mocks.createAdminTrialCampaign).toHaveBeenCalledWith(expect.anything(), "11111111-1111-4111-8111-111111111111", { name: "Dùng thử", plan: "lite", durationDays: 30, codeCount: 1 });

    mocks.getAdminManagementApiAccess.mockResolvedValue({ error: "forbidden" });
    const denied = await POST(new Request("http://localhost/api/admin/trial-campaigns", { method: "POST", body: JSON.stringify({}) }));
    expect(denied.status).toBe(403);
    expect(mocks.createAdminTrialCampaign).toHaveBeenCalledOnce();
  });

  it("lists summaries only after the admin guard", async () => {
    const response = await listGET(new Request("http://localhost/api/admin/trial-campaigns?page=2&pageSize=10&q=th%C3%A1ng"));
    expect(response.status).toBe(200);
    expect(mocks.listAdminTrialCampaigns).toHaveBeenCalledWith(expect.anything(), { page: 2, pageSize: 10, q: "tháng" });
    await expect(response.json()).resolves.toEqual({ campaigns: [campaign], page: 1, pageSize: 20, total: 1 });
  });

  it("lets a reviewer read campaigns but denies create, patch, revoke, and delete", async () => {
    mocks.getAdminPanelApiAccess.mockResolvedValue({ access: { userId: "reviewer-1", role: "content_reviewer", canManagePlatform: false } });
    mocks.getAdminManagementApiAccess.mockResolvedValue({ error: "forbidden" });
    const params = Promise.resolve({ campaignId: campaign.id });

    expect((await listGET(new Request("http://localhost/api/admin/trial-campaigns"))).status).toBe(200);
    expect((await detailGET(new Request(`http://localhost/api/admin/trial-campaigns/${campaign.id}`), { params })).status).toBe(200);
    mocks.createServiceSupabase.mockClear();

    const responses = await Promise.all([
      POST(new Request("http://localhost/api/admin/trial-campaigns", { method: "POST", body: JSON.stringify({}) })),
      PATCH(new Request(`http://localhost/api/admin/trial-campaigns/${campaign.id}`, { method: "PATCH", body: JSON.stringify({ name: "Không được sửa" }) }), { params }),
      revokePOST(new Request(`http://localhost/api/admin/trial-campaigns/${campaign.id}/revoke`, { method: "POST" }), { params }),
      DELETE(new Request(`http://localhost/api/admin/trial-campaigns/${campaign.id}`, { method: "DELETE" }), { params }),
    ]);
    expect(responses.map((response) => response.status)).toEqual([403, 403, 403, 403]);
    expect(mocks.createServiceSupabase).not.toHaveBeenCalled();
    expect(mocks.createAdminTrialCampaign).not.toHaveBeenCalled();
    expect(mocks.updateAdminTrialCampaign).not.toHaveBeenCalled();
    expect(mocks.revokeAdminTrialCampaign).not.toHaveBeenCalled();
    expect(mocks.deleteAdminTrialCampaign).not.toHaveBeenCalled();
  });

  it("serves detail, patch, and campaign revoke through the actor-aware services", async () => {
    const params = Promise.resolve({ campaignId: campaign.id });
    const detail = await detailGET(new Request(`http://localhost/api/admin/trial-campaigns/${campaign.id}`), { params });
    expect(detail.status).toBe(200);
    expect(mocks.getAdminTrialCampaign).toHaveBeenCalledWith(expect.anything(), campaign.id, { page: 1, pageSize: 25, q: "" });

    const patch = await PATCH(new Request(`http://localhost/api/admin/trial-campaigns/${campaign.id}`, { method: "PATCH", body: JSON.stringify({ name: "Tháng 9" }) }), { params });
    expect(patch.status).toBe(200);
    expect(mocks.updateAdminTrialCampaign).toHaveBeenCalledWith(expect.anything(), campaign.id, { name: "Tháng 9" });

    const revoked = await revokePOST(new Request(`http://localhost/api/admin/trial-campaigns/${campaign.id}/revoke`, { method: "POST" }), { params });
    expect(revoked.status).toBe(200);
    expect(mocks.revokeAdminTrialCampaign).toHaveBeenCalledWith(expect.anything(), "11111111-1111-4111-8111-111111111111", campaign.id);
  });

  it("hard-deletes a campaign and reports how many codes went away", async () => {
    const params = Promise.resolve({ campaignId: campaign.id });
    const deleted = await DELETE(new Request(`http://localhost/api/admin/trial-campaigns/${campaign.id}`, { method: "DELETE" }), { params });
    expect(deleted.status).toBe(200);
    await expect(deleted.json()).resolves.toEqual({ id: campaign.id, deletedCodeCount: 2, keptCodeCount: 0 });
    expect(mocks.deleteAdminTrialCampaign).toHaveBeenCalledWith(expect.anything(), campaign.id);

    const malformed = await DELETE(new Request("http://localhost/api/admin/trial-campaigns/not-a-uuid", { method: "DELETE" }), { params: Promise.resolve({ campaignId: "not-a-uuid" }) });
    expect(malformed.status).toBe(400);
    expect(mocks.deleteAdminTrialCampaign).toHaveBeenCalledOnce();
  });

  it("rejects malformed campaign IDs before calling a service", async () => {
    const response = await detailGET(new Request("http://localhost/api/admin/trial-campaigns/not-a-uuid"), { params: Promise.resolve({ campaignId: "not-a-uuid" }) });
    expect(response.status).toBe(400);
    expect(mocks.getAdminTrialCampaign).not.toHaveBeenCalled();
  });
});
