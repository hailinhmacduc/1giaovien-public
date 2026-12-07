import { createHash, randomUUID } from "node:crypto";

import pg, { type PoolClient } from "pg";

import {
  SYSTEM_CERTIFICATION_VERSION,
  type SystemEvidenceCapability,
} from "@soanday/domain";

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

type QueryClient = Pick<PoolClient, "query">;
export type SystemCertificationTransactionClient = pg.Client | PoolClient;

const MAX_ATTEMPTS = 5;
const DISPATCH_LEASE_MS = 30_000;
const PROCESSING_LEASE_MS = 5 * 60_000;
const DISPATCH_VISIBILITY_MS = 2 * 60_000;

export interface CertificationSourceSnapshot {
  certificationId: string;
  jobId: string;
  editionId: string;
  lessonId: string;
  fileId: string;
  ingestionRunId: string;
  preparationRunId: string;
  sourceFingerprint: string;
  lessonTitle: string;
  chapterTitle: string | null;
  lessonCode: string | null;
  pageStart: number;
  pageEnd: number;
  leaseToken: string;
}

export interface CompleteSystemCertificationInput {
  source: CertificationSourceSnapshot;
  pages: Array<{
    pageId: string;
    pageNumber: number;
    contentHash: string;
    renderedImageSha256: string | null;
    capabilities: string[];
  }>;
  chunks: Array<{
    preparedChunkId: string;
    sourcePageId: string;
    sourcePageContentHash: string;
    evidenceKind: "text" | "formula";
    contentHash: string;
    canonicalPreparedChunkId?: string;
    canonicalSourcePageId?: string;
    canonicalSourcePageContentHash?: string;
    canonicalContentHash?: string;
  }>;
  assets: Array<{
    validationId: string;
    sourcePageId: string;
    evidenceKind: "formula" | "image" | "table" | "diagram";
    contentHash: string;
    validationVersion: string;
  }>;
  capabilities: Array<"text" | "formula" | "visual" | "table"> | readonly ("text" | "formula" | "visual" | "table")[];
  qualityReport: Record<string, JsonValue>;
}

export type SystemCertificationJobPayload = SystemCertificationDispatchJob["payload"];

export type ClaimSystemCertificationResult =
  | { status: "claimed"; source: CertificationSourceSnapshot }
  | { status: "retryable"; reasonCode: "dispatch_not_visible" | "already_processing" | "source_stale"; source?: undefined }
  | { status: "idempotent"; reasonCode: "already_completed" | "already_terminal"; source?: undefined }
  | { status: "not_owner"; reasonCode: "job_payload_mismatch" | "job_missing"; source?: undefined };

export interface EnqueueSystemCertificationResult {
  auditFingerprint: string;
  candidateCount: number;
  candidates: Array<{ editionId: string; lessonId: string }>;
  created: number;
  existing: number;
  hasMoreCandidates: boolean;
  skipCounts: Partial<Record<SystemCertificationSkipReason, number>>;
  skipped: Array<{ editionId: string; lessonId?: string; reason: SystemCertificationSkipReason }>;
  jobs: Array<{ editionId: string; lessonId: string; certificationId: string; jobId: string; status: string }>;
}

export interface RetrySystemCertificationFailureResult {
  auditFingerprint: string;
  eligible: true;
  created: boolean;
  attemptGeneration: number;
  certificationId?: string;
  jobId?: string;
  status?: string;
}

export type SystemCertificationSkipReason =
  | "non_lesson_source"
  | "immutable_source_catalog_mismatch"
  | "no_current_certifiable_lessons"
  | "preexisting_classification_required"
  | "current_human_preserved"
  | "trusted_text_missing";

export const SYSTEM_CERTIFICATION_STRICT_BACKFILL_SCOPE =
  "preexisting-lesson-book-without-current-human" as const;

export function createSystemCertificationEditionScopeHash(editionIds: readonly string[]): string {
  const normalized = normalizeRequestedEditionIds(editionIds);
  if (!normalized) throw new Error("textbook_system_certification_edition_ids_required");
  return createHash("sha256").update(JSON.stringify({
    version: 1,
    editionIds: normalized,
  })).digest("hex");
}

export function createSystemCertificationLessonScopeHash(lessonIds: readonly string[]): string {
  const normalized = normalizeRequestedLessonIds(lessonIds);
  if (!normalized) throw new Error("textbook_system_certification_lesson_ids_required");
  return createHash("sha256").update(JSON.stringify({
    version: 1,
    lessonIds: normalized,
  })).digest("hex");
}

type CorpusFingerprintRow = {
  editionId: string;
  rightsStatus: string;
  activeIngestionRunId: string | null;
  lessonId: string;
  sortOrder: number;
  lessonTitle: string;
  chapterTitle: string | null;
  lessonCode: string | null;
  pageStart: number | null;
  pageEnd: number | null;
  fileId: string | null;
  pageCount: number | null;
  currentIngestionRunId: string | null;
  aiSourceRevision: string | null;
  ingestionRunId: string | null;
  ingestionStatus: string | null;
  preparationRunId: string | null;
  preparationStatus: string | null;
  normalizationVersion: string | null;
  preparationSourceRevision: string | null;
  sourceFingerprint: string | null;
  classificationId: string | null;
  sourceKind: string | null;
  classificationReasonCode: string | null;
  classificationVersion: string | null;
  classificationHash: string | null;
};

