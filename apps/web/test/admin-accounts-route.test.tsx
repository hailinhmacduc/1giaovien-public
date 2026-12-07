import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createServerSupabase: vi.fn(),
  createServiceSupabase: vi.fn(),
  requireAdminPanelAccess: vi.fn(),
  listAdminAccounts: vi.fn(),
  listAdminActivationCodes: vi.fn(),
  listAdminTrialCampaigns: vi.fn(),
  AdminAccountsPage: vi.fn(() => null),
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: mocks.createServiceSupabase }));
vi.mock("../lib/admin/admin-access.js", () => ({ requireAdminPanelAccess: mocks.requireAdminPanelAccess }));
vi.mock("../lib/admin/admin-account-service.js", () => ({ listAdminAccountPage: mocks.listAdminAccounts }));
vi.mock("../lib/admin/admin-activation-code-service.js", () => ({ listAdminActivationCodes: mocks.listAdminActivationCodes }));
vi.mock("../lib/admin/admin-trial-campaign-service.js", () => ({ listAdminTrialCampaigns: mocks.listAdminTrialCampaigns }));
vi.mock("../components/admin/admin-accounts-page.js", () => ({ AdminAccountsPage: mocks.AdminAccountsPage }));

import AdminAccountsRoute from "../app/admin/accounts/page.js";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createServerSupabase.mockResolvedValue({});
  mocks.createServiceSupabase.mockReturnValue({});
  mocks.requireAdminPanelAccess.mockResolvedValue({ userId: "admin-1", role: "content_admin", canManagePlatform: true, canIssueActivationCodes: true });
  mocks.listAdminAccounts.mockResolvedValue({ accounts: [], total: 0, page: 1, pageSize: 20, summary: { total: 0, active: 0, needsAttention: 0 } });
  mocks.listAdminActivationCodes.mockResolvedValue([]);
  mocks.listAdminTrialCampaigns.mockResolvedValue({ campaigns: [], page: 1, pageSize: 20, total: 0 });
});

describe("Admin accounts server route", () => {
  it("loads campaign summaries after the Admin guard and passes them to the client page", async () => {
    const result = await AdminAccountsRoute();

    expect(result).toBeTruthy();
    expect(mocks.requireAdminPanelAccess.mock.invocationCallOrder[0]).toBeLessThan(mocks.listAdminTrialCampaigns.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY);
    expect(mocks.listAdminTrialCampaigns).toHaveBeenCalledWith(expect.anything(), { page: 1, pageSize: 20 });
    expect((result as { props?: unknown }).props).toEqual(expect.objectContaining({ trialCampaigns: [], trialCampaignTotal: 0, trialCampaignPage: 1, trialCampaignPageSize: 20 }));
  });

  it("does not let a reviewer issue activation codes", async () => {
    mocks.requireAdminPanelAccess.mockResolvedValue({ userId: "reviewer-1", role: "content_reviewer", canManagePlatform: false, canIssueActivationCodes: false });

    const result = await AdminAccountsRoute();

    expect((result as { props?: unknown }).props).toEqual(expect.objectContaining({ canManagePlatform: false, canIssueActivationCodes: false }));
  });
});
