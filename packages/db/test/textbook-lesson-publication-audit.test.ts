import { describe, expect, it } from "vitest";

// @ts-ignore Plain ESM executable, intentionally exercised without a build step.
import { readLessonPublicationAudit, summarizeLessonPublicationAudit } from "../scripts/textbook-lesson-publication-audit.mjs";

const scope = {
  runId: "11111111-1111-4111-8111-111111111111",
  lessonTitle: "Bài tích phân",
  pageStart: 10,
  pageEnd: 11,
  rightsStatus: "licensed",
  contentStatus: "review",
  runStatus: "completed",
  approvedAt: "2026-08-24T00:00:00.000Z",
  fileSha256: "a".repeat(64),
  approvedSourceHash: "b".repeat(64),
};

describe("SGK lesson-publication audit summary", () => {
  it("accepts every valid locator in multi-page chunk provenance", async () => {
    const queries: string[] = [];
    const client = {
      async query(sql: string) {
        queries.push(sql);
        if (queries.length === 1) return { rows: [{ applied: true }] };
        if (queries.length === 2) {
          return {
            rows: [{
              ...scope,
              editionId: "22222222-2222-4222-8222-222222222222",
              lessonId: "33333333-3333-4333-8333-333333333333",
              fileId: "44444444-4444-4444-8444-444444444444",
            }],
          };
        }
        if (queries.length === 3) return { rows: [{ total: 2, reviewed: 2 }] };
        if (queries.length === 4) {
          return { rows: [{ contained: 1, escaping: 0, invalidProvenance: 0, published: 0 }] };
        }
        return { rows: [] };
      },
    };

    await readLessonPublicationAudit(
      client,
      "22222222-2222-4222-8222-222222222222",
      "33333333-3333-4333-8333-333333333333",
    );

    expect(queries[3]).toContain("jsonb_array_length(chunk.source_provenance) > 0");
    expect(queries[3]).toContain("jsonb_array_elements(chunk.source_provenance)");
    expect(queries[3]).not.toContain("jsonb_array_length(chunk.source_provenance) = 1");
  });

  it("reports a ready reviewed lesson without printing SGK text or storage paths", () => {
    const report = summarizeLessonPublicationAudit({
      editionId: "22222222-2222-4222-8222-222222222222",
      lessonId: "33333333-3333-4333-8333-333333333333",
      schemaApplied: true,
      scope,
      pages: { total: 2, reviewed: 2 },
      chunks: { contained: 3, escaping: 0, invalidProvenance: 0, published: 0 },
      publication: null,
    });

    expect(report).toMatchObject({ ready: true, checks: [], pages: { total: 2, reviewed: 2 } });
    expect(JSON.stringify(report)).not.toContain("storage_path");
    expect(JSON.stringify(report)).not.toContain("Tích phân xác định và diện tích");
  });

  it("reports each operational gate and a missing production migration without treating it as ready", () => {
    const report = summarizeLessonPublicationAudit({
      editionId: "22222222-2222-4222-8222-222222222222",
      lessonId: "33333333-3333-4333-8333-333333333333",
      schemaApplied: false,
      scope: { ...scope, rightsStatus: "unknown", runStatus: "review", approvedAt: null },
      pages: { total: 1, reviewed: 0 },
      chunks: { contained: 0, escaping: 1, invalidProvenance: 2, published: 0 },
      publication: { status: "draft", mappedPages: 0, mappedChunks: 0 },
    });

    expect(report).toMatchObject({
      ready: false,
      checks: expect.arrayContaining([
        "lesson_not_ready",
        "rights_not_licensed",
        "active_run_not_completed",
        "page_reviews_incomplete",
        "chunks_missing",
        "chunk_range_not_closed",
        "chunk_provenance_invalid",
        "draft_publication_exists",
      ]),
    });
  });
});
