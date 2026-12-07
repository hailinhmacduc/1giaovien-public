import { createHash, randomBytes } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { lstat, mkdir, open, realpath, rename, unlink, type FileHandle } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, parse, resolve } from "node:path";

import {
  mergeExistingCatalogLocatorEvidence,
  type CatalogExistingLocatorEvidence,
} from "./catalog-remediation-parser.js";
import type { CatalogRemediationScope } from "./catalog-remediation-operator.js";
import type { PaddleDiagnosticResult } from "./paddle-layout-ocr-adapter.js";
import { normalizeCatalogScanEvidence } from "./system-remediation.js";

const SHA256 = /^[a-f0-9]{64}$/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const MAX_BATCH_SIZE = 25;
const MAX_CHECKPOINT_BYTES = 64 * 1024 * 1024;
const MAX_PAGE_ATTEMPTS = 2;
const activeCheckpointLocks = new Set<string>();
export const PADDLE_FULL_INVENTORY_LOGIC_VERSION = "paddle-full-inventory-checkpoint-v6-image-fallback-filter";
const PADDLE_FAILURE_CODES = new Set([
  "paddle_inference_failed", "paddle_render_identity_changed", "paddle_runner_arguments_invalid",
  "paddle_runner_diagnostic_shape_invalid", "paddle_runner_image_invalid", "paddle_runner_input_invalid",
  "paddle_runner_batch_identity_invalid", "paddle_runner_batch_input_invalid",
  "paddle_runner_batch_manifest_invalid", "paddle_runner_batch_result_invalid",
  "paddle_runner_diagnostic_required", "paddle_runner_diagnostic_unexpected",
  "paddle_runner_ocr_shape_invalid", "paddle_runner_result_invalid", "paddle_config_changed",
  "paddle_diagnostic_invalid", "paddle_engine_changed", "paddle_layout_bbox_invalid",
  "paddle_layout_confidence_invalid", "paddle_layout_label_unknown", "paddle_model_artifact_changed",
  "paddle_model_artifact_permissions_invalid", "paddle_model_manifest_changed", "paddle_ocr_bbox_invalid",
  "paddle_ocr_bbox_overlap", "paddle_ocr_cardinality_invalid", "paddle_ocr_evidence_invalid",
  "paddle_private_root_invalid", "paddle_result_invalid", "paddle_runner_failed",
  "paddle_runner_output_invalid", "paddle_runner_path_invalid", "paddle_page_inference_failed",
]);

export type PaddleFullInventoryPageIdentity = {
  pageNumber: number;
  pageId: string;
  pageContentHash: string;
};

export type PaddleFullInventorySourceInput = {
  editionId: string;
  fileId: string;
  ingestionRunId: string;
  preparationRunId: string;
  sourceFingerprint: string;
  sourceFileSha256: string;
  sourceFileSizeBytes: string;
  pageCount: number;
  pages: PaddleFullInventoryPageIdentity[];
};

export type PaddleFullInventoryManifestSource = PaddleFullInventorySourceInput & {
  pageInventoryHash: string;
};

export type PaddleFullInventoryManifest = {
  version: 1;
  sourceCount: number;
  sourceManifestHash: string;
  sources: PaddleFullInventoryManifestSource[];
};

export type PaddleFullInventoryPageEvidence = PaddleFullInventoryPageIdentity & {
  imageSha256: string;
};

export type PaddleFullInventorySourceState = {
  sourceIndex: number;
  completedPageNumbers: number[];
  pages: PaddleFullInventoryPageEvidence[];
  locatorEvidence: CatalogExistingLocatorEvidence;
};

export type PaddleFullInventoryDiagnosticEvidence = {
  diagnosticHash: string;
  imageContentHashBucket: string;
  entropyBucket: PaddleDiagnosticResult["entropyBucket"];
  inkCoverageBucket: PaddleDiagnosticResult["inkCoverageBucket"];
  layoutBoxCount: number;
  selectedLayoutBoxCount: number;
  selectedLayoutAboveAcceptanceCount: number;
  detectorBoxCount: number;
  recognizerResultCount: number;
  finalPolygonCount: number;
  finalBoxCount: number;
  finalTextCount: number;
  finalScoreCount: number;
};

export type PaddleFullInventoryFailure = PaddleFullInventoryPageEvidence & {
  sourceIndex: number;
  attempt: 1 | 2;
  outcome: "failed";
  failureCode: string;
  diagnostic: PaddleFullInventoryDiagnosticEvidence | null;
};

export type PaddleFullInventoryCheckpoint = {
  version: 1;
  operation: "paddle-full-inventory";
  key: string;
  expectedAuditFingerprint: string;
  sourceManifestHash: string;
  engineHash: string;
  modelManifestHash: string;
  configHash: string;
  rendererVersionHash: string;
  operatorVersionHash: string;
  manifest: PaddleFullInventoryManifest;
  nextSourceIndex: number;
  sources: PaddleFullInventorySourceState[];
  failures: PaddleFullInventoryFailure[];
};

export interface PaddleFullInventoryQueryClient {
  query<T = Record<string, unknown>>(
    statement: string,
    values?: readonly unknown[],
  ): Promise<{ rows: T[]; rowCount: number | null }>;
}

export type PaddleFullInventoryScope = {
  expectedAuditFingerprint: string;
  expectedSourceCount: number;
  expectedSourceManifestHash: string;
  manifest: PaddleFullInventoryManifest;
  engineHash: string;
  modelManifestHash: string;
  configHash: string;
  rendererVersionHash: string;
  operatorVersionHash: string;
};

