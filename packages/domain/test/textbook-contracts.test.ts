import { describe, expect, it } from "vitest";
import {
  parseChunkTextbookJob,
  parseIngestTextbookJob,
  parsePrepareTextbookAiJob,
  parseTextbookLessonScopeReviewSubmission,
} from "../src/textbooks/contracts.js";
import { parseTextbookImportBatch, parseTextbookManifest } from "../src/textbooks/manifest.js";
import { QUEUE } from "../src/queue.js";
import { TEXTBOOK_RESOURCE_LIMITS } from "../src/textbooks/resource-limits.js";

const manifest = {
  schemaVersion: "textbook-import-v1",
  seriesSlug: "ket-noi-tri-thuc",
  seriesNameVi: "Kết nối tri thức",
  publisherName: "NXB Giáo dục Việt Nam",
  gradeId: 5,
  subjectSlug: "cong-nghe",
  title: "Công nghệ 5",
  volume: null,
  editionLabel: "Bản 2024",
  publicationYear: 2024,
  rightsStatus: "licensed",
} as const;

const csvHeader = "schema_version,series_slug,series_name_vi,publisher_name,grade_id,subject_slug,title,volume,edition_label,publication_year,rights_status,original_filename,size_bytes,sha256";
const csvRow = "textbook-import-v1,ket-noi-tri-thuc,Kết nối tri thức,NXB Giáo dục Việt Nam,5,cong-nghe,Công nghệ 5,,Bản 2024,,licensed,cong-nghe-5.pdf,1234,aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const fileId = "11111111-1111-4111-8111-111111111111";
const editionId = "22222222-2222-4222-8222-222222222222";
const ingestionRunId = "33333333-3333-4333-8333-333333333333";
const structureHash = "4".repeat(64);
const sourceHash = "5".repeat(64);
const lessonId = "55555555-5555-4555-8555-555555555555";
const secondLessonId = "66666666-6666-4666-8666-666666666666";
const catalogRevision = "6".repeat(64);

