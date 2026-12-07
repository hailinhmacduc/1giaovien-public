/** Exact-source, content-free Paddle layout/OCR dry-run probe. */
import { dirname, isAbsolute, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import pg from "pg";
import { readSystemCertificationCorpusFingerprint } from "@soanday/db";

import { createServiceSupabase } from "../src/supabase.js";
import {
  buildPaddlePrintedPageLineAnchor,
  createPaddleLayoutOcrProvider,
  inferPaddlePrintedPageAnchor,
  PADDLE_PRINTED_PAGE_LINE_ANCHOR_VERSION_HASH,
  paddleOcrLinesForCatalog,
  summarizePaddleLayoutOcrResults,
  type PaddleDiagnosticResult,
  type PaddleBatchOutcome,
  type PaddleLayoutOcrResult,
} from "../src/textbooks/paddle-layout-ocr-adapter.js";
import {
  CATALOG_OCR_HEADING_MATCHER_VERSION_HASH,
  collectExistingCatalogLocatorEvidence,
  inferCatalogRemediation,
  type CatalogRemediationPage,
} from "../src/textbooks/catalog-remediation-parser.js";
import {
  loadCatalogRemediationInventory,
  loadCatalogRemediationScope,
  type CatalogRemediationScope,
} from "../src/textbooks/catalog-remediation-operator.js";
import {
  probePdfPageRendererReadiness,
  renderVerifiedPdfPages,
} from "../src/textbooks/catalog-remediation-source.js";
import {
  assertLocalRemediationDatabaseTarget,
  assertLocalRemediationSupabaseTarget,
  assertResolvedLocalRemediationDatabaseTarget,
} from "../src/textbooks/system-remediation.js";
import {
  appendPaddleFullInventoryBatch,
  buildPaddleFullInventoryOperatorVersionHash,
  buildPaddleFullInventoryManifest,
  finalizePaddleFullInventoryCheckpointAfterRevalidation,
  listPaddleFullInventoryScopes,
  loadPaddleFullInventoryCheckpoint,
  normalizePaddleFullInventoryFailureCode,
  persistPaddleFullInventoryCheckpointAfterRevalidation,
  recordPaddleFullInventoryFailure,
  selectPaddleFullInventoryBatch,
  summarizePaddleFullInventoryDiagnostic,
  summarizePaddleFullInventoryManifestPreview,
  withPaddleFullInventoryCheckpointLock,
  type PaddleFullInventorySourceInput,
} from "../src/textbooks/paddle-full-inventory-checkpoint.js";
import {
  assertOperatorAuthorization,
  assertRemoteConnectionEndpoint,
  assertRemoteSupabaseEndpoint,
  connectVerifiedRemotePostgresClient,
  contentFreeOperatorError,
  resolveAndPinRemoteHttpsOrigin,
  resolveAndPinRemotePostgresEndpoint,
  splitOperatorTargetArgs,
} from "../src/textbooks/operator-target.js";

const BUCKET = "textbooks";
const SHA256 = /^[a-f0-9]{64}$/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export type PaddleSingleSourceProbeArgs = {
  mode: "single-source";
  editionId: string;
  ingestionRunId: string;
  expectedSourceFingerprint: string;
  expectedAuditFingerprint: string;
  pageNumbers: number[];
  privateRoot: string;
  engineRoot: string;
};

export type PaddleFullInventoryProbeArgs = {
  mode: "full-inventory";
  expectedSourceCount: number;
  expectedSourceManifestHash: string;
  expectedAuditFingerprint: string;
  limit: number;
  checkpointFile: string;
  privateRoot: string;
  engineRoot: string;
};

export type PaddleFullInventoryManifestPreviewArgs = {
  mode: "full-inventory-manifest-preview";
  expectedAuditFingerprint: string;
};

export type PaddleLayoutProbeArgs = PaddleSingleSourceProbeArgs | PaddleFullInventoryProbeArgs
  | PaddleFullInventoryManifestPreviewArgs;

export function parsePaddleLayoutProbeArgs(argv: string[]): PaddleLayoutProbeArgs {
  const values = new Map<string, string>();
  for (const flag of argv) {
    const match = /^--([a-z-]+)=(.+)$/u.exec(flag);
    if (!match || values.has(match[1]!)) throw new Error("paddle_probe_arguments_invalid");
    values.set(match[1]!, match[2]!);
  }
  const mode = values.get("mode") ?? "single-source";
  const allowed = mode === "full-inventory-manifest-preview"
    ? new Set(["mode", "expected-audit-fingerprint"])
    : mode === "full-inventory"
    ? new Set(["mode", "expected-source-count", "expected-source-manifest-hash", "expected-audit-fingerprint",
        "limit", "checkpoint-file", "private-root", "engine-root"])
    : new Set(["edition-id", "ingestion-run-id", "expected-source-fingerprint", "expected-audit-fingerprint",
        "pages", "private-root", "engine-root"]);
  if ([...values.keys()].some((key) => !allowed.has(key))) throw new Error("paddle_probe_arguments_invalid");
  if (mode === "full-inventory-manifest-preview") {
    const expectedAuditFingerprint = values.get("expected-audit-fingerprint");
    if (!SHA256.test(expectedAuditFingerprint ?? "")) {
      throw new Error("paddle_full_inventory_preview_scope_invalid");
    }
    return { mode, expectedAuditFingerprint: expectedAuditFingerprint! };
  }
  if (mode === "full-inventory") {
    const expectedSourceCount = parsePositiveInteger(values.get("expected-source-count"));
    const expectedSourceManifestHash = values.get("expected-source-manifest-hash");
    const expectedAuditFingerprint = values.get("expected-audit-fingerprint");
    const limit = parsePositiveInteger(values.get("limit") ?? "25");
    const checkpointFile = values.get("checkpoint-file");
    const privateRoot = values.get("private-root");
    const engineRoot = values.get("engine-root");
    if (expectedSourceCount === null || expectedSourceCount > 10_000
      || !SHA256.test(expectedSourceManifestHash ?? "") || !SHA256.test(expectedAuditFingerprint ?? "")
      || !privateRoot || !engineRoot || !checkpointFile || !isCanonicalAbsolute(privateRoot)
      || !isCanonicalAbsolute(engineRoot) || !isCanonicalAbsolute(checkpointFile)) {
      throw new Error("paddle_full_inventory_scope_invalid");
    }
    if (limit === null || limit > 25) throw new Error("paddle_full_inventory_limit_invalid");
    if (dirname(checkpointFile) !== privateRoot || !checkpointFile.startsWith(`${privateRoot}${sep}`)) {
      throw new Error("paddle_full_inventory_private_paths_required");
    }
    return { mode, expectedSourceCount, expectedSourceManifestHash: expectedSourceManifestHash!,
      expectedAuditFingerprint: expectedAuditFingerprint!, limit, checkpointFile,
      privateRoot, engineRoot };
  }
  if (mode !== "single-source") throw new Error("paddle_probe_arguments_invalid");
  const editionId = values.get("edition-id");
  const ingestionRunId = values.get("ingestion-run-id");
  const expectedSourceFingerprint = values.get("expected-source-fingerprint");
  const expectedAuditFingerprint = values.get("expected-audit-fingerprint");
  const privateRoot = values.get("private-root");
  const engineRoot = values.get("engine-root");
  const pageNumbers = parsePages(values.get("pages"));
  if (!UUID.test(editionId ?? "") || !UUID.test(ingestionRunId ?? "")
    || !SHA256.test(expectedSourceFingerprint ?? "") || !SHA256.test(expectedAuditFingerprint ?? "")
    || !privateRoot || !engineRoot || !isAbsolute(privateRoot) || !isAbsolute(engineRoot)
    || resolve(privateRoot) !== privateRoot || resolve(engineRoot) !== engineRoot) {
    throw new Error("paddle_probe_scope_invalid");
  }
  if (pageNumbers.length < 1 || pageNumbers.length > 25) throw new Error("paddle_probe_pages_invalid");
  return { mode, editionId: editionId!, ingestionRunId: ingestionRunId!, expectedSourceFingerprint: expectedSourceFingerprint!,
    expectedAuditFingerprint: expectedAuditFingerprint!, pageNumbers, privateRoot, engineRoot };
}

export async function runPaddlePageBatch(
  pages: Array<{ pageNumber: number; png: Buffer; imageSha256: string }>,
  provider: {
    recognize(input: { png: Buffer; imageSha256: string }): Promise<PaddleLayoutOcrResult>;
    diagnose(input: { png: Buffer; imageSha256: string }): Promise<PaddleDiagnosticResult>;
  },
): Promise<{
  recognized: Array<{ pageNumber: number; result: PaddleLayoutOcrResult; diagnostic: PaddleDiagnosticResult }>;
  failures: Array<{ pageNumber: number; reasonCode: string; diagnostic?: PaddleDiagnosticResult }>;
}> {
  const recognized = [];
  const failures: Array<{ pageNumber: number; reasonCode: string; diagnostic?: PaddleDiagnosticResult }> = [];
  for (const page of pages) {
    const input = { png: page.png, imageSha256: page.imageSha256 };
    let diagnostic: PaddleDiagnosticResult | undefined;
    try {
      diagnostic = await provider.diagnose(input);
      recognized.push({ pageNumber: page.pageNumber, result: await provider.recognize(input), diagnostic });
    } catch (error) {
      failures.push({ pageNumber: page.pageNumber, reasonCode: stablePaddleFailureCode(error),
        ...(diagnostic ? { diagnostic } : {}) });
    }
  }
  return { recognized, failures };
}

export async function runPaddleFullInventoryPageBatch(
  pages: Array<{ pageNumber: number; pageId: string; pageContentHash: string; png: Buffer; imageSha256: string }>,
  provider: {
    processBatch(input: Array<{ pageNumber: number; pageId: string; pageContentHash: string;
      png: Buffer; imageSha256: string }>): Promise<PaddleBatchOutcome[]>;
  },
): Promise<{
  recognized: Array<{ pageNumber: number; result: PaddleLayoutOcrResult; diagnostic?: PaddleDiagnosticResult }>;
  failure?: { pageNumber: number; imageSha256: string; reasonCode: string; diagnostic?: PaddleDiagnosticResult };
}> {
  let outcomes: PaddleBatchOutcome[];
  try {
    outcomes = await provider.processBatch(pages);
  } catch (error) {
    const first = pages[0]!;
    return { recognized: [], failure: { pageNumber: first.pageNumber, imageSha256: first.imageSha256,
      reasonCode: stablePaddleFailureCode(error) } };
  }
  const recognized = [];
  for (const outcome of outcomes) {
    if (outcome.outcome === "failed") {
      return { recognized, failure: { pageNumber: outcome.pageNumber, imageSha256: outcome.imageSha256,
        reasonCode: stablePaddleFailureCode(new Error(outcome.reasonCode)),
        ...(outcome.diagnostic ? { diagnostic: outcome.diagnostic } : {}) } };
    }
    if (!Array.isArray(outcome.result.regions) || !Array.isArray(outcome.result.lines)) {
      return { recognized, failure: { pageNumber: outcome.pageNumber, imageSha256: outcome.imageSha256,
        reasonCode: "paddle_runner_batch_result_invalid" } };
    }
    const strictZero = outcome.result.regions.length === 0 && outcome.result.lines.length === 0;
    if (strictZero && !outcome.diagnostic) {
      return { recognized, failure: { pageNumber: outcome.pageNumber, imageSha256: outcome.imageSha256,
        reasonCode: "paddle_runner_diagnostic_required" } };
    }
    if (!strictZero && outcome.diagnostic) {
      return { recognized, failure: { pageNumber: outcome.pageNumber, imageSha256: outcome.imageSha256,
        reasonCode: "paddle_runner_diagnostic_unexpected" } };
    }
    recognized.push({ pageNumber: outcome.pageNumber, result: outcome.result,
      ...(outcome.diagnostic ? { diagnostic: outcome.diagnostic } : {}) });
  }
  return { recognized };
}

async function main(): Promise<void> {
  const split = splitOperatorTargetArgs(process.argv.slice(2), { requireSupabase: true });
  const args = parsePaddleLayoutProbeArgs(split.remaining);
  assertOperatorAuthorization(split.target, { mutates: false, expectedAuditFingerprint: args.expectedAuditFingerprint,
    ...(args.mode === "single-source" ? { expectedSourceFingerprint: args.expectedSourceFingerprint } : {}) });
  const databaseUrl = process.env.DATABASE_URL;
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!databaseUrl || !supabaseUrl || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("operator_environment_required");
  }
  if (split.target.target === "local") {
    assertLocalRemediationDatabaseTarget(databaseUrl);
    assertLocalRemediationSupabaseTarget(supabaseUrl);
  } else {
    assertRemoteConnectionEndpoint(databaseUrl, split.target);
    assertRemoteSupabaseEndpoint(supabaseUrl, split.target);
  }
  const remoteDatabase = split.target.target === "remote"
    ? await resolveAndPinRemotePostgresEndpoint(databaseUrl, split.target)
    : undefined;
  const database = remoteDatabase
    ? await connectVerifiedRemotePostgresClient(remoteDatabase.connectionConfig, split.target as Extract<typeof split.target, { target: "remote" }>)
    : new pg.Client({ connectionString: databaseUrl });
  if (!remoteDatabase) await database.connect();
  try {
    if (split.target.target === "local") {
      const connection = (database as unknown as { connectionParameters: { host: string; port: number; database: string } })
        .connectionParameters;
      assertResolvedLocalRemediationDatabaseTarget(connection);
    }
    const auditFingerprint = await readSystemCertificationCorpusFingerprint(database);
    if (auditFingerprint !== args.expectedAuditFingerprint) throw new Error("operator_expected_audit_fingerprint_changed");
    if (args.mode === "full-inventory") {
      await runPaddleFullInventory(database, supabaseUrl, split.target.target, args);
      return;
    }
    if (args.mode === "full-inventory-manifest-preview") {
      const frozen = await loadFrozenFullInventory(database, args.expectedAuditFingerprint);
      const manifest = buildPaddleFullInventoryManifest(frozen.map((item) =>
        sourceManifestInput(item.scope, item.inventory.pages)));
      console.log(JSON.stringify(summarizePaddleFullInventoryManifestPreview(manifest)));
      return;
    }
    const scope = await loadCatalogRemediationScope(database, args.editionId, args.ingestionRunId);
    if (scope.sourceFingerprint !== args.expectedSourceFingerprint) throw new Error("operator_expected_source_fingerprint_changed");
    if (args.pageNumbers.some((page) => page > scope.pageCount)) throw new Error("paddle_probe_pages_invalid");
    const inventory = await loadCatalogRemediationInventory(database, scope);
    const pinned = split.target.target === "remote" ? await resolveAndPinRemoteHttpsOrigin(supabaseUrl) : undefined;
    const service = createServiceSupabase(pinned ? { fetch: pinned.fetch } : {});
    const source = await service.storage.from(BUCKET).download(scope.sourceStoragePath);
    if (source.error || !source.data) throw new Error("catalog_source_pdf_download_failed");
    const sourcePdf = Buffer.from(await source.data.arrayBuffer());
    const renderer = await probePdfPageRendererReadiness();
    const rendered = await renderVerifiedPdfPages(sourcePdf, {
      expectedBytes: exactSafeByteCount(scope.sourceFileSizeBytes), expectedSha256: scope.sourceFileSha256,
      pageCount: scope.pageCount, privateRoot: args.privateRoot, pageNumbers: args.pageNumbers,
      expectedRendererVersionHash: renderer.rendererVersionHash,
    });
    const runnerPath = fileURLToPath(new URL("./paddle-sgk-infer.py", import.meta.url));
    const provider = await createPaddleLayoutOcrProvider({ engineRoot: args.engineRoot, runnerPath });
    const { recognized, failures } = await runPaddlePageBatch(rendered.pages, provider);
    const byPage = new Map(recognized.map((item) => [item.pageNumber, item.result]));
    const pages: CatalogRemediationPage[] = inventory.pages.map((page) => {
      const result = byPage.get(page.pageNumber);
      const anchor = result ? inferPaddlePrintedPageAnchor(result) : null;
      return { id: page.id, pageNumber: page.pageNumber,
        printedPageLabel: anchor === null ? page.printedPageLabel : String(anchor),
        contentHash: page.contentHash, trustedText: page.trustedText,
        lines: result ? paddleOcrLinesForCatalog(result) : [] };
    });
    const evidence = collectExistingCatalogLocatorEvidence(pages, inventory.lessons, "native_ocr");
    const strict = inferCatalogRemediation({ pageCount: scope.pageCount, pages, lessons: inventory.lessons,
      instructionalPageEnd: inventory.instructionalPageEnd });
    const summary = summarizePaddleLayoutOcrResults(recognized.map((item) => item.result));
    const failureReasonCounts = failures.reduce<Record<string, number>>((counts, failure) => ({ ...counts,
      [failure.reasonCode]: (counts[failure.reasonCode] ?? 0) + 1 }), {});
    console.log(JSON.stringify({ editionId: scope.editionId, ingestionRunId: scope.ingestionRunId,
      pageCount: scope.pageCount, probedPageCount: recognized.length,
      requestedPageCount: rendered.pages.length, failedPageCount: failures.length,
      failureReasonCounts, failedPages: failures.map((failure) => failure.pageNumber),
      paddlePageCount: summary.pageCount, regionCounts: summary.regionCounts,
      recognizedLineCount: summary.recognizedLineCount, fallbackLineCount: summary.fallbackLineCount,
      directAnchorCount: summary.directAnchorCount,
      uniqueLessonRowCount: evidence.lessons.filter((lesson) => lesson.matches.length === 1).length,
      multiMatchLessonRowCount: evidence.lessons.filter((lesson) => lesson.matches.length > 1).length,
      tocCandidateCount: evidence.tocCandidates?.length ?? 0,
      strictStatus: failures.length > 0 ? "ambiguous" : strict.status,
      strictReasonCode: failures.length > 0 ? "paddle_page_failed"
        : strict.status === "ambiguous" ? strict.reasonCode : null,
      mappedLessonCount: failures.length === 0 && strict.status === "accepted" ? strict.ranges.length : 0,
      rawDiagnostics: recognized.map((item) => ({ pageNumber: item.pageNumber, ...item.diagnostic })),
      failedDiagnostics: failures.flatMap((item) => item.diagnostic
        ? [{ pageNumber: item.pageNumber, reasonCode: item.reasonCode, ...item.diagnostic }] : []),
      engineHash: provider.engineHash, modelManifestHash: provider.modelManifestHash,
      configHash: provider.configHash, rendererVersionHash: renderer.rendererVersionHash,
      targetIdentityVerified: true }));
  } finally {
    await database.end();
  }
}

