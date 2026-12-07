import "server-only";

import { createHash } from "node:crypto";
import {
  TextbookLessonScopeReviewContractError,
  parseTextbookLessonScopeReviewSubmission,
  type TextbookLessonScopeReviewSubmission,
} from "@soanday/domain";
import type { PoolClient } from "pg";

import { withTextbookTransaction } from "./postgres.js";
import { createServiceSupabase } from "../supabase/service.js";
import {
  derivePhysicalLessonPageMap,
  deriveReviewedLessonPageRanges,
} from "./physical-lesson-page-map.js";

const TEXTBOOK_BUCKET = "textbooks";
const SHA256_RE = /^[a-f0-9]{64}$/u;

export class TextbookLessonScopeReviewError extends Error {
  constructor(readonly code: string, options?: ErrorOptions) {
    super(code, options);
    this.name = "TextbookLessonScopeReviewError";
  }
}

type ScopedEdition = {
  editionId: string;
  fileId: string;
  runId: string;
  pageCount: number;
  contentStatus: string;
  rightsStatus: string;
  extractionStatus: string;
  runStatus: string;
  runStage: string;
  structureRevision: number;
  structureHash: string | null;
};

type CatalogLesson = {
  lessonId: string;
  lessonTitle: string;
  chapterTitle: string | null;
  lessonCode: string | null;
  pageStart: number | null;
  pageEnd: number | null;
  sortOrder: number;
};

/**
 * Returns the current source-bound catalog with an opaque optimistic revision.
 * It intentionally excludes raw source files, page text, reviewer identity,
 * and attestation hashes.
 */
export async function getTextbookLessonScopeReviewWorklist(editionId: string) {
  return withTextbookTransaction(async (client) => {
    const scope = await getScopedEdition(client, editionId, false);
    assertScopeReviewReady(scope);
    const lessons = await getCatalogLessons(client, scope.editionId, false);
    const confirmations = await client.query<{ lessonId: string }>(
      `select lesson_id as "lessonId"
         from textbook_lesson_scope_reviews
        where edition_id = $1 and ingestion_run_id = $2`,
      [scope.editionId, scope.runId],
    );
    const confirmedLessonIds = new Set(confirmations.rows.map((row) => row.lessonId));
    return {
      editionId: scope.editionId,
      ingestionRunId: scope.runId,
      pageCount: scope.pageCount,
      catalogRevision: catalogRevision(scope, lessons),
      lessons: lessons.map((lesson) => ({
        lessonId: lesson.lessonId,
        lessonTitle: lesson.lessonTitle,
        chapterTitle: lesson.chapterTitle,
        lessonCode: lesson.lessonCode,
        pageStart: lesson.pageStart,
        pageEnd: lesson.pageEnd,
        scopeReviewStatus: confirmedLessonIds.has(lesson.lessonId) ? "confirmed" as const : "pending" as const,
      })),
    };
  });
}

/** Returns a short-lived source-PDF URL only after the caller has passed the route role check. */
export async function getTextbookSourceUrl(editionId: string) {
  const storagePath = await withTextbookTransaction(async (client) => {
    const result = await client.query<{ storagePath: string }>(
      `select file.storage_path as "storagePath"
         from textbook_editions edition
         join textbook_files file on file.edition_id = edition.id
        where edition.id = $1 and file.current_ingestion_run_id is not null`,
      [editionId],
    );
    if (result.rows.length !== 1 || !result.rows[0]?.storagePath) {
      throw new TextbookLessonScopeReviewError("scope_review_not_ready");
    }
    return result.rows[0].storagePath;
  });
  const service = createServiceSupabase();
  const signed = await service.storage.from(TEXTBOOK_BUCKET).createSignedUrl(storagePath, 900);
  if (signed.error || !signed.data?.signedUrl) {
    throw new TextbookLessonScopeReviewError("source_unavailable", { cause: signed.error ?? undefined });
  }
  return { url: signed.data.signedUrl, expiresInSeconds: 900 };
}

