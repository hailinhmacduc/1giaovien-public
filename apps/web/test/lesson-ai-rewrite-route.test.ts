import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";

const ids = {
  user: "11111111-1111-4111-8111-111111111111",
  organization: "22222222-2222-4222-8222-222222222222",
  lesson: "33333333-3333-4333-8333-333333333333",
  version: "44444444-4444-4444-8444-444444444444",
  action: "55555555-5555-4555-8555-555555555555",
  run: "66666666-6666-4666-8666-666666666666",
};

const mocks = vi.hoisted(() => ({
  createServerSupabase: vi.fn(),
  createServiceSupabase: vi.fn(),
  assertEntitlement: vi.fn(),
  consumeQuota: vi.fn(),
  refundQuota: vi.fn(),
  startLessonRewrite: vi.fn(),
  findLessonRewriteReplay: vi.fn(),
  lessonRewriteQueue: vi.fn(),
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: mocks.createServiceSupabase }));
vi.mock("../lib/billing/service.js", () => ({
  assertEntitlement: mocks.assertEntitlement,
  consumeQuota: mocks.consumeQuota,
  refundQuota: mocks.refundQuota,
}));
vi.mock("../lib/lessons/start-lesson-rewrite.js", () => ({
  normalizeRewriteInstruction(value: unknown) {
    if (typeof value !== "string" || value.trim().length === 0 || value.trim().length > 2_000) {
      const error = new Error("invalid_lesson_rewrite_request");
      error.name = "InvalidLessonRewriteRequestError";
      throw error;
    }
    return value.trim();
  },
  InvalidLessonRewriteRequestError: class InvalidLessonRewriteRequestError extends Error {},
  LessonRewriteStartError: class LessonRewriteStartError extends Error {},
  startLessonRewrite: mocks.startLessonRewrite,
  findLessonRewriteReplay: mocks.findLessonRewriteReplay,
  lessonRewriteRequestHash(input: unknown) {
    return createHash("sha256").update(JSON.stringify(input)).digest("hex");
  },
}));
vi.mock("../lib/queue.js", () => ({ lessonRewriteQueue: mocks.lessonRewriteQueue }));

import { POST } from "../app/api/lesson-plans/[id]/ai-rewrite/route.js";

function lessonQuery(data: unknown, error: unknown = null) {
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    maybeSingle: vi.fn(async () => ({ data, error })),
  };
  return query;
}

function fullLesson(overrides: Record<string, unknown> = {}) {
  return {
    id: ids.lesson,
    organization_id: ids.organization,
    owner_user_id: ids.user,
    current_version_id: ids.version,
    working_content: {
      schemaVersion: "lesson-plan-v2",
      metadata: { title: "Bài học", grade: 3, subject: "Toán", durationMinutes: 40 },
      objectives: {
        knowledge: ["Củng cố kiến thức trọng tâm."],
        competencies: {
          general: [{ name: "Tự chủ", text: "Tự hoàn thành nhiệm vụ." }],
          specific: [{ name: "Tư duy", text: "Giải thích được cách làm." }],
        },
        qualities: [{ name: "Chăm chỉ", text: "Tích cực học tập." }],
      },
      materials: { teacher: ["Bảng phụ"], students: ["Vở ghi"] },
      activities: [{
        id: "hd1", title: "Khởi động", phase: "khoi_dong", durationMinutes: 5,
        objective: ["Tạo hứng thú."], content: ["Trò chơi ngắn."], product: ["Câu trả lời."],
        organization: {
          transfer: ["Nêu luật chơi."], perform: ["Học sinh tham gia."],
          report: ["Học sinh trả lời."], conclude: ["Giáo viên dẫn vào bài."],
        },
        sourceRefs: [],
      }],
      citations: [],
      assumptions: [],
    },
    working_schema_version: "lesson-plan-v2",
    working_revision: 7,
    status: "ready",
    deleted_at: null,
    ...overrides,
  };
}

function request(body: unknown = { instruction: "  Viết lại phần luyện tập. ", expectedRevision: 7 }, idempotencyKey = ids.action) {
  return new Request(`http://localhost/api/lesson-plans/${ids.lesson}/ai-rewrite`, {
    method: "POST",
    headers: { "content-type": "application/json", "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(body),
  });
}

function streamingRequest(chunks: Uint8Array[], onCancel: () => void) {
  let index = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks[index++];
      if (chunk) controller.enqueue(chunk);
      else controller.close();
    },
    cancel: onCancel,
  });
  return new Request(`http://localhost/api/lesson-plans/${ids.lesson}/ai-rewrite`, {
    method: "POST",
    headers: { "content-type": "application/json", "Idempotency-Key": ids.action },
    body,
    duplex: "half",
  } as RequestInit & { duplex: "half" });
}