export function buildPaddleFullInventoryOperatorVersionHash(input: {
  headingMatcherVersionHash: string;
  printedPageLineAnchorVersionHash: string;
}): string {
  if (!isHash(input.headingMatcherVersionHash) || !isHash(input.printedPageLineAnchorVersionHash)) {
    throw new Error("paddle_full_inventory_scope_invalid");
  }
  return sha256(stableJson({ logicVersion: PADDLE_FULL_INVENTORY_LOGIC_VERSION,
    headingMatcherVersionHash: input.headingMatcherVersionHash,
    printedPageLineAnchorVersionHash: input.printedPageLineAnchorVersionHash }));
}

export function buildPaddleFullInventoryManifest(
  input: readonly PaddleFullInventorySourceInput[],
): PaddleFullInventoryManifest {
  if (input.length < 1 || input.length > 10_000) throw manifestInvalid();
  const sources = input.map((source) => {
    const normalized = normalizeSource(source);
    return { ...normalized, pageInventoryHash: sha256(stableJson(normalized.pages)) };
  }).sort(compareSources);
  if (new Set(sources.map(sourceKey)).size !== sources.length) throw manifestInvalid();
  const sourceManifestHash = sha256(stableJson({ version: 1, sources }));
  return { version: 1, sourceCount: sources.length, sourceManifestHash, sources };
}

export function summarizePaddleFullInventoryManifestPreview(
  manifest: PaddleFullInventoryManifest,
): {
  mode: "full_inventory_manifest_preview";
  sourceCount: number;
  sourceManifestHash: string;
  totalPageCount: number;
  targetIdentityVerified: true;
} {
  const current = normalizeManifest(manifest);
  return {
    mode: "full_inventory_manifest_preview",
    sourceCount: current.sourceCount,
    sourceManifestHash: current.sourceManifestHash,
    totalPageCount: current.sources.reduce((total, source) => total + source.pageCount, 0),
    targetIdentityVerified: true,
  };
}

export function createPaddleFullInventoryCheckpoint(
  scope: PaddleFullInventoryScope,
): PaddleFullInventoryCheckpoint {
  const manifest = normalizeManifest(scope.manifest);
  if (!Number.isSafeInteger(scope.expectedSourceCount) || scope.expectedSourceCount !== manifest.sourceCount
    || !isHash(scope.expectedSourceManifestHash)
    || scope.expectedSourceManifestHash !== manifest.sourceManifestHash) {
    throw new Error("paddle_full_inventory_expected_manifest_changed");
  }
  assertScopeHashes(scope);
  const base = {
    version: 1 as const,
    operation: "paddle-full-inventory" as const,
    expectedAuditFingerprint: scope.expectedAuditFingerprint,
    sourceManifestHash: manifest.sourceManifestHash,
    engineHash: scope.engineHash,
    modelManifestHash: scope.modelManifestHash,
    configHash: scope.configHash,
    rendererVersionHash: scope.rendererVersionHash,
    operatorVersionHash: scope.operatorVersionHash,
    manifest,
  };
  return { ...base, key: checkpointKey(base), nextSourceIndex: 0, sources: [], failures: [] };
}

export function selectPaddleFullInventoryBatch(
  checkpoint: PaddleFullInventoryCheckpoint,
  limit: number,
): { sourceIndex: number; pageNumbers: number[] } | null {
  const current = normalizeCheckpoint(checkpoint);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_BATCH_SIZE) {
    throw new Error("paddle_full_inventory_limit_invalid");
  }
  if (current.nextSourceIndex === current.manifest.sourceCount) return null;
  const source = current.manifest.sources[current.nextSourceIndex]!;
  const state = current.sources[current.nextSourceIndex];
  const start = (state?.completedPageNumbers.length ?? 0) + 1;
  const failedAttempts = current.failures.filter((failure) => failure.sourceIndex === current.nextSourceIndex
    && failure.pageNumber === start).length;
  if (failedAttempts >= MAX_PAGE_ATTEMPTS) throw new Error("paddle_full_inventory_page_failure_terminal");
  if (failedAttempts > 0) return { sourceIndex: current.nextSourceIndex, pageNumbers: [start] };
  const end = Math.min(source.pageCount, start + limit - 1);
  return { sourceIndex: current.nextSourceIndex,
    pageNumbers: Array.from({ length: end - start + 1 }, (_, index) => start + index) };
}