describe("textbook import contracts", () => {
  it("normalizes a Vietnamese textbook manifest", () => {
    const result = parseTextbookManifest({
      ...manifest,
      seriesNameVi: "  Kết nối tri thức  ",
      title: "  Công nghệ 5 ",
    });

    expect(result).toEqual({
      ok: true,
      value: { ...manifest, seriesNameVi: "Kết nối tri thức", title: "Công nghệ 5" },
    });
  });

  it("rejects invalid grades, subject slugs, rights statuses, and unknown authorization fields", () => {
    const invalidGrade = parseTextbookManifest({ ...manifest, gradeId: 13 });
    const invalidSubject = parseTextbookManifest({ ...manifest, subjectSlug: "Công nghệ" });
    const invalidRights = parseTextbookManifest({ ...manifest, rightsStatus: "public" });
    const authorizationField = parseTextbookManifest({ ...manifest, createdByUserId: "user-1" });

    expect(invalidGrade.ok).toBe(false);
    expect(invalidSubject.ok).toBe(false);
    expect(invalidRights.ok).toBe(false);
    expect(authorizationField.ok).toBe(false);
  });

  it("parses BOM-prefixed CSV rows and maps empty volume and year to null", () => {
    const parsed = parseTextbookImportBatch(
      `\uFEFF${csvHeader}\n${csvRow}\n`,
    );

    expect(parsed).toEqual([
      {
        manifest: { ...manifest, volume: null, publicationYear: null },
        originalFilename: "cong-nghe-5.pdf",
        sizeBytes: 1234,
        sha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      },
    ]);
  });

  it("rejects unknown CSV headers before projecting rows", () => {
    expect(() => parseTextbookImportBatch(
      `\uFEFF${csvHeader},authorization_scope\n${csvRow},platform-admin\n`,
    )).toThrow(/unknown CSV header.*authorization_scope/i);
  });

  it("rejects duplicate CSV headers before parsing can discard a column", () => {
    expect(() => parseTextbookImportBatch(
      `\uFEFF${csvHeader},sha256\n${csvRow},bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\n`,
    )).toThrow(/duplicate CSV header.*sha256/i);
  });

  it("rejects malformed SHA-256 values and duplicate filename or checksum rows before reservation", () => {
    expect(() => parseTextbookImportBatch([
      { ...manifest, originalFilename: "one.pdf", sizeBytes: 10, sha256: "not-a-sha" },
    ])).toThrow(/sha-256/i);
    expect(() => parseTextbookImportBatch([
      { ...manifest, originalFilename: "one.pdf", sizeBytes: 10, sha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" },
      { ...manifest, originalFilename: "one.pdf", sizeBytes: 11, sha256: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" },
    ])).toThrow(/duplicate.*filename/i);
    expect(() => parseTextbookImportBatch([
      { ...manifest, originalFilename: "one.pdf", sizeBytes: 10, sha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" },
      { ...manifest, originalFilename: "two.pdf", sizeBytes: 11, sha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" },
    ])).toThrow(/duplicate.*sha-256/i);
  });

  it("accepts the shared source byte ceiling and rejects one byte beyond it", () => {
    const row = { ...manifest, originalFilename: "one.pdf", sha256: "a".repeat(64) };
    expect(parseTextbookImportBatch([{ ...row, sizeBytes: TEXTBOOK_RESOURCE_LIMITS.sourceBytes }]))
      .toHaveLength(1);
    expect(() => parseTextbookImportBatch([{ ...row, sizeBytes: TEXTBOOK_RESOURCE_LIMITS.sourceBytes + 1 }]))
      .toThrow("textbook_resource_limit_exceeded:sourceBytes");
  });

  it("shares dedicated ingest and chunk queue names", () => {
    expect(QUEUE.textbookIngest).toBe("textbook.ingest");
    expect(QUEUE.textbookChunk).toBe("textbook.chunk");
    expect(QUEUE.textbookPrepare).toBe("textbook.prepare");
  });

  it("strictly parses versioned textbook worker job contracts", () => {
    expect(parseIngestTextbookJob({
      fileId,
      ingestionRunId,
      pipelineVersion: "textbook-ingest-v1",
    })).toEqual({ fileId, ingestionRunId, pipelineVersion: "textbook-ingest-v1" });
    expect(parseChunkTextbookJob({
      editionId,
      ingestionRunId,
      chunkingVersion: "textbook-chunk-v2",
      structureRevision: 2,
      structureHash,
      sourceHash,
    })).toEqual({
      editionId,
      ingestionRunId,
      chunkingVersion: "textbook-chunk-v2",
      structureRevision: 2,
      structureHash,
      sourceHash,
    });
    expect(parsePrepareTextbookAiJob({
      preparationRunId: "44444444-4444-4444-8444-444444444444",
      preparationVersion: "sgk-ai-prep-v1",
    })).toEqual({
      preparationRunId: "44444444-4444-4444-8444-444444444444",
      preparationVersion: "sgk-ai-prep-v1",
    });
  });

  it.each([
    ["null", null],
    ["an extra field", { fileId, ingestionRunId, pipelineVersion: "textbook-ingest-v1", attempts: 2 }],
    ["a malformed UUID", { fileId: "not-a-uuid", ingestionRunId, pipelineVersion: "textbook-ingest-v1" }],
    ["a stale version", { fileId, ingestionRunId, pipelineVersion: "textbook-ingest-v0" }],
  ])("rejects ingest jobs containing %s with a stable code", (_label, input) => {
    expect(() => parseIngestTextbookJob(input)).toThrowError("invalid_textbook_ingest_job");
  });

  it.each([
    ["null", null],
    ["an extra field", { editionId, ingestionRunId, chunkingVersion: "textbook-chunk-v2", structureRevision: 2, structureHash, sourceHash, attempts: 2 }],
    ["a malformed UUID", { editionId, ingestionRunId: "not-a-uuid", chunkingVersion: "textbook-chunk-v2", structureRevision: 2, structureHash, sourceHash }],
    ["a stale version", { editionId, ingestionRunId, chunkingVersion: "textbook-chunk-v0", structureRevision: 2, structureHash, sourceHash }],
    ["a missing approved revision", { editionId, ingestionRunId, chunkingVersion: "textbook-chunk-v2", structureHash, sourceHash }],
    ["a malformed structure hash", { editionId, ingestionRunId, chunkingVersion: "textbook-chunk-v2", structureRevision: 2, structureHash: "not-a-hash", sourceHash }],
    ["a malformed source hash", { editionId, ingestionRunId, chunkingVersion: "textbook-chunk-v2", structureRevision: 2, structureHash, sourceHash: "not-a-hash" }],
  ])("rejects chunk jobs containing %s with a stable code", (_label, input) => {
    expect(() => parseChunkTextbookJob(input)).toThrowError("invalid_textbook_chunk_job");
  });

  it.each([
    ["null", null],
    ["an extra field", { preparationRunId: "44444444-4444-4444-8444-444444444444", preparationVersion: "sgk-ai-prep-v1", attempts: 2 }],
    ["a malformed UUID", { preparationRunId: "not-a-uuid", preparationVersion: "sgk-ai-prep-v1" }],
    ["a future version", { preparationRunId: "44444444-4444-4444-8444-444444444444", preparationVersion: "sgk-ai-prep-v2" }],
    ["a stale version", { preparationRunId: "44444444-4444-4444-8444-444444444444", preparationVersion: "sgk-ai-prep-v0" }],
  ])("rejects preparation jobs containing %s with a stable code", (_label, input) => {
    expect(() => parsePrepareTextbookAiJob(input)).toThrowError("invalid_textbook_prepare_job");
  });

  it("parses an exact, revision-bound SGK lesson scope confirmation batch", () => {
    expect(parseTextbookLessonScopeReviewSubmission({
      expectedCatalogRevision: catalogRevision,
      lessons: [
        { lessonId, pageStart: 10, pageEnd: 11 },
        { lessonId: secondLessonId, pageStart: 12, pageEnd: 15 },
      ],
    })).toEqual({
      expectedCatalogRevision: catalogRevision,
      lessons: [
        { lessonId, pageStart: 10, pageEnd: 11 },
        { lessonId: secondLessonId, pageStart: 12, pageEnd: 15 },
      ],
    });
  });

  it.each([
    ["an unknown authorization field", { expectedCatalogRevision: catalogRevision, lessons: [{ lessonId, pageStart: 10, pageEnd: 11 }], reviewerUserId: fileId }],
    ["a malformed catalog revision", { expectedCatalogRevision: "not-a-hash", lessons: [{ lessonId, pageStart: 10, pageEnd: 11 }] }],
    ["an empty batch", { expectedCatalogRevision: catalogRevision, lessons: [] }],
    ["a reversed range", { expectedCatalogRevision: catalogRevision, lessons: [{ lessonId, pageStart: 11, pageEnd: 10 }] }],
    ["a duplicate lesson", { expectedCatalogRevision: catalogRevision, lessons: [{ lessonId, pageStart: 10, pageEnd: 11 }, { lessonId, pageStart: 12, pageEnd: 13 }] }],
  ])("rejects scope confirmation with %s", (_label, input) => {
    expect(() => parseTextbookLessonScopeReviewSubmission(input))
      .toThrowError("invalid_textbook_lesson_scope_review_submission");
  });
});
