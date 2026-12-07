import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requirePlatformRole: vi.fn(),
  worklist: vi.fn(),
  submit: vi.fn(),
}));

vi.mock("../lib/supabase/server.js", () => ({
  createServerSupabase: vi.fn(async () => ({})),
}));

vi.mock("../lib/textbooks/platform-auth.js", () => ({
  PlatformAccessError: class PlatformAccessError extends Error {
    constructor(readonly code: string) {
      super(code);
    }
  },
  requirePlatformRole: mocks.requirePlatformRole,
}));

vi.mock("../lib/textbooks/lesson-scope-review.js", () => ({
  TextbookLessonScopeReviewError: class TextbookLessonScopeReviewError extends Error {
    constructor(readonly code: string) {
      super(code);
    }
  },
  getTextbookLessonScopeReviewWorklist: mocks.worklist,
  submitTextbookLessonScopeReviews: mocks.submit,
}));

import { GET, PUT } from "../app/api/admin/textbooks/editions/[id]/lesson-scopes/route.js";
import { PlatformAccessError } from "../lib/textbooks/platform-auth.js";
import { TextbookLessonScopeReviewError } from "../lib/textbooks/lesson-scope-review.js";

const editionId = "11111111-1111-4111-8111-111111111111";
const actorId = "22222222-2222-4222-8222-222222222222";
const lessonId = "33333333-3333-4333-8333-333333333333";
const context = { params: Promise.resolve({ id: editionId }) };

describe("SGK lesson scope review API", () => {
  beforeEach(() => {
    mocks.requirePlatformRole.mockReset();
    mocks.worklist.mockReset();
    mocks.submit.mockReset();
  });

  it("returns 401 before exposing the source-bound worklist", async () => {
    mocks.requirePlatformRole.mockRejectedValue(new PlatformAccessError("unauthorized"));

    const response = await GET(new Request("http://localhost/lesson-scopes"), context);

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: "unauthorized" });
    expect(mocks.worklist).not.toHaveBeenCalled();
  });

  it("allows only a content reviewer or admin to read the worklist", async () => {
    mocks.requirePlatformRole.mockResolvedValue({ userId: actorId, role: "content_reviewer" });
    mocks.worklist.mockResolvedValue({
      editionId,
      ingestionRunId: "44444444-4444-4444-8444-444444444444",
      catalogRevision: "a".repeat(64),
      lessons: [{ lessonId, lessonTitle: "Nguyên hàm", pageStart: 10, pageEnd: 11, scopeReviewStatus: "pending" }],
    });

    const response = await GET(new Request("http://localhost/lesson-scopes"), context);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(expect.objectContaining({ editionId, lessons: [expect.objectContaining({ lessonId, scopeReviewStatus: "pending" })] }));
    expect(mocks.requirePlatformRole).toHaveBeenCalledWith(expect.anything(), ["content_admin", "content_reviewer"]);
    expect(mocks.worklist).toHaveBeenCalledWith(editionId);
  });

  it("uses the authenticated reviewer identity and revision-bound body only", async () => {
    const payload = {
      expectedCatalogRevision: "b".repeat(64),
      lessons: [{ lessonId, pageStart: 10, pageEnd: 11 }],
    };
    mocks.requirePlatformRole.mockResolvedValue({ userId: actorId, role: "content_reviewer" });
    mocks.submit.mockResolvedValue({ editionId, reviewedLessonIds: [lessonId] });

    const response = await PUT(new Request("http://localhost/lesson-scopes", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }), context);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ editionId, reviewedLessonIds: [lessonId] });
    expect(mocks.submit).toHaveBeenCalledWith(editionId, actorId, payload);
  });

  it("returns a stable conflict without leaking source details", async () => {
    mocks.requirePlatformRole.mockResolvedValue({ userId: actorId, role: "content_reviewer" });
    mocks.submit.mockRejectedValue(new TextbookLessonScopeReviewError("catalog_revision_conflict"));

    const response = await PUT(new Request("http://localhost/lesson-scopes", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ expectedCatalogRevision: "c".repeat(64), lessons: [{ lessonId, pageStart: 10, pageEnd: 11 }] }),
    }), context);

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({ error: "catalog_revision_conflict" });
  });

  it("rejects malformed request JSON before calling the service", async () => {
    mocks.requirePlatformRole.mockResolvedValue({ userId: actorId, role: "content_reviewer" });

    const response = await PUT(new Request("http://localhost/lesson-scopes", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: "{",
    }), context);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid_request" });
    expect(mocks.submit).not.toHaveBeenCalled();
  });
});
