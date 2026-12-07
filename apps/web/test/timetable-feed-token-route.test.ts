import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createServerSupabase: vi.fn(),
  getActiveFeedToken: vi.fn(),
  reissueFeedToken: vi.fn(),
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/timetable/feed-token.js", () => ({
  getActiveFeedToken: mocks.getActiveFeedToken,
  reissueFeedToken: mocks.reissueFeedToken,
}));

import { GET, POST } from "../app/api/timetable/feed-token/route.js";

const TOKEN = { token: "abc123", createdAt: "2026-09-08T00:00:00.000Z", lastFetchedAt: null };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createServerSupabase.mockResolvedValue({
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "user-1" } }, error: null }) },
  });
});

function req(method: "GET" | "POST"): Request {
  return new Request("http://localhost/api/timetable/feed-token", { method });
}

describe("GET /api/timetable/feed-token", () => {
  it("returns the active token via the read-only lookup, without ever writing one", async () => {
    mocks.getActiveFeedToken.mockResolvedValue(TOKEN);
    const response = await GET(req("GET"));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      token: "abc123", url: "http://localhost/api/timetable/feed/abc123/lich-day.ics",
    });
    expect(mocks.getActiveFeedToken).toHaveBeenCalledWith(expect.anything(), "user-1");
    expect(mocks.reissueFeedToken).not.toHaveBeenCalled();
  });

  // The bug this guards against: a GET (including a stray browser prefetch,
  // or simply opening then closing the sync dialog) must never leave a live
  // feed URL behind that the teacher never asked to create.
  it("returns a null-shaped body when the teacher has no token yet, and never mints one", async () => {
    mocks.getActiveFeedToken.mockResolvedValue(null);
    const response = await GET(req("GET"));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      token: null, url: null, createdAt: null, lastFetchedAt: null,
    });
    expect(mocks.reissueFeedToken).not.toHaveBeenCalled();
  });
});

describe("POST /api/timetable/feed-token", () => {
  it("is the only path that mints — revokes and reissues via the rotating function", async () => {
    mocks.reissueFeedToken.mockResolvedValue(TOKEN);
    const response = await POST(req("POST"));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ token: "abc123" });
    expect(mocks.reissueFeedToken).toHaveBeenCalledWith(expect.anything(), "user-1");
    expect(mocks.getActiveFeedToken).not.toHaveBeenCalled();
  });
});
