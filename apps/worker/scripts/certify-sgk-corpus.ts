/**
 * Bounded, dry-run-first SGK system-certification corpus operator. It prints
 * only counts, IDs, versions, hashes and stable reason codes, never source text.
 *
 * Usage:
 *   tsx apps/worker/scripts/certify-sgk-corpus.ts catalog --mode=dry-run
 *   tsx apps/worker/scripts/certify-sgk-corpus.ts catalog --mode=apply \
 *     --edition-id=<uuid> --expected-source-fingerprint=<sha256>
 */
import { createHash } from "node:crypto";
import { config } from "dotenv";
import pg from "pg";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { textbookLessonTitlesMatch } from "@soanday/domain";
import {
  createSystemCertificationEditionScopeHash,
  createSystemCertificationLessonScopeHash,
  enqueueSystemCertificationJobs,
  readSystemCertificationCorpusFingerprint,
  retrySystemCertificationFailure,
  SYSTEM_CERTIFICATION_STRICT_BACKFILL_SCOPE,
} from "@soanday/db";

import {
  inferLessonRanges,
  type CatalogLessonForRangeInference,
  type LessonPageLocator,
  type LessonRangeInferenceResult,
  type SourceClassification,
} from "../src/textbooks/lesson-range-inference.js";
import {
  assertOperatorAuthorization,
  connectVerifiedRemotePostgresClient,
  contentFreeOperatorError,
  resolveAndPinRemotePostgresEndpoint,
  splitOperatorTargetArgs,
  type OperatorTarget,
} from "../src/textbooks/operator-target.js";

config({ path: new URL("../../../.env", import.meta.url).pathname });

const localTargetSafety = await import(new URL("../../../packages/db/scripts/local-target-safety.mjs", import.meta.url).href) as {
  assertLocalPostgresTarget(value: string, options?: { allowedDatabase?: string }): unknown;
  assertResolvedLocalPostgresTarget(parameters: { host?: unknown; port?: unknown; database?: unknown }): unknown;
};
const certificationAudit = await import(new URL("../../../packages/db/scripts/textbook-system-certification-audit.mjs", import.meta.url).href) as {
  readSystemCertificationAudit(client: CatalogQueryClient): Promise<Record<string, unknown>>;
  systemCertificationAuditExitCode(
    report: { releaseGate: { passed: boolean } },
    requireComplete: boolean,
  ): number;
};

type CatalogMode = "dry-run" | "apply";

export type CorpusArgs =
  | { command: "audit"; requireComplete?: true }
  | ({ command: "catalog" } & CatalogArgs)
  | { command: "remediate"; mode: CatalogMode; limit: number; expectedAuditFingerprint?: string }
  | {
    command: "enqueue";
    mode: CatalogMode;
    limit: number;
    expectedAuditFingerprint?: string;
    scope?: typeof SYSTEM_CERTIFICATION_STRICT_BACKFILL_SCOPE;
    editionIds?: string[];
    expectedEditionScopeHash?: string;
    lessonIds?: string[];
    expectedLessonScopeHash?: string;
  }
  | { command: "status"; expectedAuditFingerprint?: string }
  | {
    command: "retry-failed";
    mode: CatalogMode;
    jobId: string;
    scope: typeof SYSTEM_CERTIFICATION_STRICT_BACKFILL_SCOPE;
    editionIds: string[];
    expectedEditionScopeHash: string;
    expectedAuditFingerprint?: string;
  };

type CatalogArgs = {
  mode: CatalogMode;
  editionId?: string;
  expectedSourceFingerprint?: string;
  expectedAuditFingerprint?: string;
};

