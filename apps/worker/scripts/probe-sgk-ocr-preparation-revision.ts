/** Exact-source, content-free and read-only OCR preparation revision probe. */
import { createHash } from "node:crypto";
import { execFile as execFileCallback } from "node:child_process";
import { lstat, readFile, realpath } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

import pg from "pg";
import { readSystemCertificationCorpusFingerprint } from "@soanday/db";

import { createServiceSupabase } from "../src/supabase.js";
import type { SgkAiPreparationAsset, SgkAiPreparationPage } from "../src/textbooks/ai-preparation.js";
import { loadCatalogRemediationScope } from "../src/textbooks/catalog-remediation-operator.js";
import { probePdfPageRendererReadiness, preprocessVerifiedPdfPageForOcr,
  probePrintedPageCropperReadiness, renderVerifiedPdfPages,
  type PdfPageRenderResult } from "../src/textbooks/catalog-remediation-source.js";
import {
  adaptTesseractOcrPreparationResult,
  computeOcrRevisionPageFingerprint,
  diagnosePaddleOcrPreparationProjection,
  evaluateOcrPreparationRevisionCanary,
  projectPaddleOcrPreparationPage,
  projectPaddleProseLineSegments,
  quarantineOcrProseProjectionPage,
  selectOcrPreparationProfile,
  type OcrPreparationLessonRange,
  type OcrPreparationPageProjection,
  type OcrPreparationProjectionEvidence,
  type OcrPreparationProjectionDiagnostic,
  type OcrProseProjectionPageOutcome,
} from "../src/textbooks/ocr-preparation-revision.js";
import { createPaddleLayoutOcrProvider,
  summarizePaddleLayoutOcrResults } from "../src/textbooks/paddle-layout-ocr-adapter.js";
import { createNativeTesseractOcrProvider, type NativeTesseractModel } from "../src/textbooks/native-tesseract-ocr.js";
import {
  assertLocalRemediationDatabaseTarget,
  assertLocalRemediationSupabaseTarget,
  assertResolvedLocalRemediationDatabaseTarget,
} from "../src/textbooks/system-remediation.js";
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
const execFile = promisify(execFileCallback);
const SHA256 = /^[a-f0-9]{64}$/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const TESSERACT_VERSION = "5.5.2";
const TESSERACT_BINARY_SHA256 = "6855d30ee1e9e97de11a58624973d2c7eb115a050df64fc3ba88b4077e153997";
const MAGICK_VERSION = "7.1.2-15";
const MAGICK_BINARY_SHA256 = "4c67bdc85d8e67ead09557f213d72de3371e61d62c961b7511eb301cb5b9e298";
const TESSERACT_MODELS: readonly NativeTesseractModel[] = Object.freeze([
  { filename: "vie.traineddata", bytes: 531_275,
    sha256: "79df64caf7bcfb2a27df5042ecb6121e196eada34da774956995747636d5bfa1" },
  { filename: "eng.traineddata", bytes: 4_113_088,
    sha256: "7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2" },
]);

export type OcrPreparationRevisionProbeArgs = {
  editionId: string;
  fileId: string;
  ingestionRunId: string;
  preparationRunId: string;
  expectedSourceFingerprint: string;
  expectedSourceFileSha256: string;
  expectedPageInventoryHash: string;
  expectedAuditFingerprint: string;
  expectedBlockedLessonCount: number;
  pageNumbers: number[];
  privateRoot: string;
  engineRoot: string;
  ocrEngine: "paddle" | "tesseract";
  projectionMode: "whole-page" | "prose-segments";
  tesseractModelRoot: string | null;
  sourceDownloadTimeoutMs: number;
  totalBatchTimeoutMs: number;
};

type RevisionPageRow = {
  id: string;
  pdfPageNumber: number;
  contentHash: string;
  rawText: string;
  normalizedText: string;
  ocrUsed: boolean;
  ocrConfidence: string | null;
  assetReviewCurrent: boolean;
  pageWidth: string | null;
  pageHeight: string | null;
  assets: SgkAiPreparationAsset[];
};

