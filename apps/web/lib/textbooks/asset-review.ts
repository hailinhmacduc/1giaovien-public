import "server-only";

import { createHash } from "node:crypto";
import {
  TextbookAssetReviewContractError,
  parseTextbookPageAssetReviewSubmission,
  type TextbookPageAssetReviewSubmission,
} from "@soanday/domain";
import type { PoolClient } from "pg";

import { withTextbookTransaction } from "./postgres.js";

export type TextbookPublicationCheck =
  | "edition_not_ready"
  | "rights_not_licensed"
  | "active_run_not_completed"
  | "lesson_ranges_incomplete"
  | "reviewed_lessons_missing"
  | "chunks_missing"
  | "asset_page_reviews_incomplete";

export class TextbookAssetReviewError extends Error {
  constructor(readonly code: string, readonly checks: TextbookPublicationCheck[] = [], options?: ErrorOptions) {
    super(code, options);
    this.name = "TextbookAssetReviewError";
  }
}

type ScopedEdition = {
  editionId: string;
  runId: string;
  fileId: string;
  pageCount: number;
  contentStatus: string;
  rightsStatus: string;
  runStatus: string;
  approvedAt: Date | null;
};

/** Returns only pages in reviewed lesson ranges; raw asset storage is never exposed. */
export async function getTextbookAssetReviewWorklist(editionId: string) {
  return withTextbookTransaction(async (client) => {
    const scope = await getScopedEdition(client, editionId, false);
    const result = await client.query<{
      pageId: string;
      pdfPageNumber: number;
      contentHash: string;
      renderedImageSha256: string | null;
      reviewedAt: Date | null;
      reviewedAssetCount: number | null;
    }>(
      `select page.id as "pageId", page.pdf_page_number as "pdfPageNumber", page.content_hash as "contentHash",
              page.rendered_image_sha256 as "renderedImageSha256", review.reviewed_at as "reviewedAt",
              review.reviewed_asset_count as "reviewedAssetCount"
         from textbook_pages page
         left join textbook_page_asset_reviews review on review.page_id = page.id
        where page.edition_id = $1 and page.ingestion_run_id = $2
          and exists (
            select 1 from textbook_lessons lesson
             where lesson.edition_id = $1
               and page.pdf_page_number between lesson.page_start and lesson.page_end
          )
        order by page.pdf_page_number`,
      [scope.editionId, scope.runId],
    );
    return { editionId: scope.editionId, ingestionRunId: scope.runId, pages: result.rows };
  });
}

/**
 * Atomically records all formulas/visuals that a reviewer saw on each page,
 * including an explicit empty array when the page contains none. The database
 * owns reviewer timestamps and hashes; supplied hashes are used only for an
 * optimistic stale-page check.
 */
export async function submitTextbookPageAssetReviews(
  editionId: string,
  reviewerUserId: string,
  input: unknown[],
) {
  const submissions = parseSubmissions(input);
  if (!reviewerUserId.trim()) throw new TextbookAssetReviewError("invalid_reviewer");
  return withTextbookTransaction(async (client) => {
    if (!await isPlatformReviewer(client, reviewerUserId)) throw new TextbookAssetReviewError("invalid_reviewer");
    const scope = await getScopedEdition(client, editionId, true);
    if (scope.contentStatus !== "review" || scope.approvedAt === null) {
      throw new TextbookAssetReviewError("asset_review_not_ready");
    }
    const pageIds = submissions.map((submission) => submission.pageId);
    if (new Set(pageIds).size !== pageIds.length) throw new TextbookAssetReviewError("duplicate_page_review");
    const pages = await client.query<{ id: string; contentHash: string }>(
      `select id, content_hash as "contentHash"
         from textbook_pages
        where edition_id = $1 and ingestion_run_id = $2 and id = any($3::uuid[])
        for update`,
      [scope.editionId, scope.runId, pageIds],
    );
    if (pages.rows.length !== submissions.length) throw new TextbookAssetReviewError("page_review_scope_mismatch");
    const hashes = new Map(pages.rows.map((page) => [page.id, page.contentHash]));
    for (const submission of submissions) {
      if (hashes.get(submission.pageId) !== submission.expectedPageContentHash) {
        throw new TextbookAssetReviewError("stale_page_content");
      }
    }
    const existing = await client.query<{ page_id: string }>(
      `select page_id from textbook_page_asset_reviews where page_id = any($1::uuid[]) for update`,
      [pageIds],
    );
    if (existing.rows.length > 0) throw new TextbookAssetReviewError("asset_review_locked");

    for (const submission of submissions) {
      for (const asset of submission.assets) {
        await client.query(
          `insert into textbook_assets
             (page_id, asset_type, label, caption_text, extracted_text, bbox, content_hash, review_status, reviewed_by_user_id)
           values ($1, $2, $3, $4, $5, $6::jsonb, $7, 'reviewed', $8)`,
          [
            submission.pageId,
            asset.assetType,
            asset.label,
            asset.captionText,
            asset.extractedText,
            JSON.stringify(asset.bbox),
            sha256(JSON.stringify({ pageId: submission.pageId, asset })),
            reviewerUserId,
          ],
        );
      }
      await client.query(
        `insert into textbook_page_asset_reviews
           (page_id, reviewed_page_content_hash, reviewed_rendered_image_sha256, reviewed_asset_count,
            reviewed_by_user_id, reviewed_at, review_hash)
         values ($1, $2, null, $3, $4, now(), $5)`,
        [
          submission.pageId,
          submission.expectedPageContentHash,
          submission.assets.length,
          reviewerUserId,
          sha256(JSON.stringify({ pageId: submission.pageId, expectedPageContentHash: submission.expectedPageContentHash, assetCount: submission.assets.length })),
        ],
      );
    }
    return { editionId: scope.editionId, reviewedPageIds: pageIds };
  });
}

