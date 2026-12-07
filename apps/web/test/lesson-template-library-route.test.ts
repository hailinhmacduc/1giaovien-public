import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createServerSupabase: vi.fn(),
  createServiceSupabase: vi.fn(),
  listPublicLessonTemplates: vi.fn(),
  getLessonTemplatePreview: vi.fn(),
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: mocks.createServiceSupabase }));
vi.mock("../lib/lesson-templates/library-service.js", () => ({
  listPublicLessonTemplates: mocks.listPublicLessonTemplates,
  getLessonTemplatePreview: mocks.getLessonTemplatePreview,
}));

import { GET as browse } from "../app/api/lesson-templates/route.js";
import { GET as preview } from "../app/api/lesson-templates/[id]/route.js";

const user = { id: "user-1" };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createServerSupabase.mockResolvedValue({
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user }, error: null }) },
  });
  mocks.createServiceSupabase.mockReturnValue({});
  mocks.listPublicLessonTemplates.mockResolvedValue({
    items: [{
      id: "tpl-1",
      sourceType: "COMMUNITY",
      status: "PUBLISHED",
      visibility: "PUBLIC",
      educationLevel: "PRIMARY",
      grade: 4,
      subjectId: "subject-1",
      title: "Phép cộng phân số",
      hasSlide: false,
      useCount: 3,
      saveCount: 2,
    }],
    nextCursor: null,
    taxonomy: { levels: [], grades: [], subjects: [] },
  });
});

describe("lesson template library routes", () => {
  it("returns a public safe browse shape", async () => {
    const response = await browse(new Request("http://localhost/api/lesson-templates?grade=4&sort=NEWEST"));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      items: [{ id: "tpl-1", status: "PUBLISHED" }],
      next_cursor: null,
      applied_filters: { grade: 4, sort: "NEWEST" },
    });
    expect(mocks.listPublicLessonTemplates).toHaveBeenCalledWith({}, expect.objectContaining({ grade: 4, sort: "NEWEST" }), "user-1");
  });

  it("maps auth, malformed query, and service failures to stable errors", async () => {
    mocks.createServerSupabase.mockResolvedValueOnce({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null }, error: null }) },
    });
    const unauthenticated = await browse(new Request("http://localhost/api/lesson-templates"));
    expect(unauthenticated.status).toBe(401);

    const invalid = await browse(new Request("http://localhost/api/lesson-templates?grade=99"));
    expect(invalid.status).toBe(400);
    await expect(invalid.json()).resolves.toEqual({ error: "invalid_query" });

    mocks.listPublicLessonTemplates.mockRejectedValueOnce(new Error("database unavailable"));
    const failed = await browse(new Request("http://localhost/api/lesson-templates"));
    expect(failed.status).toBe(500);
    await expect(failed.json()).resolves.toEqual({ error: "internal_error" });
  });

  it("returns only a published preview and hides inaccessible unpublished resources", async () => {
    mocks.getLessonTemplatePreview.mockResolvedValueOnce({
      id: "tpl-1",
      status: "PUBLISHED",
      visibility: "PUBLIC",
      sourceType: "COMMUNITY",
      educationLevel: "PRIMARY",
      grade: 4,
      subjectId: "subject-1",
      title: "Phép cộng phân số",
      hasSlide: false,
      useCount: 3,
      saveCount: 2,
      revisionId: "rev-1",
      revisionNo: 1,
      structuredContent: { schemaVersion: "lesson-plan-v1" },
    });
    const response = await preview(new Request("http://localhost/api/lesson-templates/tpl-1"), { params: Promise.resolve({ id: "tpl-1" }) });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.template).toMatchObject({ id: "tpl-1", revisionId: "rev-1" });
    expect(body.template.source_file_path).toBeUndefined();

    mocks.getLessonTemplatePreview.mockResolvedValueOnce(null);
    const hidden = await preview(new Request("http://localhost/api/lesson-templates/secret"), { params: Promise.resolve({ id: "secret" }) });
    expect(hidden.status).toBe(404);
    await expect(hidden.json()).resolves.toEqual({ error: "not_found" });
  });
});