export function appendPaddleFullInventoryBatch(
  checkpoint: PaddleFullInventoryCheckpoint,
  input: {
    sourceIndex: number;
    pages: PaddleFullInventoryPageEvidence[];
    locatorEvidence: CatalogExistingLocatorEvidence;
  },
): PaddleFullInventoryCheckpoint {
  const current = normalizeCheckpoint(checkpoint);
  if (input.sourceIndex !== current.nextSourceIndex || input.pages.length < 1
    || input.pages.length > MAX_BATCH_SIZE) throw resumeInvalid();
  const manifestSource = current.manifest.sources[input.sourceIndex];
  if (!manifestSource) throw resumeInvalid();
  const previous = current.sources[input.sourceIndex];
  const firstPage = (previous?.completedPageNumbers.length ?? 0) + 1;
  const normalizedPages = input.pages.map((page, index) => {
    const expected = manifestSource.pages[firstPage + index - 1];
    if (page.pageNumber !== firstPage + index || !expected) throw resumeInvalid();
    if (page.pageId !== expected.pageId || page.pageContentHash !== expected.pageContentHash) {
      throw new Error("paddle_full_inventory_page_identity_changed");
    }
    if (!isHash(page.imageSha256)) throw new Error("paddle_full_inventory_page_evidence_invalid");
    return { ...expected, imageSha256: page.imageSha256 };
  });
  const batchLocator = normalizeLocatorEvidence(normalizedPages, input.locatorEvidence);
  const mergedPages = [...(previous?.pages ?? []), ...normalizedPages];
  const locatorEvidence = previous
    ? mergeExistingCatalogLocatorEvidence(previous.locatorEvidence, batchLocator)
    : batchLocator;
  const normalizedMerged = normalizeScan(mergedPages, locatorEvidence);
  const state: PaddleFullInventorySourceState = {
    sourceIndex: input.sourceIndex,
    completedPageNumbers: normalizedMerged.pages.map((page) => page.pageNumber),
    pages: normalizedMerged.pages,
    locatorEvidence: normalizedMerged.locatorEvidence,
  };
  const sources = [...current.sources];
  sources[input.sourceIndex] = state;
  const nextSourceIndex = state.pages.length === manifestSource.pageCount
    ? input.sourceIndex + 1 : input.sourceIndex;
  return normalizeCheckpoint({ ...current, sources, nextSourceIndex });
}

export function summarizePaddleFullInventoryDiagnostic(
  diagnostic: PaddleDiagnosticResult,
): PaddleFullInventoryDiagnosticEvidence {
  const evidence = {
    imageContentHashBucket: diagnostic.imageContentHashBucket,
    entropyBucket: diagnostic.entropyBucket,
    inkCoverageBucket: diagnostic.inkCoverageBucket,
    layoutBoxCount: diagnostic.rawLayoutBoxCount,
    selectedLayoutBoxCount: diagnostic.selectedLayoutBoxCount,
    selectedLayoutAboveAcceptanceCount: diagnostic.selectedLayoutAboveAcceptanceCount,
    detectorBoxCount: diagnostic.rawTextDetectorBoxCount,
    recognizerResultCount: diagnostic.recognizerResultCount,
    finalPolygonCount: diagnostic.finalPolygonCount,
    finalBoxCount: diagnostic.finalBoxCount,
    finalTextCount: diagnostic.finalTextCount,
    finalScoreCount: diagnostic.finalScoreCount,
  };
  return normalizeDiagnosticEvidence({ diagnosticHash: sha256(stableJson(evidence)), ...evidence });
}

export function normalizePaddleFullInventoryFailureCode(value: unknown): string {
  return typeof value === "string" && PADDLE_FAILURE_CODES.has(value)
    ? value : "paddle_page_inference_failed";
}

export function recordPaddleFullInventoryFailure(
  checkpoint: PaddleFullInventoryCheckpoint,
  input: {
    sourceIndex: number;
    page: PaddleFullInventoryPageEvidence;
    failureCode: string;
    diagnostic: PaddleFullInventoryDiagnosticEvidence | null;
  },
): PaddleFullInventoryCheckpoint {
  const current = normalizeCheckpoint(checkpoint);
  if (input.sourceIndex !== current.nextSourceIndex || !PADDLE_FAILURE_CODES.has(input.failureCode)) {
    throw new Error("paddle_full_inventory_failure_invalid");
  }
  const source = current.manifest.sources[input.sourceIndex];
  const completed = current.sources[input.sourceIndex]?.pages.length ?? 0;
  const expected = source?.pages[completed];
  if (!expected || input.page.pageNumber !== completed + 1) throw resumeInvalid();
  if (input.page.pageId !== expected.pageId || input.page.pageContentHash !== expected.pageContentHash
    || !isHash(input.page.imageSha256)) throw new Error("paddle_full_inventory_page_identity_changed");
  const attempt = current.failures.filter((failure) => failure.sourceIndex === input.sourceIndex
    && failure.pageNumber === input.page.pageNumber).length + 1;
  if (attempt > MAX_PAGE_ATTEMPTS) throw new Error("paddle_full_inventory_page_failure_terminal");
  const failure: PaddleFullInventoryFailure = {
    sourceIndex: input.sourceIndex,
    pageNumber: input.page.pageNumber,
    pageId: input.page.pageId,
    pageContentHash: input.page.pageContentHash,
    imageSha256: input.page.imageSha256,
    attempt: attempt as 1 | 2,
    outcome: "failed",
    failureCode: input.failureCode,
    diagnostic: input.diagnostic === null ? null : normalizeDiagnosticEvidence(input.diagnostic),
  };
  return normalizeCheckpoint({ ...current, failures: [...current.failures, failure] });
}