async function runPaddleFullInventory(
  database: pg.Client,
  supabaseUrl: string,
  target: "local" | "remote",
  args: PaddleFullInventoryProbeArgs,
): Promise<void> {
  const frozen = await loadFrozenFullInventory(database, args.expectedAuditFingerprint);
  const manifest = buildPaddleFullInventoryManifest(frozen.map((item) => sourceManifestInput(item.scope, item.inventory.pages)));
  const renderer = await probePdfPageRendererReadiness();
  const runnerPath = fileURLToPath(new URL("./paddle-sgk-infer.py", import.meta.url));
  const provider = await createPaddleLayoutOcrProvider({ engineRoot: args.engineRoot, runnerPath });
  const checkpointScope = {
    expectedAuditFingerprint: args.expectedAuditFingerprint,
    expectedSourceCount: args.expectedSourceCount,
    expectedSourceManifestHash: args.expectedSourceManifestHash,
    manifest,
    engineHash: provider.engineHash,
    modelManifestHash: provider.modelManifestHash,
    configHash: provider.configHash,
    rendererVersionHash: renderer.rendererVersionHash,
    operatorVersionHash: buildPaddleFullInventoryOperatorVersionHash({
      headingMatcherVersionHash: CATALOG_OCR_HEADING_MATCHER_VERSION_HASH,
      printedPageLineAnchorVersionHash: PADDLE_PRINTED_PAGE_LINE_ANCHOR_VERSION_HASH,
    }),
  };
  const pinned = target === "remote" ? await resolveAndPinRemoteHttpsOrigin(supabaseUrl) : undefined;
  const service = createServiceSupabase(pinned ? { fetch: pinned.fetch } : {});
  const bySource = new Map(frozen.map((item) => [sourceManifestKey(sourceManifestInput(item.scope, item.inventory.pages)), item]));

  await withPaddleFullInventoryCheckpointLock(args.checkpointFile, async () => {
    let checkpoint = await loadPaddleFullInventoryCheckpoint(args.checkpointFile, checkpointScope);
    const selection = selectPaddleFullInventoryBatch(checkpoint, args.limit);
    if (!selection) {
      const final = await finalizePaddleFullInventoryCheckpointAfterRevalidation(checkpoint,
        async () => assertFullInventorySnapshotCurrent(database, args.expectedAuditFingerprint, manifest));
      console.log(JSON.stringify({ mode: "full_inventory_dry_run",
        ...final, targetIdentityVerified: true }));
      return;
    }
    const manifestSource = manifest.sources[selection.sourceIndex]!;
    const frozenSource = bySource.get(sourceManifestKey(manifestSource));
    if (!frozenSource) throw new Error("paddle_full_inventory_source_identity_changed");

    const currentScope = await loadCatalogRemediationScope(
      database, manifestSource.editionId, manifestSource.ingestionRunId,
    );
    const currentInventory = await loadCatalogRemediationInventory(database, currentScope);
    const currentManifestSource = buildPaddleFullInventoryManifest([
      sourceManifestInput(currentScope, currentInventory.pages),
    ]).sources[0]!;
    if (JSON.stringify(currentManifestSource) !== JSON.stringify(manifestSource)) {
      throw new Error("paddle_full_inventory_source_identity_changed");
    }
    const currentAudit = await readSystemCertificationCorpusFingerprint(database);
    if (currentAudit !== args.expectedAuditFingerprint) throw new Error("operator_expected_audit_fingerprint_changed");

    const source = await service.storage.from(BUCKET).download(currentScope.sourceStoragePath);
    if (source.error || !source.data) throw new Error("catalog_source_pdf_download_failed");
    const sourcePdf = Buffer.from(await source.data.arrayBuffer());
    const rendered = await renderVerifiedPdfPages(sourcePdf, {
      expectedBytes: exactSafeByteCount(currentScope.sourceFileSizeBytes),
      expectedSha256: currentScope.sourceFileSha256,
      pageCount: currentScope.pageCount,
      privateRoot: args.privateRoot,
      pageNumbers: selection.pageNumbers,
      expectedRendererVersionHash: renderer.rendererVersionHash,
    });
    const outcome = await runPaddleFullInventoryPageBatch(rendered.pages.map((page) => {
      const expected = manifestSource.pages[page.pageNumber - 1];
      if (!expected) throw new Error("paddle_full_inventory_page_identity_changed");
      return { ...page, pageId: expected.pageId, pageContentHash: expected.pageContentHash };
    }), provider);
    const recognized = outcome.recognized;
    const recognizedByPage = new Map(recognized.map((item) => [item.pageNumber, item.result]));
    const paddleLineAnchors = recognized.flatMap(({ pageNumber, result }) => {
      const expected = manifestSource.pages[pageNumber - 1];
      if (!expected) throw new Error("paddle_full_inventory_page_identity_changed");
      const anchor = buildPaddlePrintedPageLineAnchor(result, {
        physicalPageNumber: pageNumber, pageId: expected.pageId, pageContentHash: expected.pageContentHash,
      });
      return anchor ? [anchor] : [];
    });
    const catalogPages: CatalogRemediationPage[] = currentInventory.pages.map((page) => {
      const result = recognizedByPage.get(page.pageNumber);
      return { id: page.id, pageNumber: page.pageNumber,
        printedPageLabel: page.printedPageLabel,
        contentHash: page.contentHash, trustedText: page.trustedText,
        lines: result ? paddleOcrLinesForCatalog(result) : [] };
    });
    const locatorEvidence = collectExistingCatalogLocatorEvidence(
      catalogPages, currentInventory.lessons, "native_ocr", [], [], paddleLineAnchors,
    );
    const renderedByPage = new Map(rendered.pages.map((page) => [page.pageNumber, page]));
    if (recognized.length > 0) {
      checkpoint = appendPaddleFullInventoryBatch(checkpoint, {
        sourceIndex: selection.sourceIndex,
        pages: recognized.map(({ pageNumber }) => {
          const expected = manifestSource.pages[pageNumber - 1];
          const renderedPage = renderedByPage.get(pageNumber);
          if (!expected || !renderedPage) throw new Error("paddle_full_inventory_page_identity_changed");
          return { ...expected, imageSha256: renderedPage.imageSha256 };
        }),
        locatorEvidence,
      });
    }
    if (outcome.failure) {
      const expected = manifestSource.pages[outcome.failure.pageNumber - 1];
      if (!expected) throw new Error("paddle_full_inventory_page_identity_changed");
      checkpoint = recordPaddleFullInventoryFailure(checkpoint, {
        sourceIndex: selection.sourceIndex,
        page: { ...expected, imageSha256: outcome.failure.imageSha256 },
        failureCode: outcome.failure.reasonCode,
        diagnostic: outcome.failure.diagnostic
          ? summarizePaddleFullInventoryDiagnostic(outcome.failure.diagnostic) : null,
      });
      await persistPaddleFullInventoryCheckpointAfterRevalidation(args.checkpointFile, checkpoint,
        async () => assertSourceSnapshotCurrent(database, args.expectedAuditFingerprint, manifestSource));
      const attempt = checkpoint.failures.filter((failure) => failure.sourceIndex === selection.sourceIndex
        && failure.pageNumber === outcome.failure!.pageNumber).length;
      console.log(JSON.stringify({ mode: "full_inventory_dry_run", complete: false,
        outcome: "failed", sourceIndex: selection.sourceIndex, pageNumber: outcome.failure.pageNumber,
        failureCode: outcome.failure.reasonCode, attempt, maximumAttempts: 2,
        completedPageCount: checkpoint.sources[selection.sourceIndex]?.pages.length ?? 0,
        pageCount: manifestSource.pageCount, completedSourceCount: checkpoint.nextSourceIndex,
        sourceCount: checkpoint.manifest.sourceCount, sourceManifestHash: checkpoint.sourceManifestHash,
        targetIdentityVerified: true }));
      throw new Error("paddle_full_inventory_page_failed");
    }
    if (recognized.length !== selection.pageNumbers.length) throw new Error("paddle_full_inventory_page_failed");
    await persistPaddleFullInventoryCheckpointAfterRevalidation(args.checkpointFile, checkpoint,
      async () => assertSourceSnapshotCurrent(database, args.expectedAuditFingerprint, manifestSource));
    const complete = checkpoint.nextSourceIndex === checkpoint.manifest.sourceCount;
    const finalEvidence = complete
      ? await finalizePaddleFullInventoryCheckpointAfterRevalidation(checkpoint,
        async () => assertFullInventorySnapshotCurrent(database, args.expectedAuditFingerprint, manifest))
      : undefined;
    console.log(JSON.stringify({
      mode: "full_inventory_dry_run",
      complete,
      sourceIndex: selection.sourceIndex,
      processedPageCount: selection.pageNumbers.length,
      completedPageCount: checkpoint.sources[selection.sourceIndex]!.pages.length,
      pageCount: manifestSource.pageCount,
      completedSourceCount: checkpoint.nextSourceIndex,
      sourceCount: checkpoint.manifest.sourceCount,
      sourceManifestHash: checkpoint.sourceManifestHash,
      ...(finalEvidence ? { finalEvidence } : {}),
      targetIdentityVerified: true,
    }));
  });
}