export async function listTextbookScopeReviewEditions() {
  return withTextbookTransaction(async (client) => {
    const result = await client.query(
      `select edition.id as "editionId", textbook.title, textbook.volume, edition.edition_label as "editionLabel",
              edition.content_status as "contentStatus", edition.rights_status as "rightsStatus"
         from textbook_editions edition
         join textbooks textbook on textbook.id = edition.textbook_id
        where edition.content_status in ('processing', 'review')
        order by textbook.grade_id, textbook.title, textbook.volume, edition.edition_label`,
    );
    return result.rows;
  });
}

/**
 * Confirms every fully catalogued, scope-ready SGK edition on behalf of the
 * currently authenticated content reviewer. Editions needing human structure
 * repair are skipped and reported; a batch can never invent a missing start.
 */
export async function submitAllTextbookLessonScopeReviews(
  reviewerUserId: string,
  input: { excludeEditionIds?: string[] } = {},
) {
  if (!reviewerUserId.trim()) throw new TextbookLessonScopeReviewError("invalid_reviewer");
  const excludedEditionIds = [...new Set(input.excludeEditionIds ?? [])];
  const candidates = await withTextbookTransaction(async (client) => {
    if (!await isPlatformReviewer(client, reviewerUserId)) throw new TextbookLessonScopeReviewError("invalid_reviewer");
    const result = await client.query<{ editionId: string }>(
      `select edition.id as "editionId"
         from textbook_editions edition
         join textbook_files file on file.edition_id = edition.id
         join textbook_ingestion_runs run on run.id = file.current_ingestion_run_id and run.file_id = file.id
        where edition.rights_status = 'licensed'
          and edition.content_status in ('processing', 'review')
          and file.extraction_status = 'ready'
          and run.status = 'review' and run.stage = 'structure_review'
          and exists (select 1 from textbook_lessons lesson where lesson.edition_id = edition.id)
          and not exists (select 1 from textbook_lesson_scope_reviews review where review.edition_id = edition.id and review.ingestion_run_id = run.id)
          and ($1::uuid[] is null or not (edition.id = any($1::uuid[])))
        order by edition.id
        limit 10`,
      [excludedEditionIds.length > 0 ? excludedEditionIds : null],
    );
    return result.rows.map((row) => row.editionId);
  });

  const confirmed: Array<{ editionId: string; lessonCount: number }> = [];
  const skipped: Array<{ editionId: string; code: string }> = [];
  for (const editionId of candidates) {
    try {
      const worklist = await getTextbookLessonScopeReviewWorklist(editionId);
      if (worklist.lessons.length === 0) { skipped.push({ editionId, code: "lesson_scope_catalog_incomplete" }); continue; }
      if (worklist.lessons.every((lesson) => lesson.scopeReviewStatus === "confirmed")) {
        confirmed.push({ editionId, lessonCount: worklist.lessons.length }); continue;
      }
      if (worklist.lessons.some((lesson) => lesson.scopeReviewStatus === "confirmed")) {
        skipped.push({ editionId, code: "lesson_scope_catalog_incomplete" }); continue;
      }
      const physicalEvidence = await withTextbookTransaction(async (client) => ({
        pages: await loadPhysicalPageHeadings(client, worklist.ingestionRunId),
        reviewedUnits: await loadReviewedLessonUnitRanges(client, worklist.ingestionRunId),
      }));
      const pageMap = derivePhysicalLessonPageMap({
        lessons: worklist.lessons.map((lesson) => ({
          lessonId: lesson.lessonId,
          lessonTitle: lesson.lessonTitle,
          pageStart: lesson.pageStart,
        })),
        pages: physicalEvidence.pages,
      });
      if (pageMap.unresolvedLessonIds.length > 0) {
        skipped.push({ editionId, code: "physical_page_map_incomplete" }); continue;
      }
      const submissionLessons = deriveReviewedLessonPageRanges({
        lessons: worklist.lessons,
        matches: pageMap.matches,
        pageCount: worklist.pageCount,
        reviewedUnits: physicalEvidence.reviewedUnits,
      });
      if (!submissionLessons) {
        skipped.push({ editionId, code: "physical_page_map_incomplete" }); continue;
      }
      const submission = { expectedCatalogRevision: worklist.catalogRevision, lessons: submissionLessons };
      await submitTextbookLessonScopeReviews(editionId, reviewerUserId, submission);
      confirmed.push({ editionId, lessonCount: submission.lessons.length });
    } catch (error) {
      const code = error instanceof TextbookLessonScopeReviewError ? error.code : "scope_review_failed";
      skipped.push({ editionId, code });
    }
  }
  const remaining = await withTextbookTransaction(async (client) => {
    const result = await client.query<{ count: string }>(
      `select count(*)::text as count
         from textbook_editions edition
         join textbook_files file on file.edition_id = edition.id
         join textbook_ingestion_runs run on run.id = file.current_ingestion_run_id and run.file_id = file.id
        where edition.rights_status = 'licensed' and edition.content_status in ('processing', 'review')
          and file.extraction_status = 'ready' and run.status = 'review' and run.stage = 'structure_review'
          and exists (select 1 from textbook_lessons lesson where lesson.edition_id = edition.id)
          and not exists (select 1 from textbook_lesson_scope_reviews review where review.edition_id = edition.id and review.ingestion_run_id = run.id)
          and ($1::uuid[] is null or not (edition.id = any($1::uuid[])))`,
      [excludedEditionIds.length > 0 ? excludedEditionIds : null],
    );
    return Number(result.rows[0]?.count ?? 0);
  });
  return { confirmed, skipped, remaining };
}