export async function listPaddleFullInventoryScopes(
  client: PaddleFullInventoryQueryClient,
  input: { offset: number; limit: number },
): Promise<{ total: number; scopes: CatalogRemediationScope[] }> {
  if (!Number.isSafeInteger(input.offset) || input.offset < 0 || !Number.isSafeInteger(input.limit)
    || input.limit < 1 || input.limit > MAX_BATCH_SIZE) {
    throw new Error("paddle_full_inventory_source_inventory_bounds_invalid");
  }
  const result = await client.query<CatalogRemediationScope & { inventoryTotal: string }>(
    `select edition.id as "editionId", file.id as "fileId", run.id as "ingestionRunId",
            preparation.id as "preparationRunId", preparation.source_fingerprint as "sourceFingerprint",
            file.sha256 as "sourceFileSha256", file.size_bytes::text as "sourceFileSizeBytes",
            file.storage_path as "sourceStoragePath", file.page_count as "pageCount",
            classification.source_fingerprint as "classificationSourceFingerprint",
            count(*) over()::text as "inventoryTotal"
       from public.textbook_editions edition
       join public.textbook_ingestion_runs run on run.id=edition.active_ingestion_run_id
       join public.textbook_files file on file.id=run.file_id and file.edition_id=edition.id
        and file.current_ingestion_run_id=run.id
       join public.textbook_ai_preparation_runs preparation
         on preparation.edition_id=edition.id and preparation.file_id=file.id
        and preparation.ingestion_run_id=run.id and preparation.status='completed'
        and preparation.normalization_version='sgk-ai-prep-v1'
        and preparation.source_revision=file.ai_source_revision
       left join public.textbook_system_source_classifications classification
         on classification.file_id=file.id and classification.ingestion_run_id=run.id
        and classification.classification_version='sgk-system-cert-v1'
        and classification.source_fingerprint=preparation.source_fingerprint
      where edition.rights_status='licensed' and file.page_count is not null and file.page_count >= 1
        and classification.id is null
        and private.textbook_system_certification_source_is_eligible(
          edition.id,file.id,run.id,preparation.id,preparation.source_fingerprint
        )
      order by edition.id,file.id,run.id,preparation.id
      limit $1 offset $2`,
    [input.limit, input.offset],
  );
  if (result.rows.length === 0) return { total: 0, scopes: [] };
  const total = Number(result.rows[0]!.inventoryTotal);
  const scopes = result.rows.map((row) => normalizeCatalogScope(row));
  if (!Number.isSafeInteger(total) || total < scopes.length
    || result.rows.some((row) => Number(row.inventoryTotal) !== total)) {
    throw new Error("paddle_full_inventory_source_inventory_invalid");
  }
  return { total, scopes };
}

export function finalizePaddleFullInventoryCheckpoint(checkpoint: PaddleFullInventoryCheckpoint): {
  complete: true;
  sourceCount: number;
  completedSourceCount: number;
  pageCount: number;
  sourceManifestHash: string;
  checkpointHash: string;
} {
  const current = normalizeCheckpoint(checkpoint);
  const pageCount = current.manifest.sources.reduce((count, source) => count + source.pageCount, 0);
  if (current.nextSourceIndex !== current.manifest.sourceCount
    || current.sources.length !== current.manifest.sourceCount
    || current.sources.some((state, index) => state.pages.length !== current.manifest.sources[index]!.pageCount)) {
    throw new Error("paddle_full_inventory_incomplete");
  }
  return {
    complete: true,
    sourceCount: current.manifest.sourceCount,
    completedSourceCount: current.sources.length,
    pageCount,
    sourceManifestHash: current.sourceManifestHash,
    checkpointHash: sha256(stableJson(current)),
  };
}

export async function finalizePaddleFullInventoryCheckpointAfterRevalidation(
  checkpoint: PaddleFullInventoryCheckpoint,
  revalidate: () => Promise<void>,
): Promise<ReturnType<typeof finalizePaddleFullInventoryCheckpoint>> {
  await revalidate();
  return finalizePaddleFullInventoryCheckpoint(checkpoint);
}

export async function loadPaddleFullInventoryCheckpoint(
  path: string,
  scope: PaddleFullInventoryScope,
): Promise<PaddleFullInventoryCheckpoint> {
  const expected = createPaddleFullInventoryCheckpoint(scope);
  const raw = await readPrivateFile(path);
  if (raw === null) return expected;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("paddle_full_inventory_checkpoint_invalid");
  }
  const current = normalizeCheckpoint(parsed);
  if (current.key !== expected.key || current.expectedAuditFingerprint !== expected.expectedAuditFingerprint
    || current.sourceManifestHash !== expected.sourceManifestHash
    || current.engineHash !== expected.engineHash || current.modelManifestHash !== expected.modelManifestHash
    || current.configHash !== expected.configHash || current.rendererVersionHash !== expected.rendererVersionHash
    || current.operatorVersionHash !== expected.operatorVersionHash
    || stableJson(current.manifest) !== stableJson(expected.manifest)) {
    throw new Error("paddle_full_inventory_checkpoint_scope_mismatch");
  }
  return current;
}

export async function writePaddleFullInventoryCheckpoint(
  path: string,
  checkpoint: PaddleFullInventoryCheckpoint,
): Promise<void> {
  const current = normalizeCheckpoint(checkpoint);
  assertSafePath(path);
  if (!activeCheckpointLocks.has(path)) {
    throw new Error("paddle_full_inventory_checkpoint_lock_required");
  }
  const directory = dirname(path);
  const directoryHandle = await openPrivateDirectory(directory, true);
  if (!directoryHandle) throw directoryUnsafe();
  let temporary: string | undefined;
  try {
    const original = await inspectFile(path);
    const opened = await createTemporaryFile(directory, basename(path));
    temporary = opened.path;
    try {
      await opened.handle.chmod(0o600);
      assertPrivateFile(await opened.handle.stat());
      await opened.handle.writeFile(`${JSON.stringify(current)}\n`, "utf8");
      await opened.handle.sync();
    } finally {
      await opened.handle.close();
    }
    const beforeRename = await inspectFile(path);
    if (!sameIdentity(original, beforeRename)) throw pathUnsafe();
    await rename(temporary, path);
    temporary = undefined;
    await syncDirectory(directoryHandle);
  } finally {
    if (temporary) await unlink(temporary).catch(() => undefined);
    await directoryHandle.close();
  }
}

