import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createServerSupabase: vi.fn(),
  getQueue: vi.fn(),
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/queue.js", () => ({
  getQueue: mocks.getQueue,
  QUEUE: {
    interactiveFast: "ai.interactive.fast",
    interactiveAuthoring: "ai.interactive.authoring",
  },
}));

import { GET } from "../app/api/ai-jobs/[jobId]/route.js";
import { enqueueInteractiveAi } from "../lib/ai/interactive-jobs.js";
import { requestQueuedAi } from "../lib/ai/poll-interactive-job.js";

const OWNER_ID = "11111111-1111-4111-8111-111111111111";
const FOREIGN_USER_ID = "22222222-2222-4222-8222-222222222222";
const JOB_ID = "ai-fast-33333333-3333-4333-8333-333333333333";
const AUTHORING_JOB_ID = "ai-authoring-55555555-5555-4555-8555-555555555555";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("interactive AI job status route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createServerSupabase.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: OWNER_ID } } }) },
    });
  });

  it("hides a completed valid job from a foreign session", async () => {
    mocks.getQueue.mockReturnValue({
      getJob: vi.fn().mockResolvedValue({
        data: {
          version: 1,
          kind: "homeroom_draft",
          jobId: JOB_ID,
          userId: FOREIGN_USER_ID,
          organizationId: "44444444-4444-4444-8444-444444444444",
          task: "weekly_summary",
          context: { classId: "class-1" },
        },
        getState: vi.fn().mockResolvedValue("completed"),
        returnvalue: { summary: "Không được tiết lộ" },
      }),
    });

    const response = await GET(new Request(`http://localhost/api/ai-jobs/${JOB_ID}`), {
      params: Promise.resolve({ jobId: JOB_ID }),
    });

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ error: "not_found" });
    expect(mocks.getQueue).toHaveBeenCalledWith("ai.interactive.fast");
  });

  it("returns a completed result only to the owning session", async () => {
    mocks.getQueue.mockReturnValue({
      getJob: vi.fn().mockResolvedValue({
        data: {
          version: 1,
          kind: "homeroom_draft",
          jobId: JOB_ID,
          userId: OWNER_ID,
          organizationId: "44444444-4444-4444-8444-444444444444",
          task: "weekly_summary",
          context: { classId: "class-1" },
        },
        getState: vi.fn().mockResolvedValue("completed"),
        returnvalue: { summary: "Lớp học ổn định" },
      }),
    });

    const response = await GET(new Request(`http://localhost/api/ai-jobs/${JOB_ID}`), {
      params: Promise.resolve({ jobId: JOB_ID }),
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      status: "completed",
      result: { summary: "Lớp học ổn định" },
    });
    expect(mocks.getQueue).toHaveBeenCalledWith("ai.interactive.fast");
  });

  it("rejects an oversized completed result without serializing it to the owner", async () => {
    const privateText = `private-${"x".repeat(256 * 1024)}`;
    mocks.getQueue.mockReturnValue({
      getJob: vi.fn().mockResolvedValue({
        data: {
          version: 1,
          kind: "homeroom_draft",
          jobId: JOB_ID,
          userId: OWNER_ID,
          organizationId: "44444444-4444-4444-8444-444444444444",
          task: "weekly_summary",
          context: { classId: "class-1" },
        },
        getState: vi.fn().mockResolvedValue("completed"),
        returnvalue: { draft: privateText },
      }),
    });

    const response = await GET(new Request(`http://localhost/api/ai-jobs/${JOB_ID}`), {
      params: Promise.resolve({ jobId: JOB_ID }),
    });

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toEqual({ error: "invalid_ai_output" });
  });
});

