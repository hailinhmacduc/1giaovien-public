import { createHash, randomBytes } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { lstat, mkdir, open, realpath, rename, unlink, type FileHandle } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, parse, resolve } from "node:path";

import type {
  CatalogExistingLocatorEvidence,
  CatalogLocatorKind,
  CatalogOcrMatcherDiagnosticCandidate,
  CatalogOcrMatcherDiagnostics,
} from "./catalog-remediation-parser.js";

const localTargetSafety = await import(new URL("../../../../packages/db/scripts/local-target-safety.mjs", import.meta.url).href) as {
  assertLocalPostgresTarget(value: string, options?: { allowedDatabase?: string }): unknown;
  assertResolvedLocalPostgresTarget(parameters: { host?: unknown; port?: unknown; database?: unknown }): unknown;
  assertLocalSupabaseTarget(value: string): unknown;
};

export const MAX_REMEDIATION_BATCH_SIZE = 100;
export type SystemRemediationOperation = "native-ocr" | "visual-validation" | "catalog-remediate";
export type SystemRemediationMode = "dry-run" | "apply";

type SharedRemediationArgs = {
  mode: SystemRemediationMode;
  editionId: string;
  ingestionRunId: string;
  limit: number;
  expectedSourceFingerprint?: string;
  expectedAuditFingerprint?: string;
  checkpointFile?: string;
};

export type NativeOcrRemediationArgs = SharedRemediationArgs & {
  operation: "native-ocr";
  pageNumbers: number[];
};

export type VisualValidationRemediationArgs = SharedRemediationArgs & {
  operation: "visual-validation";
  fromPage: number;
  toPage: number;
};

export type SystemRemediationArgs = NativeOcrRemediationArgs | VisualValidationRemediationArgs;

export type RemediationCheckpoint = {
  version: 1;
  key: string;
  operation: SystemRemediationOperation;
  editionId: string;
  ingestionRunId: string;
  sourceFingerprint: string;
  completedPageNumbers: number[];
  evidence?: CatalogRemediationCheckpointEvidence;
  catalogScanEvidence?: CatalogRemediationScanEvidence;
};

export type CatalogRemediationScanEvidence = {
  version: 1;
  pages: Array<{
    pageNumber: number;
    pageId: string;
    pageContentHash: string;
    imageSha256: string;
  }>;
  locatorEvidence: CatalogExistingLocatorEvidence;
};

export type CatalogRemediationCheckpointEvidence = {
  sourceFileSha256: string;
  extractorVersionHash: string;
  modelSha256: string;
  rendererVersionHash: string | null;
  matcherVersionHash: string;
  renderedPageEvidenceHash: string;
  resultHash: string;
  reasonCode: string | null;
  acceptedRangeCount: number;
};

export interface RemediationQueryClient {
  query<T = Record<string, unknown>>(
    statement: string,
    values?: readonly unknown[],
  ): Promise<{ rows: T[]; rowCount: number | null }>;
}

export function parseSystemRemediationArgs(argv: string[], operation: "native-ocr"): NativeOcrRemediationArgs;
export function parseSystemRemediationArgs(argv: string[], operation: "visual-validation"): VisualValidationRemediationArgs;
export function parseSystemRemediationArgs(
  argv: string[],
  operation: Exclude<SystemRemediationOperation, "catalog-remediate">,
): SystemRemediationArgs {
  const values = new Map<string, string>();
  for (const flag of argv) {
    const match = /^--([a-z-]+)=(.+)$/u.exec(flag);
    if (!match || values.has(match[1]!)) throw new Error("remediation_arguments_invalid");
    values.set(match[1]!, match[2]!);
  }
  const allowed = operation === "native-ocr"
    ? new Set(["mode", "edition-id", "ingestion-run-id", "pages", "limit", "expected-source-fingerprint", "expected-audit-fingerprint", "checkpoint-file"])
    : new Set(["mode", "edition-id", "ingestion-run-id", "from-page", "to-page", "limit", "expected-source-fingerprint", "expected-audit-fingerprint", "checkpoint-file"]);
  if ([...values.keys()].some((key) => !allowed.has(key))) throw new Error("remediation_arguments_invalid");

  const mode = values.get("mode") ?? "dry-run";
  const editionId = values.get("edition-id");
  const ingestionRunId = values.get("ingestion-run-id");
  const limit = parseInteger(values.get("limit") ?? "25");
  const expectedSourceFingerprint = values.get("expected-source-fingerprint");
  const expectedAuditFingerprint = values.get("expected-audit-fingerprint");
  const checkpointFile = values.get("checkpoint-file");
  if (mode !== "dry-run" && mode !== "apply") throw new Error("remediation_mode_invalid");
  if (!isUuid(editionId) || !isUuid(ingestionRunId)) throw new Error("remediation_scope_invalid");
  if (limit === null || limit < 1 || limit > MAX_REMEDIATION_BATCH_SIZE) throw new Error("remediation_limit_invalid");
  if (expectedSourceFingerprint !== undefined && !isSha256(expectedSourceFingerprint)) {
    throw new Error("remediation_source_fingerprint_invalid");
  }
  if (expectedAuditFingerprint !== undefined && !isSha256(expectedAuditFingerprint)) {
    throw new Error("remediation_audit_fingerprint_invalid");
  }
  if (mode === "apply" && (!expectedSourceFingerprint || !checkpointFile)) {
    throw new Error("remediation_apply_requires_fingerprint_and_checkpoint");
  }
  if (checkpointFile !== undefined && !isSafeAbsoluteCheckpointPath(checkpointFile)) {
    throw new Error("remediation_checkpoint_path_unsafe");
  }

  const shared = {
    mode,
    editionId,
    ingestionRunId,
    limit,
    ...(expectedSourceFingerprint ? { expectedSourceFingerprint } : {}),
    ...(expectedAuditFingerprint ? { expectedAuditFingerprint } : {}),
    ...(checkpointFile ? { checkpointFile } : {}),
  } as const;
  if (operation === "native-ocr") {
    const pageNumbers = parsePageNumbers(values.get("pages"));
    if (pageNumbers.length === 0) throw new Error("remediation_pages_invalid");
    return { ...shared, operation, pageNumbers };
  }
  const fromPage = parseInteger(values.get("from-page") ?? "1");
  const toPage = parseInteger(values.get("to-page") ?? "10000");
  if (fromPage === null || toPage === null || fromPage < 1 || toPage < fromPage || toPage > 10_000) {
    throw new Error("remediation_page_range_invalid");
  }
  return { ...shared, operation, fromPage, toPage };
}