export async function persistPaddleFullInventoryCheckpointAfterRevalidation(
  path: string,
  checkpoint: PaddleFullInventoryCheckpoint,
  revalidate: () => Promise<void>,
): Promise<void> {
  await revalidate();
  await writePaddleFullInventoryCheckpoint(path, checkpoint);
}

export async function withPaddleFullInventoryCheckpointLock<T>(
  checkpointPath: string,
  operation: () => Promise<T>,
): Promise<T> {
  assertSafePath(checkpointPath);
  const directory = dirname(checkpointPath);
  const directoryHandle = await openPrivateDirectory(directory, true);
  if (!directoryHandle) throw directoryUnsafe();
  const lockPath = `${checkpointPath}.lock`;
  let handle: FileHandle | undefined;
  let identity: FileIdentity = null;
  try {
    try {
      handle = await open(lockPath,
        fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | noFollowFlag(), 0o600);
    } catch (error) {
      if (isCode(error, "EEXIST")) throw new Error("paddle_full_inventory_checkpoint_locked");
      throw error;
    }
    await handle.chmod(0o600);
    const value = await handle.stat();
    assertPrivateFile(value);
    identity = { dev: value.dev, ino: value.ino };
    await handle.writeFile(`${process.pid}\n`, "utf8");
    await handle.sync();
    activeCheckpointLocks.add(checkpointPath);
    return await operation();
  } finally {
    activeCheckpointLocks.delete(checkpointPath);
    await handle?.close().catch(() => undefined);
    if (identity !== null) {
      const current = await inspectFile(lockPath).catch(() => null);
      if (sameIdentity(identity, current)) await unlink(lockPath).catch(() => undefined);
    }
    await directoryHandle.close();
  }
}

function normalizeManifest(value: unknown): PaddleFullInventoryManifest {
  if (!isRecord(value) || exactKeys(value, ["version", "sourceCount", "sourceManifestHash", "sources"]) === false
    || value.version !== 1 || !Array.isArray(value.sources)) throw manifestInvalid();
  const normalizedSources = value.sources.map(normalizeManifestSource);
  const rebuilt = buildPaddleFullInventoryManifest(normalizedSources.map(({ pageInventoryHash: _hash, ...source }) => source));
  if (value.sourceCount !== rebuilt.sourceCount || value.sourceManifestHash !== rebuilt.sourceManifestHash
    || stableJson(value.sources) !== stableJson(rebuilt.sources)) throw manifestInvalid();
  return rebuilt;
}

function normalizeCheckpoint(value: unknown): PaddleFullInventoryCheckpoint {
  const keys = ["version", "operation", "key", "expectedAuditFingerprint", "sourceManifestHash", "engineHash",
    "modelManifestHash", "configHash", "rendererVersionHash", "operatorVersionHash", "manifest", "nextSourceIndex", "sources", "failures"];
  if (!isRecord(value) || !exactKeys(value, keys) || value.version !== 1
    || value.operation !== "paddle-full-inventory" || !isHash(value.key)
    || !isHash(value.expectedAuditFingerprint) || !isHash(value.sourceManifestHash)
    || !isHash(value.engineHash) || !isHash(value.modelManifestHash) || !isHash(value.configHash)
    || !isHash(value.rendererVersionHash) || !isHash(value.operatorVersionHash)
    || !Array.isArray(value.sources) || !Array.isArray(value.failures)
    || !Number.isSafeInteger(value.nextSourceIndex)) throw checkpointInvalid();
  const manifest = normalizeManifest(value.manifest);
  if (value.sourceManifestHash !== manifest.sourceManifestHash) throw checkpointInvalid();
  const base = {
    version: 1 as const,
    operation: "paddle-full-inventory" as const,
    expectedAuditFingerprint: value.expectedAuditFingerprint,
    sourceManifestHash: value.sourceManifestHash,
    engineHash: value.engineHash,
    modelManifestHash: value.modelManifestHash,
    configHash: value.configHash,
    rendererVersionHash: value.rendererVersionHash,
    operatorVersionHash: value.operatorVersionHash,
    manifest,
  };
  if (value.key !== checkpointKey(base)) throw checkpointInvalid();
  const sources = value.sources.map((state, index) => normalizeSourceState(state, index, manifest.sources[index]));
  const failures = normalizeFailures(value.failures, manifest, sources);
  const nextSourceIndex = Number(value.nextSourceIndex);
  if (sources.length > manifest.sourceCount || nextSourceIndex < 0
    || nextSourceIndex > manifest.sourceCount || sources.some((source, index) => source.sourceIndex !== index)) {
    throw checkpointInvalid();
  }
  let derivedNext = 0;
  for (const [index, source] of sources.entries()) {
    const complete = source.pages.length === manifest.sources[index]!.pageCount;
    if (index < sources.length - 1 && !complete) throw checkpointInvalid();
    derivedNext = complete ? index + 1 : index;
  }
  if (sources.length === 0) derivedNext = 0;
  if (nextSourceIndex !== derivedNext || (derivedNext === manifest.sourceCount && sources.length !== manifest.sourceCount)) {
    throw checkpointInvalid();
  }
  if (failures.some((failure) => failure.sourceIndex > derivedNext)) throw checkpointInvalid();
  return { ...base, key: value.key, nextSourceIndex, sources, failures };
}

