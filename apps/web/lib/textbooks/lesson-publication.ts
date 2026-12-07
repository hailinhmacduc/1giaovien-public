import "server-only";

import type { PoolClient } from "pg";

import { withTextbookTransaction } from "./postgres.js";

export type TextbookLessonPublicationCheck =
  | "lesson_not_ready"
  | "rights_not_licensed"
  | "active_run_not_completed"
  | "page_reviews_incomplete"
  | "chunks_missing"
  | "chunk_range_not_closed"
  | "chunk_provenance_invalid"
  | "lesson_scope_review_missing"
  | "lesson_scope_review_stale"
  | "draft_publication_exists";

export class TextbookLessonPublicationError extends Error {
  constructor(readonly code: string, readonly checks: TextbookLessonPublicationCheck[] = [], options?: ErrorOptions) {
    super(code, options);
    this.name = "TextbookLessonPublicationError";
  }
}

type ScopedLesson = {
  editionId: string;
  lessonId: string;
  lessonTitle: string;
  chapterTitle: string | null;
  lessonCode: string | null;
  pageStart: number | null;
  pageEnd: number | null;
  fileId: string;
  runId: string;
  contentStatus: string;
  rightsStatus: string;
  runStatus: string;
  approvedAt: Date | null;
};

type PublicationIdentity = {
  id: string;
  status: "draft" | "published";
  publicationHash: string | null;
  lessonScopeReviewHash: string | null;
};

/** Returns source-only checks for one exact lesson in the active SGK run. */
export async function getTextbookLessonPublicationReadiness(editionId: string, lessonId: string) {
  return withTextbookTransaction(async (client) => {
    const scope = await getScopedLesson(client, editionId, lessonId, false);
    const publication = await getPublication(client, scope);
    return {
      editionId: scope.editionId,
      lessonId: scope.lessonId,
      ingestionRunId: scope.runId,
      checks: await publicationChecks(client, scope, publication),
    };
  });
}

/**
 * Builds and releases one immutable lesson pack in a single PostgreSQL
 * transaction. The database triggers derive all hashes and revalidate the
 * current reviewer attestation, so caller input never controls evidence.
 */
export async function publishTextbookLesson(editionId: string, lessonId: string, publisherUserId: string) {
  if (!publisherUserId.trim()) throw new TextbookLessonPublicationError("invalid_publisher");
  return withTextbookTransaction(async (client) => {
    if (!await isContentAdmin(client, publisherUserId)) {
      throw new TextbookLessonPublicationError("invalid_publisher");
    }
    const scope = await getScopedLesson(client, editionId, lessonId, true);
    const existing = await getPublication(client, scope, true);
    if (existing?.status === "published") {
      const checks = await publicationChecks(client, scope, existing);
      if (!existing.publicationHash || checks.length > 0) {
        throw new TextbookLessonPublicationError("lesson_publication_not_ready", checks.length > 0 ? checks : ["lesson_not_ready"]);
      }
      return publishedResult(scope, existing);
    }

    const checks = await publicationChecks(client, scope, existing);
    if (checks.length > 0) throw new TextbookLessonPublicationError("lesson_publication_not_ready", checks);
    if (existing?.status === "draft") {
      throw new TextbookLessonPublicationError("lesson_publication_not_ready", ["draft_publication_exists"]);
    }

    const inserted = await client.query<{ id: string }>(
      `insert into textbook_lesson_publications
         (edition_id, lesson_id, file_id, ingestion_run_id, publisher_user_id)
       values ($1, $2, $3, $4, $5)
       returning id`,
      [scope.editionId, scope.lessonId, scope.fileId, scope.runId, publisherUserId],
    );
    const publicationId = inserted.rows[0]?.id;
    if (!publicationId) throw new TextbookLessonPublicationError("lesson_publication_not_ready", ["lesson_not_ready"]);

    await client.query(
      `insert into textbook_lesson_publication_pages (publication_id, page_id)
       select $1, page.id
         from textbook_pages page
        where page.edition_id = $2 and page.file_id = $3 and page.ingestion_run_id = $4
          and page.pdf_page_number between $5 and $6
        order by page.pdf_page_number, page.id`,
      [publicationId, scope.editionId, scope.fileId, scope.runId, scope.pageStart, scope.pageEnd],
    );
    await client.query(
      `update textbook_chunks set published = true
        where edition_id = $1 and ingestion_run_id = $2
          and page_start >= $3 and page_end <= $4 and published = false`,
      [scope.editionId, scope.runId, scope.pageStart, scope.pageEnd],
    );
    await client.query(
      `insert into textbook_lesson_publication_chunks (publication_id, chunk_id)
       select $1, chunk.id
         from textbook_chunks chunk
        where chunk.edition_id = $2 and chunk.ingestion_run_id = $3
          and chunk.page_start >= $4 and chunk.page_end <= $5
        order by chunk.chunk_index, chunk.id`,
      [publicationId, scope.editionId, scope.runId, scope.pageStart, scope.pageEnd],
    );
    const published = await client.query<{ id: string; publicationHash: string | null }>(
      `update textbook_lesson_publications
          set status = 'published'
        where id = $1 and status = 'draft'
        returning id, publication_hash as "publicationHash"`,
      [publicationId],
    );
    const publication = published.rows[0];
    if (!publication?.publicationHash) {
      throw new TextbookLessonPublicationError("lesson_publication_not_ready", ["lesson_not_ready"]);
    }
    return {
      editionId: scope.editionId,
      lessonId: scope.lessonId,
      ingestionRunId: scope.runId,
      publicationId: publication.id,
      publicationHash: publication.publicationHash,
      status: "published" as const,
    };
  });
}