export function buildRemediationCheckpointKey(
  operation: SystemRemediationOperation,
  editionId: string,
  ingestionRunId: string,
  sourceFingerprint: string,
): string {
  if (!isUuid(editionId) || !isUuid(ingestionRunId) || !isSha256(sourceFingerprint)) {
    throw new Error("remediation_checkpoint_scope_invalid");
  }
  return createHash("sha256")
    .update(`sgk-remediation-v1|${operation}|${editionId}|${ingestionRunId}|${sourceFingerprint}`)
    .digest("hex");
}

export async function loadRemediationCheckpoint(
  path: string | undefined,
  scope: Omit<RemediationCheckpoint, "version" | "key" | "completedPageNumbers">,
  options: { requireExisting?: boolean; resumeCatalogScan?: boolean } = {},
): Promise<RemediationCheckpoint> {
  const key = buildRemediationCheckpointKey(scope.operation, scope.editionId, scope.ingestionRunId, scope.sourceFingerprint);
  if (!path) {
    if (options.requireExisting) throw new Error("remediation_checkpoint_required");
    return { version: 1, key, ...scope, completedPageNumbers: [] };
  }
  const raw = await readRemediationCheckpointFile(path);
  if (raw === null) {
    if (options.requireExisting) throw new Error("remediation_checkpoint_required");
    return { version: 1, key, ...scope, completedPageNumbers: [] };
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error("remediation_checkpoint_invalid");
  }
  if (!isRecord(value) || Object.keys(value).some((field) => !new Set([
    "version", "key", "operation", "editionId", "ingestionRunId", "sourceFingerprint",
    "completedPageNumbers", "evidence", "catalogScanEvidence",
  ]).has(field)) || value.version !== 1 || value.key !== key
    || value.operation !== scope.operation || value.editionId !== scope.editionId
    || value.ingestionRunId !== scope.ingestionRunId || value.sourceFingerprint !== scope.sourceFingerprint) {
    throw new Error("remediation_checkpoint_scope_mismatch");
  }
  const storedEvidence = normalizeCatalogCheckpointEvidence(value.evidence, scope.operation);
  const expectedEvidence = normalizeCatalogCheckpointEvidence(scope.evidence, scope.operation, true);
  const evidenceMatches = options.resumeCatalogScan
    ? stableCatalogStaticEvidence(storedEvidence) === stableCatalogStaticEvidence(expectedEvidence)
    : stableCheckpointEvidence(storedEvidence) === stableCheckpointEvidence(expectedEvidence);
  if (!evidenceMatches) {
    throw new Error("remediation_checkpoint_scope_mismatch");
  }
  const completedPageNumbers = normalizeCompletedPages(value.completedPageNumbers);
  const catalogScanEvidence = normalizeCatalogScanEvidence(value.catalogScanEvidence, scope.operation, true);
  if (catalogScanEvidence && stableCheckpointPages(catalogScanEvidence) !== JSON.stringify(completedPageNumbers)) {
    throw new Error("remediation_checkpoint_invalid");
  }
  return { version: 1, key, ...scope, completedPageNumbers,
    ...(storedEvidence ? { evidence: storedEvidence } : {}),
    ...(catalogScanEvidence ? { catalogScanEvidence } : {}) };
}

export async function writeRemediationCheckpoint(
  path: string,
  input: Omit<RemediationCheckpoint, "version">,
): Promise<void> {
  const expectedKey = buildRemediationCheckpointKey(
    input.operation,
    input.editionId,
    input.ingestionRunId,
    input.sourceFingerprint,
  );
  if (input.key !== expectedKey) throw new Error("remediation_checkpoint_scope_mismatch");
  const evidence = normalizeCatalogCheckpointEvidence(input.evidence, input.operation);
  const catalogScanEvidence = normalizeCatalogScanEvidence(input.catalogScanEvidence, input.operation, true);
  const completedPageNumbers = normalizeCompletedPages(input.completedPageNumbers);
  if (catalogScanEvidence && stableCheckpointPages(catalogScanEvidence) !== JSON.stringify(completedPageNumbers)) {
    throw new Error("remediation_checkpoint_invalid");
  }
  const checkpoint: RemediationCheckpoint = {
    version: 1,
    ...input,
    completedPageNumbers,
    ...(evidence ? { evidence } : {}),
    ...(catalogScanEvidence ? { catalogScanEvidence } : {}),
  };
  if (!isSafeAbsoluteCheckpointPath(path)) throw new Error("remediation_checkpoint_path_unsafe");
  const directory = dirname(path);
  const directoryHandle = await openPrivateCheckpointDirectory(directory, true);
  if (!directoryHandle) throw new Error("remediation_checkpoint_directory_unsafe");
  let temporary: string | undefined;
  try {
    const originalTarget = await inspectCheckpointTarget(path);
    const opened = await createRandomCheckpointFile(directory, basename(path));
    temporary = opened.path;
    try {
      await opened.handle.chmod(0o600);
      const fileStat = await opened.handle.stat();
      assertOwnedPrivateFile(fileStat);
      await opened.handle.writeFile(`${JSON.stringify(checkpoint)}\n`, "utf8");
      await opened.handle.sync();
    } finally {
      await opened.handle.close();
    }
    const currentTarget = await inspectCheckpointTarget(path);
    if (!sameTargetIdentity(originalTarget, currentTarget)) throw new Error("remediation_checkpoint_path_unsafe");
    await rename(temporary, path);
    temporary = undefined;
    await syncCheckpointDirectory(directoryHandle);
  } finally {
    if (temporary) await unlink(temporary).catch(() => undefined);
    await directoryHandle.close();
  }
}