describe("interactive AI enqueue and polling boundary", () => {
  it("enqueues a bounded, retained job and returns its owner-only status URL", async () => {
    const add = vi.fn().mockResolvedValue({ id: JOB_ID });
    mocks.getQueue.mockReturnValue({ add });

    await expect(enqueueInteractiveAi({
      version: 1,
      kind: "homeroom_draft",
      jobId: JOB_ID,
      userId: OWNER_ID,
      organizationId: "44444444-4444-4444-8444-444444444444",
      task: "weekly_summary",
      context: { classId: "class-1" },
    })).resolves.toEqual({ jobId: JOB_ID, statusUrl: `/api/ai-jobs/${JOB_ID}` });

    expect(mocks.getQueue).toHaveBeenCalledWith("ai.interactive.fast");
    expect(add).toHaveBeenCalledWith("homeroom_draft", expect.objectContaining({ jobId: JOB_ID }), {
      jobId: JOB_ID,
      attempts: 3,
      backoff: { type: "exponential", delay: 5_000 },
      removeOnComplete: { age: 900, count: 5_000 },
      removeOnFail: { age: 3_600, count: 5_000 },
    });
  });

  it("selects the authoring queue from an authoring job ID", async () => {
    const add = vi.fn().mockResolvedValue({ id: AUTHORING_JOB_ID });
    mocks.getQueue.mockReturnValue({ add });

    await enqueueInteractiveAi({
      version: 1,
      kind: "worksheet_plan",
      jobId: AUTHORING_JOB_ID,
      userId: OWNER_ID,
      organizationId: "44444444-4444-4444-8444-444444444444",
      context: { worksheetId: "worksheet-1" },
    });

    expect(mocks.getQueue).toHaveBeenCalledWith("ai.interactive.authoring");
    expect(add).toHaveBeenCalledWith("worksheet_plan", expect.objectContaining({ jobId: AUTHORING_JOB_ID }), expect.any(Object));
  });

  it("returns a legacy success response without repeating the mutation request", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ draft: "Sẵn sàng" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(requestQueuedAi<{ draft: string }>("/api/homeroom/draft", { method: "POST" }))
      .resolves.toEqual({ draft: "Sẵn sàng" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("normalizes a rejected mutation fetch to a public interactive-AI error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("network down")));

    await expect(requestQueuedAi("/api/homeroom/draft", { method: "POST" }))
      .rejects.toMatchObject({ name: "InteractiveAiRequestError", code: "ai_unavailable" });
  });

  it("keeps a billing rejection code instead of reporting it as an AI outage", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
      error: { code: "QUOTA_EXHAUSTED", message: "quota" },
    }), { status: 429, headers: { "content-type": "application/json" } })));

    await expect(requestQueuedAi("/api/worksheets", { method: "POST" }))
      .rejects.toMatchObject({ name: "InteractiveAiRequestError", code: "quota_exhausted" });
  });

  it("retries a transient status-network failure without replaying the mutation", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        jobId: JOB_ID,
        statusUrl: `/api/ai-jobs/${JOB_ID}`,
      }), { status: 202, headers: { "content-type": "application/json" } }))
      .mockRejectedValueOnce(new TypeError("poll network down"))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        status: "completed",
        result: { draft: "Phục hồi sau lỗi mạng" },
      }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    const request = requestQueuedAi<{ draft: string }>("/api/homeroom/draft", { method: "POST" });
    await vi.advanceTimersByTimeAsync(4_500);

    await expect(request).resolves.toEqual({ draft: "Phục hồi sau lỗi mạng" });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls.filter(([url, init]) => url === "/api/homeroom/draft" && init?.method === "POST")).toHaveLength(1);
  });

  it("retries a retryable status 5xx response and keeps polling the same job", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        jobId: JOB_ID,
        statusUrl: `/api/ai-jobs/${JOB_ID}`,
      }), { status: 202, headers: { "content-type": "application/json" } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "temporary_upstream" }), {
        status: 503,
        headers: { "content-type": "application/json" },
      }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        status: "completed",
        result: { draft: "Phục hồi sau 503" },
      }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    const request = requestQueuedAi<{ draft: string }>("/api/homeroom/draft", { method: "POST" });
    await vi.advanceTimersByTimeAsync(4_500);

    await expect(request).resolves.toEqual({ draft: "Phục hồi sau 503" });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(fetchMock.mock.calls[2]?.[0]);
  });

  it("normalizes exhausted retryable status failures to the original polling deadline", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-31T08:00:00Z"));
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        jobId: JOB_ID,
        statusUrl: `/api/ai-jobs/${JOB_ID}`,
      }), { status: 202, headers: { "content-type": "application/json" } }))
      .mockRejectedValue(new TypeError("poll network down"));
    vi.stubGlobal("fetch", fetchMock);

    const request = requestQueuedAi("/api/homeroom/draft", { method: "POST" });
    const rejected = expect(request).rejects.toMatchObject({ name: "InteractiveAiRequestError", code: "ai_timeout" });
    await vi.advanceTimersByTimeAsync(6 * 60 * 1_000);

    await rejected;
    expect(fetchMock.mock.calls.filter(([url, init]) => url === "/api/homeroom/draft" && init?.method === "POST")).toHaveLength(1);
  });

  it("normalizes a terminal queued-job failure without replaying the mutation", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        jobId: JOB_ID,
        statusUrl: `/api/ai-jobs/${JOB_ID}`,
      }), { status: 202, headers: { "content-type": "application/json" } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        status: "failed",
        error: "invalid_ai_output",
      }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    const request = requestQueuedAi("/api/homeroom/draft", { method: "POST" });
    const rejected = expect(request).rejects.toMatchObject({
      name: "InteractiveAiRequestError",
      code: "invalid_ai_output",
    });
    await vi.advanceTimersByTimeAsync(1_500);

    await rejected;
    expect(fetchMock.mock.calls.filter(([url, init]) => url === "/api/homeroom/draft" && init?.method === "POST")).toHaveLength(1);
  });

  it("rejects a queued cross-origin status URL before polling it", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      jobId: JOB_ID,
      statusUrl: "https://attacker.example/api/ai-jobs/steal",
    }), {
      status: 202,
      headers: { "content-type": "application/json" },
    }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(requestQueuedAi("/api/homeroom/draft", { method: "POST" }))
      .rejects.toMatchObject({ code: "invalid_interactive_ai_response" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("polls the returned owner-only URL without replaying the mutation", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        jobId: JOB_ID,
        statusUrl: `/api/ai-jobs/${JOB_ID}`,
      }), { status: 202, headers: { "content-type": "application/json" } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        status: "completed",
        result: { draft: "Đã hoàn tất" },
      }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    const request = requestQueuedAi<{ draft: string }>("/api/homeroom/draft", { method: "POST" });
    await vi.advanceTimersByTimeAsync(1_500);

    await expect(request).resolves.toEqual({ draft: "Đã hoàn tất" });
    expect(fetchMock).toHaveBeenNthCalledWith(1, "/api/homeroom/draft", { method: "POST" });
    expect(fetchMock).toHaveBeenNthCalledWith(2, "http://localhost/api/ai-jobs/ai-fast-33333333-3333-4333-8333-333333333333", {
      method: "GET",
      credentials: "same-origin",
    });
  });
});