async function assertFullInventorySnapshotCurrent(
  database: pg.Client,
  expectedAuditFingerprint: string,
  expectedManifest: ReturnType<typeof buildPaddleFullInventoryManifest>,
): Promise<void> {
  const current = await loadFrozenFullInventory(database, expectedAuditFingerprint);
  const manifest = buildPaddleFullInventoryManifest(current.map((item) =>
    sourceManifestInput(item.scope, item.inventory.pages)));
  if (JSON.stringify(manifest) !== JSON.stringify(expectedManifest)) {
    throw new Error("paddle_full_inventory_source_manifest_changed");
  }
}

async function assertSourceSnapshotCurrent(
  database: pg.Client,
  expectedAuditFingerprint: string,
  expectedSource: ReturnType<typeof buildPaddleFullInventoryManifest>["sources"][number],
): Promise<void> {
  await database.query("begin isolation level repeatable read read only");
  try {
    const before = await readSystemCertificationCorpusFingerprint(database);
    if (before !== expectedAuditFingerprint) throw new Error("operator_expected_audit_fingerprint_changed");
    const scope = await loadCatalogRemediationScope(database, expectedSource.editionId, expectedSource.ingestionRunId);
    const inventory = await loadCatalogRemediationInventory(database, scope);
    const current = buildPaddleFullInventoryManifest([sourceManifestInput(scope, inventory.pages)]).sources[0]!;
    if (JSON.stringify(current) !== JSON.stringify(expectedSource)) {
      throw new Error("paddle_full_inventory_source_identity_changed");
    }
    const after = await readSystemCertificationCorpusFingerprint(database);
    if (after !== expectedAuditFingerprint) throw new Error("operator_expected_audit_fingerprint_changed");
    await database.query("commit");
  } catch (error) {
    await database.query("rollback").catch(() => undefined);
    throw error;
  }
}