export function selectRemediationBatch(
  requestedPageNumbers: number[],
  completedPageNumbers: number[],
  limit: number,
): number[] {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_REMEDIATION_BATCH_SIZE) {
    throw new Error("remediation_limit_invalid");
  }
  const completed = new Set(completedPageNumbers);
  return [...new Set(requestedPageNumbers)]
    .filter((pageNumber) => Number.isSafeInteger(pageNumber) && pageNumber >= 1 && !completed.has(pageNumber))
    .sort((left, right) => left - right)
    .slice(0, limit);
}

export function assertExpectedSourceFingerprint(actual: string, expected?: string): void {
  if (!isSha256(actual) || (expected !== undefined && actual !== expected)) {
    throw new Error("remediation_source_fingerprint_changed");
  }
}

export async function assertNoProtectedSgkPageState(
  client: RemediationQueryClient,
  editionId: string,
  ingestionRunId: string,
  pageIds: string[],
): Promise<void> {
  const result = await client.query<{ blocked: string }>(
    `select (
       (select count(*) from public.textbook_lesson_scope_reviews where edition_id = $1 and ingestion_run_id = $2)
       + (select count(*) from public.textbook_page_asset_reviews where page_id = any($3::uuid[]))
       + (select count(*) from public.textbook_lesson_publications where edition_id = $1 and ingestion_run_id = $2)
       + (select count(*)
            from public.textbook_system_certification_pages mapped
            join public.textbook_system_lesson_certifications certification
              on certification.id = mapped.certification_id and certification.status = 'certified'
           where mapped.page_id = any($3::uuid[]))
     )::text as blocked`,
    [editionId, ingestionRunId, pageIds],
  );
  if (result.rows[0]?.blocked !== "0") throw new Error("remediation_protected_state_exists");
}

export function assertLocalRemediationDatabaseTarget(databaseUrl: string): void {
  localTargetSafety.assertLocalPostgresTarget(databaseUrl);
}

export function assertResolvedLocalRemediationDatabaseTarget(input: {
  host?: unknown;
  port?: unknown;
  database?: unknown;
}): void {
  localTargetSafety.assertResolvedLocalPostgresTarget(input);
}

export function assertLocalRemediationSupabaseTarget(supabaseUrl: string): void {
  localTargetSafety.assertLocalSupabaseTarget(supabaseUrl);
}

function normalizeCompletedPages(value: unknown): number[] {
  if (!Array.isArray(value) || value.some((item) => !Number.isSafeInteger(item) || Number(item) < 1 || Number(item) > 10_000)) {
    throw new Error("remediation_checkpoint_invalid");
  }
  return [...new Set(value as number[])].sort((left, right) => left - right);
}

function normalizeCatalogCheckpointEvidence(
  value: unknown,
  operation: SystemRemediationOperation,
  allowMissing = false,
): CatalogRemediationCheckpointEvidence | undefined {
  if (operation !== "catalog-remediate") {
    if (value !== undefined) throw new Error("remediation_checkpoint_invalid");
    return undefined;
  }
  if (value === undefined && allowMissing) return undefined;
  if (!isRecord(value)
    || Object.keys(value).some((key) => !new Set([
      "sourceFileSha256", "extractorVersionHash", "modelSha256", "rendererVersionHash",
      "matcherVersionHash", "renderedPageEvidenceHash", "resultHash", "reasonCode", "acceptedRangeCount",
    ]).has(key))
    || !isSha256Value(value.sourceFileSha256) || !isSha256Value(value.extractorVersionHash)
    || !isSha256Value(value.modelSha256)
    || (value.rendererVersionHash !== null && !isSha256Value(value.rendererVersionHash))
    || !isSha256Value(value.matcherVersionHash)
    || !isSha256Value(value.renderedPageEvidenceHash) || !isSha256Value(value.resultHash)
    || (value.reasonCode !== null && !isCatalogReasonCode(value.reasonCode))
    || !Number.isSafeInteger(value.acceptedRangeCount) || Number(value.acceptedRangeCount) < 0
    || Number(value.acceptedRangeCount) > 10_000) {
    throw new Error("remediation_checkpoint_invalid");
  }
  return {
    sourceFileSha256: value.sourceFileSha256,
    extractorVersionHash: value.extractorVersionHash,
    modelSha256: value.modelSha256,
    rendererVersionHash: value.rendererVersionHash,
    matcherVersionHash: value.matcherVersionHash,
    renderedPageEvidenceHash: value.renderedPageEvidenceHash,
    resultHash: value.resultHash,
    reasonCode: value.reasonCode,
    acceptedRangeCount: Number(value.acceptedRangeCount),
  };
}

function stableCheckpointEvidence(value: CatalogRemediationCheckpointEvidence | undefined): string {
  return value === undefined ? "" : JSON.stringify(value);
}

function stableCatalogStaticEvidence(value: CatalogRemediationCheckpointEvidence | undefined): string {
  return value === undefined ? "" : JSON.stringify({
    sourceFileSha256: value.sourceFileSha256,
    extractorVersionHash: value.extractorVersionHash,
    modelSha256: value.modelSha256,
    rendererVersionHash: value.rendererVersionHash,
    matcherVersionHash: value.matcherVersionHash,
  });
}

