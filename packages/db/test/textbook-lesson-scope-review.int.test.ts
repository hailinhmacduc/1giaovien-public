import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import { afterEach, describe, expect, it } from "vitest";

const testUrl = process.env.TEXTBOOK_TEST_DATABASE_URL ?? process.env.DATABASE_URL;
const clients: pg.Client[] = [];

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function databaseUrl(): string {
  if (!testUrl) throw new Error("TEXTBOOK_TEST_DATABASE_URL or DATABASE_URL is required for lesson-scope review integration tests");
  return testUrl;
}

async function createScopeFixture() {
  const client = new pg.Client({ connectionString: databaseUrl() });
  clients.push(client);
  await client.connect();
  await client.query("begin");
  await client.query("set local session_replication_role = replica");

  const suffix = randomUUID();
  const reviewerId = randomUUID();
  const subjectId = randomUUID();
  const seriesId = randomUUID();
  const textbookId = randomUUID();
  const editionId = randomUUID();
  const fileId = randomUUID();
  const runId = randomUUID();
  const lessonId = randomUUID();
  const overlappingLessonId = randomUUID();

  await client.query("insert into auth.users (id) values ($1)", [reviewerId]);
  await client.query("insert into public.education_levels (code, name_vi) values ('upper_secondary', 'THPT') on conflict (code) do nothing");
  await client.query("insert into public.grades (id, education_level_code, name_vi) values (12, 'upper_secondary', 'Lớp 12') on conflict (id) do nothing");
  await client.query("insert into public.subjects (id, name_vi, slug) values ($1, 'Toán', $2)", [subjectId, `toan-scope-${suffix}`]);
  await client.query("insert into public.platform_user_roles (user_id, role) values ($1, 'content_reviewer')", [reviewerId]);
  await client.query("insert into public.textbook_series (id, slug, name_vi) values ($1, $2, 'Kết nối tri thức')", [seriesId, `scope-${suffix.replaceAll("-", "")}`]);
  await client.query(
    `insert into public.textbooks
       (id, series_id, education_level_code, grade_id, subject_id, title, normalized_title, volume)
     values ($1, $2, 'upper_secondary', 12, $3, 'Toán 12', $4, 'Tập 2')`,
    [textbookId, seriesId, subjectId, `toan-scope-${suffix}`],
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
     values ($1, $2, $3, 'toan-12.pdf', 'application/pdf', 1024, $4, 12,
       'ready', 'textbook-ingest-v1', 'uploaded', clock_timestamp(), $5, $6, clock_timestamp() + interval '1 day')`,
    [fileId, editionId, `${editionId}/${fileId}/toan-12.pdf`, sha256(`file:${suffix}`), runId, `scope:${suffix}`],
  );
  await client.query(
    `insert into public.textbook_ingestion_runs
       (id, file_id, pipeline_version, status, stage, job_id)
     values ($1, $2, 'textbook-ingest-v1', 'review', 'structure_review', $3)`,
    [runId, fileId, `scope:${suffix}`],
  );
  await client.query(
    `insert into public.textbook_lessons
       (id, edition_id, chapter_title, lesson_code, lesson_title, page_start, page_end, sort_order, source)
     values ($1, $2, 'Chương IV', '11', 'Nguyên hàm', 10, 11, 0, 'manual')`,
    [lessonId, editionId],
  );
  await client.query(
    `insert into public.textbook_lessons
       (id, edition_id, chapter_title, lesson_code, lesson_title, page_start, page_end, sort_order, source)
     values ($1, $2, 'Chương IV', '12', 'Tích phân', 11, 12, 1, 'manual')`,
    [overlappingLessonId, editionId],
  );
  for (const pageNumber of [10, 11, 12]) {
    await client.query(
      `insert into public.textbook_pages
         (id, edition_id, file_id, ingestion_run_id, pdf_page_number, raw_text, normalized_text, layout, content_hash)
       values ($1, $2, $3, $4, $5, $6, $6, '{"version":2,"blocks":[]}'::jsonb, $7)`,
      [randomUUID(), editionId, fileId, runId, pageNumber, `Trang ${pageNumber}`, sha256(`page:${suffix}:${pageNumber}`)],
    );
  }
  await client.query("set local session_replication_role = origin");
  return { client, reviewerId, editionId, fileId, runId, lessonId, overlappingLessonId };
}

async function insertScopeReview(input: {
  client: pg.Client;
  editionId: string;
  lessonId: string;
  fileId: string;
  runId: string;
  reviewerId: string;
  pageStart: number;
  pageEnd: number;
}) {
  return input.client.query<{
    id: string;
    lesson_title: string;
    chapter_title: string | null;
    lesson_code: string | null;
    page_start: number;
    page_end: number;
    review_hash: string;
  }>(
    `insert into public.textbook_lesson_scope_reviews
       (edition_id, lesson_id, file_id, ingestion_run_id, page_start, page_end, reviewed_by_user_id)
     values ($1, $2, $3, $4, $5, $6, $7)
     returning id, lesson_title, chapter_title, lesson_code, page_start, page_end, review_hash`,
    [input.editionId, input.lessonId, input.fileId, input.runId, input.pageStart, input.pageEnd, input.reviewerId],
  );
}

afterEach(async () => {
  await Promise.all(clients.splice(0).map(async (client) => {
    await client.query("rollback").catch(() => undefined);
    await client.end().catch(() => undefined);
  }));
});

describe("SGK lesson scope review database gate", () => {
  it("records a reviewer-confirmed range against the exact current SGK source", async () => {
    const fixture = await createScopeFixture();

    const reviewed = await insertScopeReview({
      client: fixture.client,
      editionId: fixture.editionId,
      lessonId: fixture.lessonId,
      fileId: fixture.fileId,
      runId: fixture.runId,
      reviewerId: fixture.reviewerId,
      pageStart: 10,
      pageEnd: 11,
    });

    expect(reviewed.rows).toEqual([expect.objectContaining({
      lesson_title: "Nguyên hàm",
      chapter_title: "Chương IV",
      lesson_code: "11",
      page_start: 10,
      page_end: 11,
      review_hash: expect.stringMatching(/^[a-f0-9]{64}$/u),
    })]);
  });

  it("rejects an overlapping range for a second catalog lesson", async () => {
    const fixture = await createScopeFixture();
    await insertScopeReview({ ...fixture, reviewerId: fixture.reviewerId, pageStart: 10, pageEnd: 11 });

    await expect(insertScopeReview({
      ...fixture,
      lessonId: fixture.overlappingLessonId,
      reviewerId: fixture.reviewerId,
      pageStart: 11,
      pageEnd: 12,
    })).rejects.toThrow("textbook_lesson_scope_review_overlap");
  });

  it("rejects a reviewer identity without a content role", async () => {
    const fixture = await createScopeFixture();
    const unprivilegedUserId = randomUUID();
    await fixture.client.query("insert into auth.users (id) values ($1)", [unprivilegedUserId]);

    await expect(insertScopeReview({
      ...fixture,
      reviewerId: unprivilegedUserId,
      pageStart: 10,
      pageEnd: 11,
    })).rejects.toThrow("textbook_lesson_scope_review_reviewer_invalid");
  });

  it("rejects a range that disagrees with the current catalog row", async () => {
    const fixture = await createScopeFixture();

    await expect(insertScopeReview({
      ...fixture,
      reviewerId: fixture.reviewerId,
      pageStart: 10,
      pageEnd: 12,
    })).rejects.toThrow("textbook_lesson_scope_review_catalog_mismatch");
  });

  it("keeps confirmed scope evidence immutable", async () => {
    const fixture = await createScopeFixture();
    const reviewed = await insertScopeReview({
      ...fixture,
      reviewerId: fixture.reviewerId,
      pageStart: 10,
      pageEnd: 11,
    });
    const reviewId = reviewed.rows[0]!.id;

    await fixture.client.query("savepoint scope_review_update");
    await expect(fixture.client.query(
      "update public.textbook_lesson_scope_reviews set page_end = 12 where id = $1",
      [reviewId],
    )).rejects.toThrow("textbook_lesson_scope_review_immutable");
    await fixture.client.query("rollback to savepoint scope_review_update");

    await fixture.client.query("savepoint scope_review_delete");
    await expect(fixture.client.query(
      "delete from public.textbook_lesson_scope_reviews where id = $1",
      [reviewId],
    )).rejects.toThrow("textbook_lesson_scope_review_immutable");
    await fixture.client.query("rollback to savepoint scope_review_delete");
  });

  it("does not expose scope evidence to browser database roles", async () => {
    const fixture = await createScopeFixture();

    const security = await fixture.client.query<{
      relrowsecurity: boolean;
      anonSelect: boolean;
      authenticatedSelect: boolean;
    }>(
      `select relation.relrowsecurity,
              has_table_privilege('anon', relation.oid, 'select') as "anonSelect",
              has_table_privilege('authenticated', relation.oid, 'select') as "authenticatedSelect"
         from pg_class relation
        where relation.oid = 'public.textbook_lesson_scope_reviews'::regclass`,
    );

    expect(security.rows).toEqual([{ relrowsecurity: true, anonSelect: false, authenticatedSelect: false }]);
  });
});
