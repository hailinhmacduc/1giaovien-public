import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createServerSupabase: vi.fn(), getUser: vi.fn(), entitlement: vi.fn(), load: vi.fn() }));
vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/licensing/account-entitlement.js", () => ({ getAccountEntitlement: mocks.entitlement }));
vi.mock("../lib/dashboard/today.js", () => ({ loadDashboardToday: mocks.load }));

import { GET } from "../app/api/dashboard/today/route.js";

const request = (query = "") => new Request(`https://x/api/dashboard/today${query}`);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createServerSupabase.mockResolvedValue({ auth: { getUser: mocks.getUser } });
  mocks.entitlement.mockResolvedValue({ hasAccess: true });
  mocks.load.mockResolvedValue({ today: "2026-09-15" });
});

describe("GET /api/dashboard/today", () => {
  it("answers 401 when the request has no session, even though Supabase reports it as an auth error", async () => {
    const missing = Object.assign(new Error("Auth session missing!"), { name: "AuthSessionMissingError", status: 400 });
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: missing });
    const response = await GET(request());
    expect(response.status).toBe(401);
    expect(mocks.load).not.toHaveBeenCalled();
  });

  it("keeps a real auth backend failure as 500", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: Object.assign(new Error("fetch failed"), { name: "AuthRetryableFetchError", status: 0 }) });
    expect((await GET(request())).status).toBe(500);
  });

  it("gates on the subscription before loading, then passes the chosen homeroom class", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: "u1" } }, error: null });
    mocks.entitlement.mockResolvedValueOnce({ hasAccess: false });
    expect((await GET(request())).status).toBe(402);
    expect(mocks.load).not.toHaveBeenCalled();

    const response = await GET(request("?class=c1"));
    expect(response.status).toBe(200);
    expect(mocks.load).toHaveBeenCalledWith(expect.anything(), "u1", { homeroomClassId: "c1" });
  });
});