export function normalizeCatalogScanEvidence(
  value: unknown,
  operation: SystemRemediationOperation,
  allowMissing = false,
): CatalogRemediationScanEvidence | undefined {
  if (value === undefined && allowMissing) return undefined;
  if (operation !== "catalog-remediate" || !isRecord(value)
    || Object.keys(value).some((key) => !new Set(["version", "pages", "locatorEvidence"]).has(key))
    || value.version !== 1 || !Array.isArray(value.pages) || !isRecord(value.locatorEvidence)) {
    throw new Error("remediation_checkpoint_invalid");
  }
  const pages = value.pages.map((page) => {
    if (!isRecord(page) || Object.keys(page).some((key) => !new Set([
      "pageNumber", "pageId", "pageContentHash", "imageSha256",
    ]).has(key)) || !validCheckpointPage(page.pageNumber) || !isUuidValue(page.pageId)
      || !isSha256Value(page.pageContentHash) || !isSha256Value(page.imageSha256)) {
      throw new Error("remediation_checkpoint_invalid");
    }
    return { pageNumber: Number(page.pageNumber), pageId: page.pageId,
      pageContentHash: page.pageContentHash, imageSha256: page.imageSha256 };
  }).sort((left, right) => left.pageNumber - right.pageNumber);
  if (new Set(pages.map((page) => page.pageNumber)).size !== pages.length) {
    throw new Error("remediation_checkpoint_invalid");
  }
  const locator = value.locatorEvidence;
  if (Object.keys(locator).some((key) => !new Set([
    "version", "lessons", "terminalMarkers", "tocCandidates", "printedPageAnchors",
    "printedPageAnchorDiagnostics", "paddlePrintedPageLineAnchors", "matcherDiagnostics",
  ]).has(key))
    || locator.version !== 1 || !Array.isArray(locator.lessons) || !Array.isArray(locator.terminalMarkers)) {
    throw new Error("remediation_checkpoint_invalid");
  }
  const lessons = locator.lessons.map((lesson) => {
    if (!isRecord(lesson) || Object.keys(lesson).some((key) => !new Set([
      "lessonId", "titleHash", "matches",
    ]).has(key)) || !isUuidValue(lesson.lessonId) || !isSha256Value(lesson.titleHash)
      || !Array.isArray(lesson.matches)) throw new Error("remediation_checkpoint_invalid");
    const matches = lesson.matches.map((match) => {
      if (!isRecord(match) || Object.keys(match).some((key) => !new Set(["page", "kind", "scoreBucket"]).has(key))
        || !validCheckpointPage(match.page) || !isCatalogLocatorKind(match.kind)
        || !isCatalogLocatorScoreBucket(match.scoreBucket)) {
        throw new Error("remediation_checkpoint_invalid");
      }
      return { page: Number(match.page), kind: match.kind, scoreBucket: match.scoreBucket };
    }).sort((left, right) => left.page - right.page || left.kind.localeCompare(right.kind));
    if (new Set(matches.map((match) => `${match.page}|${match.kind}|${match.scoreBucket}`)).size !== matches.length) {
      throw new Error("remediation_checkpoint_invalid");
    }
    return { lessonId: lesson.lessonId, titleHash: lesson.titleHash, matches };
  });
  if (new Set(lessons.map((lesson) => lesson.lessonId)).size !== lessons.length) {
    throw new Error("remediation_checkpoint_invalid");
  }
  const terminalMarkers = locator.terminalMarkers.map((marker) => {
    if (!isRecord(marker) || Object.keys(marker).some((key) => !new Set([
      "page", "markerHash", "source",
    ]).has(key)) || !validCheckpointPage(marker.page) || !isSha256Value(marker.markerHash)
      || (marker.source !== "pdf_text" && marker.source !== "native_ocr")) {
      throw new Error("remediation_checkpoint_invalid");
    }
    return { page: Number(marker.page), markerHash: marker.markerHash,
      source: marker.source as "pdf_text" | "native_ocr" };
  }).sort((left, right) => left.page - right.page || left.markerHash.localeCompare(right.markerHash)
    || left.source.localeCompare(right.source));
  const completedPages = new Set(pages.map((page) => page.pageNumber));
  const tocCandidates = normalizeTocCandidates(locator.tocCandidates, lessons, completedPages);
  const printedPageAnchors = normalizePrintedPageAnchors(locator.printedPageAnchors, pages);
  const printedPageAnchorDiagnostics = normalizePrintedPageDiagnostics(
    locator.printedPageAnchorDiagnostics, pages, printedPageAnchors,
  );
  const paddlePrintedPageLineAnchors = normalizePaddlePrintedPageLineAnchors(
    locator.paddlePrintedPageLineAnchors, pages,
  );
  const matcherDiagnostics = normalizeMatcherDiagnostics(
    locator.matcherDiagnostics,
    lessons,
    completedPages,
  );
  return { version: 1, pages, locatorEvidence: { version: 1, lessons, terminalMarkers,
    ...(tocCandidates.length > 0 ? { tocCandidates } : {}),
    ...(printedPageAnchors.length > 0 ? { printedPageAnchors } : {}),
    ...(printedPageAnchorDiagnostics.length > 0 ? { printedPageAnchorDiagnostics } : {}),
    ...(paddlePrintedPageLineAnchors.length > 0 ? { paddlePrintedPageLineAnchors } : {}),
    ...(matcherDiagnostics ? { matcherDiagnostics } : {}) } };
}