type FrozenFullInventorySource = {
  scope: CatalogRemediationScope;
  inventory: Awaited<ReturnType<typeof loadCatalogRemediationInventory>>;
};

async function loadFrozenFullInventory(
  database: pg.Client,
  expectedAuditFingerprint: string,
): Promise<FrozenFullInventorySource[]> {
  await database.query("begin isolation level repeatable read read only");
  try {
    const before = await readSystemCertificationCorpusFingerprint(database);
    if (before !== expectedAuditFingerprint) throw new Error("operator_expected_audit_fingerprint_changed");
    const scopes: CatalogRemediationScope[] = [];
    let total: number | undefined;
    while (total === undefined || scopes.length < total) {
      const page = await listPaddleFullInventoryScopes(database, { offset: scopes.length, limit: 25 });
      if (total === undefined) total = page.total;
      if (page.total !== total || page.scopes.length === 0) {
        throw new Error("paddle_full_inventory_source_manifest_changed");
      }
      scopes.push(...page.scopes);
    }
    if (scopes.length !== total) throw new Error("paddle_full_inventory_source_manifest_changed");
    const frozen: FrozenFullInventorySource[] = [];
    for (const scope of scopes) {
      frozen.push({ scope, inventory: await loadCatalogRemediationInventory(database, scope) });
    }
    const after = await readSystemCertificationCorpusFingerprint(database);
    if (after !== expectedAuditFingerprint) throw new Error("operator_expected_audit_fingerprint_changed");
    await database.query("commit");
    return frozen;
  } catch (error) {
    await database.query("rollback").catch(() => undefined);
    throw error;
  }
}