function normalizeSourceState(
  value: unknown,
  index: number,
  manifestSource: PaddleFullInventoryManifestSource | undefined,
): PaddleFullInventorySourceState {
  if (!manifestSource || !isRecord(value)
    || !exactKeys(value, ["sourceIndex", "completedPageNumbers", "pages", "locatorEvidence"])
    || value.sourceIndex !== index || !Array.isArray(value.completedPageNumbers) || !Array.isArray(value.pages)) {
    throw checkpointInvalid();
  }
  const pages = value.pages.map((page, pageIndex) => {
    if (!isRecord(page) || !exactKeys(page, ["pageNumber", "pageId", "pageContentHash", "imageSha256"])) {
      throw checkpointInvalid();
    }
    const expected = manifestSource.pages[pageIndex];
    if (!expected || page.pageNumber !== pageIndex + 1 || page.pageId !== expected.pageId
      || page.pageContentHash !== expected.pageContentHash || !isHash(page.imageSha256)) throw checkpointInvalid();
    return { ...expected, imageSha256: page.imageSha256 };
  });
  if (stableJson(value.completedPageNumbers) !== stableJson(pages.map((page) => page.pageNumber))) {
    throw checkpointInvalid();
  }
  const scan = normalizeScan(pages, value.locatorEvidence as CatalogExistingLocatorEvidence);
  return { sourceIndex: index, completedPageNumbers: pages.map((page) => page.pageNumber),
    pages: scan.pages, locatorEvidence: scan.locatorEvidence };
}

function normalizeScan(pages: PaddleFullInventoryPageEvidence[], locatorEvidence: CatalogExistingLocatorEvidence): {
  pages: PaddleFullInventoryPageEvidence[];
  locatorEvidence: CatalogExistingLocatorEvidence;
} {
  try {
    const result = normalizeCatalogScanEvidence({ version: 1, pages, locatorEvidence }, "catalog-remediate");
    if (!result) throw new Error("missing");
    return { pages: result.pages, locatorEvidence: result.locatorEvidence };
  } catch {
    throw new Error("paddle_full_inventory_evidence_invalid");
  }
}

function normalizeLocatorEvidence(
  pages: PaddleFullInventoryPageEvidence[],
  locatorEvidence: CatalogExistingLocatorEvidence,
): CatalogExistingLocatorEvidence {
  return normalizeScan(pages, locatorEvidence).locatorEvidence;
}

function normalizeSource(value: PaddleFullInventorySourceInput): PaddleFullInventorySourceInput {
  if (!isRecord(value) || !exactKeys(value, ["editionId", "fileId", "ingestionRunId", "preparationRunId",
    "sourceFingerprint", "sourceFileSha256", "sourceFileSizeBytes", "pageCount", "pages"])
    || !isUuid(value.editionId) || !isUuid(value.fileId) || !isUuid(value.ingestionRunId)
    || !isUuid(value.preparationRunId) || !isHash(value.sourceFingerprint) || !isHash(value.sourceFileSha256)
    || typeof value.sourceFileSizeBytes !== "string" || !/^[1-9][0-9]*$/u.test(value.sourceFileSizeBytes)
    || !Number.isSafeInteger(Number(value.sourceFileSizeBytes)) || !Number.isSafeInteger(value.pageCount)
    || value.pageCount < 1 || value.pageCount > 10_000 || !Array.isArray(value.pages)
    || value.pages.length !== value.pageCount) throw manifestInvalid();
  const pages = value.pages.map((page, index) => {
    if (!isRecord(page) || !exactKeys(page, ["pageNumber", "pageId", "pageContentHash"])
      || page.pageNumber !== index + 1 || !isUuid(page.pageId) || !isHash(page.pageContentHash)) throw manifestInvalid();
    return { pageNumber: page.pageNumber, pageId: page.pageId, pageContentHash: page.pageContentHash };
  });
  if (new Set(pages.map((page) => page.pageId)).size !== pages.length) throw manifestInvalid();
  return {
    editionId: value.editionId, fileId: value.fileId, ingestionRunId: value.ingestionRunId,
    preparationRunId: value.preparationRunId, sourceFingerprint: value.sourceFingerprint,
    sourceFileSha256: value.sourceFileSha256, sourceFileSizeBytes: value.sourceFileSizeBytes,
    pageCount: value.pageCount, pages,
  };
}

function normalizeManifestSource(value: unknown): PaddleFullInventoryManifestSource {
  if (!isRecord(value) || !exactKeys(value, ["editionId", "fileId", "ingestionRunId", "preparationRunId",
    "sourceFingerprint", "sourceFileSha256", "sourceFileSizeBytes", "pageCount", "pages", "pageInventoryHash"])) {
    throw manifestInvalid();
  }
  const { pageInventoryHash, ...input } = value;
  const source = normalizeSource(input as PaddleFullInventorySourceInput);
  const expected = sha256(stableJson(source.pages));
  if (pageInventoryHash !== expected) throw manifestInvalid();
  return { ...source, pageInventoryHash: expected };
}

