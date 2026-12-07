import "server-only";

import { createHash } from "node:crypto";
import { enqueueTextbookJob, type TextbookUnitType } from "@soanday/db";
import {
  hashTextbookSource,
  hashTextbookStructure,
  type CanonicalTextbookSource,
  type CanonicalTextbookUnit,
} from "@soanday/domain";
import type { PoolClient } from "pg";
import { z } from "zod";

import { withTextbookTransaction } from "./postgres.js";

const CHUNKING_VERSION = "textbook-chunk-v2" as const;

export type StructureConfidence = "high" | "medium" | "low";

export interface ReviewedTextbookUnitInput {
  clientKey: string;
  parentClientKey: string | null;
  unitType: TextbookUnitType;
  code: string | null;
  title: string;
  pageStart: number;
  pageEnd: number;
  path: string;
  depth: number;
  sortOrder: number;
  provenance: {
    pageNumber: number;
    blockIndex: number;
    headingKind: "chapter_marker" | "lesson_marker" | "section_marker" | "typographic_candidate";
  };
  confidence?: StructureConfidence;
  ambiguous?: boolean;
}

export interface PageReviewDecisionInput {
  pdfPageNumber: number;
  decision: "accept_selected" | "approve_blank";
}

export class TextbookStructureError extends Error {
  constructor(readonly code: string, readonly checks: string[] = []) {
    super(code);
    this.name = "TextbookStructureError";
  }
}

const textbookUnitTypeSchema = z.enum(["part", "chapter", "topic", "lesson", "section", "appendix"]);
const confidenceSchema = z.enum(["high", "medium", "low"]);
const provenanceSchema = z.object({
  pageNumber: z.number().int().positive(),
  blockIndex: z.number().int().nonnegative(),
  headingKind: z.enum(["chapter_marker", "lesson_marker", "section_marker", "typographic_candidate"]),
}).strict();
const reviewedUnitSchema = z.object({
  clientKey: z.string().min(1),
  parentClientKey: z.string().min(1).nullable(),
  unitType: textbookUnitTypeSchema,
  code: z.string().nullable(),
  title: z.string(),
  pageStart: z.number().int(),
  pageEnd: z.number().int(),
  path: z.string().min(1),
  depth: z.number().int(),
  sortOrder: z.number().int(),
  provenance: provenanceSchema,
  confidence: confidenceSchema.optional(),
  ambiguous: z.boolean().optional(),
}).strict();
const pageReviewDecisionSchema = z.object({
  pdfPageNumber: z.number().int().positive(),
  decision: z.enum(["accept_selected", "approve_blank"]),
}).strict();
const reviewedStructurePayloadSchema = z.object({
  expectedIngestionRunId: z.string().uuid(),
  expectedRevision: z.number().int().nonnegative(),
  units: z.array(reviewedUnitSchema),
  pageReviewDecisions: z.array(pageReviewDecisionSchema).optional(),
}).strict();

/** Parses the untrusted PUT body fully before the database transaction begins. */
export function parseReviewedTextbookStructurePayload(payload: unknown): {
  expectedIngestionRunId: string;
  expectedRevision: number;
  units: ReviewedTextbookUnitInput[];
  pageReviewDecisions: PageReviewDecisionInput[];
} {
  const parsed = reviewedStructurePayloadSchema.safeParse(payload);
  if (!parsed.success) throw new TextbookStructureError("invalid_request");
  return {
    expectedIngestionRunId: parsed.data.expectedIngestionRunId,
    expectedRevision: parsed.data.expectedRevision,
    units: parsed.data.units,
    pageReviewDecisions: parsed.data.pageReviewDecisions ?? [],
  };
}

type ScopedRun = {
  editionId: string;
  fileId: string;
  runId: string;
  pageCount: number;
  contentStatus: string;
  runStatus: string;
  stage: string;
  structureRevision: number;
  structureHash: string | null;
  approvedAt: Date | null;
};

