import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const testUrl = process.env.TEXTBOOK_TEST_DATABASE_URL ?? process.env.DATABASE_URL;
if (!testUrl) throw new Error("TEXTBOOK_TEST_DATABASE_URL or DATABASE_URL is required for lesson scope review service tests");
process.env.DATABASE_URL = testUrl;

import {
  getTextbookLessonScopeReviewWorklist,
  submitTextbookLessonScopeReviews,
} from "../lib/textbooks/lesson-scope-review.js";

type Fixture = {
  editionId: string;
  reviewerId: string;
  nonReviewerId: string;
  lessonId: string;
  secondLessonId: string;
  runId: string;
};

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

beforeAll(async () => {
  const client = new pg.Client({ connectionString: testUrl });
  await client.connect();
  try {
    await client.query("insert into public.education_levels (code, name_vi) values ('upper_secondary', 'THPT') on conflict (code) do nothing");
    await client.query("insert into public.grades (id, education_level_code, name_vi) values (12, 'upper_secondary', 'Lớp 12') on conflict (id) do nothing");
  } finally {
    await client.end();
  }
});

async function createFixture(input: { structureReady?: boolean } = {}): Promise<Fixture> {
  const client = new pg.Client({ connectionString: testUrl });
  await client.connect();
  try {
    await client.query("begin");
    await client.query("set local session_replication_role = replica");
    const suffix = randomUUID();
    const reviewerId = randomUUID();
    const nonReviewerId = randomUUID();
    const subjectId = randomUUID();
    const seriesId = randomUUID();
    const textbookId = randomUUID();
    const editionId = randomUUID();
    const fileId = randomUUID();
    const runId = randomUUID();
    const lessonId = randomUUID();
    const secondLessonId = randomUUID();

    await client.query("insert into auth.users (id) values ($1), ($2)", [reviewerId, nonReviewerId]);
    await client.query("insert into public.subjects (id, name_vi, slug) values ($1, 'Toán', $2)", [subjectId, `toan-scope-service-${suffix}`]);
    await client.query("insert into public.platform_user_roles (user_id, role) values ($1, 'content_reviewer')", [reviewerId]);
    await client.query("insert into public.textbook_series (id, slug, name_vi) values ($1, $2, 'Kết nối tri thức')", [seriesId, `scope-service-${suffix.replaceAll("-", "")}`]);
    await client.query(
      `insert into public.textbooks
         (id, series_id, education_level_code, grade_id, subject_id, title, normalized_title, volume)
       values ($1, $2, 'upper_secondary', 12, $3, 'Toán 12', $4, 'Tập 2')`,
      [textbookId, seriesId, subjectId, `toan-12-scope-service-${suffix}`],
    );
    await client.query(
      `insert into public.textbook_editions
         (id, textbook_id, edition_label, rights_status, content_status)
       values ($1, $2, 'Bản kiểm thử', 'licensed', 'processing')`,
      [editionId, textbookId],
    );
    await client.query(
      `insert into public.textbook_files
         (id, edition_id, storage_path, original_filename, mime_type, size_bytes, sha256, page_count,
          extraction_status, extraction_version, upload_state, uploaded_at, current_ingestion_run_id,
          reservation_key, reservation_expires_at)
       values ($1, $2, $3, 'toan-12.pdf', 'application/pdf', 1024, $4, 13,
         'ready', 'textbook-ingest-v1', 'uploaded', clock_timestamp(), $5,
         $6, clock_timestamp() + interval '1 day')`,
      [fileId, editionId, `${editionId}/${fileId}/toan-12.pdf`, sha256(`file:${suffix}`), runId, `scope-service:${suffix}`],
    );
    await client.query(
      `insert into public.textbook_ingestion_runs
         (id, file_id, pipeline_version, status, stage, job_id, structure_revision, structure_hash)
       values ($1, $2, 'textbook-ingest-v1', 'review', 'structure_review', $3, $4, $5)`,
      [
        runId,
        fileId,
        `scope-service:${suffix}`,
        input.structureReady === false ? 0 : 1,
        input.structureReady === false ? null : sha256(`structure:${suffix}`),
      ],
    );
    await client.query(
      `insert into public.textbook_lessons
         (id, edition_id, chapter_title, lesson_code, lesson_title, page_start, page_end, sort_order, source)
       values ($1, $2, 'Chương IV', '11', 'Nguyên hàm', 10, 11, 0, 'manual'),
              ($3, $2, 'Chương IV', '12', 'Tích phân', 12, 13, 1, 'manual')`,
      [lessonId, editionId, secondLessonId],
    );
    for (const pageNumber of [9, 10, 11, 12, 13]) {
      await client.query(
        `insert into public.textbook_pages
           (id, edition_id, file_id, ingestion_run_id, pdf_page_number, raw_text, normalized_text, layout, content_hash)
         values ($1, $2, $3, $4, $5, $6, $6, '{"version":2,"blocks":[]}'::jsonb, $7)`,
        [randomUUID(), editionId, fileId, runId, pageNumber, `Trang ${pageNumber}`, sha256(`page:${suffix}:${pageNumber}`)],
      );
    }
    await client.query("set local session_replication_role = origin");
    await client.query("commit");
    return { editionId, reviewerId, nonReviewerId, lessonId, secondLessonId, runId };
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

async function readScopeRows(fixture: Fixture) {
  const client = new pg.Client({ connectionString: testUrl });
  await client.connect();
  try {
    const result = await client.query<{
      lesson_id: string;
      page_start: number;
      page_end: number;
      review_hash: string;
    }>(
      `select lesson_id, page_start, page_end, review_hash
         from public.textbook_lesson_scope_reviews
        where edition_id = $1 and ingestion_run_id = $2
        order by lesson_id`,
      [fixture.editionId, fixture.runId],
    );
    return result.rows;
  } finally {
    await client.end();
  }
}

async function readCatalogRange(lessonId: string) {
  const client = new pg.Client({ connectionString: testUrl });
  await client.connect();
  try {
    const result = await client.query<{ page_start: number | null; page_end: number | null }>(
      "select page_start, page_end from public.textbook_lessons where id = $1",
      [lessonId],
    );
    return result.rows[0];
  } finally {
    await client.end();
  }
}

describe("SGK lesson scope review service", () => {
  it("does not allow immutable scope reviews before reviewed structure exists", async () => {
    const fixture = await createFixture({ structureReady: false });

    await expect(getTextbookLessonScopeReviewWorklist(fixture.editionId))
      .rejects.toMatchObject({ code: "scope_review_not_ready" });
    await expect(submitTextbookLessonScopeReviews(fixture.editionId, fixture.reviewerId, {
      expectedCatalogRevision: "0".repeat(64),
      lessons: [{ lessonId: fixture.lessonId, pageStart: 9, pageEnd: 10 }],
    })).rejects.toMatchObject({ code: "scope_review_not_ready" });
    await expect(readScopeRows(fixture)).resolves.toEqual([]);
  });

  it("returns only the current source-bound catalog worklist and opaque revision", async () => {
    const fixture = await createFixture();

    await expect(getTextbookLessonScopeReviewWorklist(fixture.editionId)).resolves.toEqual({
      editionId: fixture.editionId,
      ingestionRunId: fixture.runId,
      pageCount: 13,
      catalogRevision: expect.stringMatching(/^[a-f0-9]{64}$/u),
      lessons: [
        expect.objectContaining({ lessonId: fixture.lessonId, lessonTitle: "Nguyên hàm", chapterTitle: "Chương IV", lessonCode: "11", pageStart: 10, pageEnd: 11, scopeReviewStatus: "pending" }),
        expect.objectContaining({ lessonId: fixture.secondLessonId, lessonTitle: "Tích phân", chapterTitle: "Chương IV", lessonCode: "12", pageStart: 12, pageEnd: 13, scopeReviewStatus: "pending" }),
      ],
    });
  });

  it("atomically applies the reviewer-confirmed page range and records source evidence", async () => {
    const fixture = await createFixture();
    const worklist = await getTextbookLessonScopeReviewWorklist(fixture.editionId);

    await expect(submitTextbookLessonScopeReviews(fixture.editionId, fixture.reviewerId, {
      expectedCatalogRevision: worklist.catalogRevision,
      lessons: [{ lessonId: fixture.lessonId, pageStart: 9, pageEnd: 10 }],
    })).resolves.toMatchObject({
      editionId: fixture.editionId,
      ingestionRunId: fixture.runId,
      reviewedLessonIds: [fixture.lessonId],
    });
    await expect(readCatalogRange(fixture.lessonId)).resolves.toEqual({ page_start: 9, page_end: 10 });
    await expect(readScopeRows(fixture)).resolves.toEqual([
      expect.objectContaining({ lesson_id: fixture.lessonId, page_start: 9, page_end: 10, review_hash: expect.stringMatching(/^[a-f0-9]{64}$/u) }),
    ]);
  });

  it("rejects stale catalog confirmation without changing a lesson range", async () => {
    const fixture = await createFixture();

    await expect(submitTextbookLessonScopeReviews(fixture.editionId, fixture.reviewerId, {
      expectedCatalogRevision: "0".repeat(64),
      lessons: [{ lessonId: fixture.lessonId, pageStart: 9, pageEnd: 10 }],
    })).rejects.toMatchObject({ code: "catalog_revision_conflict" });
    await expect(readCatalogRange(fixture.lessonId)).resolves.toEqual({ page_start: 10, page_end: 11 });
    await expect(readScopeRows(fixture)).resolves.toEqual([]);
  });

  it("rejects an automated confirmation after the reviewed structure revision changes", async () => {
    const fixture = await createFixture();
    const worklist = await getTextbookLessonScopeReviewWorklist(fixture.editionId);
    const client = new pg.Client({ connectionString: testUrl });
    await client.connect();
    try {
      await client.query(
        "update textbook_ingestion_runs set structure_revision = structure_revision + 1, structure_hash = $2 where id = $1",
        [fixture.runId, sha256(`changed-structure:${fixture.runId}`)],
      );
    } finally {
      await client.end();
    }

    await expect(submitTextbookLessonScopeReviews(fixture.editionId, fixture.reviewerId, {
      expectedCatalogRevision: worklist.catalogRevision,
      lessons: [{ lessonId: fixture.lessonId, pageStart: 9, pageEnd: 10 }],
    })).rejects.toMatchObject({ code: "catalog_revision_conflict" });
    await expect(readScopeRows(fixture)).resolves.toEqual([]);
  });

  it("rejects a user without the reviewer role", async () => {
    const fixture = await createFixture();
    const worklist = await getTextbookLessonScopeReviewWorklist(fixture.editionId);

    await expect(submitTextbookLessonScopeReviews(fixture.editionId, fixture.nonReviewerId, {
      expectedCatalogRevision: worklist.catalogRevision,
      lessons: [{ lessonId: fixture.lessonId, pageStart: 9, pageEnd: 10 }],
    })).rejects.toMatchObject({ code: "invalid_reviewer" });
    await expect(readScopeRows(fixture)).resolves.toEqual([]);
  });

  it("rolls back all catalog changes when submitted lesson scopes overlap", async () => {
    const fixture = await createFixture();
    const worklist = await getTextbookLessonScopeReviewWorklist(fixture.editionId);

    await expect(submitTextbookLessonScopeReviews(fixture.editionId, fixture.reviewerId, {
      expectedCatalogRevision: worklist.catalogRevision,
      lessons: [
        { lessonId: fixture.lessonId, pageStart: 9, pageEnd: 11 },
        { lessonId: fixture.secondLessonId, pageStart: 11, pageEnd: 13 },
      ],
    })).rejects.toMatchObject({ code: "lesson_scope_review_overlap" });
    await expect(readCatalogRange(fixture.lessonId)).resolves.toEqual({ page_start: 10, page_end: 11 });
    await expect(readCatalogRange(fixture.secondLessonId)).resolves.toEqual({ page_start: 12, page_end: 13 });
    await expect(readScopeRows(fixture)).resolves.toEqual([]);
  });
});