export function parseCorpusArgs(argv: string[]): CorpusArgs {
  const command = argv[0];
  if (command === "audit") {
    if (argv.length === 1) return { command };
    if (argv.length === 2 && argv[1] === "--require-complete") {
      return { command, requireComplete: true };
    }
    throw new Error("corpus_arguments_invalid");
  }
  if (command === "status") {
    const values = parseFlags(argv.slice(1), new Set(["expected-audit-fingerprint"]));
    const expectedAuditFingerprint = values.get("expected-audit-fingerprint");
    if (expectedAuditFingerprint !== undefined && !isSha256(expectedAuditFingerprint)) throw new Error("corpus_audit_fingerprint_invalid");
    return { command, ...(expectedAuditFingerprint ? { expectedAuditFingerprint } : {}) };
  }
  if (command === "retry-failed") {
    const values = parseFlags(argv.slice(1), new Set([
      "mode", "job-id", "scope", "edition-ids", "expected-edition-scope-hash",
      "expected-audit-fingerprint",
    ]));
    const mode = values.get("mode") ?? "dry-run";
    if (mode !== "dry-run" && mode !== "apply") throw new Error("corpus_mode_invalid");
    const jobId = values.get("job-id");
    const scope = values.get("scope");
    const rawEditionIds = values.get("edition-ids");
    const expectedEditionScopeHash = values.get("expected-edition-scope-hash");
    const expectedAuditFingerprint = values.get("expected-audit-fingerprint");
    if (!isUuid(jobId)) throw new Error("retry_failed_job_id_invalid");
    if (scope !== SYSTEM_CERTIFICATION_STRICT_BACKFILL_SCOPE || !rawEditionIds
      || !isSha256(expectedEditionScopeHash)) {
      throw new Error("retry_failed_requires_exact_edition_snapshot");
    }
    const editionIds = normalizeEditionIds(rawEditionIds);
    if (createEditionScopeHash(editionIds) !== expectedEditionScopeHash) {
      throw new Error("retry_failed_edition_scope_hash_changed");
    }
    if (expectedAuditFingerprint !== undefined && !isSha256(expectedAuditFingerprint)) {
      throw new Error("corpus_audit_fingerprint_invalid");
    }
    if (mode === "apply" && !expectedAuditFingerprint) {
      throw new Error("retry_failed_apply_requires_expected_audit_fingerprint");
    }
    return {
      command, mode, jobId, scope, editionIds, expectedEditionScopeHash,
      ...(expectedAuditFingerprint ? { expectedAuditFingerprint } : {}),
    };
  }
  if (command === "catalog") {
    return { command, ...parseCatalogArgs(argv) };
  }
  if (command !== "remediate" && command !== "enqueue") {
    throw new Error("corpus_command_invalid");
  }
  const values = parseFlags(argv.slice(1), new Set([
    "mode",
    "limit",
    "expected-audit-fingerprint",
    "scope",
    "edition-ids",
    "expected-edition-scope-hash",
    "lesson-ids",
    "expected-lesson-scope-hash",
  ]));
  const mode = values.get("mode") ?? "dry-run";
  if (mode !== "dry-run" && mode !== "apply") throw new Error("corpus_mode_invalid");
  const limit = parseLimit(values.get("limit"));
  const expectedAuditFingerprint = values.get("expected-audit-fingerprint");
  if (command === "enqueue") {
    if (expectedAuditFingerprint !== undefined && !isSha256(expectedAuditFingerprint)) {
      throw new Error("enqueue_audit_fingerprint_invalid");
    }
    if (mode === "apply" && !expectedAuditFingerprint) {
      throw new Error("enqueue_apply_requires_expected_audit_fingerprint");
    }
    const scope = values.get("scope");
    const rawEditionIds = values.get("edition-ids");
    const expectedEditionScopeHash = values.get("expected-edition-scope-hash");
    const rawLessonIds = values.get("lesson-ids");
    const expectedLessonScopeHash = values.get("expected-lesson-scope-hash");
    if (scope !== undefined && scope !== SYSTEM_CERTIFICATION_STRICT_BACKFILL_SCOPE) {
      throw new Error("enqueue_scope_invalid");
    }
    if (scope === SYSTEM_CERTIFICATION_STRICT_BACKFILL_SCOPE) {
      if (!rawEditionIds || !isSha256(expectedEditionScopeHash)) {
        throw new Error("enqueue_strict_scope_requires_exact_edition_snapshot");
      }
      const editionIds = normalizeEditionIds(rawEditionIds);
      if (createEditionScopeHash(editionIds) !== expectedEditionScopeHash) {
        throw new Error("enqueue_edition_scope_hash_changed");
      }
      if ((rawLessonIds === undefined) !== (expectedLessonScopeHash === undefined)) {
        throw new Error("enqueue_lesson_scope_requires_exact_snapshot");
      }
      const lessonScope = rawLessonIds === undefined ? {} : (() => {
        if (!isSha256(expectedLessonScopeHash)) {
          throw new Error("enqueue_lesson_scope_requires_exact_snapshot");
        }
        const lessonIds = normalizeLessonIds(rawLessonIds);
        if (lessonIds.length > limit) throw new Error("enqueue_lesson_scope_exceeds_limit");
        if (createLessonScopeHash(lessonIds) !== expectedLessonScopeHash) {
          throw new Error("enqueue_lesson_scope_hash_changed");
        }
        return { lessonIds, expectedLessonScopeHash };
      })();
      return {
        command,
        mode,
        limit,
        scope,
        editionIds,
        expectedEditionScopeHash,
        ...lessonScope,
        ...(expectedAuditFingerprint ? { expectedAuditFingerprint } : {}),
      };
    }
    if (rawEditionIds !== undefined || expectedEditionScopeHash !== undefined
      || rawLessonIds !== undefined || expectedLessonScopeHash !== undefined) {
      throw new Error("enqueue_edition_snapshot_requires_strict_scope");
    }
    return {
      command,
      mode,
      limit,
      ...(expectedAuditFingerprint ? { expectedAuditFingerprint } : {}),
    };
  }
  if (expectedAuditFingerprint !== undefined && !isSha256(expectedAuditFingerprint)) throw new Error("corpus_audit_fingerprint_invalid");
  if (mode === "apply") throw new Error("remediate_apply_requires_targeted_operator");
  return { command, mode, limit, ...(expectedAuditFingerprint ? { expectedAuditFingerprint } : {}) };
}

