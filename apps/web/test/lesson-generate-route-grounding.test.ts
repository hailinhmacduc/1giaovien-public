import { beforeEach, describe, expect, it, vi } from "vitest";

const ids = {
  user: "11111111-1111-4111-8111-111111111111",
  organization: "22222222-2222-4222-8222-222222222222",
  lessonPlan: "33333333-3333-4333-8333-333333333333",
  subject: "44444444-4444-4444-8444-444444444444",
  textbook: "55555555-5555-4555-8555-555555555555",
  edition: "66666666-6666-4666-8666-666666666666",
  lesson: "77777777-7777-4777-8777-777777777777",
};

const groundingPack = {
  schemaVersion: "grounding-pack-v1" as const,
  scope: {
    gradeId: 2,
    subjectId: ids.subject,
    editionId: ids.edition,
    textbookLessonId: ids.lesson,
  },
  textbookLabel: "Toán 2 – Các số đến 100",
  lessonTitle: "Các số đến 100",
  pageStart: 1,
  pageEnd: 4,
  evidence: [{
    ref: "T1",
    kind: "text" as const,
    sourceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    chunkId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    assetId: null,
    editionId: ids.edition,
    pageStart: 1,
    pageEnd: 1,
    contentHash: "a".repeat(64),
    headingPath: ["Các số đến 100"],
    text: "Các số đến 100 gồm số có một chữ số và số có hai chữ số.",
    label: null,
    caption: null,
  }],
};

const mocks = vi.hoisted(() => ({
  serverFrom: vi.fn(),
  serviceFrom: vi.fn(),
  resolveGroundingPack: vi.fn(),
  startGeneration: vi.fn(),
  generateQueue: vi.fn(),
  assertEntitlement: vi.fn(),
  consumeQuota: vi.fn(),
  refundQuota: vi.fn(),
}));

vi.mock("../lib/supabase/server.js", () => ({
  createServerSupabase: vi.fn(async () => ({
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: ids.user } } })) },
    from: mocks.serverFrom,
  })),
}));

vi.mock("../lib/supabase/service.js", () => ({
  createServiceSupabase: vi.fn(() => ({ from: mocks.serviceFrom })),
}));

vi.mock("../lib/queue.js", () => ({
  generateQueue: mocks.generateQueue,
}));

vi.mock("../lib/lessons/start-generation.js", () => ({
  startGeneration: mocks.startGeneration,
}));

vi.mock("../lib/billing/service.js", () => ({
  assertEntitlement: mocks.assertEntitlement,
  consumeQuota: mocks.consumeQuota,
  refundQuota: mocks.refundQuota,
}));

vi.mock("@soanday/db", () => ({
  resolveGroundingPack: mocks.resolveGroundingPack,
  GroundingUnavailableError: class GroundingUnavailableError extends Error {
    constructor(readonly code: string) {
      super(code);
      this.name = "GroundingUnavailableError";
    }
  },
}));

import { POST } from "../app/api/lesson-plans/[id]/generate/route.js";

function singleRowQuery(data: unknown) {
  const chain = {
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    order: vi.fn(() => chain),
    limit: vi.fn(() => chain),
    maybeSingle: vi.fn(async () => ({ data, error: null })),
  };
  return chain;
}

function request() {
  return new Request("http://localhost/api/lesson-plans/33333333-3333-4333-8333-333333333333/generate", {
    method: "POST",
    headers: { "Idempotency-Key": "gen:retry:1" },
  });
}