export async function getTextbookStructure(editionId: string) {
  return withTextbookTransaction(async (client) => {
    const scope = await getScopedRun(client, editionId);
    const result = await client.query(
      `select id, parent_id, unit_type, code, title, page_start, page_end, path, depth, sort_order,
              review_status, provenance, confidence, ambiguity
         from textbook_units
        where edition_id = $1 and ingestion_run_id = $2
        order by depth asc, parent_id nulls first, sort_order asc, path asc`,
      [scope.editionId, scope.runId],
    );
    return {
      editionId: scope.editionId,
      ingestionRunId: scope.runId,
      structureRevision: scope.structureRevision,
      structureHash: scope.structureHash,
      approved: scope.approvedAt !== null,
      units: result.rows,
    };
  });
}

export async function replaceReviewedTextbookUnits(
  editionId: string,
  reviewerUserId: string,
  expectedIngestionRunId: string,
  expectedRevision: number,
  units: ReviewedTextbookUnitInput[],
  pageReviewDecisions: PageReviewDecisionInput[] = [],
) {
  if (!reviewerUserId.trim()) throw new TextbookStructureError("invalid_reviewer");
  return withTextbookTransaction(async (client) => {
    if (!await resolvePlatformReviewer(client, reviewerUserId)) {
      throw new TextbookStructureError("invalid_reviewer");
    }
    const scope = await getScopedRun(client, editionId, expectedIngestionRunId);
    if (scope.approvedAt !== null || scope.contentStatus === "review" || scope.runStatus === "completed") {
      throw new TextbookStructureError("structure_locked");
    }
    const scopeReview = await client.query(
      `select 1 from textbook_lesson_scope_reviews
        where edition_id = $1 and ingestion_run_id = $2 limit 1`,
      [scope.editionId, scope.runId],
    );
    if (scopeReview.rowCount !== 0) throw new TextbookStructureError("structure_locked");
    if (scope.runId !== expectedIngestionRunId || scope.structureRevision !== expectedRevision) {
      throw new TextbookStructureError("structure_conflict");
    }
    if (scope.contentStatus !== "processing" || scope.runStatus !== "review" || scope.stage !== "structure_review") {
      throw new TextbookStructureError("edition_not_ready");
    }
    validateReviewedUnits(units, scope.pageCount);
    await persistPageReviewDecisions(client, scope, reviewerUserId, pageReviewDecisions);
    const resolvedProvenance = await resolveServerProvenance(client, scope, units, reviewerUserId);
    const ordered = [...units].sort((left, right) => left.depth - right.depth || left.sortOrder - right.sortOrder || left.path.localeCompare(right.path));
    const ids = new Map<string, string>();
    const canonicalUnits: CanonicalTextbookUnit[] = [];

    await client.query(
      `delete from textbook_units
        where edition_id = $1 and ingestion_run_id = $2 and review_status in ('machine', 'reviewed')`,
      [scope.editionId, scope.runId],
    );

    for (const unit of ordered) {
      const parentId = unit.parentClientKey ? ids.get(unit.parentClientKey) : null;
      if (unit.parentClientKey && !parentId) throw new TextbookStructureError("missing_parent");
      const provenance = resolvedProvenance.get(unit.clientKey);
      if (!provenance) throw new TextbookStructureError("provenance_scope_mismatch");
      const canonicalUnit: CanonicalTextbookUnit = {
        unitType: unit.unitType,
        code: unit.code,
        title: unit.title.trim(),
        pageStart: unit.pageStart,
        pageEnd: unit.pageEnd,
        path: unit.path,
        parentPath: unit.parentClientKey ? units.find((candidate) => candidate.clientKey === unit.parentClientKey)?.path ?? null : null,
        depth: unit.depth,
        sortOrder: unit.sortOrder,
        provenance,
        confidence: unit.confidence ?? "unknown",
        ambiguity: unit.ambiguous ?? false,
      };
      const insert = await client.query<{ id: string }>(
        `insert into textbook_units
          (edition_id, ingestion_run_id, parent_id, unit_type, code, title, page_start, page_end, path, depth,
           sort_order, review_status, provenance, confidence, ambiguity, content_hash)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'reviewed', $12::jsonb, $13, $14, $15)
         returning id`,
        [
          scope.editionId,
          scope.runId,
          parentId,
          unit.unitType,
          unit.code,
          unit.title.trim(),
          unit.pageStart,
          unit.pageEnd,
          unit.path,
          unit.depth,
          unit.sortOrder,
          JSON.stringify(provenance),
          unit.confidence ?? "unknown",
          unit.ambiguous ?? false,
          unitContentHash(canonicalUnit),
        ],
      );
      ids.set(unit.clientKey, insert.rows[0]!.id);
      canonicalUnits.push(canonicalUnit);
    }
    const structureRevision = expectedRevision + 1;
    const structureHash = hashTextbookStructure(canonicalUnits);
    const revision = await client.query(
      `update textbook_ingestion_runs
          set structure_revision = $3, structure_hash = $4
        where id = $1 and structure_revision = $2 and approved_at is null
          and status = 'review' and stage = 'structure_review'`,
      [scope.runId, expectedRevision, structureRevision, structureHash],
    );
    if (revision.rowCount !== 1) throw new TextbookStructureError("structure_conflict");
    return { unitCount: units.length, ingestionRunId: scope.runId, structureRevision, structureHash };
  });
}