function normalizeEditionIds(value: string): string[] {
  const values = value.split(",").map((item) => item.toLowerCase());
  if (values.length < 1 || values.length > 100 || values.some((item) => !isUuid(item))) {
    throw new Error("enqueue_edition_ids_invalid");
  }
  const normalized = [...new Set(values)].sort();
  if (normalized.length !== values.length) throw new Error("enqueue_edition_ids_invalid");
  return normalized;
}

function normalizeLessonIds(value: string): string[] {
  const values = value.split(",").map((item) => item.toLowerCase());
  if (values.length < 1 || values.length > 100 || values.some((item) => !isUuid(item))) {
    throw new Error("enqueue_lesson_ids_invalid");
  }
  const normalized = [...new Set(values)].sort();
  if (normalized.length !== values.length) throw new Error("enqueue_lesson_ids_invalid");
  return normalized;
}

export function createEditionScopeHash(editionIds: readonly string[]): string {
  return createSystemCertificationEditionScopeHash(editionIds);
}

export function createLessonScopeHash(lessonIds: readonly string[]): string {
  return createSystemCertificationLessonScopeHash(lessonIds);
}

export function createAuditFingerprint(report: unknown): string {
  return createHash("sha256").update(stableJson(report)).digest("hex");
}

export function assertExpectedAuditFingerprint(expected: string, actual: string): void {
  if (actual !== expected) throw new Error("operator_expected_audit_fingerprint_changed");
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(",")}}`;
}

function parseFlags(flags: string[], allowed: ReadonlySet<string>): Map<string, string> {
  const values = new Map<string, string>();
  for (const flag of flags) {
    const match = /^--([a-z-]+)=(.+)$/u.exec(flag);
    if (!match || !allowed.has(match[1]!) || values.has(match[1]!)) {
      throw new Error("corpus_arguments_invalid");
    }
    values.set(match[1]!, match[2]!);
  }
  return values;
}

function parseLimit(value: string | undefined): number {
  if (value === undefined) return 25;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 100) {
    throw new Error("corpus_limit_invalid");
  }
  return parsed;
}
export interface CatalogQueryClient {
  query<T = Record<string, unknown>>(
    statement: string,
    values?: readonly unknown[],
  ): Promise<{ rows: T[]; rowCount: number | null }>;
}

type CurrentSourceScope = {
  editionId: string;
  fileId: string;
  ingestionRunId: string;
  preparationRunId: string;
  sourceFingerprint: string;
  pageCount: number;
  sourceClassification: SourceClassification | null;
  classificationSourceFingerprint: string | null;
};

type PageRow = { id: string; pageNumber: number; contentHash: string; blocks: unknown };
type UnitRow = { title: string; pageStart: number; pageEnd: number; reviewStatus: "machine" | "reviewed" };

type CatalogReport = {
  editionId: string;
  sourceFingerprint: string;
  status: LessonRangeInferenceResult["status"];
  reasonCode?: string;
  lessonCount: number;
  rangeCount: number;
  provenance?: "existing_catalog" | "source_structure";
  classificationReasonCode?: "lesson_catalog_present" | "lesson_structure_inferred";
};

export function parseCatalogArgs(argv: string[]): CatalogArgs {
  const [subcommand, ...flags] = argv;
  if (subcommand !== "catalog") throw new Error("usage: certify-sgk-corpus.ts catalog --mode=dry-run");
  const values = new Map<string, string>();
  const allowed = new Set(["mode", "edition-id", "expected-source-fingerprint", "expected-audit-fingerprint"]);
  for (const flag of flags) {
    const match = /^--([a-z-]+)=(.+)$/u.exec(flag);
    if (!match || !allowed.has(match[1]!) || values.has(match[1]!)) throw new Error("catalog_arguments_invalid");
    values.set(match[1]!, match[2]!);
  }
  const mode = values.get("mode") ?? "dry-run";
  if (mode !== "dry-run" && mode !== "apply") throw new Error("catalog_mode_invalid");
  const editionId = values.get("edition-id");
  const expectedSourceFingerprint = values.get("expected-source-fingerprint");
  const expectedAuditFingerprint = values.get("expected-audit-fingerprint");
  if (expectedAuditFingerprint !== undefined && !isSha256(expectedAuditFingerprint)) throw new Error("catalog_audit_fingerprint_invalid");
  if (mode === "apply" && (!isUuid(editionId) || !isSha256(expectedSourceFingerprint))) {
    throw new Error("catalog_apply_requires_exact_edition_and_source_fingerprint");
  }
  if (mode === "dry-run" && (editionId || expectedSourceFingerprint)) throw new Error("catalog_dry_run_has_no_target");
  return { mode, editionId, expectedSourceFingerprint, ...(expectedAuditFingerprint ? { expectedAuditFingerprint } : {}) };
}

export function authorizeCorpusOperation(target: OperatorTarget, args: CorpusArgs): void {
  const mutates = (args.command === "catalog" || args.command === "enqueue" || args.command === "retry-failed")
    && args.mode === "apply";
  const expectedAuditFingerprint = "expectedAuditFingerprint" in args ? args.expectedAuditFingerprint : undefined;
  const expectedSourceFingerprint = args.command === "catalog" ? args.expectedSourceFingerprint : undefined;
  assertOperatorAuthorization(target, {
    mutates,
    sourceScoped: args.command === "catalog" && args.mode === "apply",
    expectedAuditFingerprint,
    expectedSourceFingerprint,
  });
  if (target.target === "remote" && args.command !== "audit" && !isSha256(expectedAuditFingerprint)) {
    throw new Error("operator_remote_expected_audit_fingerprint_required");
  }
}

async function loadCurrentScopes(client: CatalogQueryClient, editionId?: string, lock = false): Promise<CurrentSourceScope[]> {
  const result = await client.query<CurrentSourceScope>(
    `select edition.id as "editionId", file.id as "fileId", run.id as "ingestionRunId",
            preparation.id as "preparationRunId", preparation.source_fingerprint as "sourceFingerprint",
            file.page_count as "pageCount",
            classification.source_fingerprint as "classificationSourceFingerprint",
            case when classification.source_fingerprint = preparation.source_fingerprint then jsonb_build_object(
              'sourceKind', classification.source_kind, 'reasonCode', classification.reason_code
            ) end as "sourceClassification"
       from public.textbook_editions edition
       join public.textbook_ingestion_runs run
         on run.id = edition.active_ingestion_run_id
       join public.textbook_files file
         on file.id = run.file_id and file.edition_id = edition.id
        and file.current_ingestion_run_id = run.id
       join public.textbook_ai_preparation_runs preparation
         on preparation.edition_id = edition.id and preparation.file_id = file.id
        and preparation.ingestion_run_id = run.id and preparation.status = 'completed'
        and preparation.normalization_version = 'sgk-ai-prep-v1'
        and preparation.source_revision = file.ai_source_revision
       left join public.textbook_system_source_classifications classification
         on classification.file_id = file.id and classification.ingestion_run_id = run.id
        and classification.classification_version = 'sgk-system-cert-v1'
      where edition.rights_status = 'licensed'
        and private.textbook_system_certification_source_is_eligible(
          edition.id, file.id, run.id, preparation.id, preparation.source_fingerprint
        )
        and file.page_count is not null and file.page_count >= 1
        and ($1::uuid is null or edition.id = $1)
      order by edition.id ${lock ? "for update of edition, file, run, preparation" : ""}`,
    [editionId ?? null],
  );
  return result.rows;
}

async function loadLessons(client: CatalogQueryClient, scope: CurrentSourceScope, lock = false): Promise<CatalogLessonForRangeInference[]> {
  const result = await client.query<CatalogLessonForRangeInference>(
    `select id, lesson_title as title, sort_order as "sortOrder", page_start as "pageStart", page_end as "pageEnd"
       from public.textbook_lessons
      where edition_id = $1
      order by sort_order, id ${lock ? "for update" : ""}`,
    [scope.editionId],
  );
  return result.rows;
}

async function loadPages(client: CatalogQueryClient, scope: CurrentSourceScope, lock = false): Promise<PageRow[]> {
  const result = await client.query<PageRow>(
    `select id, pdf_page_number as "pageNumber", content_hash as "contentHash", layout -> 'blocks' as blocks
       from public.textbook_pages
      where edition_id = $1 and file_id = $2 and ingestion_run_id = $3
      order by pdf_page_number ${lock ? "for share" : ""}`,
    [scope.editionId, scope.fileId, scope.ingestionRunId],
  );
  return result.rows;
}

async function loadUnits(client: CatalogQueryClient, scope: CurrentSourceScope): Promise<UnitRow[]> {
  const result = await client.query<UnitRow>(
    `select title, page_start as "pageStart", page_end as "pageEnd", review_status as "reviewStatus"
       from public.textbook_units
      where edition_id = $1 and ingestion_run_id = $2 and unit_type = 'lesson'
        and review_status in ('machine', 'reviewed')
      order by review_status desc, page_start, id`,
    [scope.editionId, scope.ingestionRunId],
  );
  return result.rows;
}

function lessonLocators(lessons: CatalogLessonForRangeInference[], pages: PageRow[], units: UnitRow[]): LessonPageLocator[] {
  const headings = pages.flatMap((page) => headingTexts(page.blocks).map((title) => ({ title, page: page.pageNumber })));
  return lessons.flatMap<LessonPageLocator>((lesson) => {
    const reviewed = units.filter((unit) => unit.reviewStatus === "reviewed" && textbookLessonTitlesMatch(unit.title, lesson.title));
    const machine = units.filter((unit) => unit.reviewStatus === "machine" && textbookLessonTitlesMatch(unit.title, lesson.title));
    const selectedUnits = reviewed.length > 0 ? reviewed : machine;
    if (selectedUnits.length > 0) {
      return selectedUnits.map((unit) => ({
        lessonId: lesson.id,
        page: unit.pageStart,
        pageEnd: unit.pageEnd,
        source: unit.reviewStatus === "reviewed" ? "reviewed_unit" as const : "machine_unit" as const,
        normalizedTitle: lesson.title,
      }));
    }
    return headings.filter((heading) => textbookLessonTitlesMatch(heading.title, lesson.title)).map((heading) => ({
      lessonId: lesson.id,
      page: heading.page,
      source: "heading" as const,
      normalizedTitle: lesson.title,
    }));
  });
}

function instructionalPageEnd(units: UnitRow[]): number | null {
  const reviewed = units.filter((unit) => unit.reviewStatus === "reviewed");
  const authoritative = reviewed.length > 0 ? reviewed : units.filter((unit) => unit.reviewStatus === "machine");
  if (authoritative.length === 0 || authoritative.some((unit) => !Number.isSafeInteger(unit.pageEnd) || unit.pageEnd < 1)) return null;
  return Math.max(...authoritative.map((unit) => unit.pageEnd));
}

function infer(scope: CurrentSourceScope, lessons: CatalogLessonForRangeInference[], pages: PageRow[], units: UnitRow[]): LessonRangeInferenceResult {
  const pageIds = new Set(pages.map((page) => page.id));
  const contentHashes = new Set(pages.map((page) => page.contentHash));
  const completeInventory = pages.length === scope.pageCount && pageIds.size === scope.pageCount
    && contentHashes.size === scope.pageCount && pages.every((page, index) => (
    page.pageNumber === index + 1 && isUuid(page.id) && isSha256(page.contentHash)
  ));
  return inferLessonRanges({
    pageCount: scope.pageCount,
    physicalPages: completeInventory ? pages.map((page) => page.pageNumber) : [],
    instructionalPageEnd: instructionalPageEnd(units),
    lessons,
    locators: lessonLocators(lessons, pages, units),
    sourceClassification: scope.classificationSourceFingerprint === null ? undefined : scope.sourceClassification,
  });
}

function toReport(scope: CurrentSourceScope, lessons: CatalogLessonForRangeInference[], result: LessonRangeInferenceResult): CatalogReport {
  return {
    editionId: scope.editionId,
    sourceFingerprint: scope.sourceFingerprint,
    status: result.status,
    ...(result.status === "ambiguous" ? { reasonCode: result.reasonCode } : {}),
    ...(result.status === "accepted" ? {
      provenance: result.provenance,
      classificationReasonCode: result.classificationReasonCode,
    } : {}),
    lessonCount: lessons.length,
    rangeCount: result.status === "accepted" ? result.ranges.length : 0,
  };
}

function assertCurrentClassification(scope: CurrentSourceScope): void {
  if (scope.classificationSourceFingerprint !== null && scope.classificationSourceFingerprint !== scope.sourceFingerprint) {
    throw new Error("catalog_apply_source_classification_stale_or_conflicting");
  }
}

async function assertNoHumanScopeOrPublication(client: CatalogQueryClient, scope: CurrentSourceScope): Promise<void> {
  const result = await client.query<{ blocked: string }>(
    `select (
       (select count(*) from public.textbook_lesson_scope_reviews where edition_id = $1 and ingestion_run_id = $2)
       + (select count(*) from public.textbook_lesson_publications where edition_id = $1 and ingestion_run_id = $2)
     )::text as blocked`,
    [scope.editionId, scope.ingestionRunId],
  );
  if (result.rows[0]?.blocked !== "0") throw new Error("catalog_apply_would_invalidate_human_scope_review_or_publication");
}

async function applyCatalog(client: CatalogQueryClient, args: Required<Pick<CatalogArgs, "editionId" | "expectedSourceFingerprint">>): Promise<CatalogReport> {
  await client.query("begin");
  try {
    const scopes = await loadCurrentScopes(client, args.editionId, true);
    if (scopes.length !== 1) throw new Error("catalog_apply_source_not_current_or_ambiguous");
    const scope = scopes[0]!;
    if (scope.sourceFingerprint !== args.expectedSourceFingerprint) throw new Error("catalog_apply_source_fingerprint_changed");
    assertCurrentClassification(scope);
    const [lessons, pages, units] = await Promise.all([
      loadLessons(client, scope, true),
      loadPages(client, scope, true),
      loadUnits(client, scope),
    ]);
    const result = infer(scope, lessons, pages, units);
    if (result.status !== "accepted") throw new Error(`catalog_apply_inference_${result.status === "ambiguous" ? result.reasonCode : "not_accepted"}`);

    const changedRanges = result.ranges.filter((range) => {
      const current = lessons.find((lesson) => lesson.id === range.lessonId);
      return current?.pageStart !== range.pageStart || current.pageEnd !== range.pageEnd;
    });
    if (changedRanges.length > 0) await assertNoHumanScopeOrPublication(client, scope);

    for (const range of result.ranges) {
      const current = lessons.find((lesson) => lesson.id === range.lessonId);
      if (current?.pageStart === range.pageStart && current.pageEnd === range.pageEnd) continue;
      const updated = await client.query(
        `update public.textbook_lessons
            set page_start = $1, page_end = $2
          where id = $3 and edition_id = $4
            and page_start is not distinct from $5 and page_end is not distinct from $6`,
        [range.pageStart, range.pageEnd, range.lessonId, scope.editionId, current?.pageStart ?? null, current?.pageEnd ?? null],
      );
      if (updated.rowCount !== 1) throw new Error("catalog_apply_lesson_changed");
    }
    const classification = await client.query(
      `insert into public.textbook_system_source_classifications
         (edition_id, file_id, ingestion_run_id, source_fingerprint, source_kind, reason_code,
          classification_version, classification_hash)
       values ($1,$2,$3,$4,'lesson_book',$5,'sgk-system-cert-v1',$6)
       on conflict (file_id, ingestion_run_id, classification_version) do nothing`,
      [scope.editionId, scope.fileId, scope.ingestionRunId, scope.sourceFingerprint,
        result.classificationReasonCode, "0".repeat(64)],
    );
    if (classification.rowCount !== 0 && classification.rowCount !== 1) throw new Error("catalog_apply_classification_write_invalid");
    const currentClassification = await client.query<{ sourceFingerprint: string }>(
      `select source_fingerprint as "sourceFingerprint"
         from public.textbook_system_source_classifications
        where file_id = $1 and ingestion_run_id = $2 and classification_version = 'sgk-system-cert-v1'
        for share`,
      [scope.fileId, scope.ingestionRunId],
    );
    if (currentClassification.rowCount !== 1 || currentClassification.rows[0]?.sourceFingerprint !== scope.sourceFingerprint) {
      throw new Error("catalog_apply_source_classification_stale_or_conflicting");
    }
    await client.query("commit");
    return toReport(scope, lessons, result);
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function dryRun(client: CatalogQueryClient): Promise<CatalogReport[]> {
  const scopes = await loadCurrentScopes(client);
  const reports: CatalogReport[] = [];
  for (const scope of scopes) {
    const [lessons, pages, units] = await Promise.all([loadLessons(client, scope), loadPages(client, scope), loadUnits(client, scope)]);
    reports.push(toReport(scope, lessons, infer(scope, lessons, pages, units)));
  }
  return reports;
}

export async function runCatalogOperator(client: CatalogQueryClient, args: CatalogArgs): Promise<{
  mode: CatalogMode;
  reports: CatalogReport[];
  nextAuditFingerprint?: string;
}> {
  const reports = args.mode === "apply"
    ? [await applyCatalog(client, { editionId: args.editionId!, expectedSourceFingerprint: args.expectedSourceFingerprint! })]
    : await dryRun(client);
  return {
    mode: args.mode,
    reports,
    ...(args.mode === "apply"
      ? { nextAuditFingerprint: await readSystemCertificationCorpusFingerprint(
        // CatalogQueryClient exposes the exact text-query subset used by the
        // canonical digest; pg's overload-heavy query type is wider only at compile time.
        client as unknown as Pick<pg.PoolClient, "query">,
      ) }
      : {}),
  };
}

export async function runCorpusOperator(
  client: pg.Client,
  args: CorpusArgs,
): Promise<Record<string, unknown>> {
  if (args.command === "retry-failed") {
    const result = await retrySystemCertificationFailure(client, {
      failedJobId: args.jobId,
      editionIds: args.editionIds,
      expectedEditionScopeHash: args.expectedEditionScopeHash,
      scope: args.scope,
      expectedAuditFingerprint: args.expectedAuditFingerprint,
      dryRun: args.mode === "dry-run",
    });
    return {
      command: args.command,
      mode: args.mode === "dry-run" ? "dry_run" : "applied",
      eligible: result.eligible,
      created: result.created,
      attemptGeneration: result.attemptGeneration,
      auditFingerprint: result.auditFingerprint,
      ...(result.certificationId ? { certificationId: result.certificationId } : {}),
      ...(result.jobId ? { jobId: result.jobId } : {}),
      ...(result.status ? { status: result.status } : {}),
    };
  }
  if (args.command === "catalog") {
    const result = await runCatalogOperator(client, args);
    return {
      command: args.command,
      mode: result.mode.replace("-", "_"),
      reports: result.reports,
      ...(result.nextAuditFingerprint ? { nextAuditFingerprint: result.nextAuditFingerprint } : {}),
    };
  }
  if (args.command === "audit") {
    const report = await certificationAudit.readSystemCertificationAudit(client);
    return {
      command: args.command,
      certificationVersion: "sgk-system-cert-v1",
      auditFingerprint: await readSystemCertificationCorpusFingerprint(client),
      report,
    };
  }
  if (args.command === "remediate") {
    const candidates = await client.query<{ editionId: string; lessonId: string; reasonCode: string }>(
      `select edition.id as "editionId", lesson.id as "lessonId",
              case
                when preparation.id is null or not coalesce(
                  private.textbook_system_certification_source_is_eligible(
                    edition.id, file.id, ingestion.id, preparation.id, preparation.source_fingerprint
                  ), false
                ) then 'current_source_missing'
                when lesson.page_start is null or lesson.page_end is null then 'lesson_range_missing'
                when not (
                  private.textbook_system_certification_duplicate_alias_is_eligible(
                    edition.id,lesson.id,file.id,ingestion.id,preparation.id,
                    preparation.source_fingerprint,'sgk-system-cert-v1'
                  ) or exists (
                  select 1 from public.textbook_ai_prepared_chunks chunk
                  where chunk.preparation_run_id=preparation.id
                    and chunk.pdf_page_number between lesson.page_start and lesson.page_end
                    and chunk.retrieval_eligible and chunk.duplicate_of_chunk_index is null
                    and not exists (
                      select 1 from unnest(chunk.quality_reasons) reason
                       where reason not in ('formula_source_unreviewed','visual_source_unreviewed',
                         'soft_hyphen_removed','invisible_characters_removed','control_characters_removed')
                    )
                  )
                ) then 'trusted_text_missing'
                else 'certification_pending'
              end as "reasonCode"
         from public.textbook_editions edition
         join public.textbook_lessons lesson on lesson.edition_id=edition.id
         left join public.textbook_ingestion_runs ingestion
           on ingestion.id=edition.active_ingestion_run_id
         left join public.textbook_files file
           on file.id=ingestion.file_id and file.edition_id=edition.id
          and file.current_ingestion_run_id=ingestion.id
         left join public.textbook_ai_preparation_runs preparation
           on preparation.edition_id=edition.id and preparation.file_id=file.id
          and preparation.ingestion_run_id=ingestion.id and preparation.status='completed'
          and preparation.normalization_version='sgk-ai-prep-v1'
          and preparation.source_revision=file.ai_source_revision
        where edition.rights_status='licensed'
          and not exists (
            select 1 from public.textbook_system_lesson_certifications header
             where header.lesson_id=lesson.id and header.status='certified'
               and header.edition_id=edition.id
               and header.file_id=file.id and header.ingestion_run_id=ingestion.id
               and header.preparation_run_id=preparation.id
               and header.source_fingerprint=preparation.source_fingerprint
               and header.lesson_title=lesson.lesson_title
               and header.chapter_title is not distinct from lesson.chapter_title
               and header.lesson_code is not distinct from lesson.lesson_code
               and header.page_start=lesson.page_start and header.page_end=lesson.page_end
          )
        order by edition.id, lesson.sort_order, lesson.id
        limit $1`,
      [args.limit],
    );
    const reasonCounts: Record<string, number> = {};
    for (const candidate of candidates.rows) {
      reasonCounts[candidate.reasonCode] = (reasonCounts[candidate.reasonCode] ?? 0) + 1;
    }
    return {
      command: args.command,
      mode: "dry_run",
      limit: args.limit,
      candidateCount: candidates.rows.length,
      reasonCounts,
      candidates: candidates.rows,
    };
  }
  if (args.command === "enqueue") {
    const strictInput = args.scope === SYSTEM_CERTIFICATION_STRICT_BACKFILL_SCOPE
      ? {
        editionIds: args.editionIds,
        expectedEditionScopeHash: args.expectedEditionScopeHash,
        lessonIds: args.lessonIds,
        expectedLessonScopeHash: args.expectedLessonScopeHash,
        scope: args.scope,
      }
      : {};
    if (args.mode === "dry-run") {
      const preview = await enqueueSystemCertificationJobs(client, {
        ...strictInput,
        limit: args.limit,
        dryRun: true,
      });
      return {
        command: args.command,
        mode: "dry_run",
        previewSemantics: args.scope === SYSTEM_CERTIFICATION_STRICT_BACKFILL_SCOPE
          ? "exact_preexisting_classification_snapshot_without_current_human"
          : "read_only_snapshot_may_change_after_classification",
        limit: args.limit,
        auditFingerprint: preview.auditFingerprint,
        candidateCount: preview.candidateCount,
        candidates: preview.candidates,
        hasMoreCandidates: preview.hasMoreCandidates,
        skipCounts: preview.skipCounts,
        skipped: preview.skipped,
      };
    }
    const result = await enqueueSystemCertificationJobs(client, {
      ...strictInput,
      limit: args.limit,
      expectedAuditFingerprint: args.expectedAuditFingerprint,
    });
    return {
      command: args.command,
      mode: "applied",
      limit: args.limit,
      auditFingerprint: result.auditFingerprint,
      certificationVersion: "sgk-system-cert-v1",
      candidateCount: result.candidateCount,
      created: result.created,
      existing: result.existing,
      hasMoreCandidates: result.hasMoreCandidates,
      skipCounts: result.skipCounts,
      skipped: result.skipped,
      jobs: result.jobs.map((job) => ({
        editionId: job.editionId,
        lessonId: job.lessonId,
        certificationId: job.certificationId,
        jobId: job.jobId,
        status: job.status,
      })),
    };
  }
  const states = await client.query<{ status: string; count: number }>(
    `select status, count(*)::int as count
       from public.textbook_system_certification_jobs
      group by status order by status`,
  );
  return {
    command: args.command,
    certificationVersion: "sgk-system-cert-v1",
    counts: Object.fromEntries(states.rows.map((row) => [row.status, Number(row.count)])),
  };
}

function headingTexts(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((block) => (
    block && typeof block === "object" && typeof (block as { text?: unknown }).text === "string"
      ? [(block as { text: string }).text]
      : []
  ));
}

function isUuid(value: string | undefined): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value);
}

function isSha256(value: string | undefined): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
}

export function resolveLocalPostgresTarget(databaseUrl: string): { host: string; port: number; database: string } {
  const resolved = new URL(databaseUrl);
  return {
    host: resolved.hostname,
    port: resolved.port === "" ? 5432 : Number(resolved.port),
    database: decodeURIComponent(resolved.pathname.slice(1)),
  };
}

async function main(): Promise<void> {
  const split = splitOperatorTargetArgs(process.argv.slice(2));
  const args = parseCorpusArgs(split.remaining);
  authorizeCorpusOperation(split.target, args);
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is required");
  if (split.target.target === "local") localTargetSafety.assertLocalPostgresTarget(databaseUrl);
  const remoteDatabase = split.target.target === "remote"
    ? await resolveAndPinRemotePostgresEndpoint(databaseUrl, split.target)
    : undefined;
  const client = remoteDatabase
    ? await connectVerifiedRemotePostgresClient(remoteDatabase.connectionConfig, split.target as Extract<OperatorTarget, { target: "remote" }>)
    : new pg.Client({ connectionString: databaseUrl });
  if (!remoteDatabase) await client.connect();
  try {
    if (split.target.target === "local") localTargetSafety.assertResolvedLocalPostgresTarget(resolveLocalPostgresTarget(databaseUrl));
    if (args.command !== "audit" && "expectedAuditFingerprint" in args && args.expectedAuditFingerprint) {
      const actual = await readSystemCertificationCorpusFingerprint(client);
      assertExpectedAuditFingerprint(args.expectedAuditFingerprint, actual);
    }
    const result = await runCorpusOperator(client, args);
    console.log(JSON.stringify({ ...result, targetIdentityVerified: true }));
    if (args.command === "audit" && args.requireComplete) {
      const report = (result as { report: { releaseGate: { passed: boolean } } }).report;
      process.exitCode = certificationAudit.systemCertificationAuditExitCode(report, true);
    }
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  void main().catch((error) => {
    console.error(contentFreeOperatorError(error, "certify_sgk_corpus_failed"));
    process.exitCode = 1;
  });
}