function normalizePaddlePrintedPageLineAnchors(
  value: unknown,
  pages: CatalogRemediationScanEvidence["pages"],
): NonNullable<CatalogExistingLocatorEvidence["paddlePrintedPageLineAnchors"]> {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error("remediation_checkpoint_invalid");
  const currentPages = new Map(pages.map((page) => [page.pageNumber, page]));
  const anchors = value.map((anchor) => {
    if (!isRecord(anchor) || Object.keys(anchor).some((key) => !new Set([
      "physicalPageNumber", "pageId", "pageContentHash", "renderImageSha256", "printedPage",
      "confidenceBucket", "lineBand", "lineEvidenceHash", "lineAnchorVersionHash", "ocrModelManifestHash",
    ]).has(key)) || !validCheckpointPage(anchor.physicalPageNumber)
      || !Number.isSafeInteger(anchor.printedPage) || Number(anchor.printedPage) < 1 || Number(anchor.printedPage) > 600
      || !isUuidValue(anchor.pageId) || !isSha256Value(anchor.pageContentHash)
      || !isSha256Value(anchor.renderImageSha256) || !isSha256Value(anchor.lineEvidenceHash)
      || !isSha256Value(anchor.lineAnchorVersionHash) || !isSha256Value(anchor.ocrModelManifestHash)
      || !new Set(["accepted", "high"]).has(String(anchor.confidenceBucket))
      || !new Set(["top", "bottom"]).has(String(anchor.lineBand))) {
      throw new Error("remediation_checkpoint_invalid");
    }
    const page = currentPages.get(Number(anchor.physicalPageNumber));
    if (!page || page.pageId !== anchor.pageId || page.pageContentHash !== anchor.pageContentHash
      || page.imageSha256 !== anchor.renderImageSha256) throw new Error("remediation_checkpoint_invalid");
    return { physicalPageNumber: Number(anchor.physicalPageNumber), pageId: anchor.pageId,
      pageContentHash: anchor.pageContentHash, renderImageSha256: anchor.renderImageSha256,
      printedPage: Number(anchor.printedPage), confidenceBucket: anchor.confidenceBucket as "accepted" | "high",
      lineBand: anchor.lineBand as "top" | "bottom", lineEvidenceHash: anchor.lineEvidenceHash,
      lineAnchorVersionHash: anchor.lineAnchorVersionHash, ocrModelManifestHash: anchor.ocrModelManifestHash };
  }).sort((left, right) => left.physicalPageNumber - right.physicalPageNumber
    || left.printedPage - right.printedPage || left.lineEvidenceHash.localeCompare(right.lineEvidenceHash));
  // Each physical page yields at most one line anchor (a repeat is a genuine integrity fault),
  // and the whole batch must share one tool identity. A printed page or line-evidence hash shared
  // by two *different* physical pages is an ambiguity, not a checkpoint fault: keep both anchors and
  // let the printed-page resolvers exclude that printed page fail-closed (see catalog-remediation-parser).
  if (new Set(anchors.map((anchor) => anchor.physicalPageNumber)).size !== anchors.length
    || new Set(anchors.map((anchor) => anchor.lineAnchorVersionHash)).size > 1
    || new Set(anchors.map((anchor) => anchor.ocrModelManifestHash)).size > 1) {
    throw new Error("remediation_checkpoint_invalid");
  }
  return anchors;
}

function normalizePrintedPageDiagnostics(
  value: unknown,
  pages: CatalogRemediationScanEvidence["pages"],
  anchors: NonNullable<CatalogExistingLocatorEvidence["printedPageAnchors"]>,
): NonNullable<CatalogExistingLocatorEvidence["printedPageAnchorDiagnostics"]> {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error("remediation_checkpoint_invalid");
  const currentPages = new Map(pages.map((page) => [page.pageNumber, page]));
  const anchorByPage = new Map(anchors.map((anchor) => [anchor.physicalPageNumber, anchor]));
  const diagnostics = value.map((diagnostic) => {
    if (!isRecord(diagnostic) || Object.keys(diagnostic).some((key) => !new Set([
      "physicalPageNumber", "pageId", "pageContentHash", "renderImageSha256", "candidates",
      "rejectReasonCounts", "acceptedAnchor",
    ]).has(key)) || !validCheckpointPage(diagnostic.physicalPageNumber)
      || !isUuidValue(diagnostic.pageId) || !isSha256Value(diagnostic.pageContentHash)
      || !isSha256Value(diagnostic.renderImageSha256) || !Array.isArray(diagnostic.candidates)
      || diagnostic.candidates.length > 60 || !isRecord(diagnostic.rejectReasonCounts)) {
      throw new Error("remediation_checkpoint_invalid");
    }
    const page = currentPages.get(Number(diagnostic.physicalPageNumber));
    if (!page || page.pageId !== diagnostic.pageId || page.pageContentHash !== diagnostic.pageContentHash
      || page.imageSha256 !== diagnostic.renderImageSha256) throw new Error("remediation_checkpoint_invalid");
    const candidates = diagnostic.candidates.map((candidate) => {
      if (!isRecord(candidate) || Object.keys(candidate).some((key) => !new Set([
        "printedPage", "confidenceBucket", "band", "cropSha256", "profileHash",
      ]).has(key)) || !Number.isSafeInteger(candidate.printedPage)
        || Number(candidate.printedPage) < 1 || Number(candidate.printedPage) > 600
        || !new Set(["low", "accepted", "very_high"]).has(String(candidate.confidenceBucket))
        || !new Set(["header", "header_left", "header_right", "footer_left", "footer_right"])
          .has(String(candidate.band)) || !isSha256Value(candidate.cropSha256)
        || !isSha256Value(candidate.profileHash)) throw new Error("remediation_checkpoint_invalid");
      return { printedPage: Number(candidate.printedPage),
        confidenceBucket: candidate.confidenceBucket as "low" | "accepted" | "very_high",
        band: candidate.band as "header" | "header_left" | "header_right" | "footer_left" | "footer_right",
        cropSha256: candidate.cropSha256, profileHash: candidate.profileHash };
    }).sort((left, right) => left.printedPage - right.printedPage || left.profileHash.localeCompare(right.profileHash));
    if (new Set(candidates.map((candidate) => candidate.profileHash)).size !== candidates.length) {
      throw new Error("remediation_checkpoint_invalid");
    }
    const reasonKeys = ["no_token", "low_conf", "ambiguous", "out_of_range", "profile_conflict"] as const;
    const rawReasonCounts = diagnostic.rejectReasonCounts as Record<string, unknown>;
    if (Object.keys(rawReasonCounts).length !== reasonKeys.length
      || Object.keys(rawReasonCounts).some((key) => !reasonKeys.includes(key as typeof reasonKeys[number]))) {
      throw new Error("remediation_checkpoint_invalid");
    }
    const rejectReasonCounts = Object.fromEntries(reasonKeys.map((key) => {
      const count = rawReasonCounts[key];
      if (!Number.isSafeInteger(count) || Number(count) < 0 || Number(count) > 60) {
        throw new Error("remediation_checkpoint_invalid");
      }
      return [key, Number(count)];
    })) as Record<typeof reasonKeys[number], number>;
    const acceptedAnchor = anchorByPage.get(Number(diagnostic.physicalPageNumber)) ?? null;
    if ((diagnostic.acceptedAnchor === null) !== (acceptedAnchor === null)
      || (acceptedAnchor !== null && JSON.stringify(diagnostic.acceptedAnchor) !== JSON.stringify(acceptedAnchor))) {
      throw new Error("remediation_checkpoint_invalid");
    }
    return { physicalPageNumber: Number(diagnostic.physicalPageNumber), pageId: diagnostic.pageId,
      pageContentHash: diagnostic.pageContentHash, renderImageSha256: diagnostic.renderImageSha256,
      candidates, rejectReasonCounts, acceptedAnchor };
  }).sort((left, right) => left.physicalPageNumber - right.physicalPageNumber);
  if (new Set(diagnostics.map((diagnostic) => diagnostic.physicalPageNumber)).size !== diagnostics.length) {
    throw new Error("remediation_checkpoint_invalid");
  }
  return diagnostics;
}