export async function reviewTextbookEdition(editionId: string, reviewerUserId: string) {
  if (!reviewerUserId.trim()) throw new TextbookStructureError("invalid_reviewer");
  return withTextbookTransaction(async (client) => {
    if (!await resolvePlatformReviewer(client, reviewerUserId)) {
      throw new TextbookStructureError("invalid_reviewer");
    }
    const scope = await getScopedRun(client, editionId);
    if (scope.approvedAt !== null) {
      const approved = await client.query<{
        structureRevision: number;
        structureHash: string;
        sourceHash: string;
      }>(
        `select approved_structure_revision as "structureRevision",
                approved_structure_hash as "structureHash",
                approved_source_hash as "sourceHash"
           from textbook_ingestion_runs where id = $1`,
        [scope.runId],
      );
      const existing = approved.rows[0];
      if (!existing) throw new TextbookStructureError("edition_not_ready");
      return { editionId: scope.editionId, ingestionRunId: scope.runId, contentStatus: "review" as const, ...existing };
    }
    if (scope.contentStatus !== "processing" || scope.runStatus !== "review" || scope.stage !== "structure_review") {
      throw new TextbookStructureError("edition_not_ready");
    }
    const review = await collectReviewChecks(client, scope, reviewerUserId);
    if (review.checks.length > 0) throw new TextbookStructureError("review_gate_failed", review.checks);

    const canonicalUnits = await loadCanonicalReviewedUnits(client, scope);
    const structureHash = hashTextbookStructure(canonicalUnits);
    if (scope.structureRevision < 1 || scope.structureHash !== structureHash) {
      throw new TextbookStructureError("review_gate_failed", ["structure_hash_mismatch"]);
    }
    const sourceHash = hashTextbookSource(await loadCanonicalSource(client, scope));
    const approved = await client.query(
      `update textbook_ingestion_runs
          set approved_structure_revision = structure_revision,
              approved_structure_hash = structure_hash,
              approved_source_hash = $3,
              approved_by_user_id = $4,
              approved_at = now()
        where id = $1 and structure_revision = $2 and structure_hash = $5
          and approved_at is null and status = 'review' and stage = 'structure_review'`,
      [scope.runId, scope.structureRevision, sourceHash, reviewerUserId, structureHash],
    );
    if (approved.rowCount !== 1) throw new TextbookStructureError("structure_conflict");

    await client.query(`update textbook_files set current_ingestion_run_id = $2 where id = $1`, [scope.fileId, scope.runId]);
    await client.query(
      `update textbook_editions
          set active_ingestion_run_id = $2, content_status = 'review'
        where id = $1`,
      [scope.editionId, scope.runId],
    );
    await enqueueTextbookJob(client, {
      aggregateId: scope.runId,
      jobKind: "chunk",
      jobId: `chunk:${scope.runId}:${CHUNKING_VERSION}:${scope.structureRevision}:${structureHash.slice(0, 12)}`,
      payload: {
        editionId: scope.editionId,
        ingestionRunId: scope.runId,
        chunkingVersion: CHUNKING_VERSION,
        structureRevision: scope.structureRevision,
        structureHash,
        sourceHash,
      },
    });
    return {
      editionId: scope.editionId,
      ingestionRunId: scope.runId,
      contentStatus: "review" as const,
      structureRevision: scope.structureRevision,
      structureHash,
      sourceHash,
    };
  });
}

