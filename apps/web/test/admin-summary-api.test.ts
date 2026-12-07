import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ access: vi.fn(), service: vi.fn(), rpc: vi.fn() }));
vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: async () => ({}) }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: mocks.service }));
vi.mock("../lib/admin/admin-access.js", () => ({ getAdminPanelApiAccess: mocks.access }));
import { GET } from "../app/api/admin/summary/route.js";
import { invalidateAdminReads } from "../lib/admin/admin-read-cache.js";

beforeEach(() => {
  invalidateAdminReads(); vi.clearAllMocks();
  mocks.access.mockResolvedValue({ access: { userId: "actor-one", role: "content_reviewer" } });
  mocks.service.mockReturnValue({ rpc: mocks.rpc });
  mocks.rpc.mockImplementation(async (name: string) => ({ data: name === "admin_traffic_summary" ? { points: [], sources: [], totals: { users: 1, sessions: 125 }, devices: [], averageSessionSeconds: null } : name === "admin_ai_summary" ? { totalTokens: 0, totalRequests: 0, providers: [], users: [] } : [], error: null }));
});

it("reauthorizes every read even when the same actor has a warm summary", async () => {
  const request = new Request("https://app.test/api/admin/summary?surface=traffic&range=today");
  expect((await GET(request)).status).toBe(200);
  expect((await GET(request)).status).toBe(200);
  expect(mocks.access).toHaveBeenCalledTimes(2);
  expect(mocks.rpc).toHaveBeenCalledTimes(3);
  mocks.access.mockResolvedValue({ error: "forbidden" });
  const calls = mocks.service.mock.calls.length;
  expect((await GET(request)).status).toBe(403);
  expect(mocks.service).toHaveBeenCalledTimes(calls);
});

it("separates identities and surfaces and retries unavailable summaries", async () => {
  const request = new Request("https://app.test/api/admin/summary?surface=traffic&range=today");
  await GET(request);
  mocks.access.mockResolvedValue({ access: { userId: "actor-two", role: "content_admin" } });
  mocks.rpc.mockResolvedValueOnce({ data: null, error: new Error("unavailable") });
  const failed = await GET(request);
  expect(failed.status).toBe(503);
  expect(await failed.json()).toEqual({ error: "admin_summary_unavailable" });
  expect((await GET(request)).status).toBe(200);
  expect(mocks.rpc).toHaveBeenCalledTimes(9);
});