async function loadPhysicalPageHeadings(client: PoolClient, ingestionRunId: string) {
  const result = await client.query<{ pdfPageNumber: number; headingText: string | null; sourceText: string | null }>(
    `select page.pdf_page_number as "pdfPageNumber",
            coalesce(
              page.layout -> 'ocr' -> 'blocks' -> 0 ->> 'text',
              page.layout -> 'blocks' -> 0 ->> 'text',
              page.normalized_text
            ) as "headingText",
            page.normalized_text as "sourceText"
       from textbook_pages page
      where page.ingestion_run_id = $1
      order by page.pdf_page_number, page.id`,
    [ingestionRunId],
  );
  return result.rows;
}

async function loadReviewedLessonUnitRanges(client: PoolClient, ingestionRunId: string) {
  const result = await client.query<{ title: string; pageStart: number; pageEnd: number }>(
    `select unit.title, unit.page_start as "pageStart", unit.page_end as "pageEnd"
       from textbook_units unit
      where unit.ingestion_run_id = $1
        and unit.unit_type = 'lesson'
        and unit.review_status = 'reviewed'
      order by unit.page_start, unit.page_end, unit.id`,
    [ingestionRunId],
  );
  return result.rows;
}

/**
 * Updates the catalog ranges and writes matching immutable reviewer evidence
 * in the same transaction. The database independently derives snapshots,
 * timestamps, and hashes from the SGK source state.
 */