function sourceManifestInput(
  scope: CatalogRemediationScope,
  pages: Awaited<ReturnType<typeof loadCatalogRemediationInventory>>["pages"],
): PaddleFullInventorySourceInput {
  return {
    editionId: scope.editionId,
    fileId: scope.fileId,
    ingestionRunId: scope.ingestionRunId,
    preparationRunId: scope.preparationRunId,
    sourceFingerprint: scope.sourceFingerprint,
    sourceFileSha256: scope.sourceFileSha256,
    sourceFileSizeBytes: scope.sourceFileSizeBytes,
    pageCount: scope.pageCount,
    pages: pages.map((page) => ({ pageNumber: page.pageNumber, pageId: page.id,
      pageContentHash: page.contentHash })),
  };
}

function sourceManifestKey(source: Pick<PaddleFullInventorySourceInput,
"editionId" | "fileId" | "ingestionRunId" | "preparationRunId">): string {
  return [source.editionId, source.fileId, source.ingestionRunId, source.preparationRunId].join("|");
}

function parsePages(value: string | undefined): number[] {
  if (!value) return [];
  const raw = value.split(",");
  if (raw.some((item) => !/^[1-9][0-9]*$/u.test(item))) throw new Error("paddle_probe_pages_invalid");
  const pages = raw.map(Number);
  if (pages.some((page) => !Number.isSafeInteger(page) || page > 10_000)) throw new Error("paddle_probe_pages_invalid");
  return [...new Set(pages)].sort((left, right) => left - right);
}
function parsePositiveInteger(value: string | undefined): number | null {
  if (!value || !/^[1-9][0-9]*$/u.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}
function isCanonicalAbsolute(value: string): boolean {
  return isAbsolute(value) && resolve(value) === value;
}
function exactSafeByteCount(value: string): number {
  if (!/^[1-9][0-9]*$/u.test(value)) throw new Error("catalog_remediation_byte_count_invalid");
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new Error("catalog_remediation_byte_count_invalid");
  return parsed;
}
function stablePaddleFailureCode(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  return normalizePaddleFullInventoryFailureCode(message);
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  void main().catch((error) => {
    console.error(contentFreeOperatorError(error, "probe_sgk_paddle_layout_failed"));
    process.exitCode = 1;
  });
}