export async function getTextbookPublicationReadiness(editionId: string) {
  return withTextbookTransaction(async (client) => {
    const scope = await getScopedEdition(client, editionId, false);
    return { editionId: scope.editionId, ingestionRunId: scope.runId, checks: await publicationChecks(client, scope) };
  });
}

/** Atomically marks all already-built chunks and then the edition published. */
export async function publishTextbookEdition(editionId: string) {
  return withTextbookTransaction(async (client) => {
    const scope = await getScopedEdition(client, editionId, true);
    if (scope.contentStatus === "published") return { editionId: scope.editionId, contentStatus: "published" as const };
    const checks = await publicationChecks(client, scope);
    if (checks.length > 0) throw new TextbookAssetReviewError("publication_not_ready", checks);
    const chunks = await client.query(
      `update textbook_chunks set published = true
        where edition_id = $1 and ingestion_run_id = $2 and published = false`,
      [scope.editionId, scope.runId],
    );
    if (chunks.rowCount === 0) throw new TextbookAssetReviewError("publication_not_ready", ["chunks_missing"]);
    const edition = await client.query(
      `update textbook_editions set content_status = 'published'
        where id = $1 and content_status = 'review'`,
      [scope.editionId],
    );
    if (edition.rowCount !== 1) throw new TextbookAssetReviewError("edition_not_ready");
    return { editionId: scope.editionId, contentStatus: "published" as const };
  });
}

async function getScopedEdition(client: PoolClient, editionId: string, lock: boolean): Promise<ScopedEdition> {
  const result = await client.query<ScopedEdition>(
    `select edition.id as "editionId", run.id as "runId", file.id as "fileId", file.page_count as "pageCount",
            edition.content_status as "contentStatus", edition.rights_status as "rightsStatus",
            run.status as "runStatus", run.approved_at as "approvedAt"
       from textbook_editions edition
       join textbook_ingestion_runs run on run.id = edition.active_ingestion_run_id
       join textbook_files file on file.id = run.file_id and file.edition_id = edition.id
      where edition.id = $1${lock ? " for update of edition, run, file" : ""}`,
    [editionId],
  );
  const scope = result.rows[0];
  if (!scope || !scope.pageCount) throw new TextbookAssetReviewError("edition_not_ready", ["edition_not_ready"]);
  return scope;
}

async function publicationChecks(client: PoolClient, scope: ScopedEdition): Promise<TextbookPublicationCheck[]> {
  const checks: TextbookPublicationCheck[] = [];
  if (scope.contentStatus !== "review") checks.push("edition_not_ready");
  if (scope.rightsStatus !== "licensed") checks.push("rights_not_licensed");
  if (scope.runStatus !== "completed" || scope.approvedAt === null) checks.push("active_run_not_completed");
  const result = await client.query<{
    lessonsExist: boolean;
    lessonRangesValid: boolean;
    reviewedLessonsValid: boolean;
    chunkCount: number;
    pageReviewsComplete: boolean;
  }>(
    `select
       exists (select 1 from textbook_lessons lesson where lesson.edition_id = $1) as "lessonsExist",
       not exists (
         select 1 from textbook_lessons lesson
          where lesson.edition_id = $1
            and (lesson.page_start is null or lesson.page_end is null or lesson.page_end < lesson.page_start or lesson.page_end > $3)
       ) as "lessonRangesValid",
       exists (
         select 1 from textbook_units unit
          where unit.edition_id = $1 and unit.ingestion_run_id = $2 and unit.unit_type = 'lesson' and unit.review_status = 'reviewed'
       ) and not exists (
         select 1 from textbook_units unit
          where unit.edition_id = $1 and unit.ingestion_run_id = $2 and unit.unit_type = 'lesson' and unit.review_status <> 'reviewed'
       ) as "reviewedLessonsValid",
       (select count(*)::int from textbook_chunks chunk where chunk.edition_id = $1 and chunk.ingestion_run_id = $2) as "chunkCount",
       not exists (
         select 1 from textbook_pages page
          where page.edition_id = $1 and page.ingestion_run_id = $2
            and exists (select 1 from textbook_lessons lesson where lesson.edition_id = $1 and page.pdf_page_number between lesson.page_start and lesson.page_end)
            and not exists (
              select 1 from textbook_page_asset_reviews review
               where review.page_id = page.id
                 and review.reviewed_page_content_hash = page.content_hash
                 and review.reviewed_rendered_image_sha256 is not distinct from page.rendered_image_sha256
            )
       ) as "pageReviewsComplete"`,
    [scope.editionId, scope.runId, scope.pageCount],
  );
  const state = result.rows[0];
  if (!state?.lessonsExist || !state.lessonRangesValid) checks.push("lesson_ranges_incomplete");
  if (!state?.reviewedLessonsValid) checks.push("reviewed_lessons_missing");
  if (!state || state.chunkCount === 0) checks.push("chunks_missing");
  if (!state?.pageReviewsComplete) checks.push("asset_page_reviews_incomplete");
  return checks;
}

function parseSubmissions(input: unknown[]): TextbookPageAssetReviewSubmission[] {
  try {
    return input.map((submission) => parseTextbookPageAssetReviewSubmission(submission));
  } catch (error) {
    if (error instanceof TextbookAssetReviewContractError) throw new TextbookAssetReviewError(error.code, [], { cause: error });
    throw error;
  }
}

async function isPlatformReviewer(client: PoolClient, userId: string): Promise<boolean> {
  const result = await client.query(
    `select 1 from platform_user_roles
      where user_id = $1 and role in ('content_admin', 'content_reviewer') limit 1`,
    [userId],
  );
  return result.rowCount === 1;
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
