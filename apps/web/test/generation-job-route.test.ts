import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createServerSupabase: vi.fn(),
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));

import { GET } from "../app/api/jobs/[jobId]/route.js";

const run = {
  status: "generating",
  stage: "generating",
  error_code: null,
  created_at: "2026-08-31T08:00:00.000Z",
  updated_at: "2026-08-31T08:01:00.000Z",
};

function authenticatedRlsClient() {
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    maybeSingle: vi.fn(async () => ({ data: run, error: null })),
  };
  const from = vi.fn(() => query);
  return {
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: "teacher-1" } } })) },
    from,
    query,
  };
}

describe("GET /api/jobs/[jobId]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("maps the RLS-visible run timestamps exactly into the polling contract", async () => {
    const rlsClient = authenticatedRlsClient();
    mocks.createServerSupabase.mockResolvedValue(rlsClient);

    const response = await GET(new Request("http://localhost/api/jobs/run-1"), { params: Promise.resolve({ jobId: "run-1" }) });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      status: "generating",
      stage: "generating",
      createdAt: "2026-08-31T08:00:00.000Z",
      stageUpdatedAt: "2026-08-31T08:01:00.000Z",
    });
    expect(mocks.createServerSupabase).toHaveBeenCalledOnce();
    expect(rlsClient.from).toHaveBeenCalledWith("generation_runs");
    expect(rlsClient.query.select).toHaveBeenCalledWith("status, stage, error_code, created_at, updated_at");
    expect(rlsClient.query.eq).toHaveBeenCalledWith("id", "run-1");
  });
});