function publishedResult(scope: ScopedLesson, publication: PublicationIdentity) {
  return {
    editionId: scope.editionId,
    lessonId: scope.lessonId,
    ingestionRunId: scope.runId,
    publicationId: publication.id,
    publicationHash: publication.publicationHash!,
    status: "published" as const,
  };
}

async function getScopedLesson(client: PoolClient, editionId: string, lessonId: string, lock: boolean): Promise<ScopedLesson> {
  const result = await client.query<ScopedLesson>(
    `select edition.id as "editionId", lesson.id as "lessonId", lesson.lesson_title as "lessonTitle",
            lesson.chapter_title as "chapterTitle", lesson.lesson_code as "lessonCode",
            lesson.page_start as "pageStart", lesson.page_end as "pageEnd", file.id as "fileId",
            run.id as "runId", edition.content_status as "contentStatus", edition.rights_status as "rightsStatus",
            run.status as "runStatus", run.approved_at as "approvedAt"
       from textbook_editions edition
       join textbook_lessons lesson on lesson.id = $2 and lesson.edition_id = edition.id
       join textbook_ingestion_runs run on run.id = edition.active_ingestion_run_id
       join textbook_files file on file.id = run.file_id and file.edition_id = edition.id
      where edition.id = $1${lock ? " for update of edition, lesson, run, file" : ""}`,
    [editionId, lessonId],
  );
  const scope = result.rows[0];
  if (!scope) throw new TextbookLessonPublicationError("lesson_publication_not_ready", ["lesson_not_ready"]);
  return scope;
}

async function getPublication(client: PoolClient, scope: ScopedLesson, lock = false): Promise<PublicationIdentity | null> {
  const result = await client.query<PublicationIdentity>(
    `select id, status, publication_hash as "publicationHash", lesson_scope_review_hash as "lessonScopeReviewHash"
       from textbook_lesson_publications
      where lesson_id = $1 and ingestion_run_id = $2${lock ? " for update" : ""}`,
    [scope.lessonId, scope.runId],
  );
  return result.rows[0] ?? null;
}