function normalizeFailures(
  value: unknown[],
  manifest: PaddleFullInventoryManifest,
  sources: PaddleFullInventorySourceState[],
): PaddleFullInventoryFailure[] {
  const attempts = new Map<string, number>();
  let previousOrder = "";
  return value.map((entry) => {
    if (!isRecord(entry) || !exactKeys(entry, ["sourceIndex", "pageNumber", "pageId", "pageContentHash",
      "imageSha256", "attempt", "outcome", "failureCode", "diagnostic"])
      || !Number.isSafeInteger(entry.sourceIndex) || !Number.isSafeInteger(entry.pageNumber)
      || entry.outcome !== "failed" || !PADDLE_FAILURE_CODES.has(String(entry.failureCode))
      || !isHash(entry.imageSha256)) throw checkpointInvalid();
    const sourceIndex = Number(entry.sourceIndex);
    const pageNumber = Number(entry.pageNumber);
    const expected = manifest.sources[sourceIndex]?.pages[pageNumber - 1];
    const completed = sources[sourceIndex]?.pages.length ?? 0;
    if (!expected || pageNumber > completed + 1 || entry.pageId !== expected.pageId
      || entry.pageContentHash !== expected.pageContentHash) throw checkpointInvalid();
    const key = `${sourceIndex}|${pageNumber}`;
    const attempt = (attempts.get(key) ?? 0) + 1;
    attempts.set(key, attempt);
    if (attempt > MAX_PAGE_ATTEMPTS || entry.attempt !== attempt) throw checkpointInvalid();
    const order = `${String(sourceIndex).padStart(5, "0")}|${String(pageNumber).padStart(5, "0")}|${attempt}`;
    if (previousOrder && order <= previousOrder) throw checkpointInvalid();
    previousOrder = order;
    return { sourceIndex, pageNumber, pageId: expected.pageId, pageContentHash: expected.pageContentHash,
      imageSha256: entry.imageSha256, attempt: attempt as 1 | 2, outcome: "failed" as const,
      failureCode: String(entry.failureCode),
      diagnostic: entry.diagnostic === null ? null : normalizeDiagnosticEvidence(entry.diagnostic) };
  });
}

function normalizeDiagnosticEvidence(value: unknown): PaddleFullInventoryDiagnosticEvidence {
  const keys = ["diagnosticHash", "imageContentHashBucket", "entropyBucket", "inkCoverageBucket",
    "layoutBoxCount", "selectedLayoutBoxCount", "selectedLayoutAboveAcceptanceCount",
    "detectorBoxCount", "recognizerResultCount", "finalPolygonCount", "finalBoxCount",
    "finalTextCount", "finalScoreCount"];
  if (!isRecord(value) || !exactKeys(value, keys) || !isHash(value.diagnosticHash)
    || typeof value.imageContentHashBucket !== "string" || !/^[a-f0-9]{2}$/u.test(value.imageContentHashBucket)
    || !new Set(["near_blank", "low", "medium", "high"]).has(String(value.entropyBucket))
    || !new Set(["near_blank", "sparse", "moderate", "dense"]).has(String(value.inkCoverageBucket))
    || keys.slice(4).some((key) => !Number.isSafeInteger(value[key]) || Number(value[key]) < 0
      || Number(value[key]) > 10_000)) throw new Error("paddle_full_inventory_failure_invalid");
  const { diagnosticHash, ...evidence } = value;
  if (diagnosticHash !== sha256(stableJson(evidence))) {
    throw new Error("paddle_full_inventory_failure_invalid");
  }
  return value as PaddleFullInventoryDiagnosticEvidence;
}

function normalizeCatalogScope(value: CatalogRemediationScope): CatalogRemediationScope {
  if (!isUuid(value.editionId) || !isUuid(value.fileId) || !isUuid(value.ingestionRunId)
    || !isUuid(value.preparationRunId) || !isHash(value.sourceFingerprint) || !isHash(value.sourceFileSha256)
    || !/^[1-9][0-9]*$/u.test(value.sourceFileSizeBytes) || !Number.isSafeInteger(Number(value.sourceFileSizeBytes))
    || typeof value.sourceStoragePath !== "string" || value.sourceStoragePath.length < 1
    || !Number.isSafeInteger(value.pageCount) || value.pageCount < 1 || value.pageCount > 10_000
    || value.classificationSourceFingerprint !== null) {
    throw new Error("paddle_full_inventory_source_inventory_invalid");
  }
  return { editionId: value.editionId, fileId: value.fileId, ingestionRunId: value.ingestionRunId,
    preparationRunId: value.preparationRunId, sourceFingerprint: value.sourceFingerprint,
    sourceFileSha256: value.sourceFileSha256, sourceFileSizeBytes: value.sourceFileSizeBytes,
    sourceStoragePath: value.sourceStoragePath, pageCount: value.pageCount,
    classificationSourceFingerprint: value.classificationSourceFingerprint };
}

function assertScopeHashes(scope: PaddleFullInventoryScope): void {
  if (!isHash(scope.expectedAuditFingerprint) || !isHash(scope.engineHash)
    || !isHash(scope.modelManifestHash) || !isHash(scope.configHash) || !isHash(scope.rendererVersionHash)
    || !isHash(scope.operatorVersionHash)) {
    throw new Error("paddle_full_inventory_scope_invalid");
  }
}

function checkpointKey(base: Omit<PaddleFullInventoryCheckpoint, "key" | "nextSourceIndex" | "sources" | "failures">): string {
  return sha256(stableJson({ version: 1, operation: base.operation,
    expectedAuditFingerprint: base.expectedAuditFingerprint, sourceManifestHash: base.sourceManifestHash,
    engineHash: base.engineHash, modelManifestHash: base.modelManifestHash,
    configHash: base.configHash, rendererVersionHash: base.rendererVersionHash,
    operatorVersionHash: base.operatorVersionHash }));
}