export function parseOcrPreparationRevisionProbeArgs(argv: string[]): OcrPreparationRevisionProbeArgs {
  const allowed = new Set([
    "edition-id", "file-id", "ingestion-run-id", "preparation-run-id",
    "expected-source-fingerprint", "expected-source-file-sha256", "expected-page-inventory-hash",
    "expected-audit-fingerprint", "expected-blocked-lesson-count", "pages", "private-root", "engine-root",
    "ocr-engine", "projection-mode", "tesseract-model-root", "source-download-timeout-ms", "total-batch-timeout-ms",
  ]);
  const values = new Map<string, string>();
  for (const flag of argv) {
    const match = /^--([a-z0-9-]+)=(.+)$/u.exec(flag);
    if (!match || !allowed.has(match[1]!) || values.has(match[1]!)) {
      throw new Error("ocr_revision_probe_arguments_invalid");
    }
    values.set(match[1]!, match[2]!);
  }
  const pageNumbers = parsePages(values.get("pages"));
  const expectedBlockedLessonCount = parsePositiveInteger(values.get("expected-blocked-lesson-count"));
  const privateRoot = values.get("private-root");
  const engineRoot = values.get("engine-root");
  const ocrEngine = values.get("ocr-engine") ?? "paddle";
  const projectionMode = values.get("projection-mode") ?? "whole-page";
  const tesseractModelRoot = values.get("tesseract-model-root") ?? null;
  const sourceDownloadTimeoutMs = parseBoundedTimeout(values.get("source-download-timeout-ms"), 120_000);
  const totalBatchTimeoutMs = parseBoundedTimeout(values.get("total-batch-timeout-ms"), 360_000);
  const result = {
    editionId: values.get("edition-id") ?? "",
    fileId: values.get("file-id") ?? "",
    ingestionRunId: values.get("ingestion-run-id") ?? "",
    preparationRunId: values.get("preparation-run-id") ?? "",
    expectedSourceFingerprint: values.get("expected-source-fingerprint") ?? "",
    expectedSourceFileSha256: values.get("expected-source-file-sha256") ?? "",
    expectedPageInventoryHash: values.get("expected-page-inventory-hash") ?? "",
    expectedAuditFingerprint: values.get("expected-audit-fingerprint") ?? "",
    expectedBlockedLessonCount,
    pageNumbers,
    privateRoot: privateRoot ?? "",
    engineRoot: engineRoot ?? "",
    ocrEngine: ocrEngine as "paddle" | "tesseract",
    projectionMode: projectionMode as "whole-page" | "prose-segments",
    tesseractModelRoot,
    sourceDownloadTimeoutMs,
    totalBatchTimeoutMs,
  };
  if (![result.editionId, result.fileId, result.ingestionRunId, result.preparationRunId].every((value) => UUID.test(value))
    || ![result.expectedSourceFingerprint, result.expectedSourceFileSha256, result.expectedPageInventoryHash,
      result.expectedAuditFingerprint].every((value) => SHA256.test(value))
    || pageNumbers.length < 1 || pageNumbers.length > 25 || expectedBlockedLessonCount < 1
    || !privateRoot || !engineRoot || !isAbsolute(privateRoot) || !isAbsolute(engineRoot)
    || resolve(privateRoot) !== privateRoot || resolve(engineRoot) !== engineRoot
    || (ocrEngine !== "paddle" && ocrEngine !== "tesseract")
    || (projectionMode !== "whole-page" && projectionMode !== "prose-segments")
    || (projectionMode === "prose-segments" && ocrEngine !== "paddle")
    || sourceDownloadTimeoutMs < 10_000 || sourceDownloadTimeoutMs > 300_000
    || totalBatchTimeoutMs < 30_000 || totalBatchTimeoutMs > 900_000
    || sourceDownloadTimeoutMs >= totalBatchTimeoutMs
    || (ocrEngine === "tesseract" && (!tesseractModelRoot || !isAbsolute(tesseractModelRoot)
      || resolve(tesseractModelRoot) !== tesseractModelRoot))
    || (ocrEngine === "paddle" && tesseractModelRoot !== null)) {
    throw new Error("ocr_revision_probe_scope_invalid");
  }
  return result;
}