async function getScopedRun(client: PoolClient, editionId: string, expectedRunId?: string): Promise<ScopedRun> {
  const result = await client.query<{
    editionId: string;
    fileId: string;
    runId: string;
    pageCount: number | null;
    contentStatus: string;
    runStatus: string;
    stage: string;
    structureRevision: number;
    structureHash: string | null;
    approvedAt: Date | null;
    activeIngestionRunId: string | null;
    currentIngestionRunId: string | null;
  }>(
    `select edition.id as "editionId", file.id as "fileId", run.id as "runId",
            file.page_count as "pageCount", edition.content_status as "contentStatus",
            run.status as "runStatus", run.stage, run.structure_revision as "structureRevision",
            run.structure_hash as "structureHash", run.approved_at as "approvedAt",
            edition.active_ingestion_run_id as "activeIngestionRunId",
            file.current_ingestion_run_id as "currentIngestionRunId"
       from textbook_editions edition
       join textbooks textbook on textbook.id = edition.textbook_id and textbook.language_code = 'vi'
       join textbook_series series on series.id = textbook.series_id and series.status = 'active'
       join textbook_ingestion_runs run on run.id = edition.active_ingestion_run_id
       join textbook_files file on file.id = run.file_id and file.edition_id = edition.id
      where edition.id = $1
      for update of series, textbook, edition, file, run`,
    [editionId],
  );
  const row = result.rows[0];
  if (!row || !row.pageCount) throw new TextbookStructureError("edition_not_ready");
  if (row.currentIngestionRunId !== row.runId || (expectedRunId !== undefined && expectedRunId !== row.runId)) {
    throw new TextbookStructureError("structure_conflict");
  }
  return {
    editionId: row.editionId,
    fileId: row.fileId,
    runId: row.runId,
    pageCount: row.pageCount,
    contentStatus: row.contentStatus,
    runStatus: row.runStatus,
    stage: row.stage,
    structureRevision: row.structureRevision,
    structureHash: row.structureHash,
    approvedAt: row.approvedAt,
  };
}

async function collectReviewChecks(client: PoolClient, scope: ScopedRun, reviewerUserId: string) {
  const file = await client.query<{ sha256: string; page_count: number; metrics: unknown; rights_status: string }>(
    `select file.sha256, file.page_count, run.metrics, edition.rights_status
       from textbook_files file
       join textbook_ingestion_runs run on run.id = $2 and run.file_id = file.id
       join textbook_editions edition on edition.id = file.edition_id
      where file.id = $1`,
    [scope.fileId, scope.runId],
  );
  const pages = await client.query<{ pdf_page_number: number; normalized_text: string; raw_text: string; layout: unknown; ocr_used: boolean; ocr_confidence: number | null }>(
    `select pdf_page_number, normalized_text, raw_text, layout, ocr_used,
            ocr_confidence::float8 as ocr_confidence
       from textbook_pages
      where edition_id = $1 and file_id = $2 and ingestion_run_id = $3
      order by pdf_page_number`,
    [scope.editionId, scope.fileId, scope.runId],
  );
  const lessons = await client.query<{ page_start: number; page_end: number; review_status: string }>(
    `select page_start, page_end, review_status
       from textbook_units
      where edition_id = $1 and ingestion_run_id = $2 and unit_type = 'lesson' and review_status = 'reviewed'`,
    [scope.editionId, scope.runId],
  );
  const fileRow = file.rows[0];
  const metrics = isRecord(fileRow?.metrics) ? fileRow.metrics : {};
  const reviewer = await resolvePlatformReviewer(client, reviewerUserId);
  const checks: string[] = [];
  if (!fileRow || metrics.verified_sha256 !== fileRow.sha256) checks.push("file_sha_unverified");
  if (!fileRow || pages.rows.length !== fileRow.page_count || pages.rows.some((page, index) => page.pdf_page_number !== index + 1)) checks.push("page_count_mismatch");
  if (pages.rows.some((page) => page.normalized_text.trim().length === 0 && !hasAuthenticatedPageDecision(page, reviewerUserId, reviewer, "approve_blank"))) checks.push("unapproved_blank_pages");
  if (pages.rows.some((page) => {
    const requirement = pageReviewRequirement(page);
    return requirement === "accept_selected" && !hasAuthenticatedPageDecision(page, reviewerUserId, reviewer, requirement);
  })) checks.push("ocr_review_required");
  if (lessons.rows.length === 0) checks.push("reviewed_lessons_missing");
  if (lessons.rows.some((lesson) => lesson.page_start < 1 || lesson.page_end < lesson.page_start || lesson.page_end > scope.pageCount)) checks.push("reviewed_lesson_ranges_invalid");
  if (lessons.rows.some((lesson) => !pages.rows.some((page) => page.pdf_page_number >= lesson.page_start
    && page.pdf_page_number <= lesson.page_end && page.normalized_text.trim().length > 0))) checks.push("reviewed_lesson_text_missing");
  if (fileRow?.rights_status !== "licensed") checks.push("rights_not_licensed");
  return { checks };
}