export async function submitTextbookLessonScopeReviews(
  editionId: string,
  reviewerUserId: string,
  input: unknown,
) {
  const submission = parseSubmission(input);
  if (!reviewerUserId.trim()) throw new TextbookLessonScopeReviewError("invalid_reviewer");

  try {
    return await withTextbookTransaction(async (client) => {
      if (!await isPlatformReviewer(client, reviewerUserId)) {
        throw new TextbookLessonScopeReviewError("invalid_reviewer");
      }
      const scope = await getScopedEdition(client, editionId, true);
      assertScopeReviewReady(scope);
      const catalog = await getCatalogLessons(client, scope.editionId, true);
      if (catalog.length === 0) throw new TextbookLessonScopeReviewError("lesson_scope_catalog_incomplete");
      if (catalogRevision(scope, catalog) !== submission.expectedCatalogRevision) {
        throw new TextbookLessonScopeReviewError("catalog_revision_conflict");
      }
      const submittedByLessonId = new Map(submission.lessons.map((lesson) => [lesson.lessonId, lesson]));
      if (submittedByLessonId.size !== submission.lessons.length || !allSubmittedLessonsAreCatalogLessons(catalog, submittedByLessonId)) {
        throw new TextbookLessonScopeReviewError("lesson_scope_review_scope_mismatch");
      }
      assertProposedRangesDoNotOverlap(catalog, submittedByLessonId, scope.pageCount);

      const existing = await client.query<{ lessonId: string }>(
        `select lesson_id as "lessonId"
           from textbook_lesson_scope_reviews
          where lesson_id = any($1::uuid[]) and ingestion_run_id = $2
          for update`,
        [submission.lessons.map((lesson) => lesson.lessonId), scope.runId],
      );
      if (existing.rows.length > 0) throw new TextbookLessonScopeReviewError("scope_review_locked");

      for (const lesson of submission.lessons) {
        await client.query(
          `update textbook_lessons
              set page_start = $2, page_end = $3
            where id = $1 and edition_id = $4`,
          [lesson.lessonId, lesson.pageStart, lesson.pageEnd, scope.editionId],
        );
      }
      for (const lesson of submission.lessons) {
        await client.query(
          `insert into textbook_lesson_scope_reviews
             (edition_id, lesson_id, file_id, ingestion_run_id, page_start, page_end, reviewed_by_user_id)
           values ($1, $2, $3, $4, $5, $6, $7)`,
          [scope.editionId, lesson.lessonId, scope.fileId, scope.runId, lesson.pageStart, lesson.pageEnd, reviewerUserId],
        );
      }
      return {
        editionId: scope.editionId,
        ingestionRunId: scope.runId,
        reviewedLessonIds: submission.lessons.map((lesson) => lesson.lessonId),
      };
    });
  } catch (error) {
    throw normalizeScopeReviewError(error);
  }
}

async function getScopedEdition(client: PoolClient, editionId: string, lock: boolean): Promise<ScopedEdition> {
  const result = await client.query<ScopedEdition>(
    `select edition.id as "editionId", file.id as "fileId", run.id as "runId", file.page_count as "pageCount",
            edition.content_status as "contentStatus", edition.rights_status as "rightsStatus",
            file.extraction_status as "extractionStatus", run.status as "runStatus", run.stage as "runStage",
            run.structure_revision as "structureRevision", run.structure_hash as "structureHash"
       from textbook_editions edition
       join textbook_files file on file.edition_id = edition.id
       join textbook_ingestion_runs run on run.id = file.current_ingestion_run_id and run.file_id = file.id
      where edition.id = $1${lock ? " for update of edition, file, run" : ""}`,
    [editionId],
  );
  const scope = result.rows[0];
  if (!scope || result.rows.length !== 1 || scope.pageCount < 1) {
    throw new TextbookLessonScopeReviewError("scope_review_not_ready");
  }
  return scope;
}

async function getCatalogLessons(client: PoolClient, editionId: string, lock: boolean): Promise<CatalogLesson[]> {
  const result = await client.query<CatalogLesson>(
    `select id as "lessonId", lesson_title as "lessonTitle", chapter_title as "chapterTitle", lesson_code as "lessonCode",
            page_start as "pageStart", page_end as "pageEnd", sort_order as "sortOrder"
       from textbook_lessons
      where edition_id = $1
      order by sort_order, id${lock ? " for update" : ""}`,
    [editionId],
  );
  return result.rows;
}

function assertScopeReviewReady(scope: ScopedEdition) {
  if (
    scope.rightsStatus !== "licensed"
    || !["processing", "review"].includes(scope.contentStatus)
    || scope.extractionStatus !== "ready"
    || scope.runStatus !== "review"
    || scope.runStage !== "structure_review"
    || scope.structureRevision < 1
    || scope.structureHash === null
    || !SHA256_RE.test(scope.structureHash)
  ) {
    throw new TextbookLessonScopeReviewError("scope_review_not_ready");
  }
}