/** Returns a content-free digest of the exact licensed catalog/current-source snapshot. */
export async function readSystemCertificationCorpusFingerprint(
  client: QueryClient,
): Promise<string> {
  const rows = await client.query<CorpusFingerprintRow>(
    `select edition.id as "editionId", edition.rights_status as "rightsStatus",
            edition.active_ingestion_run_id as "activeIngestionRunId",
            lesson.id as "lessonId", lesson.sort_order as "sortOrder",
            lesson.lesson_title as "lessonTitle", lesson.chapter_title as "chapterTitle",
            lesson.lesson_code as "lessonCode", lesson.page_start as "pageStart",
            lesson.page_end as "pageEnd", file.id as "fileId", file.page_count as "pageCount",
            file.current_ingestion_run_id as "currentIngestionRunId",
            file.ai_source_revision::text as "aiSourceRevision",
            ingestion.id as "ingestionRunId", ingestion.status as "ingestionStatus",
            preparation.id as "preparationRunId", preparation.status as "preparationStatus",
            preparation.normalization_version as "normalizationVersion",
            preparation.source_revision::text as "preparationSourceRevision",
            preparation.source_fingerprint as "sourceFingerprint",
            classification.id as "classificationId", classification.source_kind as "sourceKind",
            classification.reason_code as "classificationReasonCode",
            classification.classification_version as "classificationVersion",
            classification.classification_hash as "classificationHash"
       from public.textbook_editions edition
       join public.textbook_lessons lesson on lesson.edition_id = edition.id
       left join public.textbook_ingestion_runs ingestion
         on ingestion.id = edition.active_ingestion_run_id
       left join public.textbook_files file
         on file.id = ingestion.file_id and file.edition_id = edition.id
       left join public.textbook_ai_preparation_runs preparation
         on preparation.edition_id = edition.id and preparation.file_id = file.id
        and preparation.ingestion_run_id = ingestion.id
        and preparation.normalization_version = 'sgk-ai-prep-v1'
        and preparation.source_revision = file.ai_source_revision
       left join public.textbook_system_source_classifications classification
         on classification.edition_id = edition.id and classification.file_id = file.id
        and classification.ingestion_run_id = ingestion.id
        and classification.source_fingerprint = preparation.source_fingerprint
        and classification.classification_version = $1
      order by edition.id, lesson.sort_order, lesson.id, file.id, ingestion.id, preparation.id, classification.id`,
    [SYSTEM_CERTIFICATION_VERSION],
  );
  const canonical = rows.rows.map((row) => [
    SYSTEM_CERTIFICATION_VERSION,
    row.editionId,
    row.rightsStatus,
    row.activeIngestionRunId,
    row.fileId,
    row.pageCount,
    row.currentIngestionRunId,
    row.aiSourceRevision,
    row.ingestionRunId,
    row.ingestionStatus,
    row.preparationRunId,
    row.preparationStatus,
    row.normalizationVersion,
    row.preparationSourceRevision,
    row.sourceFingerprint,
    row.lessonId,
    row.sortOrder,
    row.lessonTitle,
    row.chapterTitle,
    row.lessonCode,
    row.pageStart,
    row.pageEnd,
    row.classificationId,
    row.sourceKind,
    row.classificationReasonCode,
    row.classificationVersion,
    row.classificationHash,
  ]);
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

export interface SystemCertificationDispatchJob {
  id: string;
  certificationId: string;
  jobId: string;
  payload: {
    certificationJobId: string;
    editionId: string;
    lessonId: string;
    certificationVersion: typeof SYSTEM_CERTIFICATION_VERSION;
  };
  attemptCount: number;
  leaseToken: string;
  sourceFingerprint: string;
}

function assertOne(result: { rowCount: number | null }, code: string): void {
  if (result.rowCount !== 1) throw new Error(code);
}

function assertDedicatedTransactionClient(
  client: QueryClient,
): asserts client is SystemCertificationTransactionClient {
  const candidate = client as QueryClient & { connectionParameters?: unknown };
  if (!candidate.connectionParameters || typeof candidate.connectionParameters !== "object") {
    throw new Error("textbook system certification dedicated transaction client required");
  }
}

function capabilityForAsset(evidenceKind: CompleteSystemCertificationInput["assets"][number]["evidenceKind"]): SystemEvidenceCapability {
  if (evidenceKind === "formula") return "formula";
  if (evidenceKind === "table") return "table";
  return "visual";
}

function normalizeCapabilities(values: readonly string[]): SystemEvidenceCapability[] {
  const allowed = new Set<SystemEvidenceCapability>(["text", "formula", "visual", "table"]);
  const normalized = [...new Set(values)] as SystemEvidenceCapability[];
  if (normalized.some((value) => !allowed.has(value)) || !normalized.includes("text")) {
    throw new Error("textbook_system_certification_capabilities_invalid");
  }
  return normalized.sort();
}

function normalizeErrorCode(value: string): string {
  const normalized = value.trim().replaceAll(/[^a-zA-Z0-9_-]/gu, "_").slice(0, 100);
  if (normalized.length === 0) throw new Error("textbook_system_certification_error_code_invalid");
  return normalized;
}

const STANDARD_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

function normalizeRequestedEditionIds(values: readonly string[] | undefined): string[] | null {
  if (!values?.length) return null;
  const normalized = values.map((value) => {
    const canonical = typeof value === "string" ? value.toLowerCase() : "";
    if (!STANDARD_UUID_PATTERN.test(canonical)) {
      throw new Error("textbook_system_certification_edition_ids_invalid");
    }
    return canonical;
  });
  return [...new Set(normalized)].sort();
}

function normalizeRequestedLessonIds(values: readonly string[] | undefined): string[] | null {
  if (!values?.length) return null;
  const normalized = values.map((value) => {
    const canonical = typeof value === "string" ? value.toLowerCase() : "";
    if (!STANDARD_UUID_PATTERN.test(canonical)) {
      throw new Error("textbook_system_certification_lesson_ids_invalid");
    }
    return canonical;
  });
  return [...new Set(normalized)].sort();
}

/** Enqueues one bounded deterministic batch of immutable current lesson work. */
export async function enqueueSystemCertificationJobs(
  client: SystemCertificationTransactionClient,
  input: {
    editionIds?: string[];
    lessonIds?: string[];
    limit?: number;
    expectedAuditFingerprint?: string;
    expectedEditionScopeHash?: string;
    expectedLessonScopeHash?: string;
    scope?: typeof SYSTEM_CERTIFICATION_STRICT_BACKFILL_SCOPE;
    dryRun?: boolean;
  } = {},
): Promise<EnqueueSystemCertificationResult> {
  assertDedicatedTransactionClient(client);
  if (input.limit !== undefined
    && (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 100)) {
    throw new Error("textbook_system_certification_enqueue_limit_invalid");
  }
  const requestedIds = normalizeRequestedEditionIds(input.editionIds);
  const requestedLessonIds = normalizeRequestedLessonIds(input.lessonIds);
  const strictBackfill = input.scope === SYSTEM_CERTIFICATION_STRICT_BACKFILL_SCOPE;
  if (input.scope !== undefined && !strictBackfill) {
    throw new Error("textbook_system_certification_enqueue_scope_invalid");
  }
  if (strictBackfill) {
    if (!requestedIds || !/^[a-f0-9]{64}$/u.test(input.expectedEditionScopeHash ?? "")) {
      throw new Error("textbook_system_certification_strict_scope_requires_exact_edition_snapshot");
    }
    if (createSystemCertificationEditionScopeHash(requestedIds) !== input.expectedEditionScopeHash) {
      throw new Error("textbook_system_certification_edition_scope_hash_changed");
    }
  } else if (input.expectedEditionScopeHash !== undefined) {
    throw new Error("textbook_system_certification_edition_scope_hash_without_strict_scope");
  }
  const batchLimit = input.limit ?? 100;
  if (requestedLessonIds) {
    if (!strictBackfill || !requestedIds
      || !/^[a-f0-9]{64}$/u.test(input.expectedLessonScopeHash ?? "")) {
      throw new Error("textbook_system_certification_lesson_scope_requires_exact_snapshot");
    }
    if (createSystemCertificationLessonScopeHash(requestedLessonIds) !== input.expectedLessonScopeHash) {
      throw new Error("textbook_system_certification_lesson_scope_hash_changed");
    }
    if (requestedLessonIds.length > batchLimit) {
      throw new Error("textbook_system_certification_lesson_scope_exceeds_limit");
    }
  } else if (input.expectedLessonScopeHash !== undefined) {
    throw new Error("textbook_system_certification_lesson_scope_hash_without_ids");
  }
  await client.query("begin isolation level serializable");
  try {
    await client.query(
      `select edition.id
         from public.textbook_editions edition
         join public.textbook_lessons lesson on lesson.edition_id = edition.id
        where edition.rights_status = 'licensed'
        order by edition.id, lesson.id
        for share of edition, lesson`,
    );
    await client.query(
      `select ingestion.id, file.id, preparation.id
         from public.textbook_editions edition
         join public.textbook_ingestion_runs ingestion
           on ingestion.id = edition.active_ingestion_run_id
         join public.textbook_files file
           on file.id = ingestion.file_id and file.edition_id = edition.id
          and file.current_ingestion_run_id = ingestion.id
         join public.textbook_ai_preparation_runs preparation
           on preparation.edition_id = edition.id and preparation.file_id = file.id
          and preparation.ingestion_run_id = ingestion.id
          and preparation.normalization_version = 'sgk-ai-prep-v1'
          and preparation.source_revision = file.ai_source_revision
          and preparation.status = 'completed'
        where edition.rights_status = 'licensed'
          and private.textbook_system_certification_source_is_eligible(
            edition.id, file.id, ingestion.id, preparation.id, preparation.source_fingerprint
          )
        order by edition.id, ingestion.id, file.id, preparation.id
        for share of ingestion, file, preparation`,
    );
    await client.query(
      `select classification.id
         from public.textbook_system_source_classifications classification
         join public.textbook_editions edition on edition.id = classification.edition_id
        where edition.rights_status = 'licensed'
          and classification.classification_version = $1
        order by classification.id
        for share of classification`,
      [SYSTEM_CERTIFICATION_VERSION],
    );
    const auditFingerprint = await readSystemCertificationCorpusFingerprint(client);
    if (input.expectedAuditFingerprint !== undefined
      && input.expectedAuditFingerprint !== auditFingerprint) {
      throw new Error("textbook_system_certification_audit_fingerprint_changed");
    }
    const result: EnqueueSystemCertificationResult = {
      auditFingerprint,
      candidateCount: 0,
      candidates: [],
      created: 0,
      existing: 0,
      hasMoreCandidates: false,
      skipCounts: {},
      skipped: [],
      jobs: [],
    };

    if (strictBackfill) {
      const missingClassifications = await client.query<{
        editionId: string;
        totalCount: number;
      }>(
        `select requested.edition_id as "editionId", count(*) over()::int as "totalCount"
           from unnest($1::uuid[]) requested(edition_id)
          where not exists (
            select 1
              from public.textbook_editions edition
              join public.textbook_ingestion_runs ingestion
                on ingestion.id = edition.active_ingestion_run_id
              join public.textbook_files file
                on file.id = ingestion.file_id and file.edition_id = edition.id
               and file.current_ingestion_run_id = ingestion.id
              join public.textbook_ai_preparation_runs preparation
                on preparation.edition_id = edition.id and preparation.file_id = file.id
               and preparation.ingestion_run_id = ingestion.id
               and preparation.normalization_version = 'sgk-ai-prep-v1'
               and preparation.source_revision = file.ai_source_revision
               and preparation.status = 'completed'
              join public.textbook_system_source_classifications classification
                on classification.edition_id = edition.id and classification.file_id = file.id
               and classification.ingestion_run_id = ingestion.id
               and classification.source_fingerprint = preparation.source_fingerprint
               and classification.classification_version = $3
               and classification.source_kind = 'lesson_book'
             where edition.id = requested.edition_id
               and edition.rights_status = 'licensed'
               and private.textbook_system_certification_source_is_eligible(
                 edition.id, file.id, ingestion.id, preparation.id, preparation.source_fingerprint
               )
          )
          order by requested.edition_id
          limit $2`,
        [requestedIds, batchLimit, SYSTEM_CERTIFICATION_VERSION],
      );
      result.skipCounts.preexisting_classification_required = Number(
        missingClassifications.rows[0]?.totalCount ?? 0,
      );
      for (const row of missingClassifications.rows) {
        if (result.skipped.length >= batchLimit) break;
        result.skipped.push({
          editionId: row.editionId,
          reason: "preexisting_classification_required",
        });
      }

      const currentHuman = await client.query<{
        editionId: string;
        lessonId: string;
        totalCount: number;
      }>(
        `select edition.id as "editionId", lesson.id as "lessonId",
                count(*) over()::int as "totalCount"
           from public.textbook_editions edition
           join public.textbook_lessons lesson on lesson.edition_id = edition.id
           join public.textbook_ingestion_runs ingestion
             on ingestion.id = edition.active_ingestion_run_id
           join public.textbook_files file
             on file.id = ingestion.file_id and file.edition_id = edition.id
            and file.current_ingestion_run_id = ingestion.id
           join public.textbook_ai_preparation_runs preparation
             on preparation.edition_id = edition.id and preparation.file_id = file.id
            and preparation.ingestion_run_id = ingestion.id
            and preparation.normalization_version = 'sgk-ai-prep-v1'
            and preparation.source_revision = file.ai_source_revision
            and preparation.status = 'completed'
           join public.textbook_system_source_classifications classification
             on classification.edition_id = edition.id and classification.file_id = file.id
            and classification.ingestion_run_id = ingestion.id
            and classification.source_fingerprint = preparation.source_fingerprint
            and classification.classification_version = $3
            and classification.source_kind = 'lesson_book'
          where edition.id = any($1::uuid[])
            and ($4::uuid[] is null or lesson.id = any($4::uuid[]))
            and exists (
              select 1
                from public.textbook_lesson_publications publication
               where publication.lesson_id = lesson.id
                 and publication.edition_id = edition.id
                 and publication.file_id = file.id
                 and publication.ingestion_run_id = ingestion.id
                 and publication.status = 'published'
                 and publication.lesson_title = lesson.lesson_title
                 and publication.page_start = lesson.page_start
                 and publication.page_end = lesson.page_end
                 and publication.source_fingerprint = pg_catalog.encode(extensions.digest(
                   pg_catalog.convert_to(file.sha256 || '|' || ingestion.approved_source_hash || '|'
                     || lesson.id::text || '|' || lesson.page_start::text || '|'
                     || lesson.page_end::text || '|' || publication.lesson_scope_review_hash,
                     'utf8'), 'sha256'), 'hex')
                 and edition.active_ingestion_run_id = publication.ingestion_run_id
                 and file.current_ingestion_run_id = publication.ingestion_run_id
            )
          order by edition.id, lesson.sort_order, lesson.id
          limit $2`,
        [requestedIds, batchLimit, SYSTEM_CERTIFICATION_VERSION, requestedLessonIds],
      );
      result.skipCounts.current_human_preserved = Number(currentHuman.rows[0]?.totalCount ?? 0);
      for (const row of currentHuman.rows) {
        if (result.skipped.length >= batchLimit) break;
        result.skipped.push({
          editionId: row.editionId,
          lessonId: row.lessonId,
          reason: "current_human_preserved",
        });
      }

      const missingTrustedText = await client.query<{
        editionId: string;
        lessonId: string;
        totalCount: number;
      }>(
        `select edition.id as "editionId", lesson.id as "lessonId",
                count(*) over()::int as "totalCount"
           from public.textbook_editions edition
           join public.textbook_lessons lesson on lesson.edition_id = edition.id
           join public.textbook_ingestion_runs ingestion
             on ingestion.id = edition.active_ingestion_run_id
           join public.textbook_files file
             on file.id = ingestion.file_id and file.edition_id = edition.id
            and file.current_ingestion_run_id = ingestion.id
           join public.textbook_ai_preparation_runs preparation
             on preparation.edition_id = edition.id and preparation.file_id = file.id
            and preparation.ingestion_run_id = ingestion.id
            and preparation.normalization_version = 'sgk-ai-prep-v1'
            and preparation.source_revision = file.ai_source_revision
            and preparation.status = 'completed'
           join public.textbook_system_source_classifications classification
             on classification.edition_id = edition.id and classification.file_id = file.id
            and classification.ingestion_run_id = ingestion.id
            and classification.source_fingerprint = preparation.source_fingerprint
            and classification.classification_version = $3
            and classification.source_kind = 'lesson_book'
          where edition.id = any($1::uuid[])
            and ($4::uuid[] is null or lesson.id = any($4::uuid[]))
            and private.textbook_system_certification_source_is_eligible(
              edition.id, file.id, ingestion.id, preparation.id, preparation.source_fingerprint
            )
            and lesson.page_start is not null and lesson.page_end is not null
            and lesson.page_start >= 1 and lesson.page_end >= lesson.page_start
            and file.page_count is not null and lesson.page_end <= file.page_count
            and not (
              private.textbook_system_certification_duplicate_alias_is_eligible(
                edition.id, lesson.id, file.id, ingestion.id, preparation.id,
                preparation.source_fingerprint, $3
              ) or exists (
              select 1
                from public.textbook_ai_prepared_chunks chunk
                join public.textbook_pages page on page.id = chunk.source_page_id
               where chunk.preparation_run_id = preparation.id
                 and page.edition_id = edition.id and page.file_id = file.id
                 and page.ingestion_run_id = ingestion.id
                 and page.pdf_page_number between lesson.page_start and lesson.page_end
                 and chunk.source_page_content_hash = page.content_hash
                 and chunk.content_hash = pg_catalog.encode(extensions.digest(
                   pg_catalog.convert_to(chunk.content, 'utf8'), 'sha256'), 'hex')
                 and chunk.retrieval_eligible and chunk.duplicate_of_chunk_index is null
                 and not exists (
                   select 1 from unnest(chunk.quality_reasons) reason
                    where reason not in ('formula_source_unreviewed','visual_source_unreviewed',
                      'soft_hyphen_removed','invisible_characters_removed','control_characters_removed')
                 )
              )
            )
          order by edition.id, lesson.sort_order, lesson.id
          limit $2`,
        [requestedIds, batchLimit, SYSTEM_CERTIFICATION_VERSION, requestedLessonIds],
      );
      result.skipCounts.trusted_text_missing = Number(missingTrustedText.rows[0]?.totalCount ?? 0);
      for (const row of missingTrustedText.rows) {
        if (result.skipped.length >= batchLimit) break;
        result.skipped.push({
          editionId: row.editionId,
          lessonId: row.lessonId,
          reason: "trusted_text_missing",
        });
      }
    }

    const nonLesson = await client.query<{ editionId: string; lessonId: string; totalCount: number }>(
      `select edition.id as "editionId", lesson.id as "lessonId",
              count(*) over()::int as "totalCount"
         from public.textbook_editions edition
         join public.textbook_lessons lesson on lesson.edition_id = edition.id
         join public.textbook_ingestion_runs ingestion on ingestion.id = edition.active_ingestion_run_id
         join public.textbook_files file
           on file.id = ingestion.file_id and file.edition_id = edition.id
          and file.current_ingestion_run_id = ingestion.id
         join public.textbook_ai_preparation_runs preparation
           on preparation.edition_id = edition.id and preparation.file_id = file.id
          and preparation.ingestion_run_id = ingestion.id
          and preparation.normalization_version = 'sgk-ai-prep-v1'
          and preparation.source_revision = file.ai_source_revision
          and preparation.status = 'completed'
         join public.textbook_system_source_classifications classification
           on classification.edition_id = edition.id and classification.file_id = file.id
          and classification.ingestion_run_id = ingestion.id
          and classification.source_fingerprint = preparation.source_fingerprint
          and classification.classification_version = $2
          and classification.source_kind = 'non_lesson_source'
        where edition.rights_status = 'licensed'
          and ($4::uuid[] is null or lesson.id = any($4::uuid[]))
          and private.textbook_system_certification_source_is_eligible(
            edition.id, file.id, ingestion.id, preparation.id, preparation.source_fingerprint
          )
          and ($1::uuid[] is null or edition.id = any($1::uuid[]))
        order by edition.id, lesson.sort_order, lesson.id
        limit $3`,
      [requestedIds, SYSTEM_CERTIFICATION_VERSION, batchLimit, requestedLessonIds],
    );
    result.skipCounts.non_lesson_source = Number(nonLesson.rows[0]?.totalCount ?? 0);
    for (const row of nonLesson.rows) {
      if (result.skipped.length >= batchLimit) break;
      result.skipped.push({ editionId: row.editionId, lessonId: row.lessonId, reason: "non_lesson_source" });
    }

    const immutableCatalogMismatches = await client.query<{
      editionId: string;
      lessonId: string;
      totalCount: number;
    }>(
      `select edition.id as "editionId", lesson.id as "lessonId",
              count(*) over()::int as "totalCount"
         from public.textbook_editions edition
         join public.textbook_lessons lesson on lesson.edition_id = edition.id
         join public.textbook_ingestion_runs ingestion on ingestion.id = edition.active_ingestion_run_id
         join public.textbook_files file
           on file.id = ingestion.file_id and file.edition_id = edition.id
          and file.current_ingestion_run_id = ingestion.id
         join public.textbook_ai_preparation_runs preparation
           on preparation.edition_id = edition.id and preparation.file_id = file.id
          and preparation.ingestion_run_id = ingestion.id
          and preparation.normalization_version = 'sgk-ai-prep-v1'
          and preparation.source_revision = file.ai_source_revision
          and preparation.status = 'completed'
         join public.textbook_system_lesson_certifications header
           on header.edition_id = edition.id and header.lesson_id = lesson.id
          and header.file_id = file.id and header.ingestion_run_id = ingestion.id
          and header.preparation_run_id = preparation.id
          and header.certification_version = $2
          and header.source_fingerprint = preparation.source_fingerprint
        where edition.rights_status = 'licensed'
          and ($4::uuid[] is null or lesson.id = any($4::uuid[]))
          and private.textbook_system_certification_source_is_eligible(
            edition.id, file.id, ingestion.id, preparation.id, preparation.source_fingerprint
          )
          and ($1::uuid[] is null or edition.id = any($1::uuid[]))
          and private.textbook_system_certification_source_is_current(
            edition.id, lesson.id, file.id, ingestion.id, preparation.id,
            preparation.source_fingerprint, $2
          )
          and (header.lesson_title, header.chapter_title, header.lesson_code,
               header.page_start, header.page_end) is distinct from
              (lesson.lesson_title, lesson.chapter_title, lesson.lesson_code,
               lesson.page_start, lesson.page_end)
        order by edition.id, lesson.id
        limit $3`,
      [requestedIds, SYSTEM_CERTIFICATION_VERSION, batchLimit, requestedLessonIds],
    );
    result.skipCounts.immutable_source_catalog_mismatch = Number(
      immutableCatalogMismatches.rows[0]?.totalCount ?? 0,
    );
    for (const row of immutableCatalogMismatches.rows) {
      if (result.skipped.length >= batchLimit) break;
      result.skipped.push({
        editionId: row.editionId,
        lessonId: row.lessonId,
        reason: "immutable_source_catalog_mismatch",
      });
    }

    if (requestedIds) {
      const noCurrent = await client.query<{ editionId: string; totalCount: number }>(
        `with requested as (
           select unnest($1::uuid[]) as edition_id
         ), current_source as (
           select edition.id as edition_id, file.id as file_id,
                  ingestion.id as ingestion_run_id, preparation.id as preparation_run_id,
                  preparation.source_fingerprint, file.page_count,
                  classification.id as classification_id,
                  classification.source_kind
             from requested
             join public.textbook_editions edition on edition.id = requested.edition_id
             join public.textbook_ingestion_runs ingestion
               on ingestion.id = edition.active_ingestion_run_id
             join public.textbook_files file
               on file.id = ingestion.file_id and file.edition_id = edition.id
              and file.current_ingestion_run_id = ingestion.id
             join public.textbook_ai_preparation_runs preparation
               on preparation.edition_id = edition.id and preparation.file_id = file.id
              and preparation.ingestion_run_id = ingestion.id
              and preparation.normalization_version = 'sgk-ai-prep-v1'
              and preparation.source_revision = file.ai_source_revision
              and preparation.status = 'completed'
             left join public.textbook_system_source_classifications classification
               on classification.edition_id = edition.id and classification.file_id = file.id
              and classification.ingestion_run_id = ingestion.id
              and classification.source_fingerprint = preparation.source_fingerprint
              and classification.classification_version = $3
            where edition.rights_status = 'licensed'
              and private.textbook_system_certification_source_is_eligible(
                edition.id, file.id, ingestion.id, preparation.id, preparation.source_fingerprint
              )
         ), observed as (
           select distinct source.edition_id
             from current_source source
            where source.source_kind = 'non_lesson_source'
               or exists (
                 select 1
                   from public.textbook_lessons lesson
                  where lesson.edition_id = source.edition_id
                    and (
                      exists (
                        select 1
                          from public.textbook_system_lesson_certifications header
                         where header.edition_id = source.edition_id
                           and header.lesson_id = lesson.id
                           and header.file_id = source.file_id
                           and header.ingestion_run_id = source.ingestion_run_id
                           and header.preparation_run_id = source.preparation_run_id
                           and header.certification_version = $3
                           and header.source_fingerprint = source.source_fingerprint
                           and (
                             header.status in ('certified','failed')
                             or exists (
                               select 1
                                 from public.textbook_system_certification_jobs job
                                where job.certification_id = header.id
                             )
                             or (header.lesson_title, header.chapter_title, header.lesson_code,
                                 header.page_start, header.page_end) is distinct from
                                (lesson.lesson_title, lesson.chapter_title, lesson.lesson_code,
                                 lesson.page_start, lesson.page_end)
                           )
                      )
                      or (
                        lesson.page_start is not null and lesson.page_end is not null
                        and lesson.page_start >= 1 and lesson.page_end >= lesson.page_start
                        and source.page_count is not null and lesson.page_end <= source.page_count
                        and (source.classification_id is null or source.source_kind = 'lesson_book')
                      )
                    )
               )
         ), missing as (
           select requested.edition_id
             from requested
            where not exists (
              select 1 from observed where observed.edition_id = requested.edition_id
            )
         )
         select edition_id as "editionId", count(*) over()::int as "totalCount"
           from missing
          order by edition_id
          limit $2`,
        [requestedIds, batchLimit, SYSTEM_CERTIFICATION_VERSION],
      );
      result.skipCounts.no_current_certifiable_lessons = Number(
        noCurrent.rows[0]?.totalCount ?? 0,
      );
      for (const row of noCurrent.rows) {
        if (result.skipped.length >= batchLimit) break;
        result.skipped.push({
          editionId: row.editionId,
          reason: "no_current_certifiable_lessons",
        });
      }
    }

    const candidateInventory = await client.query<{
      editionId: string;
      lessonId: string;
      fileId: string;
      ingestionRunId: string;
      preparationRunId: string;
      sourceFingerprint: string;
      lessonTitle: string;
      chapterTitle: string | null;
      lessonCode: string | null;
      pageStart: number;
      pageEnd: number;
      aliasEligible: boolean;
    }>(
      `select edition.id as "editionId", lesson.id as "lessonId", file.id as "fileId",
              ingestion.id as "ingestionRunId", preparation.id as "preparationRunId",
              preparation.source_fingerprint as "sourceFingerprint",
              lesson.lesson_title as "lessonTitle", lesson.chapter_title as "chapterTitle",
              lesson.lesson_code as "lessonCode", lesson.page_start as "pageStart",
              lesson.page_end as "pageEnd",
              private.textbook_system_certification_duplicate_alias_is_eligible(
                edition.id,lesson.id,file.id,ingestion.id,preparation.id,
                preparation.source_fingerprint,$3
              ) as "aliasEligible"
         from public.textbook_editions edition
         join public.textbook_lessons lesson on lesson.edition_id = edition.id
         join public.textbook_ingestion_runs ingestion
           on ingestion.id = edition.active_ingestion_run_id
         join public.textbook_files file
           on file.id = ingestion.file_id and file.edition_id = edition.id
          and file.current_ingestion_run_id = ingestion.id
         join public.textbook_ai_preparation_runs preparation
           on preparation.edition_id = edition.id and preparation.file_id = file.id
          and preparation.ingestion_run_id = ingestion.id
          and preparation.normalization_version = 'sgk-ai-prep-v1'
          and preparation.source_revision = file.ai_source_revision
          and preparation.status = 'completed'
         left join public.textbook_system_source_classifications classification
           on classification.edition_id = edition.id and classification.file_id = file.id
          and classification.ingestion_run_id = ingestion.id
          and classification.source_fingerprint = preparation.source_fingerprint
          and classification.classification_version = $3
        where edition.rights_status = 'licensed'
          and private.textbook_system_certification_source_is_eligible(
            edition.id, file.id, ingestion.id, preparation.id, preparation.source_fingerprint
          )
          and lesson.page_start is not null and lesson.page_end is not null
          and lesson.page_start >= 1 and lesson.page_end >= lesson.page_start
          and file.page_count is not null and lesson.page_end <= file.page_count
          and ($1::uuid[] is null or edition.id = any($1::uuid[]))
          and ($5::uuid[] is null or lesson.id = any($5::uuid[]))
          and (classification.id is null or classification.source_kind = 'lesson_book')
          and (not $4::boolean or classification.id is not null)
          and (not $4::boolean or (
            private.textbook_system_certification_duplicate_alias_is_eligible(
              edition.id, lesson.id, file.id, ingestion.id, preparation.id,
              preparation.source_fingerprint, $3
            ) or exists (
              select 1
              from public.textbook_ai_prepared_chunks chunk
              join public.textbook_pages page on page.id = chunk.source_page_id
             where chunk.preparation_run_id = preparation.id
               and page.edition_id = edition.id and page.file_id = file.id
               and page.ingestion_run_id = ingestion.id
               and page.pdf_page_number between lesson.page_start and lesson.page_end
               and chunk.source_page_content_hash = page.content_hash
               and chunk.content_hash = pg_catalog.encode(extensions.digest(
                 pg_catalog.convert_to(chunk.content, 'utf8'), 'sha256'), 'hex')
               and chunk.retrieval_eligible and chunk.duplicate_of_chunk_index is null
               and not exists (
                 select 1 from unnest(chunk.quality_reasons) reason
                  where reason not in ('formula_source_unreviewed','visual_source_unreviewed',
                    'soft_hyphen_removed','invisible_characters_removed','control_characters_removed')
               )
            )
          ))
          and (not $4::boolean or not exists (
            select 1
              from public.textbook_lesson_publications publication
             where publication.lesson_id = lesson.id
               and publication.edition_id = edition.id
               and publication.file_id = file.id
               and publication.ingestion_run_id = ingestion.id
               and publication.status = 'published'
               and publication.lesson_title = lesson.lesson_title
               and publication.page_start = lesson.page_start
               and publication.page_end = lesson.page_end
               and publication.source_fingerprint = pg_catalog.encode(extensions.digest(
                 pg_catalog.convert_to(file.sha256 || '|' || ingestion.approved_source_hash || '|'
                   || lesson.id::text || '|' || lesson.page_start::text || '|'
                   || lesson.page_end::text || '|' || publication.lesson_scope_review_hash,
                   'utf8'), 'sha256'), 'hex')
               and edition.active_ingestion_run_id = publication.ingestion_run_id
               and file.current_ingestion_run_id = publication.ingestion_run_id
          ))
          and not exists (
            select 1
              from public.textbook_system_lesson_certifications header
             where header.edition_id = edition.id and header.lesson_id = lesson.id
               and header.file_id = file.id and header.ingestion_run_id = ingestion.id
               and header.preparation_run_id = preparation.id
               and header.certification_version = $3
               and header.source_fingerprint = preparation.source_fingerprint
               and (
                 header.status in ('certified','failed')
                 or exists (
                   select 1
                     from public.textbook_system_certification_jobs job
                    where job.certification_id = header.id
                 )
                 or (header.lesson_title, header.chapter_title, header.lesson_code,
                     header.page_start, header.page_end) is distinct from
                    (lesson.lesson_title, lesson.chapter_title, lesson.lesson_code,
                     lesson.page_start, lesson.page_end)
               )
          )
        order by edition.id, lesson.sort_order, lesson.id
        limit ($2 + 1)`,
      [requestedIds, batchLimit, SYSTEM_CERTIFICATION_VERSION, strictBackfill, requestedLessonIds],
    );
    const candidates = candidateInventory.rows.slice(0, batchLimit);
    if (candidates.some((candidate) => candidate.aliasEligible) && !requestedLessonIds) {
      throw new Error("textbook_system_certification_alias_lesson_scope_required");
    }
    if (requestedLessonIds) {
      const actualLessonIds = candidates.map((candidate) => candidate.lessonId).sort();
      if (candidateInventory.rows.length !== requestedLessonIds.length
        || JSON.stringify(actualLessonIds) !== JSON.stringify(requestedLessonIds)) {
        throw new Error("textbook_system_certification_lesson_scope_candidate_changed");
      }
    }
    result.candidateCount = candidates.length;
    result.candidates = candidates.map((candidate) => ({
      editionId: candidate.editionId,
      lessonId: candidate.lessonId,
    }));
    result.hasMoreCandidates = candidateInventory.rows.length > batchLimit;

    if (input.dryRun === true) {
      await client.query("commit");
      return result;
    }

    const selectedSources = new Map<string, (typeof candidates)[number]>();
    for (const candidate of candidates) {
      selectedSources.set([
        candidate.editionId,
        candidate.fileId,
        candidate.ingestionRunId,
        candidate.preparationRunId,
        candidate.sourceFingerprint,
      ].join(":"), candidate);
    }
    for (const source of selectedSources.values()) {
      if (strictBackfill) continue;
      await client.query(
        `insert into public.textbook_system_source_classifications
           (edition_id, file_id, ingestion_run_id, source_fingerprint, source_kind,
            reason_code, classification_version, classification_hash)
         values ($1,$2,$3,$4,'lesson_book','lesson_catalog_present',$5,$6)
         on conflict (file_id, ingestion_run_id, classification_version) do nothing`,
        [source.editionId, source.fileId, source.ingestionRunId, source.sourceFingerprint,
          SYSTEM_CERTIFICATION_VERSION, "0".repeat(64)],
      );
      const classification = await client.query<{
        editionId: string;
        sourceFingerprint: string;
        sourceKind: string;
      }>(
        `select edition_id as "editionId", source_fingerprint as "sourceFingerprint",
                source_kind as "sourceKind"
           from public.textbook_system_source_classifications
          where file_id=$1 and ingestion_run_id=$2 and classification_version=$3
          for update`,
        [source.fileId, source.ingestionRunId, SYSTEM_CERTIFICATION_VERSION],
      );
      if (classification.rowCount !== 1
        || classification.rows[0]!.editionId !== source.editionId
        || classification.rows[0]!.sourceFingerprint !== source.sourceFingerprint
        || classification.rows[0]!.sourceKind !== "lesson_book") {
        throw new Error("textbook_system_source_classification_conflict");
      }
    }
    for (const candidate of candidates) {
      const authority = await client.query<{ current: boolean }>(
        `select private.textbook_system_certification_source_is_current(
          $1,$2,$3,$4,$5,$6,$7
        ) as current`,
        [candidate.editionId, candidate.lessonId, candidate.fileId, candidate.ingestionRunId,
          candidate.preparationRunId, candidate.sourceFingerprint, SYSTEM_CERTIFICATION_VERSION],
      );
      if (authority.rows[0]?.current !== true) {
        throw new Error("textbook_system_source_classification_conflict");
      }
    }

    for (const candidate of candidates) {
      const exactDraft = await client.query<{ id: string }>(
        `select id
           from public.textbook_system_lesson_certifications
          where lesson_id = $1 and ingestion_run_id = $2 and preparation_run_id = $3
            and certification_version = $4 and source_fingerprint = $5
            and edition_id = $6 and file_id = $7
            and lesson_title = $8 and chapter_title is not distinct from $9
            and lesson_code is not distinct from $10
            and page_start = $11 and page_end = $12 and status = 'draft'
            and not exists (
              select 1 from public.textbook_system_certification_jobs job
               where job.certification_id = textbook_system_lesson_certifications.id
            )
          for update`,
        [candidate.lessonId, candidate.ingestionRunId, candidate.preparationRunId,
          SYSTEM_CERTIFICATION_VERSION, candidate.sourceFingerprint, candidate.editionId,
          candidate.fileId, candidate.lessonTitle, candidate.chapterTitle, candidate.lessonCode,
          candidate.pageStart, candidate.pageEnd],
      );
      let certificationId = exactDraft.rows[0]?.id;
      if (certificationId) result.existing += 1;
      else {
        const inserted = await client.query<{ id: string }>(
          `insert into public.textbook_system_lesson_certifications
           (edition_id, lesson_id, file_id, ingestion_run_id, preparation_run_id,
            lesson_title, chapter_title, lesson_code, page_start, page_end,
            certification_version, source_fingerprint, capabilities)
         select $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,array['text']::text[]
          where $12 = (
            select preparation.source_fingerprint
              from public.textbook_ai_preparation_runs preparation
             where preparation.id = $5 and preparation.status = 'completed'
          )
         on conflict (lesson_id, ingestion_run_id, preparation_run_id, certification_version, attempt_generation) do nothing
         returning id`,
          [candidate.editionId, candidate.lessonId, candidate.fileId, candidate.ingestionRunId,
            candidate.preparationRunId, candidate.lessonTitle, candidate.chapterTitle, candidate.lessonCode,
            candidate.pageStart, candidate.pageEnd, SYSTEM_CERTIFICATION_VERSION, candidate.sourceFingerprint],
        );
        certificationId = inserted.rows[0]?.id;
        if (certificationId) result.created += 1;
        else {
          result.existing += 1;
          certificationId = (await client.query<{ id: string }>(
            `select id from public.textbook_system_lesson_certifications
              where lesson_id = $1 and ingestion_run_id = $2 and preparation_run_id = $3
                and certification_version = $4 and source_fingerprint = $5
                and edition_id = $6 and file_id = $7
                and lesson_title = $8 and chapter_title is not distinct from $9
                and lesson_code is not distinct from $10
                and page_start = $11 and page_end = $12 and status = 'draft'
              for update`,
            [candidate.lessonId, candidate.ingestionRunId, candidate.preparationRunId,
              SYSTEM_CERTIFICATION_VERSION, candidate.sourceFingerprint, candidate.editionId,
              candidate.fileId, candidate.lessonTitle, candidate.chapterTitle, candidate.lessonCode,
              candidate.pageStart, candidate.pageEnd],
          )).rows[0]?.id;
        }
        if (!certificationId) {
          const immutableConflict = await client.query(
            `select id from public.textbook_system_lesson_certifications
              where lesson_id=$1 and ingestion_run_id=$2 and preparation_run_id=$3
                and certification_version=$4 and source_fingerprint=$5`,
            [candidate.lessonId, candidate.ingestionRunId, candidate.preparationRunId,
              SYSTEM_CERTIFICATION_VERSION, candidate.sourceFingerprint],
          );
          if (immutableConflict.rowCount) {
            throw new Error("textbook_system_certification_catalog_snapshot_mismatch");
          }
          throw new Error("textbook_system_certification_enqueue_conflict");
        }
      }

      let job = (await client.query<{ id: string; status: string }>(
        `select job.id, job.status
           from public.textbook_system_certification_jobs job
           join public.textbook_system_lesson_certifications header on header.id = job.certification_id
          where job.certification_id = $1 and header.source_fingerprint = $2
          for update of job`,
        [certificationId, candidate.sourceFingerprint],
      )).rows[0];
      if (!job) {
        const jobId = randomUUID();
        const payload = {
          certificationJobId: jobId,
          editionId: candidate.editionId,
          lessonId: candidate.lessonId,
          certificationVersion: SYSTEM_CERTIFICATION_VERSION,
        };
        const insertedJob = await client.query<{ id: string; status: string }>(
          `insert into public.textbook_system_certification_jobs
             (id, certification_id, job_id, payload)
           select $1, header.id, $3, $4::jsonb
             from public.textbook_system_lesson_certifications header
            where header.id = $2 and header.source_fingerprint = $5 and header.status = 'draft'
           returning id, status`,
          [jobId, certificationId, `certify:${jobId}:${SYSTEM_CERTIFICATION_VERSION}`,
            JSON.stringify(payload), candidate.sourceFingerprint],
        );
        assertOne(insertedJob, "textbook_system_certification_job_enqueue_lost");
        job = insertedJob.rows[0]!;
      }
      result.jobs.push({
        editionId: candidate.editionId,
        lessonId: candidate.lessonId,
        certificationId,
        jobId: job.id,
        status: job.status,
      });
    }

    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    if (error && typeof error === "object" && "code" in error
      && ["40001", "40P01"].includes(String((error as { code?: unknown }).code))) {
      throw new Error(input.expectedAuditFingerprint !== undefined
        ? "textbook_system_certification_audit_fingerprint_changed"
        : "textbook_system_certification_serialization_retry");
    }
    throw error;
  }
}

const RETRYABLE_TERMINAL_CERTIFICATION_REASONS = new Set([
  "machine_evidence_invalid",
  "certification_transient_failure",
  "dispatch_attempts_exhausted",
]);

/**
 * Creates one new immutable attempt for one exact allowlisted terminal failure.
 * It never reopens or rewrites the failed header/job and never classifies a source.
 */
export async function retrySystemCertificationFailure(
  client: SystemCertificationTransactionClient,
  input: {
    failedJobId: string;
    editionIds: string[];
    expectedEditionScopeHash: string;
    scope: typeof SYSTEM_CERTIFICATION_STRICT_BACKFILL_SCOPE;
    expectedAuditFingerprint?: string;
    dryRun?: boolean;
  },
): Promise<RetrySystemCertificationFailureResult> {
  assertDedicatedTransactionClient(client);
  if (!STANDARD_UUID_PATTERN.test(input.failedJobId.toLowerCase())) {
    throw new Error("textbook_system_certification_retry_job_id_invalid");
  }
  const editionIds = normalizeRequestedEditionIds(input.editionIds);
  if (input.scope !== SYSTEM_CERTIFICATION_STRICT_BACKFILL_SCOPE || !editionIds
    || !/^[a-f0-9]{64}$/u.test(input.expectedEditionScopeHash)
    || createSystemCertificationEditionScopeHash(editionIds) !== input.expectedEditionScopeHash) {
    throw new Error("textbook_system_certification_retry_scope_invalid");
  }
  if (!input.dryRun && !/^[a-f0-9]{64}$/u.test(input.expectedAuditFingerprint ?? "")) {
    throw new Error("textbook_system_certification_retry_audit_fingerprint_required");
  }
  await client.query("begin");
  try {
    const auditFingerprint = await readSystemCertificationCorpusFingerprint(client);
    if (input.expectedAuditFingerprint !== undefined
      && input.expectedAuditFingerprint !== auditFingerprint) {
      throw new Error("textbook_system_certification_audit_fingerprint_changed");
    }
    const failed = await client.query<{
      certificationId: string;
      editionId: string;
      lessonId: string;
      fileId: string;
      ingestionRunId: string;
      preparationRunId: string;
      lessonTitle: string;
      chapterTitle: string | null;
      lessonCode: string | null;
      pageStart: number;
      pageEnd: number;
      certificationVersion: string;
      sourceFingerprint: string;
      capabilities: string[];
      attemptGeneration: number;
      headerStatus: string;
      headerError: string | null;
      jobStatus: string;
      jobError: string | null;
      currentSource: boolean;
      preexistingClassification: boolean;
      trustedText: boolean;
      currentHuman: boolean;
      retryAllowed: boolean;
    }>(
      `select header.id as "certificationId", header.edition_id as "editionId",
              header.lesson_id as "lessonId", header.file_id as "fileId",
              header.ingestion_run_id as "ingestionRunId",
              header.preparation_run_id as "preparationRunId",
              header.lesson_title as "lessonTitle", header.chapter_title as "chapterTitle",
              header.lesson_code as "lessonCode", header.page_start as "pageStart",
              header.page_end as "pageEnd", header.certification_version as "certificationVersion",
              header.source_fingerprint as "sourceFingerprint", header.capabilities,
              header.attempt_generation as "attemptGeneration", header.status as "headerStatus",
              header.error_code as "headerError", job.status as "jobStatus",
              job.error_code as "jobError",
              private.textbook_system_certification_retry_failure_is_allowlisted(
                header.id, header.error_code, header.source_fingerprint,
                header.attempt_generation
              ) as "retryAllowed",
              private.textbook_system_certification_source_is_current(
                header.edition_id, header.lesson_id, header.file_id, header.ingestion_run_id,
                header.preparation_run_id, header.source_fingerprint, header.certification_version
              ) as "currentSource",
              exists (
                select 1 from public.textbook_system_source_classifications classification
                 where classification.edition_id=header.edition_id
                   and classification.file_id=header.file_id
                   and classification.ingestion_run_id=header.ingestion_run_id
                   and classification.source_fingerprint=header.source_fingerprint
                   and classification.classification_version=header.certification_version
                   and classification.source_kind='lesson_book'
              ) as "preexistingClassification",
              (
                private.textbook_system_certification_duplicate_alias_is_eligible(
                  header.edition_id,header.lesson_id,header.file_id,header.ingestion_run_id,
                  header.preparation_run_id,header.source_fingerprint,header.certification_version
                ) or exists (
                select 1 from public.textbook_ai_prepared_chunks chunk
                join public.textbook_pages page on page.id=chunk.source_page_id
                where chunk.preparation_run_id=header.preparation_run_id
                  and page.edition_id=header.edition_id and page.file_id=header.file_id
                  and page.ingestion_run_id=header.ingestion_run_id
                  and page.pdf_page_number between header.page_start and header.page_end
                  and chunk.source_page_content_hash=page.content_hash
                  and chunk.content_hash=pg_catalog.encode(extensions.digest(
                    pg_catalog.convert_to(chunk.content,'utf8'),'sha256'),'hex')
                  and chunk.retrieval_eligible and chunk.duplicate_of_chunk_index is null
                  and not exists (
                    select 1 from unnest(chunk.quality_reasons) reason
                     where reason not in ('formula_source_unreviewed','visual_source_unreviewed',
                       'soft_hyphen_removed','invisible_characters_removed','control_characters_removed')
                  )
                )
              ) as "trustedText",
              exists (
                select 1
                  from public.textbook_lesson_publications publication
                  join public.textbook_editions edition on edition.id=publication.edition_id
                  join public.textbook_lessons lesson on lesson.id=publication.lesson_id
                    and lesson.edition_id=publication.edition_id
                  join public.textbook_files file on file.id=publication.file_id
                    and file.edition_id=publication.edition_id
                  join public.textbook_ingestion_runs ingestion on ingestion.id=publication.ingestion_run_id
                    and ingestion.file_id=publication.file_id
                 where publication.lesson_id=header.lesson_id and publication.edition_id=header.edition_id
                   and publication.status='published' and publication.lesson_title=lesson.lesson_title
                   and publication.page_start=lesson.page_start and publication.page_end=lesson.page_end
                   and publication.source_fingerprint=pg_catalog.encode(extensions.digest(
                     pg_catalog.convert_to(file.sha256 || '|' || ingestion.approved_source_hash || '|'
                       || lesson.id::text || '|' || lesson.page_start::text || '|'
                       || lesson.page_end::text || '|' || publication.lesson_scope_review_hash,
                       'utf8'),'sha256'),'hex')
                   and edition.active_ingestion_run_id=publication.ingestion_run_id
                   and file.current_ingestion_run_id=publication.ingestion_run_id
              ) as "currentHuman"
         from public.textbook_system_certification_jobs job
         join public.textbook_system_lesson_certifications header on header.id=job.certification_id
        where job.id=$1
        for update of header, job`,
      [input.failedJobId.toLowerCase()],
    );
    const source = failed.rows[0];
    if (!source) throw new Error("textbook_system_certification_retry_job_missing");
    if (!editionIds.includes(source.editionId)) {
      throw new Error("textbook_system_certification_retry_preexisting_classification_required");
    }
    if (source.headerStatus !== "failed" || source.jobStatus !== "failed"
      || source.headerError !== source.jobError) {
      throw new Error("textbook_system_certification_retry_terminal_state_invalid");
    }
    if (!RETRYABLE_TERMINAL_CERTIFICATION_REASONS.has(source.headerError ?? "")) {
      throw new Error("textbook_system_certification_retry_reason_ineligible");
    }
    if (!source.retryAllowed) {
      throw new Error(source.headerError === "machine_evidence_invalid"
        ? "textbook_system_certification_retry_historical_failure_required"
        : "textbook_system_certification_retry_reason_ineligible");
    }
    if (!source.preexistingClassification) {
      throw new Error("textbook_system_certification_retry_preexisting_classification_required");
    }
    if (!source.currentSource) throw new Error("textbook_system_certification_retry_source_stale");
    if (!source.trustedText) throw new Error("textbook_system_certification_retry_trusted_text_missing");
    if (source.currentHuman) throw new Error("textbook_system_certification_retry_current_human_exists");
    const nextGeneration = source.attemptGeneration + 1;
    const existing = await client.query<{ certificationId: string; jobId: string; status: string; generation: number }>(
      `select retry.id as "certificationId", retry.attempt_generation as generation,
              job.id as "jobId", job.status
         from public.textbook_system_lesson_certifications retry
         join public.textbook_system_certification_jobs job on job.certification_id=retry.id
        where retry.retry_of_certification_id=$1
        for update of retry, job`,
      [source.certificationId],
    );
    if (existing.rowCount) {
      const row = existing.rows[0]!;
      if (row.generation !== nextGeneration || row.status === "failed") {
        throw new Error("textbook_system_certification_retry_existing_attempt_invalid");
      }
      await client.query(input.dryRun ? "rollback" : "commit");
      return {
        auditFingerprint, eligible: true, created: false,
        attemptGeneration: row.generation, certificationId: row.certificationId,
        jobId: row.jobId, status: row.status,
      };
    }
    if (input.dryRun) {
      await client.query("rollback");
      return { auditFingerprint, eligible: true, created: false, attemptGeneration: nextGeneration };
    }
    const certification = await client.query<{ id: string }>(
      `insert into public.textbook_system_lesson_certifications
         (edition_id,lesson_id,file_id,ingestion_run_id,preparation_run_id,
          lesson_title,chapter_title,lesson_code,page_start,page_end,
          certification_version,source_fingerprint,capabilities,
          attempt_generation,retry_of_certification_id)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       returning id`,
      [source.editionId, source.lessonId, source.fileId, source.ingestionRunId,
        source.preparationRunId, source.lessonTitle, source.chapterTitle, source.lessonCode,
        source.pageStart, source.pageEnd, source.certificationVersion, source.sourceFingerprint,
        source.capabilities, nextGeneration, source.certificationId],
    );
    const certificationId = certification.rows[0]!.id;
    const jobId = randomUUID();
    const payload: SystemCertificationJobPayload = {
      certificationJobId: jobId,
      editionId: source.editionId,
      lessonId: source.lessonId,
      certificationVersion: SYSTEM_CERTIFICATION_VERSION,
    };
    const job = await client.query<{ id: string; status: string }>(
      `insert into public.textbook_system_certification_jobs
         (id,certification_id,job_id,payload)
       values ($1,$2,$3,$4::jsonb)
       returning id,status`,
      [jobId, certificationId, `certify:${jobId}:${SYSTEM_CERTIFICATION_VERSION}`, JSON.stringify(payload)],
    );
    await client.query("commit");
    return {
      auditFingerprint, eligible: true, created: true, attemptGeneration: nextGeneration,
      certificationId, jobId: job.rows[0]!.id, status: job.rows[0]!.status,
    };
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  }
}

type LockedCertificationJob = Omit<CertificationSourceSnapshot, "leaseToken"> & {
  jobStatus: "pending" | "dispatching" | "dispatched" | "processing" | "completed" | "failed";
  headerStatus: "draft" | "processing" | "certified" | "failed";
  jobPayload: unknown;
  currentSource: boolean;
};

async function lockCertificationJob(
  client: QueryClient,
  jobId: string,
): Promise<LockedCertificationJob | null> {
  const header = await client.query<LockedCertificationJob>(
    `select header.id as "certificationId", job.id as "jobId", header.edition_id as "editionId",
            header.lesson_id as "lessonId", header.file_id as "fileId",
            header.ingestion_run_id as "ingestionRunId", header.preparation_run_id as "preparationRunId",
            header.source_fingerprint as "sourceFingerprint", header.lesson_title as "lessonTitle",
            header.chapter_title as "chapterTitle", header.lesson_code as "lessonCode",
            header.page_start as "pageStart", header.page_end as "pageEnd",
            job.status as "jobStatus", header.status as "headerStatus", job.payload as "jobPayload",
            private.textbook_system_certification_source_is_current(
              header.edition_id, header.lesson_id, header.file_id, header.ingestion_run_id,
              header.preparation_run_id, header.source_fingerprint, header.certification_version
            ) as "currentSource"
       from public.textbook_system_lesson_certifications header
       join public.textbook_system_certification_jobs job on job.certification_id = header.id
       join public.textbook_editions edition on edition.id = header.edition_id
       join public.textbook_files file on file.id = header.file_id and file.edition_id = edition.id
       join public.textbook_ai_preparation_runs preparation on preparation.id = header.preparation_run_id
      where job.id = $1
      for update of header, job`,
    [jobId],
  );
  return header.rows[0] ?? null;
}

function persistedPayloadMatches(value: unknown, expected: SystemCertificationJobPayload): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const payload = value as Record<string, unknown>;
  const keys = Object.keys(payload).sort();
  return keys.length === 4
    && keys.join(",") === "certificationJobId,certificationVersion,editionId,lessonId"
    && payload.certificationJobId === expected.certificationJobId
    && payload.editionId === expected.editionId
    && payload.lessonId === expected.lessonId
    && payload.certificationVersion === expected.certificationVersion;
}