type ServerUnitProvenance = {
  ingestionRunId: string;
  fileId: string;
  pageId: string;
  pageNumber: number;
  pageContentHash: string;
  blockIndex: number;
  sourceText: string;
  bbox: { x: number; y: number; width: number; height: number };
  headingKind: ReviewedTextbookUnitInput["provenance"]["headingKind"];
  reviewed: true;
  reviewedByUserId: string;
};

async function resolveServerProvenance(
  client: PoolClient,
  scope: ScopedRun,
  units: ReviewedTextbookUnitInput[],
  reviewerUserId: string,
): Promise<Map<string, ServerUnitProvenance>> {
  const pageNumbers = [...new Set(units.map((unit) => unit.provenance.pageNumber))];
  const pages = await client.query<{
    id: string;
    pdfPageNumber: number;
    contentHash: string;
    layout: unknown;
  }>(
    `select id, pdf_page_number as "pdfPageNumber", content_hash as "contentHash", layout
       from textbook_pages
      where edition_id = $1 and file_id = $2 and ingestion_run_id = $3
        and pdf_page_number = any($4::int[])
      for share`,
    [scope.editionId, scope.fileId, scope.runId, pageNumbers],
  );
  const byNumber = new Map(pages.rows.map((page) => [page.pdfPageNumber, page]));
  const resolved = new Map<string, ServerUnitProvenance>();
  for (const unit of units) {
    const page = byNumber.get(unit.provenance.pageNumber);
    const layout = readLayout(page?.layout);
    const blocks = Array.isArray(layout.blocks) ? layout.blocks : [];
    const block = readLayout(blocks[unit.provenance.blockIndex]);
    const sourceText = typeof block.text === "string" ? block.text : null;
    const bbox = readBlockBbox(block);
    if (!page || sourceText === null || !bbox || unit.provenance.pageNumber < unit.pageStart || unit.provenance.pageNumber > unit.pageEnd) {
      throw new TextbookStructureError("provenance_scope_mismatch");
    }
    resolved.set(unit.clientKey, {
      ingestionRunId: scope.runId,
      fileId: scope.fileId,
      pageId: page.id,
      pageNumber: page.pdfPageNumber,
      pageContentHash: page.contentHash,
      blockIndex: unit.provenance.blockIndex,
      sourceText,
      bbox,
      headingKind: unit.provenance.headingKind,
      reviewed: true,
      reviewedByUserId: reviewerUserId,
    });
  }
  return resolved;
}

async function loadCanonicalReviewedUnits(client: PoolClient, scope: ScopedRun): Promise<CanonicalTextbookUnit[]> {
  const result = await client.query<{
    unitType: string;
    code: string | null;
    title: string;
    pageStart: number;
    pageEnd: number;
    path: string;
    parentPath: string | null;
    depth: number;
    sortOrder: number;
    provenance: unknown;
    confidence: string;
    ambiguity: boolean;
  }>(
    `select unit.unit_type as "unitType", unit.code, unit.title,
            unit.page_start as "pageStart", unit.page_end as "pageEnd", unit.path,
            parent.path as "parentPath", unit.depth, unit.sort_order as "sortOrder",
            unit.provenance, unit.confidence, unit.ambiguity
       from textbook_units unit
       left join textbook_units parent on parent.id = unit.parent_id
      where unit.edition_id = $1 and unit.ingestion_run_id = $2 and unit.review_status = 'reviewed'
      order by unit.depth, unit.sort_order, unit.path`,
    [scope.editionId, scope.runId],
  );
  return result.rows;
}