async function publicationChecks(
  client: PoolClient,
  scope: ScopedLesson,
  existing: PublicationIdentity | null,
): Promise<TextbookLessonPublicationCheck[]> {
  const checks: TextbookLessonPublicationCheck[] = [];
  if (scope.contentStatus !== "review" || scope.pageStart === null || scope.pageEnd === null || scope.pageEnd < scope.pageStart) {
    checks.push("lesson_not_ready");
  }
  if (scope.rightsStatus !== "licensed") checks.push("rights_not_licensed");
  if (scope.runStatus !== "completed" || scope.approvedAt === null) checks.push("active_run_not_completed");
  if (existing?.status === "draft") checks.push("draft_publication_exists");
  if (checks.length > 0) return checks;

  const state = await client.query<{
    pageCount: number;
    reviewedPageCount: number;
    chunkCount: number;
    escapingChunkCount: number;
    invalidProvenanceChunkCount: number;
    scopeReviewExists: boolean;
    scopeReviewMatches: boolean;
  }>(
    `select
       (select count(*)::int from textbook_pages page
         where page.edition_id = $1 and page.file_id = $2 and page.ingestion_run_id = $3
           and page.pdf_page_number between $4 and $5) as "pageCount",
       (select count(*)::int from textbook_pages page
         join textbook_page_asset_reviews review on review.page_id = page.id
         where page.edition_id = $1 and page.file_id = $2 and page.ingestion_run_id = $3
           and page.pdf_page_number between $4 and $5
           and review.reviewed_page_content_hash = page.content_hash
           and review.reviewed_rendered_image_sha256 is not distinct from page.rendered_image_sha256) as "reviewedPageCount",
       (select count(*)::int from textbook_chunks chunk
         where chunk.edition_id = $1 and chunk.ingestion_run_id = $3
           and chunk.page_start >= $4 and chunk.page_end <= $5) as "chunkCount",
       (select count(*)::int from textbook_chunks chunk
         where chunk.edition_id = $1 and chunk.ingestion_run_id = $3
           and chunk.page_start <= $5 and chunk.page_end >= $4
           and (chunk.page_start < $4 or chunk.page_end > $5)) as "escapingChunkCount",
       (select count(*)::int from textbook_chunks chunk
         where chunk.edition_id = $1 and chunk.ingestion_run_id = $3
           and chunk.page_start >= $4 and chunk.page_end <= $5
           and not (
             jsonb_typeof(chunk.source_provenance) = 'array'
             and jsonb_array_length(chunk.source_provenance) > 0
             and (select count(*) = count(distinct locator.value)
                    from jsonb_array_elements(chunk.source_provenance) locator(value))
             and not exists (
               select 1 from jsonb_array_elements(chunk.source_provenance) locator(value)
                where jsonb_typeof(locator.value) <> 'object'
                   or jsonb_typeof(locator.value -> 'pageId') <> 'string'
                   or jsonb_typeof(locator.value -> 'pdfPageNumber') <> 'number'
                   or jsonb_typeof(locator.value -> 'pageContentHash') <> 'string'
                   or not exists (
                     select 1 from textbook_pages source_page
                      where source_page.id::text = locator.value ->> 'pageId'
                        and source_page.edition_id = $1 and source_page.file_id = $2
                        and source_page.ingestion_run_id = $3
                        and source_page.pdf_page_number between $4 and $5
                        and source_page.pdf_page_number::text = locator.value ->> 'pdfPageNumber'
                        and source_page.content_hash = locator.value ->> 'pageContentHash'
                   )
             )
           )) as "invalidProvenanceChunkCount",
       exists (
         select 1 from textbook_lesson_scope_reviews review
          where review.edition_id = $1 and review.lesson_id = $6 and review.file_id = $2 and review.ingestion_run_id = $3
       ) as "scopeReviewExists",
       exists (
         select 1 from textbook_lesson_scope_reviews review
          where review.edition_id = $1 and review.lesson_id = $6 and review.file_id = $2 and review.ingestion_run_id = $3
            and review.lesson_title = $7 and review.chapter_title is not distinct from $8::text
            and review.lesson_code is not distinct from $9::text
            and review.page_start = $4 and review.page_end = $5
            and review.review_hash ~ '^[a-f0-9]{64}$'
            and ($10::text is null or review.review_hash = $10::text)
       ) as "scopeReviewMatches"`,
    [scope.editionId, scope.fileId, scope.runId, scope.pageStart, scope.pageEnd, scope.lessonId, scope.lessonTitle, scope.chapterTitle, scope.lessonCode, existing?.lessonScopeReviewHash ?? null],
  );
  const values = state.rows[0];
  const expectedPageCount = scope.pageEnd! - scope.pageStart! + 1;
  if (!values || values.pageCount !== expectedPageCount || values.pageCount !== values.reviewedPageCount) checks.push("page_reviews_incomplete");
  if (!values || values.chunkCount === 0) checks.push("chunks_missing");
  if (values && values.escapingChunkCount > 0) checks.push("chunk_range_not_closed");
  if (values && values.invalidProvenanceChunkCount > 0) checks.push("chunk_provenance_invalid");
  if (!values?.scopeReviewExists) checks.push("lesson_scope_review_missing");
  else if (!values.scopeReviewMatches || (existing?.status === "published" && !existing.lessonScopeReviewHash)) {
    checks.push("lesson_scope_review_stale");
  }
  return checks;
}

async function isContentAdmin(client: PoolClient, userId: string): Promise<boolean> {
  const result = await client.query(
    `select 1 from platform_user_roles
      where user_id = $1 and role = 'content_admin' limit 1`,
    [userId],
  );
  return result.rowCount === 1;
}
