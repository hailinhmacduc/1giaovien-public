import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createServerSupabase: vi.fn(),
  createServiceSupabase: vi.fn(),
  insert: vi.fn(),
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: mocks.createServiceSupabase }));

import { POST } from "../app/api/analytics/page-view/route.js";

describe("page-view telemetry route", () => {
  beforeEach(() => {
    mocks.createServerSupabase.mockReset();
    mocks.createServiceSupabase.mockReset();
    mocks.insert.mockReset();
    mocks.createServerSupabase.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "user-1" } } }) } });
    mocks.insert.mockResolvedValue({ error: null });
    mocks.createServiceSupabase.mockReturnValue({ from: vi.fn().mockReturnValue({ insert: mocks.insert }) });
  });

  it("resolves the authenticated user server-side and stores the real request dimensions", async () => {
    const response = await POST(new Request("https://1giaovien.example/api/analytics/page-view", {
      method: "POST",
      headers: {
        referer: "https://www.google.com/search?q=1giaovien",
        "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile",
        "content-type": "application/json",
      },
      body: JSON.stringify({ path: "/lesson-plan", sessionId: "session-123456" }),
    }));

    expect(response.status).toBe(204);
    expect(mocks.insert).toHaveBeenCalledWith({
      session_id: "session-123456",
      user_id: "user-1",
      path: "/lesson-plan",
      source: "search",
      device: "mobile",
    });
  });

  it("ignores malformed events instead of writing fabricated rows", async () => {
    const response = await POST(new Request("https://1giaovien.example/api/analytics/page-view", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "lesson-plan", sessionId: "short" }),
    }));

    expect(response.status).toBe(204);
    expect(mocks.insert).not.toHaveBeenCalled();
  });
});