async function loadCanonicalSource(client: PoolClient, scope: ScopedRun): Promise<CanonicalTextbookSource> {
  const file = await client.query<{
    id: string;
    editionId: string;
    storagePath: string;
    originalFilename: string;
    mimeType: string;
    sizeBytes: string;
    sha256: string;
    extractionVersion: string;
    pageCount: number;
  }>(
    `select id, edition_id as "editionId", storage_path as "storagePath",
            original_filename as "originalFilename", mime_type as "mimeType",
            size_bytes::text as "sizeBytes", sha256, extraction_version as "extractionVersion",
            page_count as "pageCount"
       from textbook_files where id = $1`,
    [scope.fileId],
  );
  const row = file.rows[0];
  if (!row) throw new TextbookStructureError("edition_not_ready");
  const pages = await client.query<{
    id: string;
    pdfPageNumber: number;
    rawText: string;
    normalizedText: string;
    layout: unknown;
    ocrUsed: boolean;
    ocrConfidence: string | null;
    renderedImagePath: string | null;
    contentHash: string;
  }>(
    `select id, pdf_page_number as "pdfPageNumber", raw_text as "rawText",
            normalized_text as "normalizedText", layout, ocr_used as "ocrUsed",
            ocr_confidence::text as "ocrConfidence", rendered_image_path as "renderedImagePath",
            content_hash as "contentHash"
       from textbook_pages
      where edition_id = $1 and file_id = $2 and ingestion_run_id = $3
      order by pdf_page_number`,
    [scope.editionId, scope.fileId, scope.runId],
  );
  return {
    file: { ...row, sizeBytes: Number(row.sizeBytes) },
    ingestionRunId: scope.runId,
    pages: pages.rows.map((page) => ({
      ...page,
      ocrConfidence: page.ocrConfidence === null ? null : Number(page.ocrConfidence),
    })),
  };
}

function readBlockBbox(block: Record<string, unknown>) {
  const x = block.x;
  const y = block.y;
  const width = block.width;
  const height = block.height;
  if (![x, y, width, height].every((value) => typeof value === "number" && Number.isFinite(value))) return null;
  if ((x as number) < 0 || (y as number) < 0 || (width as number) < 0 || (height as number) < 0) return null;
  return { x: x as number, y: y as number, width: width as number, height: height as number };
}

async function resolvePlatformReviewer(client: PoolClient, reviewerUserId: string) {
  if (!isUuid(reviewerUserId)) return false;
  const role = await client.query<{ user_id: string }>(
    `select user_id from platform_user_roles
      where user_id = $1 and role in ('content_admin', 'content_reviewer')
      limit 1`,
    [reviewerUserId],
  );
  return role.rows.length === 1;
}

type ReviewablePage = {
  layout: unknown;
  normalized_text: string;
  ocr_used: boolean;
  ocr_confidence: number | null;
};

function hasAuthenticatedPageDecision(
  page: ReviewablePage,
  reviewerUserId: string,
  reviewerIsPlatformUser: boolean,
  expectedDecision: PageReviewDecisionInput["decision"],
) {
  const layout = readLayout(page.layout);
  const reviewDecision = readLayout(layout.reviewDecision);
  return reviewDecision.decision === expectedDecision
    && reviewDecision.reviewerUserId === reviewerUserId
    && reviewerIsPlatformUser
    && typeof reviewDecision.reviewedAt === "string"
    && isCanonicalUtcTimestamp(reviewDecision.reviewedAt);
}

function pageReviewRequirement(page: ReviewablePage): PageReviewDecisionInput["decision"] | null {
  const layout = readLayout(page.layout);
  const arbitration = readLayout(layout.arbitration);
  const selectedSource = arbitration.selectedSource;
  const machineBlank = arbitration.machineBlank === true || page.normalized_text.trim().length === 0;
  if (machineBlank) return "approve_blank";
  if (!isCoherentPageLayoutV2(page, layout, arbitration)) return "accept_selected";
  const lowConfidenceOcr = selectedSource === "ocr"
    && (typeof page.ocr_confidence !== "number" || page.ocr_confidence < 0.75);
  if (arbitration.reviewRequired === true || lowConfidenceOcr || (layout.needsOcr === true && !page.ocr_used)) {
    return "accept_selected";
  }
  return null;
}