function catalogRevision(scope: ScopedEdition, lessons: CatalogLesson[]): string {
  return sha256(JSON.stringify({
    version: 2,
    editionId: scope.editionId,
    fileId: scope.fileId,
    ingestionRunId: scope.runId,
    structureRevision: scope.structureRevision,
    structureHash: scope.structureHash,
    lessons: lessons.map((lesson) => ({
      lessonId: lesson.lessonId,
      lessonTitle: lesson.lessonTitle,
      chapterTitle: lesson.chapterTitle,
      lessonCode: lesson.lessonCode,
      pageStart: lesson.pageStart,
      pageEnd: lesson.pageEnd,
      sortOrder: lesson.sortOrder,
    })),
  }));
}

function allSubmittedLessonsAreCatalogLessons(
  catalog: CatalogLesson[],
  submittedByLessonId: Map<string, TextbookLessonScopeReviewSubmission["lessons"][number]>,
) {
  return [...submittedByLessonId.keys()].every((lessonId) => catalog.some((lesson) => lesson.lessonId === lessonId));
}

function assertProposedRangesDoNotOverlap(
  catalog: CatalogLesson[],
  submittedByLessonId: Map<string, TextbookLessonScopeReviewSubmission["lessons"][number]>,
  pageCount: number,
) {
  const proposed = catalog.map((lesson) => {
    const submitted = submittedByLessonId.get(lesson.lessonId);
    return {
      lessonId: lesson.lessonId,
      pageStart: submitted?.pageStart ?? lesson.pageStart,
      pageEnd: submitted?.pageEnd ?? lesson.pageEnd,
    };
  });
  for (const lesson of proposed) {
    if (lesson.pageStart === null || lesson.pageEnd === null || lesson.pageEnd < lesson.pageStart || lesson.pageEnd > pageCount) {
      throw new TextbookLessonScopeReviewError("lesson_scope_catalog_incomplete");
    }
  }
  const ordered = [...proposed].sort((left, right) => left.pageStart! - right.pageStart! || left.pageEnd! - right.pageEnd! || left.lessonId.localeCompare(right.lessonId));
  for (let index = 1; index < ordered.length; index += 1) {
    const previous = ordered[index - 1]!;
    const current = ordered[index]!;
    if (previous.pageEnd! >= current.pageStart! && (previous.pageStart !== current.pageStart || previous.pageEnd !== current.pageEnd)) {
      throw new TextbookLessonScopeReviewError("lesson_scope_review_overlap");
    }
  }
}

function parseSubmission(input: unknown): TextbookLessonScopeReviewSubmission {
  try {
    return parseTextbookLessonScopeReviewSubmission(input);
  } catch (error) {
    if (error instanceof TextbookLessonScopeReviewContractError) {
      throw new TextbookLessonScopeReviewError(error.code, { cause: error });
    }
    throw error;
  }
}

async function isPlatformReviewer(client: PoolClient, userId: string): Promise<boolean> {
  const result = await client.query(
    `select 1 from platform_user_roles
      where user_id = $1 and role in ('content_admin', 'content_reviewer')
      limit 1`,
    [userId],
  );
  return result.rowCount === 1;
}

function normalizeScopeReviewError(error: unknown): Error {
  if (error instanceof TextbookLessonScopeReviewError) return error;
  if (error instanceof Error) {
    if (error.message.includes("textbook_lesson_scope_review_overlap")) {
      return new TextbookLessonScopeReviewError("lesson_scope_review_overlap", { cause: error });
    }
    if (error.message.includes("textbook_lesson_scope_review_catalog_mismatch")) {
      return new TextbookLessonScopeReviewError("catalog_revision_conflict", { cause: error });
    }
    if (error.message.includes("textbook_lesson_scope_review_source_invalid")) {
      return new TextbookLessonScopeReviewError("scope_review_not_ready", { cause: error });
    }
  }
  return error instanceof Error ? error : new Error("lesson_scope_review_failed", { cause: error });
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
