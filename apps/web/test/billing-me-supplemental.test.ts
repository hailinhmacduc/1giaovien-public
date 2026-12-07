import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ auth: vi.fn(), billing: vi.fn(), referral: vi.fn() }));
vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: async () => ({ auth: { getUser: mocks.auth } }) }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: () => ({}) }));
vi.mock("../lib/billing/service.js", () => ({ getBillingMe: mocks.billing, getReferralCodeForAppShell: mocks.referral }));
import { GET } from "../app/api/billing/me/route.js";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.mockResolvedValue({ data: { user: { id: "teacher-a" } }, error: null });
  mocks.billing.mockResolvedValue({ plan: "PRO", quotas: [{ meterKey: "lesson_plan_ai", remaining: 8 }] });
  mocks.referral.mockResolvedValue("1GV-TEACHER");
});
describe("billing supplemental shell response", () => {
  it("includes optional referral on the explicit initial request only", async () => {
    const response = await GET(new Request("https://app.test/api/billing/me?includeReferral=1"));
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ subscription: { plan: "PRO", quotas: [{ meterKey: "lesson_plan_ai", remaining: 8 }] }, referralCode: "1GV-TEACHER" });
    expect(mocks.referral).toHaveBeenCalledWith(expect.anything(), "teacher-a");
    mocks.referral.mockClear();
    expect(await (await GET(new Request("https://app.test/api/billing/me"))).json()).not.toHaveProperty("referralCode");
    expect(mocks.referral).not.toHaveBeenCalled();
  });

  it("keeps quotas available when the optional referral read rejects", async () => {
    mocks.referral.mockRejectedValue(new Error("referral unavailable"));
    const response = await GET(new Request("https://app.test/api/billing/me?includeReferral=1"));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ subscription: { plan: "PRO", quotas: [{ remaining: 8 }] }, referralCode: null });
  });

  it("rejects current auth errors without reading supplemental data", async () => {
    mocks.auth.mockResolvedValue({ data: { user: { id: "teacher-a" } }, error: { message: "invalid session" } });
    expect((await GET(new Request("https://app.test/api/billing/me?includeReferral=1"))).status).toBe(401);
    expect(mocks.billing).not.toHaveBeenCalled();
    expect(mocks.referral).not.toHaveBeenCalled();
  });
});