describe("POST /api/lesson-plans/[id]/ai-rewrite", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createServerSupabase.mockResolvedValue({
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: ids.user } } })) },
      from: vi.fn(() => lessonQuery(fullLesson())),
    });
    mocks.createServiceSupabase.mockReturnValue({});
    mocks.assertEntitlement.mockResolvedValue({ subscription: { id: "subscription-1" } });
    mocks.consumeQuota.mockResolvedValue({ ok: true, duplicate: false });
    mocks.refundQuota.mockResolvedValue({ ok: true });
    mocks.lessonRewriteQueue.mockReturnValue({});
    mocks.startLessonRewrite.mockResolvedValue({ jobId: ids.run, duplicate: false });
    mocks.findLessonRewriteReplay.mockResolvedValue(null);
  });

  it("hides a foreign lesson before entitlement or quota can leak or spend anything", async () => {
    mocks.createServerSupabase.mockResolvedValue({
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: ids.user } } })) },
      from: vi.fn(() => lessonQuery(null)),
    });

    const response = await POST(request(), { params: Promise.resolve({ id: ids.lesson }) });

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ error: "not_found" });
    expect(mocks.assertEntitlement).not.toHaveBeenCalled();
    expect(mocks.consumeQuota).not.toHaveBeenCalled();
  });

  it("rejects invalid prompt before entitlement or quota consumption", async () => {
    const response = await POST(request({ instruction: "  " }), { params: Promise.resolve({ id: ids.lesson }) });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid_request" });
    expect(mocks.assertEntitlement).not.toHaveBeenCalled();
    expect(mocks.consumeQuota).not.toHaveBeenCalled();
  });

  it("rejects unknown request fields before entitlement or quota consumption", async () => {
    const response = await POST(request({
      instruction: "Viết lại phần luyện tập.",
      expectedRevision: 7,
      provider: "must-not-cross-the-route",
    }), { params: Promise.resolve({ id: ids.lesson }) });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid_request" });
    expect(mocks.assertEntitlement).not.toHaveBeenCalled();
    expect(mocks.consumeQuota).not.toHaveBeenCalled();
  });

  it("stops reading and rejects a raw request body over the explicit 16 KiB byte cap", async () => {
    const cancelled = vi.fn();
    const chunks = [new Uint8Array(9_000), new Uint8Array(9_000), new Uint8Array(9_000)];

    const response = await POST(streamingRequest(chunks, cancelled), {
      params: Promise.resolve({ id: ids.lesson }),
    });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid_request" });
    expect(cancelled).toHaveBeenCalledOnce();
    expect(mocks.assertEntitlement).not.toHaveBeenCalled();
    expect(mocks.consumeQuota).not.toHaveBeenCalled();
  });

  it("rejects a lesson without a current version before quota consumption", async () => {
    mocks.createServerSupabase.mockResolvedValue({
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: ids.user } } })) },
      from: vi.fn(() => lessonQuery(fullLesson({ current_version_id: null }))),
    });

    const response = await POST(request(), { params: Promise.resolve({ id: ids.lesson }) });

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({ error: "revision_conflict" });
    expect(mocks.consumeQuota).not.toHaveBeenCalled();
  });

  it("does not reserve quota when local revision is not a non-negative integer", async () => {
    mocks.createServerSupabase.mockResolvedValue({
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: ids.user } } })) },
      from: vi.fn(() => lessonQuery(fullLesson({ working_revision: -1 }))),
    });

    const response = await POST(request(), { params: Promise.resolve({ id: ids.lesson }) });

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({ error: "revision_conflict" });
    expect(mocks.consumeQuota).not.toHaveBeenCalled();
  });

  it("rejects a stale submitted revision before entitlement, quota, or start", async () => {
    const response = await POST(request({ instruction: "Viết lại phần luyện tập.", expectedRevision: 6 }), { params: Promise.resolve({ id: ids.lesson }) });

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({ error: "revision_conflict" });
    expect(mocks.assertEntitlement).not.toHaveBeenCalled();
    expect(mocks.consumeQuota).not.toHaveBeenCalled();
    expect(mocks.startLessonRewrite).not.toHaveBeenCalled();
  });

  it("atomically reserves quota with the durable run only after preflight and returns a poll URL", async () => {
    const response = await POST(request(), { params: Promise.resolve({ id: ids.lesson }) });

    expect(response.status).toBe(202);
    await expect(response.json()).resolves.toEqual({
      jobId: ids.run,
      statusUrl: `/api/jobs/${ids.run}`,
    });
    expect(mocks.consumeQuota).not.toHaveBeenCalled();
    expect(mocks.startLessonRewrite).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      organizationId: ids.organization,
      userId: ids.user,
      lessonPlanId: ids.lesson,
      baseVersionId: ids.version,
      expectedRevision: 7,
      instruction: "Viết lại phần luyện tập.",
      idempotencyKey: ids.action,
      subscriptionId: "subscription-1",
    });
  });

  it("accepts a full 2,000-character Vietnamese instruction within the bounded body", async () => {
    const instruction = "ắ".repeat(2_000);
    const response = await POST(request({ instruction, expectedRevision: 7 }), {
      params: Promise.resolve({ id: ids.lesson }),
    });

    expect(response.status).toBe(202);
    expect(mocks.startLessonRewrite).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ instruction }));
  });

  it("canonicalizes mixed-case action and path UUIDs into one quota and replay identity", async () => {
    const canonicalLesson = "abcdefab-cdef-4abc-8def-abcdefabcdef";
    const canonicalAction = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const upperAction = canonicalAction.toUpperCase();
    const upperLesson = canonicalLesson.toUpperCase();
    mocks.createServerSupabase.mockResolvedValue({
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: ids.user } } })) },
      from: vi.fn(() => lessonQuery(fullLesson({ id: canonicalLesson }))),
    });
    const first = await POST(request(undefined, upperAction), { params: Promise.resolve({ id: upperLesson }) });

    expect(first.status).toBe(202);
    expect(mocks.findLessonRewriteReplay).toHaveBeenCalledWith(expect.anything(), {
      organizationId: ids.organization,
      userId: ids.user,
      lessonPlanId: canonicalLesson,
      idempotencyKey: canonicalAction,
    });
    expect(mocks.consumeQuota).not.toHaveBeenCalled();
    expect(mocks.startLessonRewrite).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({
      lessonPlanId: canonicalLesson,
      idempotencyKey: canonicalAction,
      subscriptionId: "subscription-1",
    }));

    mocks.findLessonRewriteReplay.mockResolvedValue({
      runId: ids.run,
      status: "completed",
      baseVersionId: ids.version,
      expectedRevision: 7,
      requestHash: "aacd86fd5e045c78916a618f1bbab86c7cd3ca5fe08b97932913cc5a29fe5e01",
    });
    mocks.startLessonRewrite.mockResolvedValue({ jobId: ids.run, duplicate: true });

    const retry = await POST(request(undefined, canonicalAction), { params: Promise.resolve({ id: canonicalLesson }) });

    expect(retry.status).toBe(202);
    await expect(retry.json()).resolves.toEqual({ jobId: ids.run, statusUrl: `/api/jobs/${ids.run}` });
    expect(mocks.assertEntitlement).toHaveBeenCalledTimes(1);
    expect(mocks.consumeQuota).not.toHaveBeenCalled();
    expect(mocks.startLessonRewrite).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), expect.objectContaining({
      lessonPlanId: canonicalLesson,
      idempotencyKey: canonicalAction,
    }));
  });

  it("does not issue a separate refund when the atomic reservation detects a revision race", async () => {
    mocks.startLessonRewrite.mockRejectedValue(Object.assign(new Error("revision_conflict"), {
      name: "LessonRewriteStartError",
      code: "revision_conflict",
    }));

    const response = await POST(request(), { params: Promise.resolve({ id: ids.lesson }) });

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({ error: "revision_conflict" });
    expect(mocks.consumeQuota).not.toHaveBeenCalled();
    expect(mocks.refundQuota).not.toHaveBeenCalled();
  });

  it("maps an atomic quota exhaustion without leaving a separately consumed event", async () => {
    mocks.startLessonRewrite.mockRejectedValue({
      code: "P0001",
      message: "QUOTA_EXHAUSTED",
      details: JSON.stringify({ reset_at: "2026-10-01T00:00:00Z" }),
    });

    const response = await POST(request(), { params: Promise.resolve({ id: ids.lesson }) });

    expect(response.status).toBe(429);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "QUOTA_EXHAUSTED" } });
    expect(mocks.consumeQuota).not.toHaveBeenCalled();
    expect(mocks.refundQuota).not.toHaveBeenCalled();
  });

  it("does not refund the original action when the same key carries a different body", async () => {
    mocks.startLessonRewrite.mockRejectedValue(Object.assign(new Error("idempotency_conflict"), {
      name: "LessonRewriteStartError",
      code: "idempotency_conflict",
    }));

    const response = await POST(request({ instruction: "Nội dung khác.", expectedRevision: 7 }), { params: Promise.resolve({ id: ids.lesson }) });

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({ error: "idempotency_conflict" });
    expect(mocks.refundQuota).not.toHaveBeenCalled();
  });

  it("replays a successful old action using immutable original fences after the lesson advances", async () => {
    const originalVersion = "77777777-7777-4777-8777-777777777777";
    mocks.createServerSupabase.mockResolvedValue({
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: ids.user } } })) },
      from: vi.fn(() => lessonQuery(fullLesson({
        current_version_id: ids.version,
        working_revision: 8,
      }))),
    });
    mocks.findLessonRewriteReplay.mockResolvedValue({
      runId: ids.run,
      status: "completed",
      baseVersionId: originalVersion,
      expectedRevision: 7,
      requestHash: "59619bc657d7edd29180b57b967b3ba70851e0bb6c89f05308d4d3b73c768217",
    });
    mocks.startLessonRewrite.mockResolvedValue({ jobId: ids.run, duplicate: true });

    const response = await POST(request({ instruction: "Viết lại phần luyện tập.", expectedRevision: 7 }), { params: Promise.resolve({ id: ids.lesson }) });

    expect(response.status).toBe(202);
    expect(mocks.assertEntitlement).not.toHaveBeenCalled();
    expect(mocks.consumeQuota).not.toHaveBeenCalled();
    expect(mocks.startLessonRewrite).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({
      baseVersionId: originalVersion,
      expectedRevision: 7,
    }));
  });
});