describe("lesson generation route grounded-source preflight", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.assertEntitlement.mockResolvedValue({ subscription: { id: "subscription-1" } });
    mocks.consumeQuota.mockResolvedValue(undefined);
    mocks.refundQuota.mockResolvedValue(undefined);
    mocks.resolveGroundingPack.mockResolvedValue(groundingPack);
    mocks.generateQueue.mockReturnValue({});
    mocks.startGeneration.mockResolvedValue({ jobId: "88888888-8888-4888-8888-888888888888" });
    mocks.serverFrom.mockReturnValue(singleRowQuery({
      id: ids.lessonPlan,
      organization_id: ids.organization,
      title: "Các số đến 100",
      grade_id: 2,
      subject_id: ids.subject,
      input_config: {
        topic: "Đọc và viết số",
        outcomes: [{ text_vi: "Đọc và viết được các số đến 100", source: "manual" }],
        textbookScope: {
          gradeId: 2,
          subjectId: ids.subject,
          editionId: ids.edition,
          textbookLessonId: ids.lesson,
        },
      },
    }));
    const rows = new Map<string, unknown>([
      ["textbook_editions", {
        id: ids.edition,
        textbook_id: ids.textbook,
        content_status: "review",
        rights_status: "licensed",
        active_ingestion_run_id: "99999999-9999-4999-8999-999999999999",
      }],
      ["textbooks", { id: ids.textbook, grade_id: 2, subject_id: ids.subject }],
      ["textbook_lessons", {
        id: ids.lesson,
        edition_id: ids.edition,
        chapter_title: "Số học",
        lesson_code: "1",
        lesson_title: "Các số đến 100",
        page_start: 1,
        page_end: 4,
      }],
    ]);
    mocks.serviceFrom.mockImplementation((table: string) => singleRowQuery(rows.get(table) ?? null));
  });

  it("rejects a mismatching draft scope before full preflight or quota consumption", async () => {
    mocks.serverFrom.mockReturnValue(singleRowQuery({
      id: ids.lessonPlan,
      organization_id: ids.organization,
      title: "Các số đến 100",
      grade_id: 2,
      subject_id: ids.subject,
      input_config: {
        textbookScope: { ...groundingPack.scope, gradeId: 3 },
      },
    }));

    const response = await POST(request(), { params: Promise.resolve({ id: ids.lessonPlan }) });

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({ error: "needs_sgk_source" });
    expect(mocks.resolveGroundingPack).not.toHaveBeenCalled();
    expect(mocks.consumeQuota).not.toHaveBeenCalled();
    expect(mocks.startGeneration).not.toHaveBeenCalled();
  });

  it("does not consume quota or enqueue when full source hydration rejects an eligible catalog row", async () => {
    mocks.resolveGroundingPack.mockRejectedValue(Object.assign(new Error("lesson_not_published"), {
      name: "GroundingUnavailableError",
      code: "lesson_not_published",
    }));

    const response = await POST(request(), { params: Promise.resolve({ id: ids.lessonPlan }) });

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({ error: "needs_sgk_source" });
    expect(mocks.resolveGroundingPack).toHaveBeenCalledTimes(1);
    expect(mocks.consumeQuota).not.toHaveBeenCalled();
    expect(mocks.startGeneration).not.toHaveBeenCalled();
  });

  it("consumes quota and enqueues the exact verified snapshot", async () => {
    const response = await POST(request(), { params: Promise.resolve({ id: ids.lessonPlan }) });

    expect(response.status).toBe(202);
    await expect(response.json()).resolves.toEqual({ jobId: "88888888-8888-4888-8888-888888888888" });
    expect(mocks.resolveGroundingPack).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      scope: groundingPack.scope,
      query: expect.stringContaining("Các số đến 100"),
      allowSystemGrounding: expect.any(Boolean),
    }));
    expect(mocks.consumeQuota).toHaveBeenCalledTimes(1);
    expect(mocks.startGeneration).toHaveBeenCalledTimes(1);
    expect(mocks.startGeneration).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({
      groundingPack,
    }));
    expect(mocks.consumeQuota.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.startGeneration.mock.invocationCallOrder[0]!,
    );
  });

  it("returns a retryable source-service error without consuming quota", async () => {
    mocks.resolveGroundingPack.mockRejectedValue(new Error("database connection terminated"));

    const response = await POST(request(), { params: Promise.resolve({ id: ids.lessonPlan }) });

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({ error: "grounding_temporarily_unavailable" });
    expect(mocks.resolveGroundingPack).toHaveBeenCalledTimes(3);
    expect(mocks.consumeQuota).not.toHaveBeenCalled();
    expect(mocks.startGeneration).not.toHaveBeenCalled();
  });

  it("refunds the reservation if the queue start fails after quota consumption", async () => {
    mocks.startGeneration.mockRejectedValue(new Error("redis unavailable"));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const response = await POST(request(), { params: Promise.resolve({ id: ids.lessonPlan }) });

    expect(response.status).toBe(500);
    expect(mocks.consumeQuota).toHaveBeenCalledTimes(1);
    expect(mocks.refundQuota).toHaveBeenCalledTimes(1);
    expect(mocks.refundQuota).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      idempotencyKey: `lesson:${ids.lessonPlan}:gen:retry:1`,
      resourceId: ids.lessonPlan,
    }));
    errorSpy.mockRestore();
  });

  it("keeps freeform generation unchanged and does not manufacture a grounding snapshot", async () => {
    mocks.serverFrom.mockReturnValue(singleRowQuery({
      id: ids.lessonPlan,
      organization_id: ids.organization,
      title: "Một tiết học tự soạn",
      grade_id: 2,
      subject_id: ids.subject,
      input_config: { description: "Giáo viên tự mô tả nội dung" },
    }));

    const response = await POST(request(), { params: Promise.resolve({ id: ids.lessonPlan }) });

    expect(response.status).toBe(202);
    expect(mocks.resolveGroundingPack).not.toHaveBeenCalled();
    expect(mocks.consumeQuota).toHaveBeenCalledTimes(1);
    expect(mocks.startGeneration).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      organizationId: ids.organization,
      userId: ids.user,
      lessonPlanId: ids.lessonPlan,
      idempotencyKey: "gen:retry:1",
    });
  });
});