function compareSources(left: PaddleFullInventorySourceInput, right: PaddleFullInventorySourceInput): number {
  return sourceKey(left).localeCompare(sourceKey(right));
}

function sourceKey(source: PaddleFullInventorySourceInput): string {
  return [source.editionId, source.fileId, source.ingestionRunId, source.preparationRunId].join("|");
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (isRecord(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const expected = new Set(keys);
  return Object.keys(value).length === keys.length && Object.keys(value).every((key) => expected.has(key));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isHash(value: unknown): value is string {
  return typeof value === "string" && SHA256.test(value);
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

function manifestInvalid(): Error { return new Error("paddle_full_inventory_manifest_invalid"); }
function checkpointInvalid(): Error { return new Error("paddle_full_inventory_checkpoint_invalid"); }
function resumeInvalid(): Error { return new Error("paddle_full_inventory_resume_not_sequential"); }
function pathUnsafe(): Error { return new Error("paddle_full_inventory_checkpoint_path_unsafe"); }
function directoryUnsafe(): Error { return new Error("paddle_full_inventory_checkpoint_directory_unsafe"); }

type FileIdentity = { dev: number | bigint; ino: number | bigint } | null;

function assertSafePath(path: string): void {
  if (path.length <= 1 || !isAbsolute(path) || resolve(path) !== path
    || basename(path) === "." || basename(path) === "..") throw pathUnsafe();
}

async function readPrivateFile(path: string): Promise<string | null> {
  assertSafePath(path);
  const directory = await openPrivateDirectory(dirname(path), false);
  if (!directory) return null;
  try {
    const identity = await inspectFile(path);
    if (identity === null) return null;
    const handle = await open(path, fsConstants.O_RDONLY | noFollowFlag());
    try {
      const value = await handle.stat();
      assertPrivateFile(value);
      if (!sameIdentity(identity, { dev: value.dev, ino: value.ino }) || value.size > MAX_CHECKPOINT_BYTES) {
        throw pathUnsafe();
      }
      return await handle.readFile("utf8");
    } finally {
      await handle.close();
    }
  } finally {
    await directory.close();
  }
}

async function openPrivateDirectory(path: string, create: boolean): Promise<FileHandle | null> {
  await assertNoSymlinkComponents(path);
  let created = false;
  if (create) created = (await mkdir(path, { recursive: true, mode: 0o700 })) !== undefined;
  let canonical: string;
  try {
    canonical = await realpath(path);
  } catch (error) {
    if (!create && isCode(error, "ENOENT")) return null;
    throw directoryUnsafe();
  }
  if (canonical !== path) throw pathUnsafe();
  let handle: FileHandle;
  try {
    handle = await open(path, fsConstants.O_RDONLY | directoryFlag() | noFollowFlag());
  } catch {
    throw directoryUnsafe();
  }
  try {
    if (created) await handle.chmod(0o700);
    const value = await handle.stat();
    if (!value.isDirectory() || !owned(value.uid) || (value.mode & 0o777) !== 0o700) throw directoryUnsafe();
    return handle;
  } catch (error) {
    await handle.close();
    throw error;
  }
}

async function assertNoSymlinkComponents(path: string): Promise<void> {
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
      if (value.isSymbolicLink() || !value.isDirectory()) throw pathUnsafe();
    } catch (error) {
      if (isCode(error, "ENOENT")) missing = true;
      else throw error;
    }
  }
}

async function inspectFile(path: string): Promise<FileIdentity> {
  try {
    const value = await lstat(path);
    if (value.isSymbolicLink() || !value.isFile()) throw pathUnsafe();
    assertPrivateFile(value);
    return { dev: value.dev, ino: value.ino };
  } catch (error) {
    if (isCode(error, "ENOENT")) return null;
    throw error;
  }
}

function assertPrivateFile(value: { isFile(): boolean; mode: number; uid: number }): void {
  if (!value.isFile() || !owned(value.uid) || (value.mode & 0o777) !== 0o600) throw pathUnsafe();
}

async function createTemporaryFile(directory: string, name: string): Promise<{ path: string; handle: FileHandle }> {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const path = join(directory, `.${name}.${randomBytes(16).toString("hex")}.tmp`);
    try {
      const handle = await open(path,
        fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | noFollowFlag(), 0o600);
      return { path, handle };
    } catch (error) {
      if (!isCode(error, "EEXIST")) throw error;
    }
  }
  throw new Error("paddle_full_inventory_checkpoint_temp_unavailable");
}

function sameIdentity(left: FileIdentity, right: FileIdentity): boolean {
  return left === null ? right === null : right !== null && left.dev === right.dev && left.ino === right.ino;
}

function owned(uid: number): boolean {
  return typeof process.getuid !== "function" || process.getuid() === uid;
}

function noFollowFlag(): number {
  return typeof fsConstants.O_NOFOLLOW === "number" ? fsConstants.O_NOFOLLOW : 0;
}

function directoryFlag(): number {
  return typeof fsConstants.O_DIRECTORY === "number" ? fsConstants.O_DIRECTORY : 0;
}

async function syncDirectory(handle: FileHandle): Promise<void> {
  try {
    await handle.sync();
  } catch (error) {
    if (!isCode(error, "EBADF") && !isCode(error, "EINVAL")
      && !isCode(error, "ENOTSUP") && !isCode(error, "EISDIR")) throw error;
  }
}

function isCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}