export async function runOcrProbeWithTimeout<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  reasonCode: "ocr_revision_source_download_timeout" | "ocr_revision_batch_timeout",
): Promise<T> {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1
    || (reasonCode !== "ocr_revision_source_download_timeout" && reasonCode !== "ocr_revision_batch_timeout")) {
    throw new Error("ocr_revision_probe_timeout_invalid");
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await Promise.race([
      operation(controller.signal),
      new Promise<never>((_resolve, reject) => controller.signal.addEventListener(
        "abort", () => reject(new Error(reasonCode)), { once: true },
      )),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function main(): Promise<void> {
  const split = splitOperatorTargetArgs(process.argv.slice(2), { requireSupabase: true });
  const args = parseOcrPreparationRevisionProbeArgs(split.remaining);
  const batchDeadline = Date.now() + args.totalBatchTimeoutMs;
  assertOperatorAuthorization(split.target, { mutates: false,
    expectedAuditFingerprint: args.expectedAuditFingerprint,
    expectedSourceFingerprint: args.expectedSourceFingerprint, sourceScoped: true });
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
    const scope = await loadCatalogRemediationScope(database, args.editionId, args.ingestionRunId);
    if (scope.fileId !== args.fileId || scope.preparationRunId !== args.preparationRunId
      || scope.sourceFingerprint !== args.expectedSourceFingerprint
      || scope.sourceFileSha256 !== args.expectedSourceFileSha256) {
      throw new Error("ocr_revision_probe_source_identity_changed");
    }
    if (args.pageNumbers.some((pageNumber) => pageNumber > scope.pageCount)) {
      throw new Error("ocr_revision_probe_pages_invalid");
    }
    const pages = await loadRevisionPages(database, args);
    const currentPageInventoryHash = pageInventoryHash(pages);
    if (currentPageInventoryHash !== args.expectedPageInventoryHash) {
      throw new Error("ocr_revision_probe_page_inventory_changed");
    }
    const lessons = await loadBlockedLessons(database, args);
    if (lessons.length !== args.expectedBlockedLessonCount
      || args.pageNumbers.some((pageNumber) => !lessons.some((lesson) => (
        pageNumber >= lesson.pageStart && pageNumber <= lesson.pageEnd
      )))) {
      throw new Error("ocr_revision_probe_lesson_scope_changed");
    }

    assertOcrProbeDeadline(batchDeadline);
    const pinned = split.target.target === "remote" ? await resolveAndPinRemoteHttpsOrigin(supabaseUrl) : undefined;
    const remainingBatchMs = Math.max(1, batchDeadline - Date.now());
    const sourcePdf = await runOcrProbeWithTimeout(async (batchSignal) => await runOcrProbeWithTimeout(
      async (sourceSignal) => {
        const baseFetch = pinned?.fetch ?? globalThis.fetch;
        const boundedFetch: typeof fetch = async (input, init) => await baseFetch(input, {
          ...init,
          signal: AbortSignal.any([batchSignal, sourceSignal,
            ...(init?.signal ? [init.signal] : [])]),
        });
        const service = createServiceSupabase({ fetch: boundedFetch });
        const source = await service.storage.from(BUCKET).download(scope.sourceStoragePath);
        if (source.error || !source.data) throw new Error("catalog_source_pdf_download_failed");
        return Buffer.from(await source.data.arrayBuffer());
      }, args.sourceDownloadTimeoutMs, "ocr_revision_source_download_timeout"),
    remainingBatchMs, "ocr_revision_batch_timeout");
    assertOcrProbeDeadline(batchDeadline);
    const renderer = await probePdfPageRendererReadiness();
    const rendered = await renderVerifiedPdfPages(sourcePdf, {
      expectedBytes: exactSafeByteCount(scope.sourceFileSizeBytes), expectedSha256: scope.sourceFileSha256,
      pageCount: scope.pageCount, privateRoot: args.privateRoot, pageNumbers: args.pageNumbers,
      expectedRendererVersionHash: renderer.rendererVersionHash,
    });
    assertOcrProbeDeadline(batchDeadline);
    if (args.ocrEngine === "tesseract") {
      await runTesseractRevisionProbe({ args, scope, pages, lessons, rendered,
        rendererVersionHash: renderer.rendererVersionHash, currentPageInventoryHash });
      return;
    }
    const runnerPath = fileURLToPath(new URL("./paddle-sgk-infer.py", import.meta.url));
    const provider = await createPaddleLayoutOcrProvider({ engineRoot: args.engineRoot, runnerPath });
    assertOcrProbeDeadline(batchDeadline);
    if (args.projectionMode === "prose-segments") {
      await runPaddleProseSegmentProbe({ args, scope, pages, lessons, rendered, provider,
        rendererVersionHash: renderer.rendererVersionHash, currentPageInventoryHash, batchDeadline });
      return;
    }
    const pageByNumber = new Map(pages.map((page) => [page.pdfPageNumber, page]));
    const projectedPages: SgkAiPreparationPage[] = [];
    const acceptedEvidence: OcrPreparationProjectionEvidence[] = [];
    const diagnosticEvidence: OcrPreparationProjectionDiagnostic[] = [];
    const rejectionReasonCounts: Record<string, number> = {};
    const rejectedPageNumbers: number[] = [];
    for (const render of rendered.pages) {
      assertOcrProbeDeadline(batchDeadline);
      const current = pageByNumber.get(render.pageNumber);
      if (!current) throw new Error("ocr_revision_probe_page_mapping_changed");
      try {
        const result = await provider.recognize({ png: render.png, imageSha256: render.imageSha256 });
        const identity = {
          expectedRenderImageSha256: render.imageSha256,
          expectedEngineHash: provider.engineHash,
          expectedModelManifestHash: provider.modelManifestHash,
          expectedConfigHash: provider.configHash,
          expectedCurrentPageContentHash: current.contentHash,
          sourcePageWidth: exactPositiveNumber(current.pageWidth),
          sourcePageHeight: exactPositiveNumber(current.pageHeight),
        };
        const diagnostic = diagnosePaddleOcrPreparationProjection(toPreparationPage(current), result, identity);
        diagnosticEvidence.push(diagnostic);
        if (!diagnostic.accepted) {
          rejectionReasonCounts[diagnostic.reasonCode!] = (rejectionReasonCounts[diagnostic.reasonCode!] ?? 0) + 1;
          rejectedPageNumbers.push(render.pageNumber);
          continue;
        }
        const projected = projectPaddleOcrPreparationPage(toPreparationPage(current), result, identity);
        projectedPages.push(projected.page);
        acceptedEvidence.push(projected.evidence);
      } catch (error) {
        const reason = stableOcrProjectionFailureCode(error);
        rejectionReasonCounts[reason] = (rejectionReasonCounts[reason] ?? 0) + 1;
        rejectedPageNumbers.push(render.pageNumber);
      }
    }
    const evidenceSummary = summarizeProjectionEvidence(acceptedEvidence);
    const diagnosticSummary = summarizeProjectionDiagnostics(diagnosticEvidence);
    const baseSummary = {
      mode: "dry-run", editionId: args.editionId, fileId: args.fileId, ingestionRunId: args.ingestionRunId,
      preparationRunId: args.preparationRunId, requestedPageCount: args.pageNumbers.length,
      acceptedPageCount: projectedPages.length, rejectedPageCount: rejectedPageNumbers.length,
      rejectedPageNumbers, rejectionReasonCounts, blockedLessonCount: lessons.length,
      sourcePageCount: pages.length, currentPageInventoryHash, sourceFileSha256: scope.sourceFileSha256,
      currentSourceFingerprint: scope.sourceFingerprint,
      renderEvidenceHash: sha256(rendered.pages.map((page) => `${page.pageNumber}:${page.imageSha256}`).join(",")),
      rendererVersionHash: renderer.rendererVersionHash,
      engineHash: provider.engineHash, modelManifestHash: provider.modelManifestHash, configHash: provider.configHash,
      ...evidenceSummary, targetIdentityVerified: true, sourceIdentityVerified: true,
      ...diagnosticSummary,
    };
    if (rejectedPageNumbers.length > 0) {
      console.log(JSON.stringify({ ...baseSummary, status: "rejected",
        preTrustedLessonCount: 0, postTrustedLessonCount: 0,
        preProhibitedDebtLessonCount: lessons.length, postProhibitedDebtLessonCount: lessons.length,
        strictlyImproved: false }));
      process.exitCode = 2;
      return;
    }
    const currentPages = pages.map(toPreparationPage);
    const result = evaluateOcrPreparationRevisionCanary({
      sourceFileSha256: scope.sourceFileSha256,
      currentSourceFingerprint: scope.sourceFingerprint,
      expectedCurrentPageFingerprint: computeOcrRevisionPageFingerprint(scope.sourceFileSha256, currentPages),
      currentPages, projectedPages, lessonRanges: lessons,
    });
    console.log(JSON.stringify({ ...baseSummary, status: "accepted", ...result }));
  } finally {
    await database.end();
  }
}

async function runPaddleProseSegmentProbe(input: {
  args: OcrPreparationRevisionProbeArgs;
  scope: { sourceFileSha256: string; sourceFingerprint: string };
  pages: RevisionPageRow[];
  lessons: OcrPreparationLessonRange[];
  rendered: PdfPageRenderResult;
  provider: Awaited<ReturnType<typeof createPaddleLayoutOcrProvider>>;
  rendererVersionHash: string;
  currentPageInventoryHash: string;
  batchDeadline: number;
}): Promise<void> {
  const pageByNumber = new Map(input.pages.map((page) => [page.pdfPageNumber, page]));
  const pageEvidence: ReturnType<typeof projectPaddleProseLineSegments>[] = [];
  const pageOutcomes: OcrProseProjectionPageOutcome[] = [];
  const results: Awaited<ReturnType<typeof input.provider.recognize>>[] = [];
  const failureReasonCounts: Record<string, number> = {};
  for (const render of input.rendered.pages) {
      assertOcrProbeDeadline(input.batchDeadline);
      const current = pageByNumber.get(render.pageNumber);
      if (!current) throw new Error("ocr_revision_probe_page_mapping_changed");
      try {
        const recognized = await input.provider.recognize({ png: render.png, imageSha256: render.imageSha256 });
        results.push(recognized);
        const projection = projectPaddleProseLineSegments(toPreparationPage(current), recognized, {
          expectedRenderImageSha256: render.imageSha256,
          expectedEngineHash: input.provider.engineHash,
          expectedModelManifestHash: input.provider.modelManifestHash,
          expectedConfigHash: input.provider.configHash,
          expectedCurrentPageContentHash: current.contentHash,
          sourcePageWidth: exactPositiveNumber(current.pageWidth),
          sourcePageHeight: exactPositiveNumber(current.pageHeight),
        });
        pageEvidence.push(projection);
        pageOutcomes.push({ status: "completed", projection });
      } catch (error) {
        const reason = stableOcrProjectionFailureCode(error).replace(/^ocr_revision_/u, "ocr_prose_");
        failureReasonCounts[reason] = (failureReasonCounts[reason] ?? 0) + 1;
        pageOutcomes.push(quarantineOcrProseProjectionPage({
          pageNumber: current.pdfPageNumber,
          pageIdentityHash: sha256(`${current.id}:${current.pdfPageNumber}:${current.contentHash}`),
          currentPageContentHash: current.contentHash,
          renderImageSha256: render.imageSha256,
          engineHash: input.provider.engineHash,
          modelManifestHash: input.provider.modelManifestHash,
          configHash: input.provider.configHash,
          reasonCode: reason,
        }));
      }
  }
  assertOcrProbeDeadline(input.batchDeadline);
  const layout = summarizePaddleLayoutOcrResults(results);
  const rejectionReasonCounts: Record<string, number> = {};
  for (const page of pageEvidence) {
    for (const [reason, count] of Object.entries(page.rejectionReasonCounts)) {
      rejectionReasonCounts[reason] = (rejectionReasonCounts[reason] ?? 0) + count;
    }
  }
  const summary = {
    mode: "dry-run",
    projectionMode: "prose-segments",
    requestedPageCount: input.args.pageNumbers.length,
    completedPageCount: pageEvidence.length,
    failedPageCount: input.args.pageNumbers.length - pageEvidence.length,
    failureReasonCounts,
    blockedLessonCount: input.lessons.length,
    acceptedSegmentCount: pageEvidence.reduce((sum, page) => sum + page.acceptedSegmentCount, 0),
    rejectedSegmentCount: pageEvidence.reduce((sum, page) => sum + page.rejectedSegmentCount, 0),
    rejectionReasonCounts,
    coverageBucketCounts: countBy(pageEvidence.map((page) => page.coverageBucket)),
    layoutRegionCounts: layout.regionCounts,
    recognizedLineCount: layout.recognizedLineCount,
    fallbackLineCount: layout.fallbackLineCount,
    directAnchorCount: layout.directAnchorCount,
    formulaRegionCount: layout.regionCounts.formula ?? 0,
    currentPageInventoryHash: input.currentPageInventoryHash,
    sourceFileSha256: input.scope.sourceFileSha256,
    currentSourceFingerprint: input.scope.sourceFingerprint,
    renderEvidenceHash: sha256(input.rendered.pages
      .map((page) => `${page.pageNumber}:${page.imageSha256}`).join(",")),
    rendererVersionHash: input.rendererVersionHash,
    engineHash: input.provider.engineHash,
    modelManifestHash: input.provider.modelManifestHash,
    configHash: input.provider.configHash,
    targetIdentityVerified: true,
    sourceIdentityVerified: true,
    pageEvidence, pageOutcomes,
  };
  console.log(JSON.stringify(summary));
  if (summary.failedPageCount > 0) process.exitCode = 2;
}

async function runTesseractRevisionProbe(input: {
  args: OcrPreparationRevisionProbeArgs;
  scope: { sourceFileSha256: string; sourceFingerprint: string };
  pages: RevisionPageRow[];
  lessons: OcrPreparationLessonRange[];
  rendered: PdfPageRenderResult;
  rendererVersionHash: string;
  currentPageInventoryHash: string;
}): Promise<void> {
  const modelRoot = await assertTesseractModelRoot(input.args.tesseractModelRoot);
  const readiness = await probeTesseractRevisionReadiness();
  const cropper = await probePrintedPageCropperReadiness();
  if (cropper.cropperVersion !== MAGICK_VERSION
    || cropper.cropperBinarySha256 !== MAGICK_BINARY_SHA256) {
    throw new Error("ocr_revision_preprocess_tool_changed");
  }
  const engineHash = sha256(`native-tesseract-ocr-revision-v1|${readiness.version}|${readiness.binarySha256}`);
  const modelManifestHash = sha256(TESSERACT_MODELS
    .map((model) => `${model.filename}:${model.bytes}:${model.sha256}`).join("|"));
  const rawProfileHash = sha256(`ocr-page-preprocess-v1|raw|${input.rendererVersionHash}`);
  const profileDefinitions = [
    { variant: "raw" as const, psm: 3 as const, preprocessHash: rawProfileHash },
    { variant: "raw" as const, psm: 6 as const, preprocessHash: rawProfileHash },
    { variant: "gray_contrast_2x" as const, psm: 3 as const, preprocessHash: "" },
    { variant: "gray_contrast_2x" as const, psm: 6 as const, preprocessHash: "" },
  ];
  const providers = new Map<3 | 6, ReturnType<typeof createNativeTesseractOcrProvider>>();
  for (const psm of [3, 6] as const) {
    providers.set(psm, createNativeTesseractOcrProvider({ command: readiness.command,
      model: TESSERACT_MODELS[0], auxiliaryModels: [TESSERACT_MODELS[1]!], language: "vie+eng",
      modelDirectory: modelRoot, tempRoot: input.args.privateRoot, pageSegmentationMode: psm }));
  }
  const pageByNumber = new Map(input.pages.map((page) => [page.pdfPageNumber, page]));
  const projectedPages: SgkAiPreparationPage[] = [];
  const acceptedEvidence: OcrPreparationProjectionEvidence[] = [];
  const diagnosticEvidence: OcrPreparationProjectionDiagnostic[] = [];
  const rejectionReasonCounts: Record<string, number> = {};
  const profileFailureReasonCounts: Record<string, number> = {};
  const selectedProfileHashCounts: Record<string, number> = {};
  const rejectedPageNumbers: number[] = [];
  let acceptedProfileProjectionCount = 0;
  try {
    for (const render of input.rendered.pages) {
      const current = pageByNumber.get(render.pageNumber);
      if (!current) throw new Error("ocr_revision_probe_page_mapping_changed");
      const enhanced = await preprocessVerifiedPdfPageForOcr(render, {
        privateRoot: input.args.privateRoot, expectedImageSha256: render.imageSha256,
        expectedCropperVersionHash: cropper.cropperVersionHash, readiness: cropper,
      });
      const variants = new Map<"raw" | "gray_contrast_2x", {
        png: Buffer; imageSha256: string; profileHash: string;
      }>([
        ["raw", { png: render.png, imageSha256: render.imageSha256, profileHash: rawProfileHash }],
        ["gray_contrast_2x", enhanced],
      ]);
      const candidates: Parameters<typeof selectOcrPreparationProfile>[0][number][] = [];
      for (const profile of profileDefinitions) {
        const variant = variants.get(profile.variant);
        if (!variant) throw new Error("ocr_revision_profile_inventory_invalid");
        const preprocessHash = profile.variant === "raw" ? profile.preprocessHash : variant.profileHash;
        const profileHash = sha256(`ocr-revision-tesseract-profile-v1|${engineHash}|${modelManifestHash}`
          + `|lang:vie+eng|oem:1|psm:${profile.psm}|preprocess:${preprocessHash}`);
        let projection: OcrPreparationPageProjection | null = null;
        try {
          const dimensions = pngDimensions(variant.png);
          const pageWidth = exactPositiveNumber(current.pageWidth);
          const pageHeight = exactPositiveNumber(current.pageHeight);
          const result = await providers.get(profile.psm)!.recognize({ png: variant.png, pageWidth, pageHeight,
            pixelWidth: dimensions.width, pixelHeight: dimensions.height, scale: dimensions.width / pageWidth });
          const adapted = adaptTesseractOcrPreparationResult(result, {
            imageSha256: variant.imageSha256, pixelWidth: dimensions.width, pixelHeight: dimensions.height,
            engineHash, modelManifestHash, configHash: profileHash,
          });
          const identity = { expectedRenderImageSha256: variant.imageSha256, expectedEngineHash: engineHash,
            expectedModelManifestHash: modelManifestHash, expectedConfigHash: profileHash,
            expectedCurrentPageContentHash: current.contentHash, sourcePageWidth: pageWidth, sourcePageHeight: pageHeight };
          const diagnostic = diagnosePaddleOcrPreparationProjection(toPreparationPage(current), adapted, identity);
          diagnosticEvidence.push(diagnostic);
          if (diagnostic.accepted) {
            projection = projectPaddleOcrPreparationPage(toPreparationPage(current), adapted, identity);
            acceptedProfileProjectionCount += 1;
          } else {
            profileFailureReasonCounts[diagnostic.reasonCode!] =
              (profileFailureReasonCounts[diagnostic.reasonCode!] ?? 0) + 1;
          }
        } catch (error) {
          const reason = stableOcrProjectionFailureCode(error);
          profileFailureReasonCounts[reason] = (profileFailureReasonCounts[reason] ?? 0) + 1;
        }
        candidates.push({ profileHash, projection });
      }
      const selection = selectOcrPreparationProfile(candidates);
      if (!selection.accepted) {
        rejectionReasonCounts[selection.reasonCode] = (rejectionReasonCounts[selection.reasonCode] ?? 0) + 1;
        rejectedPageNumbers.push(render.pageNumber);
        continue;
      }
      projectedPages.push(selection.projection.page);
      acceptedEvidence.push(selection.projection.evidence);
      selectedProfileHashCounts[selection.selectedProfileHash] =
        (selectedProfileHashCounts[selection.selectedProfileHash] ?? 0) + 1;
    }
  } finally {
    await Promise.all([...providers.values()].map((provider) => provider.close()));
  }
  const profileInventoryHash = sha256(profileDefinitions.map((profile) => `${profile.variant}:${profile.psm}`).join("|"));
  const baseSummary = {
    mode: "dry-run", ocrEngine: "tesseract", editionId: input.args.editionId, fileId: input.args.fileId,
    ingestionRunId: input.args.ingestionRunId, preparationRunId: input.args.preparationRunId,
    requestedPageCount: input.args.pageNumbers.length, evaluatedProfileCount: input.args.pageNumbers.length * 4,
    acceptedProfileProjectionCount, acceptedPageCount: projectedPages.length,
    rejectedPageCount: rejectedPageNumbers.length, rejectedPageNumbers, rejectionReasonCounts,
    profileFailureReasonCounts, selectedProfileHashCounts, blockedLessonCount: input.lessons.length,
    sourcePageCount: input.pages.length, currentPageInventoryHash: input.currentPageInventoryHash,
    sourceFileSha256: input.scope.sourceFileSha256, currentSourceFingerprint: input.scope.sourceFingerprint,
    renderEvidenceHash: sha256(input.rendered.pages.map((page) => `${page.pageNumber}:${page.imageSha256}`).join(",")),
    rendererVersionHash: input.rendererVersionHash, engineHash, modelManifestHash,
    configHash: profileInventoryHash, cropperVersionHash: cropper.cropperVersionHash,
    ...summarizeProjectionEvidence(acceptedEvidence), ...summarizeProjectionDiagnostics(diagnosticEvidence),
    targetIdentityVerified: true, sourceIdentityVerified: true,
  };
  if (rejectedPageNumbers.length > 0) {
    console.log(JSON.stringify({ ...baseSummary, status: "rejected", preTrustedLessonCount: 0,
      postTrustedLessonCount: 0, preProhibitedDebtLessonCount: input.lessons.length,
      postProhibitedDebtLessonCount: input.lessons.length, strictlyImproved: false }));
    process.exitCode = 2;
    return;
  }
  const currentPages = input.pages.map(toPreparationPage);
  const result = evaluateOcrPreparationRevisionCanary({ sourceFileSha256: input.scope.sourceFileSha256,
    currentSourceFingerprint: input.scope.sourceFingerprint,
    expectedCurrentPageFingerprint: computeOcrRevisionPageFingerprint(input.scope.sourceFileSha256, currentPages),
    currentPages, projectedPages, lessonRanges: input.lessons });
  console.log(JSON.stringify({ ...baseSummary, status: "accepted", ...result }));
}

async function assertTesseractModelRoot(value: string | null): Promise<string> {
  if (!value) throw new Error("ocr_revision_tesseract_model_root_invalid");
  const resolved = await realpath(value);
  const rootMetadata = await lstat(value);
  if (resolved !== resolve(value) || !rootMetadata.isDirectory() || rootMetadata.isSymbolicLink()
    || (rootMetadata.mode & 0o077) !== 0) {
    throw new Error("ocr_revision_tesseract_model_root_invalid");
  }
  for (const model of TESSERACT_MODELS) {
    const path = join(resolved, model.filename);
    const metadata = await lstat(path);
    if (!metadata.isFile() || metadata.isSymbolicLink() || (metadata.mode & 0o077) !== 0
      || metadata.size !== model.bytes || sha256(await readFile(path)) !== model.sha256) {
      throw new Error("ocr_revision_tesseract_model_changed");
    }
  }
  return resolved;
}

async function probeTesseractRevisionReadiness(): Promise<{ command: string; version: string; binarySha256: string }> {
  const located = await execFile("which", ["tesseract"], { encoding: "utf8", maxBuffer: 16_384, timeout: 10_000 });
  const locatedPath = String(located.stdout).trim();
  if (!isAbsolute(locatedPath) || locatedPath.includes("\n")) throw new Error("ocr_revision_tesseract_path_invalid");
  const command = await realpath(locatedPath);
  const metadata = await lstat(command);
  const binarySha256 = sha256(await readFile(command));
  if (!metadata.isFile() || metadata.isSymbolicLink() || binarySha256 !== TESSERACT_BINARY_SHA256) {
    throw new Error("ocr_revision_tesseract_binary_changed");
  }
  const versionOutput = await execFile(command, ["--version"], { encoding: "utf8", maxBuffer: 16_384, timeout: 10_000 });
  const match = /^tesseract\s+([0-9][0-9A-Za-z.+-]*)/u.exec(String(versionOutput.stdout));
  if (!match || match[1] !== TESSERACT_VERSION) throw new Error("ocr_revision_tesseract_version_changed");
  return { command, version: match[1], binarySha256 };
}

function pngDimensions(png: Buffer): { width: number; height: number } {
  if (png.length < 24 || png.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a"
    || png.subarray(12, 16).toString("ascii") !== "IHDR") {
    throw new Error("ocr_revision_render_png_invalid");
  }
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  if (width < 1 || height < 1 || width > 20_000 || height > 20_000) {
    throw new Error("ocr_revision_render_png_invalid");
  }
  return { width, height };
}

async function loadRevisionPages(client: pg.Client, args: OcrPreparationRevisionProbeArgs): Promise<RevisionPageRow[]> {
  const result = await client.query<RevisionPageRow>(
    `select page.id, page.pdf_page_number as "pdfPageNumber", page.content_hash as "contentHash",
            page.raw_text as "rawText", page.normalized_text as "normalizedText",
            page.ocr_used as "ocrUsed", page.ocr_confidence::text as "ocrConfidence",
            nullif(page.layout->>'width','') as "pageWidth",
            nullif(page.layout->>'height','') as "pageHeight",
            exists (
              select 1 from public.textbook_page_asset_reviews review
               where review.page_id=page.id and review.reviewed_page_content_hash=page.content_hash
                 and review.reviewed_rendered_image_sha256 is not distinct from page.rendered_image_sha256
            ) as "assetReviewCurrent",
            coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
              'assetType',asset.asset_type,'reviewStatus',asset.review_status
            ) order by asset.id) filter (where asset.id is not null),'[]'::jsonb) as assets
       from public.textbook_pages page
       left join public.textbook_assets asset on asset.page_id=page.id
      where page.edition_id=$1 and page.file_id=$2 and page.ingestion_run_id=$3
      group by page.id order by page.pdf_page_number,page.id`,
    [args.editionId, args.fileId, args.ingestionRunId],
  );
  if (result.rows.length < 1 || result.rows.length > 10_000) throw new Error("ocr_revision_probe_pages_missing");
  return result.rows;
}

async function loadBlockedLessons(
  client: pg.Client,
  args: OcrPreparationRevisionProbeArgs,
): Promise<OcrPreparationLessonRange[]> {
  const result = await client.query<{ lessonId: string; pageStart: number; pageEnd: number }>(
    `select lesson.id as "lessonId", lesson.page_start as "pageStart", lesson.page_end as "pageEnd"
       from public.textbook_lessons lesson
      where lesson.edition_id=$1
        and lesson.page_start <= $3 and lesson.page_end >= $2
        and not exists (
          select 1 from public.textbook_lesson_publications publication
           where publication.edition_id=lesson.edition_id and publication.lesson_id=lesson.id
             and publication.status='published'
        ) and not exists (
          select 1 from public.textbook_ai_prepared_chunks chunk
          join public.textbook_pages page on page.id=chunk.source_page_id
           where chunk.preparation_run_id=$4 and page.edition_id=$1 and page.file_id=$5
             and page.ingestion_run_id=$6
             and page.pdf_page_number between lesson.page_start and lesson.page_end
             and chunk.source_page_content_hash=page.content_hash
             and chunk.content_hash=pg_catalog.encode(extensions.digest(
               pg_catalog.convert_to(chunk.content,'utf8'),'sha256'),'hex')
             and chunk.retrieval_eligible and chunk.duplicate_of_chunk_index is null
             and not exists (
               select 1 from pg_catalog.unnest(chunk.quality_reasons) reason
                where reason not in ('formula_source_unreviewed','visual_source_unreviewed',
                  'soft_hyphen_removed','invisible_characters_removed','control_characters_removed')
             )
        )
        and not exists (
          select 1 from public.textbook_system_lesson_certifications header
           where header.edition_id=lesson.edition_id and header.lesson_id=lesson.id
             and header.status='certified'
             and private.textbook_system_certification_source_is_current(
               header.edition_id,header.lesson_id,header.file_id,header.ingestion_run_id,
               header.preparation_run_id,header.source_fingerprint,header.certification_version)
        )
      order by lesson.page_start,lesson.page_end,lesson.id`,
    [args.editionId, Math.min(...args.pageNumbers), Math.max(...args.pageNumbers),
      args.preparationRunId, args.fileId, args.ingestionRunId],
  );
  return result.rows;
}

function toPreparationPage(row: RevisionPageRow): SgkAiPreparationPage {
  const confidence = row.ocrConfidence === null ? null : Number(row.ocrConfidence);
  if (confidence !== null && (!Number.isFinite(confidence) || confidence < 0 || confidence > 1)) {
    throw new Error("ocr_revision_probe_page_confidence_invalid");
  }
  return { id: row.id, pdfPageNumber: row.pdfPageNumber, contentHash: row.contentHash,
    rawText: row.rawText, normalizedText: row.normalizedText, blocks: [], ocrUsed: row.ocrUsed,
    ocrConfidence: confidence, assets: row.assets, assetReviewCurrent: row.assetReviewCurrent };
}

function summarizeProjectionEvidence(evidence: OcrPreparationProjectionEvidence[]) {
  const confidenceBucketCounts: Record<string, number> = {};
  const similarityBucketCounts: Record<string, number> = {};
  for (const item of evidence) {
    confidenceBucketCounts[item.confidenceBucket] = (confidenceBucketCounts[item.confidenceBucket] ?? 0) + 1;
    similarityBucketCounts[item.similarityBucket] = (similarityBucketCounts[item.similarityBucket] ?? 0) + 1;
  }
  return { recognizedLineCount: evidence.reduce((sum, item) => sum + item.lineCount, 0),
    confidenceBucketCounts, similarityBucketCounts,
    formulaSignalsBefore: evidence.reduce((sum, item) => sum + item.formulaSignalsBefore, 0),
    formulaSignalsAfter: evidence.reduce((sum, item) => sum + item.formulaSignalsAfter, 0),
    numericSignalsBefore: evidence.reduce((sum, item) => sum + item.numericSignalsBefore, 0),
    numericSignalsAfter: evidence.reduce((sum, item) => sum + item.numericSignalsAfter, 0),
    projectionEvidenceHash: sha256(evidence.map((item) => item.evidenceHash).sort().join(",")) };
}

function summarizeProjectionDiagnostics(evidence: OcrPreparationProjectionDiagnostic[]) {
  const rawConfidenceBucketCounts = { below_strict: 0, accepted: 0, high: 0 };
  const rawSimilarityBucketCounts: Record<string, number> = {};
  const rawLengthRatioBucketCounts: Record<string, number> = {};
  for (const item of evidence) {
    rawConfidenceBucketCounts.below_strict += item.confidenceBucketCounts.below_strict;
    rawConfidenceBucketCounts.accepted += item.confidenceBucketCounts.accepted;
    rawConfidenceBucketCounts.high += item.confidenceBucketCounts.high;
    rawSimilarityBucketCounts[item.similarityBucket] = (rawSimilarityBucketCounts[item.similarityBucket] ?? 0) + 1;
    rawLengthRatioBucketCounts[item.lengthRatioBucket] = (rawLengthRatioBucketCounts[item.lengthRatioBucket] ?? 0) + 1;
  }
  return { rawRecognizedLineCount: evidence.reduce((sum, item) => sum + item.lineCount, 0),
    rawConfidenceBucketCounts, rawSimilarityBucketCounts, rawLengthRatioBucketCounts,
    rawFormulaSignalsBefore: evidence.reduce((sum, item) => sum + item.formulaSignalsBefore, 0),
    rawFormulaSignalsAfter: evidence.reduce((sum, item) => sum + item.formulaSignalsAfter, 0),
    rawNumericSignalsBefore: evidence.reduce((sum, item) => sum + item.numericSignalsBefore, 0),
    rawNumericSignalsAfter: evidence.reduce((sum, item) => sum + item.numericSignalsAfter, 0),
    diagnosticEvidenceHash: sha256(evidence.map((item) => item.diagnosticHash).sort().join(",")) };
}

function pageInventoryHash(pages: RevisionPageRow[]): string {
  return sha256([...pages].sort((left, right) => left.pdfPageNumber - right.pdfPageNumber || left.id.localeCompare(right.id))
    .map((page) => `${page.id}:${page.pdfPageNumber}:${page.contentHash}`).join(","));
}

function parsePages(value: string | undefined): number[] {
  if (!value) return [];
  const raw = value.split(",");
  if (raw.some((item) => !/^[1-9][0-9]*$/u.test(item))) throw new Error("ocr_revision_probe_pages_invalid");
  const values = [...new Set(raw.map(Number))].sort((left, right) => left - right);
  if (values.some((page) => !Number.isSafeInteger(page) || page > 10_000) || values.length > 25) {
    throw new Error("ocr_revision_probe_pages_invalid");
  }
  return values;
}
function parsePositiveInteger(value: string | undefined): number {
  if (!value || !/^[1-9][0-9]*$/u.test(value)) return 0;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed <= 1_000 ? parsed : 0;
}
function parseBoundedTimeout(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (!/^[1-9][0-9]*$/u.test(value)) return 0;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : 0;
}
function assertOcrProbeDeadline(deadline: number): void {
  if (!Number.isFinite(deadline) || Date.now() >= deadline) {
    throw new Error("ocr_revision_batch_timeout");
  }
}
function exactSafeByteCount(value: string): number {
  if (!/^[1-9][0-9]*$/u.test(value)) throw new Error("catalog_remediation_byte_count_invalid");
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new Error("catalog_remediation_byte_count_invalid");
  return parsed;
}
function exactPositiveNumber(value: string | null): number {
  if (!value) throw new Error("ocr_revision_probe_page_geometry_invalid");
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 20_000) {
    throw new Error("ocr_revision_probe_page_geometry_invalid");
  }
  return parsed;
}
export function stableOcrProjectionFailureCode(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  return /^(?:ocr_revision|ocr_prose|paddle)_[a-z0-9_]+$/u.test(message)
    ? message : "ocr_revision_inference_failed";
}
function countBy(values: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const value of values) counts[value] = (counts[value] ?? 0) + 1;
  return counts;
}
function sha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  void main().catch((error) => {
    console.error(contentFreeOperatorError(error, "probe_sgk_ocr_preparation_revision_failed"));
    process.exitCode = 1;
  });
}
