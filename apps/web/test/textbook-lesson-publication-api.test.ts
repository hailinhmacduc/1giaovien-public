import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requirePlatformRole: vi.fn(),
  readiness: vi.fn(),
  publish: vi.fn(),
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

vi.mock("../lib/textbooks/lesson-publication.js", () => ({
  TextbookLessonPublicationError: class TextbookLessonPublicationError extends Error {
    constructor(readonly code: string, readonly checks: string[] = []) {
      super(code);
    }
  },
  getTextbookLessonPublicationReadiness: mocks.readiness,
  publishTextbookLesson: mocks.publish,
}));

import { GET, POST } from "../app/api/admin/textbooks/editions/[id]/lessons/[lessonId]/publication/route.js";
import { PlatformAccessError } from "../lib/textbooks/platform-auth.js";
import { TextbookLessonPublicationError } from "../lib/textbooks/lesson-publication.js";

const editionId = "11111111-1111-4111-8111-111111111111";
const lessonId = "22222222-2222-4222-8222-222222222222";
const actorId = "33333333-3333-4333-8333-333333333333";
const context = { params: Promise.resolve({ id: editionId, lessonId }) };

describe("SGK lesson publication API", () => {
  beforeEach(() => {
    mocks.requirePlatformRole.mockReset();
    mocks.readiness.mockReset();
    mocks.publish.mockReset();
  });

  it("returns 401 before exposing readiness to an unauthenticated caller", async () => {
    mocks.requirePlatformRole.mockRejectedValue(new PlatformAccessError("unauthorized"));

    const response = await GET(new Request("http://localhost/publication"), context);

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: "unauthorized" });
    expect(mocks.readiness).not.toHaveBeenCalled();
  });

  it("allows a reviewer to inspect readiness but not issue a release", async () => {
    mocks.requirePlatformRole.mockResolvedValue({ userId: actorId, role: "content_reviewer" });
    mocks.readiness.mockResolvedValue({ editionId, lessonId, checks: ["page_reviews_incomplete"] });

    const getResponse = await GET(new Request("http://localhost/publication"), context);
    expect(getResponse.status).toBe(200);
    await expect(getResponse.json()).resolves.toEqual({ editionId, lessonId, checks: ["page_reviews_incomplete"] });
    expect(mocks.requirePlatformRole).toHaveBeenLastCalledWith(expect.anything(), ["content_admin", "content_reviewer"]);

    mocks.requirePlatformRole.mockRejectedValue(new PlatformAccessError("forbidden"));
    const postResponse = await POST(new Request("http://localhost/publication", { method: "POST" }), context);
    expect(postResponse.status).toBe(403);
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it("publishes with the authenticated content-admin identity only", async () => {
    mocks.requirePlatformRole.mockResolvedValue({ userId: actorId, role: "content_admin" });
    mocks.publish.mockResolvedValue({ editionId, lessonId, publicationId: "44444444-4444-4444-8444-444444444444", publicationHash: "a".repeat(64), status: "published" });

    const response = await POST(new Request("http://localhost/publication", { method: "POST" }), context);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(expect.objectContaining({ editionId, lessonId, status: "published" }));
    expect(mocks.publish).toHaveBeenCalledWith(editionId, lessonId, actorId);
  });

  it("returns a stable 409 with only readiness codes when the source is not publishable", async () => {
    mocks.requirePlatformRole.mockResolvedValue({ userId: actorId, role: "content_admin" });
    mocks.publish.mockRejectedValue(new TextbookLessonPublicationError("lesson_publication_not_ready", ["chunks_missing", "chunk_range_not_closed"]));

    const response = await POST(new Request("http://localhost/publication", { method: "POST" }), context);

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({ error: "lesson_publication_not_ready", checks: ["chunks_missing", "chunk_range_not_closed"] });
  });
});