function normalizeTocCandidates(
  value: unknown,
  lessons: CatalogExistingLocatorEvidence["lessons"],
  completedPages: Set<number>,
): NonNullable<CatalogExistingLocatorEvidence["tocCandidates"]> {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error("remediation_checkpoint_invalid");
  const lessonIds = new Set(lessons.map((lesson) => lesson.lessonId));
  const candidates = value.map((candidate) => {
    if (!isRecord(candidate) || Object.keys(candidate).some((key) => !new Set([
      "lessonId", "tocPage", "printedPage", "kind", "scoreBucket", "rowHash",
    ]).has(key)) || !lessonIds.has(String(candidate.lessonId)) || !validCheckpointPage(candidate.tocPage)
      || !completedPages.has(Number(candidate.tocPage)) || !Number.isSafeInteger(candidate.printedPage)
      || Number(candidate.printedPage) < 1 || Number(candidate.printedPage) > 600
      || !isCatalogLocatorKind(candidate.kind) || !String(candidate.kind).endsWith("_toc")
      || !isCatalogLocatorScoreBucket(candidate.scoreBucket) || !isSha256Value(candidate.rowHash)) {
      throw new Error("remediation_checkpoint_invalid");
    }
    const expectedRowHash = createHash("sha256").update(
      `${candidate.lessonId}|${candidate.tocPage}|${candidate.printedPage}|${candidate.kind}|${candidate.scoreBucket}`,
    ).digest("hex");
    if (candidate.rowHash !== expectedRowHash) throw new Error("remediation_checkpoint_invalid");
    return { lessonId: String(candidate.lessonId), tocPage: Number(candidate.tocPage),
      printedPage: Number(candidate.printedPage), kind: candidate.kind as NonNullable<CatalogExistingLocatorEvidence["tocCandidates"]>[number]["kind"],
      scoreBucket: candidate.scoreBucket, rowHash: candidate.rowHash };
  }).sort((left, right) => left.lessonId.localeCompare(right.lessonId) || left.tocPage - right.tocPage
    || left.printedPage - right.printedPage || left.kind.localeCompare(right.kind));
  if (new Set(candidates.map((candidate) => `${candidate.lessonId}|${candidate.tocPage}|${candidate.printedPage}|${candidate.kind}|${candidate.scoreBucket}`)).size
    !== candidates.length) throw new Error("remediation_checkpoint_invalid");
  return candidates;
}

function normalizePrintedPageAnchors(
  value: unknown,
  pages: CatalogRemediationScanEvidence["pages"],
): NonNullable<CatalogExistingLocatorEvidence["printedPageAnchors"]> {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error("remediation_checkpoint_invalid");
  const currentPages = new Map(pages.map((page) => [page.pageNumber, page]));
  return value.map((anchor) => {
    if (!isRecord(anchor) || Object.keys(anchor).some((key) => !new Set([
      "physicalPageNumber", "pageId", "pageContentHash", "renderImageSha256", "printedPage",
      "confidenceBucket", "cropBand", "cropSha256", "cropperVersionHash", "ocrModelSha256",
    ]).has(key)) || !validCheckpointPage(anchor.physicalPageNumber)
      || !Number.isSafeInteger(anchor.printedPage) || Number(anchor.printedPage) < 1 || Number(anchor.printedPage) > 600
      || !isUuidValue(anchor.pageId) || !isSha256Value(anchor.pageContentHash)
      || !isSha256Value(anchor.renderImageSha256) || !isSha256Value(anchor.cropSha256)
      || !isSha256Value(anchor.cropperVersionHash) || !isSha256Value(anchor.ocrModelSha256)
      || !new Set(["accepted", "high"]).has(String(anchor.confidenceBucket))
      || !new Set(["header", "header_left", "header_right", "footer_left", "footer_right"])
        .has(String(anchor.cropBand))) {
      throw new Error("remediation_checkpoint_invalid");
    }
    const page = currentPages.get(Number(anchor.physicalPageNumber));
    if (!page || page.pageId !== anchor.pageId || page.pageContentHash !== anchor.pageContentHash
      || page.imageSha256 !== anchor.renderImageSha256) throw new Error("remediation_checkpoint_invalid");
    return {
      physicalPageNumber: Number(anchor.physicalPageNumber), pageId: anchor.pageId,
      pageContentHash: anchor.pageContentHash, renderImageSha256: anchor.renderImageSha256,
      printedPage: Number(anchor.printedPage), confidenceBucket: anchor.confidenceBucket as "accepted" | "high",
      cropBand: anchor.cropBand as "header" | "header_left" | "header_right" | "footer_left" | "footer_right",
      cropSha256: anchor.cropSha256,
      cropperVersionHash: anchor.cropperVersionHash, ocrModelSha256: anchor.ocrModelSha256,
    };
  }).sort((left, right) => left.physicalPageNumber - right.physicalPageNumber || left.printedPage - right.printedPage);
}