function isCoherentPageLayoutV2(
  page: ReviewablePage,
  layout: Record<string, unknown>,
  arbitration: Record<string, unknown>,
): boolean {
  const coordinateSpace = readLayout(layout.coordinateSpace);
  const native = readLayout(layout.native);
  const ocr = layout.ocr === null ? null : readLayout(layout.ocr);
  const selectedSource = arbitration.selectedSource;
  const reasons = arbitration.reasons;
  const pageWidth = layout.width;
  const pageHeight = layout.height;
  const validCandidate = (candidate: Record<string, unknown>) => typeof candidate.raw === "string"
    && typeof candidate.normalized === "string" && Array.isArray(candidate.blocks);
  if (layout.version !== 2 || (layout.source !== "text_layer" && layout.source !== "ocr")) return false;
  if (typeof pageWidth !== "number" || !Number.isFinite(pageWidth) || pageWidth <= 0
    || typeof pageHeight !== "number" || !Number.isFinite(pageHeight) || pageHeight <= 0) return false;
  if (coordinateSpace.kind !== "pdf_viewport_top_left"
    || coordinateSpace.width !== pageWidth || coordinateSpace.height !== pageHeight) return false;
  if (!Array.isArray(layout.blocks) || !validCandidate(native)) return false;
  if (selectedSource !== "native" && selectedSource !== "ocr") return false;
  if (typeof arbitration.reviewRequired !== "boolean" || typeof arbitration.machineBlank !== "boolean"
    || !Array.isArray(reasons) || reasons.some((reason) => typeof reason !== "string")) return false;
  if (arbitration.machineBlank !== (page.normalized_text.trim().length === 0)) return false;
  if (selectedSource === "native") {
    return layout.source === "text_layer" && page.ocr_used === false
      && native.normalized === page.normalized_text;
  }
  return layout.source === "ocr" && page.ocr_used === true && ocr !== null && validCandidate(ocr)
    && ocr.normalized === page.normalized_text
    && typeof ocr.confidence === "number" && Number.isFinite(ocr.confidence)
    && typeof page.ocr_confidence === "number" && Math.abs(ocr.confidence - page.ocr_confidence) < 1e-9;
}

async function persistPageReviewDecisions(
  client: PoolClient,
  scope: ScopedRun,
  reviewerUserId: string,
  decisions: PageReviewDecisionInput[],
): Promise<void> {
  if (decisions.length === 0) return;
  if (!await resolvePlatformReviewer(client, reviewerUserId)) throw new TextbookStructureError("invalid_reviewer");
  const pageNumbers = new Set<number>();
  for (const decision of decisions) {
    if (pageNumbers.has(decision.pdfPageNumber)) throw new TextbookStructureError("duplicate_page_review_decision");
    pageNumbers.add(decision.pdfPageNumber);
  }
  const pages = await client.query<ReviewablePage & { pdf_page_number: number }>(
    `select pdf_page_number, normalized_text, layout, ocr_used,
            ocr_confidence::float8 as ocr_confidence
       from textbook_pages
      where edition_id = $1 and file_id = $2 and ingestion_run_id = $3
        and pdf_page_number = any($4::int[])
      for update`,
    [scope.editionId, scope.fileId, scope.runId, [...pageNumbers]],
  );
  if (pages.rows.length !== decisions.length) throw new TextbookStructureError("page_review_scope_mismatch");
  const byPage = new Map(pages.rows.map((page) => [page.pdf_page_number, page]));
  for (const decision of decisions) {
    const page = byPage.get(decision.pdfPageNumber);
    const required = page ? pageReviewRequirement(page) : null;
    if (!page || required !== decision.decision) throw new TextbookStructureError("invalid_page_review_decision");
    const updated = await client.query(
      `update textbook_pages
          set layout = jsonb_set(
            coalesce(layout, '{}'::jsonb),
            '{reviewDecision}',
            jsonb_build_object(
              'decision', $5::text,
              'reviewerUserId', $6::text,
              'reviewedAt', to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
            ),
            true
          )
        where edition_id = $1 and file_id = $2 and ingestion_run_id = $3 and pdf_page_number = $4`,
      [scope.editionId, scope.fileId, scope.runId, decision.pdfPageNumber, decision.decision, reviewerUserId],
    );
    if (updated.rowCount !== 1) throw new TextbookStructureError("page_review_scope_mismatch");
  }
}

