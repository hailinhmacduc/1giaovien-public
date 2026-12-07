import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createServerSupabase: vi.fn(), auth: vi.fn(), loadActivityStats: vi.fn() }));
vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/dashboard/activity-stats.js", async () => {
  const actual = await vi.importActual<typeof import("../lib/dashboard/activity-stats.js")>("../lib/dashboard/activity-stats.js");
  return { ...actual, loadActivityStats: mocks.loadActivityStats };
});

import { GET } from "../app/api/dashboard/activity/route.js";

const STATS = { days: 7, total: 0, previousTotal: 0, changePercent: null, lifetimeTotal: 0, series: [], subject: null, grade: null };

beforeEach(() => {
  mocks.auth.mockReset();
  mocks.auth.mockResolvedValue({ data: { user: { id: "teacher-1" } }, error: null });
  mocks.createServerSupabase.mockReset();
  mocks.createServerSupabase.mockResolvedValue({ auth: { getUser: mocks.auth } });
  mocks.loadActivityStats.mockReset();
  mocks.loadActivityStats.mockResolvedValue(STATS);
});

describe("GET /api/dashboard/activity", () => {
  it("loads the stats for the signed-in teacher over the requested range", async () => {
    const response = await GET(new Request("https://1giaovien.example/api/dashboard/activity?days=30"));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(STATS);
    expect(mocks.loadActivityStats).toHaveBeenCalledWith(expect.anything(), "teacher-1", 30);
  });

  it("falls back to 7 days rather than trusting an arbitrary range", async () => {
    await GET(new Request("https://1giaovien.example/api/dashboard/activity?days=9999"));
    expect(mocks.loadActivityStats).toHaveBeenCalledWith(expect.anything(), "teacher-1", 7);
  });

  it("returns 401 before touching any table when the request has no user", async () => {
    mocks.auth.mockResolvedValue({ data: { user: null }, error: null });
    const response = await GET(new Request("https://1giaovien.example/api/dashboard/activity"));
    expect(response.status).toBe(401);
    expect(mocks.loadActivityStats).not.toHaveBeenCalled();
  });

  it("reports a load failure instead of an empty chart", async () => {
    mocks.loadActivityStats.mockRejectedValue(new Error("boom"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await GET(new Request("https://1giaovien.example/api/dashboard/activity"));
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: "internal_error" });
    spy.mockRestore();
  });
});