export async function claimSystemCertificationJob(
  client: SystemCertificationTransactionClient,
  payload: SystemCertificationJobPayload,
): Promise<ClaimSystemCertificationResult> {
  assertDedicatedTransactionClient(client);
  await client.query("begin");
  try {
    const locked = await lockCertificationJob(client, payload.certificationJobId);
    if (!locked) {
      await client.query("commit");
      return { status: "not_owner", reasonCode: "job_missing" };
    }
    if (!persistedPayloadMatches(locked.jobPayload, payload)
      || locked.editionId !== payload.editionId
      || locked.lessonId !== payload.lessonId) {
      await client.query("commit");
      return { status: "not_owner", reasonCode: "job_payload_mismatch" };
    }
    if (locked.jobStatus === "completed" || locked.headerStatus === "certified") {
      await client.query("commit");
      return { status: "idempotent", reasonCode: "already_completed" };
    }
    if (locked.jobStatus === "failed" || locked.headerStatus === "failed") {
      await client.query("commit");
      return { status: "idempotent", reasonCode: "already_terminal" };
    }
    if (!locked.currentSource) {
      await client.query("commit");
      return { status: "retryable", reasonCode: "source_stale" };
    }
    if (locked.jobStatus !== "dispatched") {
      await client.query("commit");
      return {
        status: "retryable",
        reasonCode: locked.jobStatus === "processing" ? "already_processing" : "dispatch_not_visible",
      };
    }
    const leaseToken = randomUUID();
    const claimed = await client.query(
      `update public.textbook_system_certification_jobs job
          set status = 'processing', lease_token = $3,
              lease_expires_at = clock_timestamp() + ($4::int * interval '1 millisecond'),
              heartbeat_at = clock_timestamp()
         from public.textbook_system_lesson_certifications header
        where job.id = $1 and job.certification_id = header.id and job.status = 'dispatched'
          and header.lesson_id = $2 and header.status = 'draft'
          and header.source_fingerprint = $5
          and private.textbook_system_certification_source_is_current(
            header.edition_id, header.lesson_id, header.file_id, header.ingestion_run_id,
            header.preparation_run_id, header.source_fingerprint, header.certification_version
          )
       returning job.id`,
      [payload.certificationJobId, payload.lessonId, leaseToken, PROCESSING_LEASE_MS, locked.sourceFingerprint],
    );
    assertOne(claimed, "textbook_system_certification_claim_ambiguous");
    await client.query("commit");
    const { jobStatus: _jobStatus, headerStatus: _headerStatus, jobPayload: _jobPayload,
      currentSource: _currentSource, ...source } = locked;
    return { status: "claimed", source: { ...source, leaseToken } };
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function assertLiveLease(client: QueryClient, source: CertificationSourceSnapshot): Promise<void> {
  const header = await client.query(
    `select header.id
       from public.textbook_system_lesson_certifications header
      where header.id = $1 and header.lesson_id = $2 and header.status = 'draft'
        and header.source_fingerprint = $3
      for update`,
    [source.certificationId, source.lessonId, source.sourceFingerprint],
  );
  if (header.rowCount !== 1) throw new Error("textbook_system_certification_source_changed");
  const lease = await client.query(
    `select job.id
       from public.textbook_system_certification_jobs job
       join public.textbook_system_lesson_certifications header on header.id = job.certification_id
      where job.id = $1 and job.certification_id = $2 and job.status = 'processing'
        and job.lease_token = $3 and job.lease_expires_at > clock_timestamp()
        and header.source_fingerprint = $4
      for update of job`,
    [source.jobId, source.certificationId, source.leaseToken, source.sourceFingerprint],
  );
  if (lease.rowCount !== 1) throw new Error("textbook_system_certification_lease_lost");
  const current = await client.query(
    `select header.id
       from public.textbook_system_lesson_certifications header
      where header.id = $1 and header.source_fingerprint = $2
        and private.textbook_system_certification_source_is_current(
          header.edition_id, header.lesson_id, header.file_id, header.ingestion_run_id,
          header.preparation_run_id, header.source_fingerprint, header.certification_version
        )`,
    [source.certificationId, source.sourceFingerprint],
  );
  if (current.rowCount !== 1) throw new Error("textbook_system_certification_source_changed");
}

export async function heartbeatSystemCertificationJob(
  client: SystemCertificationTransactionClient,
  source: CertificationSourceSnapshot,
): Promise<{ leaseToken: string; leaseExpiresAt: Date }> {
  assertDedicatedTransactionClient(client);
  await client.query("begin");
  try {
    await assertLiveLease(client, source);
    const heartbeat = await client.query<{ leaseToken: string; leaseExpiresAt: Date }>(
      `update public.textbook_system_certification_jobs job
          set heartbeat_at = clock_timestamp(),
              lease_expires_at = clock_timestamp() + ($5::int * interval '1 millisecond')
         from public.textbook_system_lesson_certifications header
        where job.id = $1 and job.certification_id = $2 and job.lease_token = $3
          and job.status = 'processing' and header.id = job.certification_id
          and header.source_fingerprint = $4 and header.status = 'draft'
       returning job.lease_token as "leaseToken", job.lease_expires_at as "leaseExpiresAt"`,
      [source.jobId, source.certificationId, source.leaseToken, source.sourceFingerprint, PROCESSING_LEASE_MS],
    );
    assertOne(heartbeat, "textbook_system_certification_heartbeat_lease_lost");
    await client.query("commit");
    return heartbeat.rows[0]!;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  }
}

export async function completeSystemCertification(
  client: SystemCertificationTransactionClient,
  input: CompleteSystemCertificationInput,
): Promise<{ certificationHash: string; certifiedAt: Date; capabilities: SystemEvidenceCapability[] }> {
  assertDedicatedTransactionClient(client);
  const capabilities = normalizeCapabilities([
    ...input.chunks.map((chunk) => chunk.evidenceKind === "formula" ? "formula" : "text"),
    ...input.assets.map((asset) => capabilityForAsset(asset.evidenceKind)),
  ]);
  const machineCapabilitiesByPage = new Map<string, Set<SystemEvidenceCapability>>();
  for (const asset of input.assets) {
    const pageCapabilities = machineCapabilitiesByPage.get(asset.sourcePageId) ?? new Set<SystemEvidenceCapability>();
    pageCapabilities.add(capabilityForAsset(asset.evidenceKind));
    machineCapabilitiesByPage.set(asset.sourcePageId, pageCapabilities);
  }
  await client.query("begin");
  try {
    await assertLiveLease(client, input.source);
    for (const page of input.pages) {
      const pageCapabilities = new Set<SystemEvidenceCapability>();
      if (page.capabilities.includes("text")) pageCapabilities.add("text");
      for (const capability of machineCapabilitiesByPage.get(page.pageId) ?? []) {
        pageCapabilities.add(capability);
      }
      const inserted = await client.query(
        `insert into public.textbook_system_certification_pages
           (certification_id, page_id, page_number, source_content_sha256, render_image_sha256,
            text_quality, capabilities, validation_version, page_validation_hash)
         select header.id,$4,$5,$6,$7,
                case when $8::text[] @> array['text']::text[] then 'clean' else 'no_text' end,
                (select coalesce(array_agg(distinct capability order by capability), '{}'::text[])
                   from unnest($8::text[]) capability),
                $9,$10
           from public.textbook_system_lesson_certifications header
           join public.textbook_system_certification_jobs job on job.certification_id = header.id
          where header.id = $1 and job.id = $2 and job.lease_token = $3
            and job.status = 'processing' and job.lease_expires_at > clock_timestamp()
            and header.source_fingerprint = $11 and header.status = 'draft'
         returning page_id`,
        [input.source.certificationId, input.source.jobId, input.source.leaseToken,
          page.pageId, page.pageNumber, page.contentHash, page.renderedImageSha256,
          [...pageCapabilities].sort(), SYSTEM_CERTIFICATION_VERSION, "0".repeat(64), input.source.sourceFingerprint],
      );
      assertOne(inserted, "textbook_system_certification_page_write_lost");
    }
    for (const chunk of input.chunks) {
      const capability = chunk.evidenceKind === "formula" ? "formula" : "text";
      const aliasValues = [chunk.canonicalPreparedChunkId, chunk.canonicalSourcePageId,
        chunk.canonicalSourcePageContentHash, chunk.canonicalContentHash];
      const hasAlias = aliasValues.some((value) => value !== undefined);
      if (hasAlias && aliasValues.some((value) => value === undefined)) {
        throw new Error("textbook_system_certification_duplicate_alias_incomplete");
      }
      if (hasAlias) {
        const registered = await client.query(
          `select private.register_textbook_system_certification_duplicate_alias(
             $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12
           ) as validation_hash`,
          [input.source.certificationId,input.source.jobId,input.source.leaseToken,
            chunk.preparedChunkId,chunk.sourcePageId,chunk.sourcePageContentHash,chunk.contentHash,
            chunk.canonicalPreparedChunkId,chunk.canonicalSourcePageId,
            chunk.canonicalSourcePageContentHash,chunk.canonicalContentHash,
            input.source.sourceFingerprint],
        );
        assertOne(registered, "textbook_system_certification_duplicate_alias_write_lost");
      }
      const inserted = await client.query(
        `insert into public.textbook_system_certification_chunks
           (certification_id, prepared_chunk_id, source_page_id, source_page_content_hash,
            evidence_kind, source_char_start, source_char_end, content_hash, quality_status,
            quality_reasons, capability, canonical_content_hash, validation_version,
            chunk_validation_hash)
         select header.id, chunk.id, chunk.source_page_id, chunk.source_page_content_hash,
                $6, chunk.source_char_start, chunk.source_char_end, chunk.content_hash,
                chunk.quality_status, chunk.quality_reasons, $7, chunk.content_hash, $8, $9
           from public.textbook_system_lesson_certifications header
           join public.textbook_system_certification_jobs job on job.certification_id = header.id
           join public.textbook_ai_prepared_chunks chunk
             on chunk.id = $4 and chunk.preparation_run_id = header.preparation_run_id
          where header.id = $1 and job.id = $2 and job.lease_token = $3
            and job.status = 'processing' and job.lease_expires_at > clock_timestamp()
            and header.source_fingerprint = $10 and header.status = 'draft'
            and chunk.source_page_id = $5 and chunk.source_page_content_hash = $12
            and chunk.content_hash = $11
         returning prepared_chunk_id`,
        [input.source.certificationId, input.source.jobId, input.source.leaseToken,
          chunk.preparedChunkId, chunk.sourcePageId, chunk.evidenceKind, capability,
          SYSTEM_CERTIFICATION_VERSION, "0".repeat(64), input.source.sourceFingerprint,
          chunk.contentHash, chunk.sourcePageContentHash],
      );
      assertOne(inserted, "textbook_system_certification_chunk_source_invalid");
    }
    for (const asset of input.assets) {
      const capability = asset.evidenceKind === "formula"
        ? "formula"
        : asset.evidenceKind === "table" ? "table" : "visual";
      const inserted = await client.query(
        `insert into public.textbook_system_certification_assets
           (certification_id, source_page_id, source_asset_id, machine_validation_id,
            validation_asset_index, evidence_kind, source_page_content_hash,
            source_rendered_image_sha256, source_text, bbox, confidence, model_hashes,
            asset_content_hash, capability, validation_version, validation_hash,
            asset_validation_hash)
         select header.id, validation.page_id,
                (select source_asset.id from public.textbook_assets source_asset
                  where source_asset.page_id = validation.page_id
                    and source_asset.asset_type = $7 and source_asset.content_hash = $8 limit 1),
                validation.id, machine.ordinality - 1, $7, validation.source_page_content_hash,
                validation.source_rendered_image_sha256, machine.value ->> 'text',
                machine.value -> 'bbox', (machine.value ->> 'confidence')::numeric,
                machine.value -> 'modelHashes', machine.value ->> 'contentHash', $10, $11,
                validation.validation_hash, $12
           from public.textbook_system_lesson_certifications header
           join public.textbook_system_certification_jobs job on job.certification_id = header.id
           join public.textbook_machine_visual_validations validation
             on validation.id = $4 and validation.page_id = $5 and validation.status = 'verified'
           cross join lateral jsonb_array_elements(validation.assets) with ordinality machine(value, ordinality)
          where header.id = $1 and job.id = $2 and job.lease_token = $3
            and job.status = 'processing' and job.lease_expires_at > clock_timestamp()
            and header.source_fingerprint = $9 and header.status = 'draft'
            and validation.validation_version = $6
            and machine.value ->> 'assetType' = $7 and machine.value ->> 'contentHash' = $8
         returning machine_validation_id`,
        [input.source.certificationId, input.source.jobId, input.source.leaseToken,
          asset.validationId, asset.sourcePageId, asset.validationVersion, asset.evidenceKind,
          asset.contentHash, input.source.sourceFingerprint, capability,
          SYSTEM_CERTIFICATION_VERSION, "0".repeat(64)],
      );
      assertOne(inserted, "textbook_system_certification_asset_source_invalid");
    }

    const certified = await client.query<{
      certificationHash: string;
      certifiedAt: Date;
      capabilities: SystemEvidenceCapability[];
    }>(
      `update public.textbook_system_lesson_certifications header
          set status = 'certified', capabilities = $4::text[], quality_report = $5::jsonb
         from public.textbook_system_certification_jobs job
        where header.id = $1 and job.id = $2 and job.certification_id = header.id
          and job.lease_token = $3 and job.status = 'processing'
          and job.lease_expires_at > clock_timestamp()
          and header.source_fingerprint = $6 and header.status = 'draft'
       returning header.certification_hash as "certificationHash",
                 header.certified_at as "certifiedAt", header.capabilities`,
      [input.source.certificationId, input.source.jobId, input.source.leaseToken,
        capabilities, JSON.stringify(input.qualityReport), input.source.sourceFingerprint],
    );
    assertOne(certified, "textbook_system_certification_finalize_lost");
    const completedJob = await client.query(
      `update public.textbook_system_certification_jobs job
          set status = 'completed', completed_at = clock_timestamp(),
              lease_token = null, lease_expires_at = null, heartbeat_at = null
         from public.textbook_system_lesson_certifications header
        where job.id = $1 and job.certification_id = header.id and job.lease_token = $2
          and job.status = 'processing' and header.id = $3
          and header.source_fingerprint = $4 and header.status = 'certified'
       returning job.id`,
      [input.source.jobId, input.source.leaseToken, input.source.certificationId, input.source.sourceFingerprint],
    );
    assertOne(completedJob, "textbook_system_certification_completion_lease_lost");
    await client.query("commit");
    return certified.rows[0]!;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  }
}

export async function failSystemCertificationJob(
  client: SystemCertificationTransactionClient,
  source: CertificationSourceSnapshot,
  errorCode: string,
  options: { retry: boolean; retryDelayMs?: number },
): Promise<{ status: "pending" | "failed"; retryScheduled: boolean }> {
  assertDedicatedTransactionClient(client);
  const normalizedError = normalizeErrorCode(errorCode);
  const retryDelayMs = options.retryDelayMs ?? 1_000;
  if (!Number.isInteger(retryDelayMs) || retryDelayMs < 1 || retryDelayMs > 86_400_000) {
    throw new Error("textbook_system_certification_retry_delay_invalid");
  }
  await client.query("begin");
  try {
    await assertLiveLease(client, source);
    if (options.retry) {
      const retry = await client.query(
        `update public.textbook_system_certification_jobs job
            set status = 'pending', next_attempt_at = clock_timestamp() + ($5::int * interval '1 millisecond'),
                lease_token = null, lease_expires_at = null, heartbeat_at = null,
                dispatched_at = null, started_at = null, completed_at = null, error_code = null
           from public.textbook_system_lesson_certifications header
          where job.id = $1 and job.certification_id = $2 and job.lease_token = $3
            and job.status = 'processing' and header.id = job.certification_id
            and header.source_fingerprint = $4 and header.status = 'draft'
         returning job.id`,
        [source.jobId, source.certificationId, source.leaseToken, source.sourceFingerprint, retryDelayMs],
      );
      assertOne(retry, "textbook_system_certification_retry_lease_lost");
      await client.query("commit");
      return { status: "pending", retryScheduled: true };
    }
    const failedHeader = await client.query(
      `update public.textbook_system_lesson_certifications header
          set status = 'failed', error_code = $5
         from public.textbook_system_certification_jobs job
        where header.id = $1 and job.id = $2 and job.certification_id = header.id
          and job.lease_token = $3 and job.status = 'processing'
          and header.source_fingerprint = $4 and header.status = 'draft'
       returning header.id`,
      [source.certificationId, source.jobId, source.leaseToken, source.sourceFingerprint, normalizedError],
    );
    assertOne(failedHeader, "textbook_system_certification_failure_source_changed");
    const failedJob = await client.query(
      `update public.textbook_system_certification_jobs job
          set status = 'failed', error_code = $5, completed_at = clock_timestamp(),
              lease_token = null, lease_expires_at = null, heartbeat_at = null
         from public.textbook_system_lesson_certifications header
        where job.id = $1 and job.certification_id = $2 and job.lease_token = $3
          and job.status = 'processing' and header.id = job.certification_id
          and header.source_fingerprint = $4 and header.status = 'failed'
       returning job.id`,
      [source.jobId, source.certificationId, source.leaseToken, source.sourceFingerprint, normalizedError],
    );
    assertOne(failedJob, "textbook_system_certification_failure_lease_lost");
    await client.query("commit");
    return { status: "failed", retryScheduled: false };
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function claimDueJobs(
  pool: Pick<pg.Pool, "connect">,
  limit: number,
  requestedJobIds: string[] | null,
): Promise<SystemCertificationDispatchJob[]> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const due = await client.query<{
      id: string;
      certificationId: string;
      jobId: string;
      payload: SystemCertificationDispatchJob["payload"];
      attemptCount: number;
      sourceFingerprint: string;
    }>(
      `select job.id, job.certification_id as "certificationId", job.job_id as "jobId",
              job.payload, job.attempt_count as "attemptCount",
              header.source_fingerprint as "sourceFingerprint"
        from public.textbook_system_lesson_certifications header
         join public.textbook_system_certification_jobs job on job.certification_id = header.id
        where job.vietocr_candidate_generation_id is null
          and job.status = 'pending' and job.next_attempt_at <= clock_timestamp()
          and job.attempt_count < $1 and header.status = 'draft'
          and ($3::uuid[] is null or job.id = any($3::uuid[]))
          and private.textbook_system_certification_source_is_current(
            header.edition_id, header.lesson_id, header.file_id, header.ingestion_run_id,
            header.preparation_run_id, header.source_fingerprint, header.certification_version
          )
        order by job.next_attempt_at, job.created_at, job.id
        for update of header skip locked
        limit $2`,
      [MAX_ATTEMPTS, limit, requestedJobIds],
    );
    const claimed: SystemCertificationDispatchJob[] = [];
    for (const row of due.rows) {
      const leaseToken = randomUUID();
      const update = await client.query(
        `update public.textbook_system_certification_jobs job
            set status = 'dispatching', attempt_count = job.attempt_count + 1,
                lease_token = $3,
                lease_expires_at = clock_timestamp() + ($4::int * interval '1 millisecond')
           from public.textbook_system_lesson_certifications header
          where job.id = $1 and job.certification_id = $2 and job.status = 'pending'
            and job.attempt_count = $5 and header.id = job.certification_id
            and header.source_fingerprint = $6 and header.status = 'draft'
            and private.textbook_system_certification_source_is_current(
              header.edition_id, header.lesson_id, header.file_id, header.ingestion_run_id,
              header.preparation_run_id, header.source_fingerprint, header.certification_version
            )
         returning job.id`,
        [row.id, row.certificationId, leaseToken, DISPATCH_LEASE_MS, row.attemptCount, row.sourceFingerprint],
      );
      assertOne(update, "textbook_system_certification_dispatch_claim_lost");
      claimed.push({ ...row, leaseToken, attemptCount: row.attemptCount + 1 });
    }
    await client.query("commit");
    return claimed;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function recoverAbandonedJobs(
  pool: Pick<pg.Pool, "connect">,
  limit: number,
  requestedJobIds: string[] | null,
): Promise<{ recovered: number; terminalized: number }> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const abandoned = await client.query<{
      id: string;
      certificationId: string;
      sourceFingerprint: string;
      status: "pending" | "dispatching" | "dispatched" | "processing";
      attemptCount: number;
      leaseToken: string | null;
      currentSource: boolean;
    }>(
      `select job.id, job.certification_id as "certificationId",
              header.source_fingerprint as "sourceFingerprint", job.status,
              job.attempt_count as "attemptCount", job.lease_token as "leaseToken",
              private.textbook_system_certification_source_is_current(
                header.edition_id, header.lesson_id, header.file_id, header.ingestion_run_id,
                header.preparation_run_id, header.source_fingerprint, header.certification_version
              ) as "currentSource"
         from public.textbook_system_lesson_certifications header
         join public.textbook_system_certification_jobs job on job.certification_id = header.id
        where header.status = 'draft'
          and job.vietocr_candidate_generation_id is null
          and ($3::uuid[] is null or job.id = any($3::uuid[]))
          and job.status in ('pending','dispatching','dispatched','processing') and (
          not private.textbook_system_certification_source_is_current(
            header.edition_id, header.lesson_id, header.file_id, header.ingestion_run_id,
            header.preparation_run_id, header.source_fingerprint, header.certification_version
          )
          or (job.status = 'pending' and job.attempt_count >= $1)
          or (job.status = 'dispatching' and job.lease_expires_at <= clock_timestamp())
          or (job.status = 'dispatched' and job.next_attempt_at <= clock_timestamp())
          or (job.status = 'processing' and job.lease_expires_at <= clock_timestamp())
        )
        order by job.updated_at, job.id
        for update of header skip locked
        limit $2`,
      [MAX_ATTEMPTS, limit, requestedJobIds],
    );
    let recovered = 0;
    let terminalized = 0;
    for (const row of abandoned.rows) {
      if (!row.currentSource) {
        const failed = await client.query(
          `update public.textbook_system_certification_jobs job
              set status = 'failed', error_code = 'source_stale',
                  completed_at = clock_timestamp(), lease_token = null,
                  lease_expires_at = null, heartbeat_at = null
             from public.textbook_system_lesson_certifications header
            where job.id = $1 and job.certification_id = $2
              and job.status = $3 and job.lease_token is not distinct from $4
              and header.id = job.certification_id and header.status = 'draft'
              and header.source_fingerprint = $5
              and not private.textbook_system_certification_source_is_current(
                header.edition_id, header.lesson_id, header.file_id, header.ingestion_run_id,
                header.preparation_run_id, header.source_fingerprint, header.certification_version
              )
           returning job.id`,
          [row.id, row.certificationId, row.status, row.leaseToken, row.sourceFingerprint],
        );
        assertOne(failed, "textbook_system_certification_stale_terminalization_lost");
        terminalized += 1;
        continue;
      }
      if (row.attemptCount >= MAX_ATTEMPTS) {
        const header = await client.query(
          `update public.textbook_system_lesson_certifications header
              set status = 'failed', error_code = 'dispatch_attempts_exhausted'
             from public.textbook_system_certification_jobs job
            where header.id = $1 and header.status = 'draft' and header.source_fingerprint = $2
              and job.id = $3 and job.certification_id = header.id and job.status = $4
              and job.lease_token is not distinct from $5
           returning header.id`,
          [row.certificationId, row.sourceFingerprint, row.id, row.status, row.leaseToken],
        );
        assertOne(header, "textbook_system_certification_recovery_source_changed");
        const failed = await client.query(
          `update public.textbook_system_certification_jobs job
              set status = 'failed', error_code = 'dispatch_attempts_exhausted',
                  completed_at = clock_timestamp(), lease_token = null,
                  lease_expires_at = null, heartbeat_at = null
             from public.textbook_system_lesson_certifications header
            where job.id = $1 and job.certification_id = $2
              and job.status = $3 and job.lease_token is not distinct from $4
              and header.id = job.certification_id and header.status = 'failed'
              and header.source_fingerprint = $5
           returning job.id`,
          [row.id, row.certificationId, row.status, row.leaseToken, row.sourceFingerprint],
        );
        assertOne(failed, "textbook_system_certification_recovery_terminalization_lost");
        terminalized += 1;
        continue;
      }
      const retry = await client.query(
        `update public.textbook_system_certification_jobs job
            set status = 'pending', next_attempt_at = clock_timestamp() + interval '1 second',
                lease_token = null, lease_expires_at = null, heartbeat_at = null,
                dispatched_at = null, started_at = null, completed_at = null, error_code = null
           from public.textbook_system_lesson_certifications header
          where job.id = $1 and job.certification_id = $2 and job.status = $3
            and job.lease_token is not distinct from $4 and header.id = job.certification_id
            and header.status = 'draft' and header.source_fingerprint = $5
         returning job.id`,
        [row.id, row.certificationId, row.status, row.leaseToken, row.sourceFingerprint],
      );
      assertOne(retry, "textbook_system_certification_recovery_lease_lost");
      recovered += 1;
    }
    await client.query("commit");
    return { recovered, terminalized };
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function finishDispatchAttempt(
  pool: Pick<pg.Pool, "connect">,
  job: SystemCertificationDispatchJob,
  outcome: { kind: "success" } | { kind: "failure"; errorCode: string },
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const currentHeader = await client.query(
      `select header.id
         from public.textbook_system_lesson_certifications header
        where header.id = $1 and header.status = 'draft' and header.source_fingerprint = $2
          and private.textbook_system_certification_source_is_current(
            header.edition_id, header.lesson_id, header.file_id, header.ingestion_run_id,
            header.preparation_run_id, header.source_fingerprint, header.certification_version
          )
        for update of header`,
      [job.certificationId, job.sourceFingerprint],
    );
    assertOne(currentHeader, "textbook_system_certification_dispatch_source_changed");
    if (outcome.kind === "success") {
      const updated = await client.query(
        `update public.textbook_system_certification_jobs durable
            set status = 'dispatched', dispatched_at = clock_timestamp(),
                next_attempt_at = clock_timestamp() + ($5::int * interval '1 millisecond'),
                lease_token = null, lease_expires_at = null, heartbeat_at = null
           from public.textbook_system_lesson_certifications header
          where durable.id = $1 and durable.certification_id = $2 and durable.lease_token = $3
            and durable.status = 'dispatching' and header.id = durable.certification_id
            and header.source_fingerprint = $4 and header.status = 'draft'
            and private.textbook_system_certification_source_is_current(
              header.edition_id, header.lesson_id, header.file_id, header.ingestion_run_id,
              header.preparation_run_id, header.source_fingerprint, header.certification_version
            )
         returning durable.id`,
        [job.id, job.certificationId, job.leaseToken, job.sourceFingerprint, DISPATCH_VISIBILITY_MS],
      );
      assertOne(updated, "textbook_system_certification_dispatch_lease_lost");
    } else {
      const exhausted = job.attemptCount >= MAX_ATTEMPTS;
      const delayMs = Math.min(60_000, 1_000 * 2 ** Math.max(0, job.attemptCount - 1));
      if (exhausted) {
        const header = await client.query(
          `update public.textbook_system_lesson_certifications header
              set status = 'failed', error_code = $3
             from public.textbook_system_certification_jobs job
            where header.id = $1 and header.source_fingerprint = $2 and header.status = 'draft'
              and job.id = $4 and job.certification_id = header.id
              and job.lease_token = $5 and job.status = 'dispatching'
              and private.textbook_system_certification_source_is_current(
                header.edition_id, header.lesson_id, header.file_id, header.ingestion_run_id,
                header.preparation_run_id, header.source_fingerprint, header.certification_version
              )
           returning header.id`,
          [job.certificationId, job.sourceFingerprint, outcome.errorCode, job.id, job.leaseToken],
        );
        assertOne(header, "textbook_system_certification_dispatch_failure_source_changed");
      }
      const returned = await client.query(
        `update public.textbook_system_certification_jobs durable
            set status = case when $5 then 'failed' else 'pending' end,
                next_attempt_at = case when $5 then durable.next_attempt_at
                  else clock_timestamp() + ($6::int * interval '1 millisecond') end,
                lease_token = null, lease_expires_at = null, heartbeat_at = null,
                dispatched_at = null, started_at = null,
                completed_at = case when $5 then clock_timestamp() else null end,
                error_code = case when $5 then $7 else null end
           from public.textbook_system_lesson_certifications header
          where durable.id = $1 and durable.certification_id = $2 and durable.lease_token = $3
            and durable.status = 'dispatching' and header.id = durable.certification_id
            and header.source_fingerprint = $4
            and header.status = case when $5 then 'failed' else 'draft' end
            and ($5 or private.textbook_system_certification_source_is_current(
              header.edition_id, header.lesson_id, header.file_id, header.ingestion_run_id,
              header.preparation_run_id, header.source_fingerprint, header.certification_version
            ))
         returning durable.id`,
        [job.id, job.certificationId, job.leaseToken, job.sourceFingerprint, exhausted, delayMs, outcome.errorCode],
      );
      assertOne(returned, "textbook_system_certification_dispatch_failure_lease_lost");
    }
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function reconcileSystemCertificationJobs(input: {
  connectionString?: string;
  connectionConfig?: pg.PoolConfig;
  connectionPool?: Pick<pg.Pool, "connect" | "end">;
  dispatch: (job: SystemCertificationDispatchJob) => Promise<void>;
  limit?: number;
  jobIds?: string[];
}): Promise<{ claimed: number; dispatched: number; failed: number; recovered: number; terminalized: number }> {
  if ((input.connectionString ? 1 : 0) + (input.connectionConfig ? 1 : 0) + (input.connectionPool ? 1 : 0) !== 1) {
    throw new Error("textbook_system_certification_reconcile_database_configuration_invalid");
  }
  const limit = input.limit ?? 25;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error("textbook_system_certification_reconcile_limit_invalid");
  }
  let requestedJobIds: string[] | null;
  try {
    requestedJobIds = normalizeRequestedEditionIds(input.jobIds);
  } catch {
    throw new Error("textbook_system_certification_reconcile_job_ids_invalid");
  }
  if (input.jobIds !== undefined
    && (!requestedJobIds || requestedJobIds.length > 100)) {
    throw new Error("textbook_system_certification_reconcile_job_ids_invalid");
  }
  const pool = input.connectionPool
    ?? new pg.Pool({ ...(input.connectionConfig ?? { connectionString: input.connectionString }), max: 4 });
  try {
    const recovery = await recoverAbandonedJobs(pool, limit, requestedJobIds);
    const jobs = await claimDueJobs(pool, limit, requestedJobIds);
    let dispatched = 0;
    let failed = 0;
    for (const job of jobs) {
      try {
        await input.dispatch(job);
        await finishDispatchAttempt(pool, job, { kind: "success" });
        dispatched += 1;
      } catch (error) {
        await finishDispatchAttempt(pool, job, {
          kind: "failure",
          errorCode: normalizeErrorCode(error instanceof Error ? error.message : "dispatch_failed"),
        });
        failed += 1;
      }
    }
    return { claimed: jobs.length, dispatched, failed, ...recovery };
  } finally {
    await pool.end();
  }
}