function normalizeMatcherDiagnostics(
  value: unknown,
  lessons: CatalogExistingLocatorEvidence["lessons"],
  completedPages: Set<number>,
): CatalogOcrMatcherDiagnostics | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value) || Object.keys(value).some((key) => !new Set(["version", "lessons"]).has(key))
    || value.version !== 1 || !Array.isArray(value.lessons) || value.lessons.length !== lessons.length) {
    throw new Error("remediation_checkpoint_invalid");
  }
  const diagnostics = value.lessons.map((lesson, index) => {
    if (!isRecord(lesson) || Object.keys(lesson).some((key) => !new Set([
      "lessonId", "titleHash", "bestCandidate",
    ]).has(key)) || lesson.lessonId !== lessons[index]!.lessonId || lesson.titleHash !== lessons[index]!.titleHash) {
      throw new Error("remediation_checkpoint_invalid");
    }
    return { lessonId: lesson.lessonId, titleHash: lesson.titleHash,
      bestCandidate: normalizeMatcherDiagnosticCandidate(lesson.bestCandidate, completedPages) };
  });
  return { version: 1, lessons: diagnostics };
}

function normalizeMatcherDiagnosticCandidate(
  value: unknown,
  completedPages: Set<number>,
): CatalogOcrMatcherDiagnosticCandidate | null {
  if (value === null) return null;
  const keys = [
    "page", "reasonCode", "editCountBucket", "editRatioBucket", "tokenCoverageBucket",
    "numericTokenMatch", "yBucket", "confidenceBucket", "lineHeightBucket", "lineCount",
    "structuralPrefixKind",
  ];
  if (!isRecord(value) || Object.keys(value).some((key) => !keys.includes(key))
    || Object.keys(value).length !== keys.length || !validCheckpointPage(value.page)
    || !completedPages.has(Number(value.page))
    || !new Set(["within_current_threshold", "window_exceeds_matcher_limit", "deterministic_prefix_variant",
      "toc_or_multi_title_page", "arbitrary_extra_tokens", "numeric_token_mismatch",
      "token_coverage_insufficient", "edit_threshold_exceeded", "outside_top_region",
      "confidence_below_threshold"]).has(String(value.reasonCode))
    || !new Set(["0", "1", "2", "3_plus"]).has(String(value.editCountBucket))
    || !new Set(["0", "le_0_08", "le_0_15", "gt_0_15"]).has(String(value.editRatioBucket))
    || !new Set(["complete", "high", "medium", "low"]).has(String(value.tokenCoverageBucket))
    || typeof value.numericTokenMatch !== "boolean"
    || !new Set(["top", "middle", "lower"]).has(String(value.yBucket))
    || !new Set(["high", "accepted", "low", "very_low"]).has(String(value.confidenceBucket))
    || !new Set(["small", "typical", "elevated", "prominent"]).has(String(value.lineHeightBucket))
    || !Number.isSafeInteger(value.lineCount) || Number(value.lineCount) < 1 || Number(value.lineCount) > 4
    || !new Set(["none", "bai_number", "bai", "chu_de_number", "lesson_code"])
      .has(String(value.structuralPrefixKind))) {
    throw new Error("remediation_checkpoint_invalid");
  }
  return {
    page: Number(value.page),
    reasonCode: value.reasonCode as CatalogOcrMatcherDiagnosticCandidate["reasonCode"],
    editCountBucket: value.editCountBucket as CatalogOcrMatcherDiagnosticCandidate["editCountBucket"],
    editRatioBucket: value.editRatioBucket as CatalogOcrMatcherDiagnosticCandidate["editRatioBucket"],
    tokenCoverageBucket: value.tokenCoverageBucket as CatalogOcrMatcherDiagnosticCandidate["tokenCoverageBucket"],
    numericTokenMatch: value.numericTokenMatch,
    yBucket: value.yBucket as CatalogOcrMatcherDiagnosticCandidate["yBucket"],
    confidenceBucket: value.confidenceBucket as CatalogOcrMatcherDiagnosticCandidate["confidenceBucket"],
    lineHeightBucket: value.lineHeightBucket as CatalogOcrMatcherDiagnosticCandidate["lineHeightBucket"],
    lineCount: Number(value.lineCount) as CatalogOcrMatcherDiagnosticCandidate["lineCount"],
    structuralPrefixKind: value.structuralPrefixKind as CatalogOcrMatcherDiagnosticCandidate["structuralPrefixKind"],
  };
}

function stableCheckpointPages(value: CatalogRemediationScanEvidence): string {
  return JSON.stringify(value.pages.map((page) => page.pageNumber));
}

function validCheckpointPage(value: unknown): boolean {
  return Number.isSafeInteger(value) && Number(value) >= 1 && Number(value) <= 10_000;
}

function isUuidValue(value: unknown): value is string {
  return typeof value === "string" && isUuid(value);
}

function isCatalogLocatorKind(value: unknown): value is CatalogLocatorKind {
  return typeof value === "string" && new Set([
    "pdf_text_heading", "pdf_text_accentless_heading", "native_ocr_heading",
    "native_ocr_accentless_heading", "pdf_text_toc", "pdf_text_accentless_toc",
    "native_ocr_toc", "native_ocr_accentless_toc",
  ]).has(value);
}

function isCatalogLocatorScoreBucket(value: unknown): value is "exact" | "minor_ocr_noise" {
  return value === "exact" || value === "minor_ocr_noise";
}

function isCatalogReasonCode(value: unknown): value is string {
  return typeof value === "string" && new Set([
    "physical_page_identity_invalid", "lesson_sort_order_duplicate", "lesson_locator_missing",
    "lesson_locator_duplicate", "lesson_locator_non_monotonic", "instructional_end_missing",
    "toc_entries_missing", "toc_entries_ambiguous", "toc_terminal_boundary_missing",
    "toc_trusted_text_missing",
  ]).has(value);
}

function isSha256Value(value: unknown): value is string {
  return typeof value === "string" && isSha256(value);
}