function validateReviewedUnits(units: ReviewedTextbookUnitInput[], pageCount: number) {
  const byKey = new Map<string, ReviewedTextbookUnitInput>();
  const paths = new Set<string>();
  let lessonCount = 0;
  for (const unit of units) {
    if (!unit.clientKey || byKey.has(unit.clientKey)) throw new TextbookStructureError("duplicate_client_key");
    if (!unit.path || paths.has(unit.path)) throw new TextbookStructureError("duplicate_path");
    if (!unit.title.trim()) throw new TextbookStructureError("empty_title");
    if (!Number.isInteger(unit.pageStart) || !Number.isInteger(unit.pageEnd) || unit.pageStart < 1 || unit.pageEnd < unit.pageStart || unit.pageEnd > pageCount) throw new TextbookStructureError("page_range_out_of_bounds");
    byKey.set(unit.clientKey, unit);
    paths.add(unit.path);
    if (unit.unitType === "lesson") lessonCount += 1;
  }
  if (lessonCount === 0) throw new TextbookStructureError("missing_lesson");
  for (const unit of units) {
    if (!unit.parentClientKey) {
      if (unit.depth !== 0 || segmentDepth(unit.path) !== 0) throw new TextbookStructureError("depth_path_mismatch");
      continue;
    }
    const parent = byKey.get(unit.parentClientKey);
    if (!parent) throw new TextbookStructureError("missing_parent");
    if (parent.pageStart > unit.pageStart || parent.pageEnd < unit.pageEnd) throw new TextbookStructureError("child_page_range_out_of_bounds");
    if (unit.depth !== parent.depth + 1 || segmentDepth(unit.path) !== unit.depth || unit.path !== `${parent.path}/${lastPathSegment(unit.path)}`) throw new TextbookStructureError("depth_path_mismatch");
    const seen = new Set<string>([unit.clientKey]);
    let cursor: ReviewedTextbookUnitInput | undefined = parent;
    while (cursor) {
      if (seen.has(cursor.clientKey)) throw new TextbookStructureError("cycle");
      seen.add(cursor.clientKey);
      cursor = cursor.parentClientKey ? byKey.get(cursor.parentClientKey) : undefined;
    }
  }
  const groups = new Map<string | null, ReviewedTextbookUnitInput[]>();
  for (const unit of units) groups.set(unit.parentClientKey, [...(groups.get(unit.parentClientKey) ?? []), unit]);
  for (const siblings of groups.values()) {
    const lessons = siblings.filter((unit) => unit.unitType === "lesson").sort((left, right) => left.pageStart - right.pageStart || left.pageEnd - right.pageEnd);
    for (let index = 1; index < lessons.length; index += 1) if (lessons[index - 1]!.pageEnd >= lessons[index]!.pageStart) throw new TextbookStructureError("overlapping_sibling_lessons");
  }
}

function readLayout(layout: unknown) {
  return isRecord(layout) ? layout : {};
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value);
}

/**
 * Accepts the two audit formats emitted by this contract: canonical UTC
 * seconds, or canonical UTC milliseconds. Shape alone is insufficient:
 * JavaScript otherwise normalizes impossible dates such as February 30.
 */
export function isCanonicalUtcTimestamp(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{3}))?Z$/u.exec(value);
  if (!match) return false;
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, millisecondText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const millisecond = millisecondText === undefined ? 0 : Number(millisecondText);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, millisecond);
  if (
    date.getUTCFullYear() !== year
    || date.getUTCMonth() !== month - 1
    || date.getUTCDate() !== day
    || date.getUTCHours() !== hour
    || date.getUTCMinutes() !== minute
    || date.getUTCSeconds() !== second
    || date.getUTCMilliseconds() !== millisecond
  ) return false;
  const canonical = date.toISOString();
  return millisecondText === undefined ? canonical === `${value.slice(0, -1)}.000Z` : canonical === value;
}

function segmentDepth(path: string) {
  return path.split("/").filter(Boolean).length - 1;
}

function lastPathSegment(path: string) {
  return path.split("/").filter(Boolean).at(-1) ?? "";
}

function unitContentHash(unit: CanonicalTextbookUnit) {
  return createHash("sha256").update(JSON.stringify(unit)).digest("hex");
}
