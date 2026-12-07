import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const testUrl = process.env.TEXTBOOK_TEST_DATABASE_URL ?? process.env.DATABASE_URL;
if (!testUrl) throw new Error("TEXTBOOK_TEST_DATABASE_URL or DATABASE_URL is required for lesson publication service tests");
process.env.DATABASE_URL = testUrl;

import {
  getTextbookLessonPublicationReadiness,
  publishTextbookLesson,
} from "../lib/textbooks/lesson-publication.js";

type Fixture = {
  editionId: string;
  lessonId: string;
  publisherId: string;
  runId: string;
  chunkId: string;
  scopeReviewHash: string;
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

async function createFixture(input: { reviewed?: boolean; scopeReviewed?: boolean; staleScopeReview?: boolean; escapingChunk?: boolean; invalidProvenance?: boolean; multiPageChunk?: boolean } = {}): Promise<Fixture> {
  const client = new pg.Client({ connectionString: testUrl });
  await client.connect();
  try {
    await client.query("begin");
    await client.query("set local session_replication_role = replica");
    const suffix = randomUUID();
    const reviewerId = randomUUID();
    const publisherId = randomUUID();
    const subjectId = randomUUID();
    const seriesId = randomUUID();
    const textbookId = randomUUID();
    const editionId = randomUUID();
    const fileId = randomUUID();
    const runId = randomUUID();
    const lessonId = randomUUID();
    const unitId = randomUUID();
    const pageIds = [randomUUID(), randomUUID()];
    const chunkId = randomUUID();
    const scopeReviewHash = sha256(`scope-review:${suffix}`);

    await client.query("insert into auth.users (id) values ($1), ($2)", [reviewerId, publisherId]);
    await client.query("insert into public.subjects (id, name_vi, slug) values ($1, 'Toán', $2)", [subjectId, `toan-service-${suffix}`]);
    await client.query("insert into public.platform_user_roles (user_id, role) values ($1, 'content_reviewer'), ($2, 'content_admin')", [reviewerId, publisherId]);
    await client.query("insert into public.textbook_series (id, slug, name_vi) values ($1, $2, 'Kết nối tri thức')", [seriesId, `service-${suffix.replaceAll("-", "")}`]);
    await client.query(
      `insert into public.textbooks
         (id, series_id, education_level_code, grade_id, subject_id, title, normalized_title, volume)
       values ($1, $2, 'upper_secondary', 12, $3, 'Toán 12', $4, 'Tập 1')`,
      [textbookId, seriesId, subjectId, `toan-12-service-${suffix}`],
    );
    await client.query(
      `insert into public.textbook_editions
         (id, textbook_id, edition_label, rights_status, content_status, active_ingestion_run_id)
       values ($1, $2, 'Bản kiểm thử', 'licensed', 'review', $3)`,
      [editionId, textbookId, runId],
    );
    await client.query(
      `insert into public.textbook_files
         (id, edition_id, storage_path, original_filename, mime_type, size_bytes, sha256, page_count,
          extraction_version, upload_state, uploaded_at, current_ingestion_run_id, reservation_key, reservation_expires_at)
       values ($1, $2, $3, 'toan-12.pdf', 'application/pdf', 1024, $4, 11,
         'textbook-ingest-v1', 'uploaded', clock_timestamp(), $5, $6, clock_timestamp() + interval '1 day')`,
      [fileId, editionId, `${editionId}/${fileId}/toan-12.pdf`, sha256(`file:${suffix}`), runId, `service:${suffix}`],
    );
    await client.query(
      `insert into public.textbook_ingestion_runs
         (id, file_id, pipeline_version, status, stage, job_id, completed_at,
          structure_revision, structure_hash, approved_structure_revision, approved_structure_hash,
          approved_source_hash, approved_by_user_id, approved_at)
       values ($1, $2, 'textbook-ingest-v1', 'completed', 'completed', $3, clock_timestamp(),
         1, $4, 1, $4, $5, $6, clock_timestamp())`,
      [runId, fileId, `service:${suffix}`, sha256(`structure:${suffix}`), sha256(`source:${suffix}`), reviewerId],
    );
    await client.query("insert into public.textbook_lessons (id, edition_id, lesson_title, page_start, page_end, sort_order, source) values ($1, $2, 'Bài tích phân', 10, 11, 0, 'manual')", [lessonId, editionId]);
    await client.query(
      `insert into public.textbook_units
         (id, edition_id, ingestion_run_id, unit_type, title, page_start, page_end, path, depth, sort_order,
          review_status, content_hash, provenance)
       values ($1, $2, $3, 'lesson', 'Bài tích phân', 10, 11, '/bai-tich-phan', 0, 0,
         'reviewed', $4, '{"fixture":true}'::jsonb)`,
      [unitId, editionId, runId, sha256(`unit:${suffix}`)],
    );
    for (const [index, pageId] of pageIds.entries()) {
      const pageNumber = 10 + index;
      const contentHash = sha256(`page:${suffix}:${pageNumber}`);
      await client.query(
        `insert into public.textbook_pages
           (id, edition_id, file_id, ingestion_run_id, pdf_page_number, raw_text, normalized_text, layout, content_hash)
         values ($1, $2, $3, $4, $5, $6, $6, '{"version":2,"blocks":[]}'::jsonb, $7)`,
        [pageId, editionId, fileId, runId, pageNumber, `Trang ${pageNumber}`, contentHash],
      );
      if (input.reviewed !== false) {
        await client.query(
          `insert into public.textbook_page_asset_reviews
             (page_id, reviewed_page_content_hash, reviewed_rendered_image_sha256, reviewed_asset_count,
              reviewed_by_user_id, reviewed_at, review_hash)
           values ($1, $2, null, 0, $3, clock_timestamp(), $4)`,
          [pageId, contentHash, reviewerId, sha256(`review:${suffix}:${pageNumber}`)],
        );
      }
    }
    await client.query(
      `insert into public.textbook_chunks
         (id, edition_id, unit_id, ingestion_run_id, chunk_index, page_start, page_end, heading_path,
          content, normalized_content, token_count, content_kind, content_hash, chunking_version, search_vector,
          structure_revision, structure_hash, source_hash, section_ids, source_provenance)
       values ($1, $2, $3, $4, 0, 10, ${input.multiPageChunk ? 11 : 10}, array['Bài tích phân'],
         'Tích phân xác định', 'tích phân xác định', 5, 'formula', $5, 'textbook-chunk-v2',
         to_tsvector('simple', 'tích phân xác định'), 1, $6, $7, '{}',
         jsonb_build_array(jsonb_build_object('pageId', $8::uuid, 'pdfPageNumber', 10, 'pageContentHash', $9::text,
           'blockIndex', 0, 'sectionId', null, 'charStart', 0, 'charEnd', 19, 'separatorBefore', '')
           ${input.multiPageChunk ? ", jsonb_build_object('pageId', $10::uuid, 'pdfPageNumber', 11, 'pageContentHash', $11::text, 'blockIndex', 0, 'sectionId', null, 'charStart', 0, 'charEnd', 8, 'separatorBefore', E'\\n\\n')" : ""}))`,
      [
        chunkId, editionId, unitId, runId, sha256(`chunk:${suffix}`), sha256(`structure:${suffix}`),
        sha256(`source:${suffix}`), pageIds[0], sha256(`page:${suffix}:10`),
        ...(input.multiPageChunk ? [pageIds[1], sha256(`page:${suffix}:11`)] : []),
      ],
    );
    if (input.invalidProvenance) {
      await client.query("update public.textbook_chunks set source_provenance = source_provenance || source_provenance where id = $1", [chunkId]);
    }
    if (input.escapingChunk) {
      await client.query(
        `insert into public.textbook_chunks
           (id, edition_id, unit_id, ingestion_run_id, chunk_index, page_start, page_end, heading_path,
            content, normalized_content, token_count, content_kind, content_hash, chunking_version, search_vector,
            structure_revision, structure_hash, source_hash, section_ids, source_provenance)
         values ($1, $2, $3, $4, 1, 11, 12, array['Bài tích phân'],
           'Nội dung giao biên', 'nội dung giao biên', 5, 'exposition', $5, 'textbook-chunk-v2',
           to_tsvector('simple', 'nội dung giao biên'), 1, $6, $7, '{}',
           jsonb_build_array(jsonb_build_object('pageId', $8::uuid, 'pdfPageNumber', 11, 'pageContentHash', $9::text,
             'blockIndex', 0, 'sectionId', null, 'charStart', 0, 'charEnd', 18, 'separatorBefore', '')))`,
        [randomUUID(), editionId, unitId, runId, sha256(`escape:${suffix}`), sha256(`structure:${suffix}`), sha256(`source:${suffix}`), pageIds[1], sha256(`page:${suffix}:11`)],
      );
    }
    if (input.scopeReviewed !== false) {
      await client.query(
        `insert into public.textbook_lesson_scope_reviews
           (edition_id, lesson_id, file_id, ingestion_run_id, lesson_title, chapter_title, lesson_code,
            page_start, page_end, reviewed_by_user_id, reviewed_at, review_hash)
         values ($1, $2, $3, $4, 'Bài tích phân', null, null, 10, 11, $5, clock_timestamp(), $6)`,
        [editionId, lessonId, fileId, runId, reviewerId, scopeReviewHash],
      );
    }
    if (input.staleScopeReview) {
      await client.query("update public.textbook_lessons set lesson_title = 'Bài tích phân đã sửa' where id = $1", [lessonId]);
    }
    await client.query("set local session_replication_role = origin");
    await client.query("commit");
    return { editionId, lessonId, publisherId, runId, chunkId, scopeReviewHash };
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

async function readRows(fixture: Fixture) {
  const client = new pg.Client({ connectionString: testUrl });
  await client.connect();
  try {
    const publications = await client.query(
      "select id, status, publication_hash, lesson_scope_review_hash from public.textbook_lesson_publications where lesson_id = $1 and ingestion_run_id = $2",
      [fixture.lessonId, fixture.runId],
    );
    const chunks = await client.query("select published from public.textbook_chunks where id = $1", [fixture.chunkId]);
    return { publications: publications.rows, chunkPublished: chunks.rows[0]?.published ?? false };
  } finally {
    await client.end();
  }
}

describe("SGK lesson publication service", () => {
  it("refuses to publish when the lesson page scope has not been human-confirmed", async () => {
    const fixture = await createFixture({ scopeReviewed: false });

    await expect(getTextbookLessonPublicationReadiness(fixture.editionId, fixture.lessonId))
      .resolves.toMatchObject({ checks: ["lesson_scope_review_missing"] });
    await expect(publishTextbookLesson(fixture.editionId, fixture.lessonId, fixture.publisherId))
      .rejects.toMatchObject({ code: "lesson_publication_not_ready", checks: ["lesson_scope_review_missing"] });
    await expect(readRows(fixture)).resolves.toEqual({ publications: [], chunkPublished: false });
  });

  it("refuses a scope attestation whose catalog snapshot no longer matches", async () => {
    const fixture = await createFixture({ staleScopeReview: true });

    await expect(getTextbookLessonPublicationReadiness(fixture.editionId, fixture.lessonId))
      .resolves.toMatchObject({ checks: ["lesson_scope_review_stale"] });
    await expect(publishTextbookLesson(fixture.editionId, fixture.lessonId, fixture.publisherId))
      .rejects.toMatchObject({ code: "lesson_publication_not_ready", checks: ["lesson_scope_review_stale"] });
    await expect(readRows(fixture)).resolves.toEqual({ publications: [], chunkPublished: false });
  });

  it("reports missing page attestations and rolls back without publishing chunks", async () => {
    const fixture = await createFixture({ reviewed: false });

    await expect(getTextbookLessonPublicationReadiness(fixture.editionId, fixture.lessonId))
      .resolves.toMatchObject({ checks: ["page_reviews_incomplete"] });
    await expect(publishTextbookLesson(fixture.editionId, fixture.lessonId, fixture.publisherId))
      .rejects.toMatchObject({ code: "lesson_publication_not_ready", checks: ["page_reviews_incomplete"] });
    await expect(readRows(fixture)).resolves.toEqual({ publications: [], chunkPublished: false });
  });

  it("publishes exactly one valid lesson snapshot and is idempotent", async () => {
    const fixture = await createFixture();

    const first = await publishTextbookLesson(fixture.editionId, fixture.lessonId, fixture.publisherId);
    const second = await publishTextbookLesson(fixture.editionId, fixture.lessonId, fixture.publisherId);

    expect(first).toMatchObject({ editionId: fixture.editionId, lessonId: fixture.lessonId, ingestionRunId: fixture.runId, status: "published", publicationHash: expect.stringMatching(/^[a-f0-9]{64}$/u) });
    expect(second).toEqual(first);
    await expect(readRows(fixture)).resolves.toEqual({
      publications: [expect.objectContaining({ id: first.publicationId, status: "published", publication_hash: first.publicationHash, lesson_scope_review_hash: fixture.scopeReviewHash })],
      chunkPublished: true,
    });
  });

  it("accepts a chunk whose complete provenance is bounded to multiple attested lesson pages", async () => {
    const fixture = await createFixture({ multiPageChunk: true });

    await expect(getTextbookLessonPublicationReadiness(fixture.editionId, fixture.lessonId))
      .resolves.toMatchObject({ checks: [] });
    await expect(publishTextbookLesson(fixture.editionId, fixture.lessonId, fixture.publisherId))
      .resolves.toMatchObject({ status: "published" });
  });

  it("rejects chunks that cross the lesson boundary before writing a draft", async () => {
    const fixture = await createFixture({ escapingChunk: true });

    await expect(getTextbookLessonPublicationReadiness(fixture.editionId, fixture.lessonId))
      .resolves.toMatchObject({ checks: ["chunk_range_not_closed"] });
    await expect(publishTextbookLesson(fixture.editionId, fixture.lessonId, fixture.publisherId))
      .rejects.toMatchObject({ code: "lesson_publication_not_ready", checks: ["chunk_range_not_closed"] });
    await expect(readRows(fixture)).resolves.toEqual({ publications: [], chunkPublished: false });
  });

  it("rejects a chunk whose provenance cannot be tied to an attested SGK page", async () => {
    const fixture = await createFixture({ invalidProvenance: true });

    await expect(getTextbookLessonPublicationReadiness(fixture.editionId, fixture.lessonId))
      .resolves.toMatchObject({ checks: ["chunk_provenance_invalid"] });
    await expect(publishTextbookLesson(fixture.editionId, fixture.lessonId, fixture.publisherId))
      .rejects.toMatchObject({ code: "lesson_publication_not_ready", checks: ["chunk_provenance_invalid"] });
    await expect(readRows(fixture)).resolves.toEqual({ publications: [], chunkPublished: false });
  });
});