function parsePageNumbers(value: string | undefined): number[] {
  if (!value) return [];
  const parsed = value.split(",").map((item) => parseInteger(item));
  if (parsed.some((item) => item === null || item < 1 || item > 10_000)) return [];
  return [...new Set(parsed as number[])].sort((left, right) => left - right);
}

function parseInteger(value: string): number | null {
  if (!/^[0-9]+$/u.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function isUuid(value: string | undefined): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value);
}

function isSha256(value: string): boolean {
  return /^[a-f0-9]{64}$/u.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isMissingFile(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

type CheckpointTargetIdentity = { dev: number | bigint; ino: number | bigint } | null;

function isSafeAbsoluteCheckpointPath(path: string): boolean {
  return path.length > 1 && isAbsolute(path) && resolve(path) === path && basename(path) !== "." && basename(path) !== "..";
}

async function readRemediationCheckpointFile(path: string): Promise<string | null> {
  if (!isSafeAbsoluteCheckpointPath(path)) throw new Error("remediation_checkpoint_path_unsafe");
  const directoryHandle = await openPrivateCheckpointDirectory(dirname(path), false);
  if (!directoryHandle) return null;
  try {
    const identity = await inspectCheckpointTarget(path);
    if (identity === null) return null;
    const handle = await open(path, fsConstants.O_RDONLY | noFollowFlag());
    try {
      const fileStat = await handle.stat();
      assertOwnedPrivateFile(fileStat);
      if (fileStat.dev !== identity.dev || fileStat.ino !== identity.ino) {
        throw new Error("remediation_checkpoint_path_unsafe");
      }
      return await handle.readFile("utf8");
    } finally {
      await handle.close();
    }
  } finally {
    await directoryHandle.close();
  }
}

async function openPrivateCheckpointDirectory(path: string, create: boolean): Promise<FileHandle | null> {
  await assertNoCheckpointSymlinkComponents(path);
  let created = false;
  if (create) {
    created = (await mkdir(path, { recursive: true, mode: 0o700 })) !== undefined;
  }
  let canonical: string;
  try {
    canonical = await realpath(path);
  } catch (error) {
    if (!create && isMissingFile(error)) return null;
    throw new Error("remediation_checkpoint_directory_unsafe", { cause: error });
  }
  if (canonical !== path) throw new Error("remediation_checkpoint_path_unsafe");
  let handle: FileHandle;
  try {
    handle = await open(path, fsConstants.O_RDONLY | directoryFlag() | noFollowFlag());
  } catch (error) {
    throw new Error("remediation_checkpoint_directory_unsafe", { cause: error });
  }
  try {
    if (created) await handle.chmod(0o700);
    const directoryStat = await handle.stat();
    if (!directoryStat.isDirectory() || !isOwnedByProcess(directoryStat.uid)
      || (directoryStat.mode & 0o777) !== 0o700) {
      throw new Error("remediation_checkpoint_directory_unsafe");
    }
    return handle;
  } catch (error) {
    await handle.close();
    throw error;
  }
}

async function assertNoCheckpointSymlinkComponents(path: string): Promise<void> {
  const absolute = resolve(path);
  const root = parse(absolute).root;
  const components = absolute.slice(root.length).split(/[\\/]+/u).filter(Boolean);
  let current = root;
  let missing = false;
  for (const component of components) {
    current = join(current, component);
    if (missing) continue;
    try {
      const value = await lstat(current);
      if (value.isSymbolicLink() || !value.isDirectory()) throw new Error("remediation_checkpoint_path_unsafe");
    } catch (error) {
      if (isMissingFile(error)) {
        missing = true;
        continue;
      }
      throw error;
    }
  }
}

async function inspectCheckpointTarget(path: string): Promise<CheckpointTargetIdentity> {
  try {
    const value = await lstat(path);
    if (value.isSymbolicLink() || !value.isFile()) throw new Error("remediation_checkpoint_path_unsafe");
    assertOwnedPrivateFile(value);
    return { dev: value.dev, ino: value.ino };
  } catch (error) {
    if (isMissingFile(error)) return null;
    throw error;
  }
}

async function createRandomCheckpointFile(
  directory: string,
  checkpointName: string,
): Promise<{ handle: FileHandle; path: string }> {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const path = join(directory, `.${checkpointName}.${randomBytes(16).toString("hex")}.tmp`);
    try {
      const handle = await open(
        path,
        fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | noFollowFlag(),
        0o600,
      );
      return { handle, path };
    } catch (error) {
      if (typeof error === "object" && error !== null && "code" in error && error.code === "EEXIST") continue;
      throw error;
    }
  }
  throw new Error("remediation_checkpoint_temp_unavailable");
}

function assertOwnedPrivateFile(value: { isFile(): boolean; mode: number; uid: number }): void {
  if (!value.isFile() || !isOwnedByProcess(value.uid) || (value.mode & 0o777) !== 0o600) {
    throw new Error("remediation_checkpoint_path_unsafe");
  }
}

function isOwnedByProcess(uid: number): boolean {
  return typeof process.getuid !== "function" || process.getuid() === uid;
}

function sameTargetIdentity(left: CheckpointTargetIdentity, right: CheckpointTargetIdentity): boolean {
  return left === null ? right === null : right !== null && left.dev === right.dev && left.ino === right.ino;
}

async function syncCheckpointDirectory(handle: FileHandle): Promise<void> {
  try {
    await handle.sync();
  } catch (error) {
    if (!isUnsupportedDirectorySync(error)) throw error;
  }
}

function isUnsupportedDirectorySync(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error
    && new Set(["EBADF", "EINVAL", "ENOTSUP", "EISDIR"]).has(String(error.code));
}

function noFollowFlag(): number {
  return typeof fsConstants.O_NOFOLLOW === "number" ? fsConstants.O_NOFOLLOW : 0;
}

function directoryFlag(): number {
  return typeof fsConstants.O_DIRECTORY === "number" ? fsConstants.O_DIRECTORY : 0;
}
