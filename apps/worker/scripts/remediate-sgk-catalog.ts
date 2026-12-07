/**
 * Deterministic, dry-run-first SGK lesson catalog remediation. Source text is
 * held only in memory/private exact temporary files and is never logged.
 */
import { createHash } from "node:crypto";
import { isAbsolute, dirname, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

import pg from "pg";
import { readSystemCertificationCorpusFingerprint } from "@soanday/db";

import { createServiceSupabase } from "../src/supabase.js";
import {
  applyCatalogRemediation,
  createCatalogRemediationResultHash,
  loadCatalogRemediationInventory,
  loadCatalogRemediationScope,
  type CatalogRemediationRenderEvidence,
} from "../src/textbooks/catalog-remediation-operator.js";
import {
  collectExistingCatalogLocatorEvidence,
  CATALOG_OCR_HEADING_MATCHER_VERSION_HASH,
  inferCatalogRemediation,
  inferExistingCatalogFromLocatorEvidence,
  mergeExistingCatalogLocatorEvidence,
  type CatalogExistingLocatorEvidence,
  type CatalogOcrMatcherDiagnostics,
  type CatalogRemediationPage,
} from "../src/textbooks/catalog-remediation-parser.js";
import {
  collectPrintedPageAnchorDiagnostic,
  type CatalogPrintedPageAnchorDiagnostic,
} from "../src/textbooks/catalog-printed-page-anchors.js";
import {
  assertVerifiedLocalRender,
  cropPrintedPageBands,
  extractPdfLayoutLines,
  probePdfPageRendererReadiness,
  probePdfTextLayoutReadiness,
  probePrintedPageCropperReadiness,
  renderVerifiedPdfPages,
} from "../src/textbooks/catalog-remediation-source.js";
import {
  createNativeTesseractOcrProvider,
  NATIVE_TESSERACT_CATALOG_TOC_PROFILE_HASH,
  NATIVE_TESSERACT_PRINTED_PAGE_PROFILE_HASH,
  NATIVE_TESSERACT_PRINTED_PAGE_PROFILE_HASHES,
} from "../src/textbooks/native-tesseract-ocr.js";
import type { OcrPageResult } from "../src/textbooks/tesseract-ocr.js";
import {
  assertExpectedSourceFingerprint,
  assertLocalRemediationDatabaseTarget,
  assertLocalRemediationSupabaseTarget,
  assertResolvedLocalRemediationDatabaseTarget,
  loadRemediationCheckpoint,
  writeRemediationCheckpoint,
  type CatalogRemediationCheckpointEvidence,
  type CatalogRemediationScanEvidence,
} from "../src/textbooks/system-remediation.js";
import { probeNativeTesseractReadiness } from "../src/textbooks/textbook-ocr-provider.js";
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

export type CatalogRemediationCliArgs = {
  mode: "dry-run" | "apply";
  editionId: string;
  ingestionRunId: string;
  ocrPageNumbers: number[];
  localRenderPageNumbers: number[];
  limit: number;
  expectedSourceFingerprint?: string;
  expectedAuditFingerprint?: string;
  checkpointFile: string;
  privateRoot: string;
};

export function parseCatalogRemediationCliArgs(argv: string[]): CatalogRemediationCliArgs {
  const values = new Map<string, string>();
  const allowed = new Set([
    "mode", "edition-id", "ingestion-run-id", "ocr-pages", "local-render-pages", "limit",
    "expected-source-fingerprint", "expected-audit-fingerprint", "checkpoint-file", "private-root",
  ]);
  for (const flag of argv) {
    const match = /^--([a-z-]+)=(.+)$/u.exec(flag);
    if (!match || !allowed.has(match[1]!) || values.has(match[1]!)) throw new Error("catalog_remediation_arguments_invalid");
    values.set(match[1]!, match[2]!);
  }
  const mode = values.get("mode") ?? "dry-run";
  const editionId = values.get("edition-id");
  const ingestionRunId = values.get("ingestion-run-id");
  const limit = parseInteger(values.get("limit") ?? "1");
  const expectedSourceFingerprint = values.get("expected-source-fingerprint");
  const expectedAuditFingerprint = values.get("expected-audit-fingerprint");
  const checkpointFile = values.get("checkpoint-file");
  const privateRoot = values.get("private-root");
  if ((mode !== "dry-run" && mode !== "apply") || !isUuid(editionId) || !isUuid(ingestionRunId)) {
    throw new Error("catalog_remediation_scope_invalid");
  }
  if (limit === null || limit < 1 || limit > 25) throw new Error("catalog_remediation_limit_invalid");
  const ocrPageNumbers = parsePages(values.get("ocr-pages"));
  const localRenderPageNumbers = parsePages(values.get("local-render-pages"));
  if (ocrPageNumbers.length > 0 && localRenderPageNumbers.length > 0) {
    throw new Error("catalog_remediation_render_sources_conflict");
  }
  if (ocrPageNumbers.length + localRenderPageNumbers.length > limit) {
    throw new Error("catalog_remediation_ocr_batch_too_large");
  }
  if (!checkpointFile || !privateRoot || !isAbsolute(checkpointFile) || !isAbsolute(privateRoot)
    || resolve(checkpointFile) !== checkpointFile || resolve(privateRoot) !== privateRoot
    || dirname(checkpointFile) !== privateRoot
    || !checkpointFile.startsWith(`${privateRoot}${sep}`)) throw new Error("catalog_remediation_private_paths_required");
  if (expectedSourceFingerprint !== undefined && !SHA256.test(expectedSourceFingerprint)) {
    throw new Error("catalog_remediation_source_fingerprint_invalid");
  }
  if (expectedAuditFingerprint !== undefined && !SHA256.test(expectedAuditFingerprint)) {
    throw new Error("catalog_remediation_audit_fingerprint_invalid");
  }
  if (mode === "apply" && (!expectedSourceFingerprint || !expectedAuditFingerprint)) {
    throw new Error("catalog_remediation_apply_fingerprints_required");
  }
  return { mode, editionId, ingestionRunId, ocrPageNumbers, localRenderPageNumbers,
    limit, checkpointFile, privateRoot,
    ...(expectedSourceFingerprint ? { expectedSourceFingerprint } : {}),
    ...(expectedAuditFingerprint ? { expectedAuditFingerprint } : {}) };
}

export function assertSequentialLocalRenderBatch(
  requested: number[],
  completed: number[],
  pageCount: number,
): void {
  const expectedStart = completed.length + 1;
  if (!Number.isSafeInteger(pageCount) || pageCount < 1 || requested.length < 1 || requested.length > 25
    || completed.some((page, index) => page !== index + 1)
    || requested.some((page, index) => page !== expectedStart + index || page > pageCount)) {
    throw new Error("catalog_remediation_local_render_batch_not_sequential");
  }
}

export function catalogLinesFromNativeOcr(recognized: OcrPageResult): CatalogRemediationPage["lines"] {
  if (!recognized.lineEvidence || recognized.lineEvidence.length === 0
    || !Number.isFinite(recognized.coordinateSpace.height) || recognized.coordinateSpace.height <= 0) {
    throw new Error("catalog_remediation_native_ocr_line_evidence_missing");
  }
  const heights = recognized.lineEvidence.map((line) => line.height).filter((height) => height > 0)
    .sort((left, right) => left - right);
  if (heights.length === 0) throw new Error("catalog_remediation_native_ocr_line_evidence_invalid");
  const middle = Math.floor(heights.length / 2);
  const medianHeight = heights.length % 2 === 1 ? heights[middle]!
    : (heights[middle - 1]! + heights[middle]!) / 2;
  return recognized.lineEvidence.map((line) => {
    const topRatio = line.y / recognized.coordinateSpace.height;
    if (!Number.isFinite(topRatio) || topRatio < 0 || topRatio > 1) {
      throw new Error("catalog_remediation_native_ocr_line_evidence_invalid");
    }
    return { text: line.text, source: "native_ocr" as const, confidence: line.confidence, topRatio,
      heightRatioToPageMedian: line.height / medianHeight,
      rightRatio: (line.x + line.width) / recognized.coordinateSpace.width };
  });
}

export function summarizeCatalogMatcherDiagnostics(diagnostics: CatalogOcrMatcherDiagnostics | undefined) {
  if (!diagnostics) return undefined;
  const candidates = diagnostics.lessons.flatMap((lesson) => lesson.bestCandidate ? [lesson.bestCandidate] : []);
  const count = (values: Array<string | number | boolean>) => values.reduce<Record<string, number>>((result, value) => {
    const key = String(value);
    result[key] = (result[key] ?? 0) + 1;
    return result;
  }, {});
  return {
    lessonCount: diagnostics.lessons.length,
    candidateCount: candidates.length,
    noCandidateCount: diagnostics.lessons.length - candidates.length,
    reasonCounts: count(candidates.map((candidate) => candidate.reasonCode)),
    editCountBuckets: count(candidates.map((candidate) => candidate.editCountBucket)),
    editRatioBuckets: count(candidates.map((candidate) => candidate.editRatioBucket)),
    tokenCoverageBuckets: count(candidates.map((candidate) => candidate.tokenCoverageBucket)),
    numericTokenMatchCounts: count(candidates.map((candidate) => candidate.numericTokenMatch)),
    yBuckets: count(candidates.map((candidate) => candidate.yBucket)),
    confidenceBuckets: count(candidates.map((candidate) => candidate.confidenceBucket)),
    lineHeightBuckets: count(candidates.map((candidate) => candidate.lineHeightBucket)),
    lineCountCounts: count(candidates.map((candidate) => candidate.lineCount)),
    structuralPrefixCounts: count(candidates.map((candidate) => candidate.structuralPrefixKind)),
  };
}

export function summarizePrintedPageAnchorDiagnostics(diagnostics: CatalogPrintedPageAnchorDiagnostic[]) {
  const count = (values: Array<string | number>) => values.reduce<Record<string, number>>((result, value) => {
    const key = String(value);
    result[key] = (result[key] ?? 0) + 1;
    return result;
  }, {});
  const candidates = diagnostics.flatMap((diagnostic) => diagnostic.candidates);
  const reasonCounts = diagnostics.reduce<Record<string, number>>((result, diagnostic) => {
    for (const [reason, value] of Object.entries(diagnostic.rejectReasonCounts)) {
      result[reason] = (result[reason] ?? 0) + value;
    }
    return result;
  }, {});
  return {
    pageCount: diagnostics.length,
    acceptedAnchorCount: diagnostics.filter((diagnostic) => diagnostic.acceptedAnchor !== null).length,
    candidateCount: candidates.length,
    candidateConfidenceBuckets: count(candidates.map((candidate) => candidate.confidenceBucket)),
    candidateBandCounts: count(candidates.map((candidate) => candidate.band)),
    reasonCounts,
  };
}

async function main(): Promise<void> {
  const split = splitOperatorTargetArgs(process.argv.slice(2), { requireSupabase: true });
  const args = parseCatalogRemediationCliArgs(split.remaining);
  assertOperatorAuthorization(split.target, {
    mutates: args.mode === "apply", sourceScoped: true,
    expectedAuditFingerprint: args.expectedAuditFingerprint,
    expectedSourceFingerprint: args.expectedSourceFingerprint,
  });
  if (split.target.target === "remote" && (!args.expectedAuditFingerprint || !args.expectedSourceFingerprint)) {
    throw new Error("operator_remote_expected_audit_and_source_fingerprints_required");
  }
  const databaseUrl = process.env.DATABASE_URL;
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!databaseUrl || !supabaseUrl || !process.env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("operator_environment_required");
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
  let ocrProvider: ReturnType<typeof createNativeTesseractOcrProvider> | undefined;
  const anchorOcrProviders = new Map<6 | 7 | 11, ReturnType<typeof createNativeTesseractOcrProvider>>();
  try {
    if (split.target.target === "local") {
      const connection = (database as unknown as { connectionParameters: { host: string; port: number; database: string } }).connectionParameters;
      assertResolvedLocalRemediationDatabaseTarget(connection);
    }
    const auditFingerprint = await readSystemCertificationCorpusFingerprint(database);
    if (args.expectedAuditFingerprint && auditFingerprint !== args.expectedAuditFingerprint) {
      throw new Error("operator_expected_audit_fingerprint_changed");
    }
    const scope = await loadCatalogRemediationScope(database, args.editionId, args.ingestionRunId);
    assertExpectedSourceFingerprint(scope.sourceFingerprint, args.expectedSourceFingerprint);
    const inventory = await loadCatalogRemediationInventory(database, scope);
    const poppler = await probePdfTextLayoutReadiness();
    const nativeOcr = await probeNativeTesseractReadiness();
    const pinned = split.target.target === "remote" ? await resolveAndPinRemoteHttpsOrigin(supabaseUrl) : undefined;
    const service = createServiceSupabase(pinned ? { fetch: pinned.fetch } : {});
    const source = await service.storage.from(BUCKET).download(scope.sourceStoragePath);
    if (source.error || !source.data) throw new Error("catalog_source_pdf_download_failed");
    const sourcePdf = Buffer.from(await source.data.arrayBuffer());
    const extracted = await extractPdfLayoutLines(sourcePdf, {
      expectedBytes: exactSafeByteCount(scope.sourceFileSizeBytes),
      expectedSha256: scope.sourceFileSha256,
      pageCount: scope.pageCount,
      privateRoot: args.privateRoot,
    });
    const pages: CatalogRemediationPage[] = inventory.pages.map((page, index) => ({
      id: page.id,
      pageNumber: page.pageNumber,
      printedPageLabel: page.printedPageLabel,
      contentHash: page.contentHash,
      trustedText: page.trustedText,
      lines: (extracted.pageLines[index] ?? []).map((text) => ({ text, source: "pdf_text" as const })),
    }));
    let result = inferCatalogRemediation({
      pageCount: scope.pageCount, pages, lessons: inventory.lessons,
      instructionalPageEnd: inventory.instructionalPageEnd,
    });
    const ocrProcessed: number[] = [];
    let renderEvidence: CatalogRemediationRenderEvidence[] = [];
    let localRendererVersionHash: string | null = null;
    let cropperVersionHash: string | null = null;
    let catalogScanEvidence: CatalogRemediationScanEvidence | undefined;
    let resumableCheckpoint: Awaited<ReturnType<typeof loadRemediationCheckpoint>> | undefined;
    const usesLocalScan = args.localRenderPageNumbers.length > 0
      || (args.mode === "apply" && args.ocrPageNumbers.length === 0);
    const emptyHash = sha256(Buffer.from(stableJson([])));
    if (usesLocalScan) {
      if (inventory.lessons.length === 0) throw new Error("catalog_remediation_zero_lesson_resume_unsupported");
      if (args.mode === "apply" && args.localRenderPageNumbers.length > 0) {
        throw new Error("catalog_remediation_apply_requires_completed_scan");
      }
      const renderer = await probePdfPageRendererReadiness();
      const cropper = await probePrintedPageCropperReadiness();
      localRendererVersionHash = renderer.rendererVersionHash;
      cropperVersionHash = cropper.cropperVersionHash;
      const matcherVersionHash = sha256(Buffer.from(stableJson({
        headingMatcher: CATALOG_OCR_HEADING_MATCHER_VERSION_HASH,
        tocProfile: NATIVE_TESSERACT_CATALOG_TOC_PROFILE_HASH,
        anchorProfile: NATIVE_TESSERACT_PRINTED_PAGE_PROFILE_HASH,
        anchorProfiles: NATIVE_TESSERACT_PRINTED_PAGE_PROFILE_HASHES,
        cropperVersionHash: cropper.cropperVersionHash,
      })));
      const preliminaryEvidence: CatalogRemediationCheckpointEvidence = {
        sourceFileSha256: scope.sourceFileSha256,
        extractorVersionHash: poppler.extractorVersionHash,
        modelSha256: nativeOcr.modelSha256,
        rendererVersionHash: renderer.rendererVersionHash,
        matcherVersionHash,
        renderedPageEvidenceHash: emptyHash,
        resultHash: emptyHash,
        reasonCode: null,
        acceptedRangeCount: 0,
      };
      resumableCheckpoint = await loadRemediationCheckpoint(args.checkpointFile, {
        operation: "catalog-remediate", editionId: scope.editionId, ingestionRunId: scope.ingestionRunId,
        sourceFingerprint: scope.sourceFingerprint, evidence: preliminaryEvidence,
      }, { requireExisting: args.mode === "apply", resumeCatalogScan: true });
      catalogScanEvidence = resumableCheckpoint.catalogScanEvidence ?? {
        version: 1,
        pages: [],
        locatorEvidence: collectExistingCatalogLocatorEvidence(pages, inventory.lessons, "native_ocr"),
      };
      assertCatalogScanInventory(catalogScanEvidence, inventory.pages);
      renderEvidence = catalogScanEvidence.pages.map((page) => ({
        pageNumber: page.pageNumber,
        source: "local_source_pdf",
        imageSha256: page.imageSha256,
        rendererVersionHash: renderer.rendererVersionHash,
      }));
      if (args.localRenderPageNumbers.length > 0) {
        assertSequentialLocalRenderBatch(
          args.localRenderPageNumbers, resumableCheckpoint.completedPageNumbers, scope.pageCount,
        );
        const rendered = await renderVerifiedPdfPages(sourcePdf, {
          expectedBytes: exactSafeByteCount(scope.sourceFileSizeBytes),
          expectedSha256: scope.sourceFileSha256,
          pageCount: scope.pageCount,
          pageNumbers: args.localRenderPageNumbers,
          privateRoot: args.privateRoot,
          expectedRendererVersionHash: renderer.rendererVersionHash,
        });
        ocrProvider = createNativeTesseractOcrProvider({ tempRoot: args.privateRoot, pageSegmentationMode: 4 });
        for (const pageSegmentationMode of [6, 7, 11] as const) {
          anchorOcrProviders.set(pageSegmentationMode, createNativeTesseractOcrProvider({
            tempRoot: args.privateRoot, pageSegmentationMode, characterWhitelist: "0123456789",
          }));
        }
        const pageEvidence: CatalogRemediationScanEvidence["pages"] = [];
        const printedPageAnchors: NonNullable<CatalogExistingLocatorEvidence["printedPageAnchors"]> = [];
        const printedPageAnchorDiagnostics: NonNullable<
          CatalogExistingLocatorEvidence["printedPageAnchorDiagnostics"]
        > = [];
        for (const renderedPage of rendered.pages) {
          assertVerifiedLocalRender(renderedPage);
          const page = inventory.pages[renderedPage.pageNumber - 1];
          if (!page || page.pageNumber !== renderedPage.pageNumber) {
            throw new Error("catalog_remediation_render_page_mapping_changed");
          }
          const geometry = pngGeometry(renderedPage.png);
          assertVerifiedLocalRender(renderedPage);
          const recognized = await ocrProvider.recognize({ png: renderedPage.png, ...geometry, scale: 1 });
          pages[renderedPage.pageNumber - 1]!.lines.push(...catalogLinesFromNativeOcr(recognized));
          const crops = await cropPrintedPageBands(renderedPage, {
            privateRoot: args.privateRoot,
            expectedImageSha256: renderedPage.imageSha256,
            expectedCropperVersionHash: cropper.cropperVersionHash,
            readiness: cropper,
          });
          const recognizedProfiles = [];
          for (const crop of crops) {
            const cropGeometry = pngGeometry(crop.png);
            for (const pageSegmentationMode of [6, 7, 11] as const) {
              const provider = anchorOcrProviders.get(pageSegmentationMode);
              if (!provider) throw new Error("catalog_printed_page_ocr_profile_missing");
              const recognizedCrop = await provider.recognize({ png: crop.png, ...cropGeometry, scale: 1 });
              const profileHash = sha256(Buffer.from(stableJson({
                version: 1, cropperVersionHash: cropper.cropperVersionHash, band: crop.band,
                variant: crop.variant,
                tesseractProfileHash: NATIVE_TESSERACT_PRINTED_PAGE_PROFILE_HASHES[pageSegmentationMode],
              })));
              recognizedProfiles.push({ band: crop.band, cropSha256: crop.cropSha256, profileHash,
                candidates: (recognizedCrop.lineEvidence ?? []).map((line) => ({
                  text: line.text, confidence: line.confidence,
                })) });
            }
          }
          const printedPageDiagnostic = collectPrintedPageAnchorDiagnostic({
            physicalPageNumber: page.pageNumber, pageId: page.id, pageContentHash: page.contentHash,
            renderImageSha256: renderedPage.imageSha256, cropperVersionHash: cropper.cropperVersionHash,
            ocrModelSha256: nativeOcr.modelSha256, profiles: recognizedProfiles,
          });
          printedPageAnchorDiagnostics.push(printedPageDiagnostic);
          if (printedPageDiagnostic.acceptedAnchor) printedPageAnchors.push(printedPageDiagnostic.acceptedAnchor);
          pageEvidence.push({ pageNumber: page.pageNumber, pageId: page.id,
            pageContentHash: page.contentHash, imageSha256: renderedPage.imageSha256 });
          renderEvidence.push({ pageNumber: page.pageNumber, source: "local_source_pdf",
            imageSha256: renderedPage.imageSha256, rendererVersionHash: renderer.rendererVersionHash });
          ocrProcessed.push(page.pageNumber);
        }
        const currentLocatorEvidence = collectExistingCatalogLocatorEvidence(
          pages, inventory.lessons, "native_ocr", printedPageAnchors, printedPageAnchorDiagnostics,
        );
        catalogScanEvidence = {
          version: 1,
          pages: [...catalogScanEvidence.pages, ...pageEvidence].sort((left, right) => left.pageNumber - right.pageNumber),
          locatorEvidence: mergeExistingCatalogLocatorEvidence(
            catalogScanEvidence.locatorEvidence, currentLocatorEvidence,
          ),
        };
      }
      const allLocatorEvidence = mergeExistingCatalogLocatorEvidence(
        collectExistingCatalogLocatorEvidence(pages, inventory.lessons, "pdf_text"),
        catalogScanEvidence.locatorEvidence,
      );
      result = inferExistingCatalogFromLocatorEvidence({
        pageCount: scope.pageCount, pages, lessons: inventory.lessons,
        instructionalPageEnd: inventory.instructionalPageEnd, evidence: allLocatorEvidence,
      });
    }
    if (result.status === "ambiguous" && args.ocrPageNumbers.length > 0) {
      ocrProvider = createNativeTesseractOcrProvider({ tempRoot: args.privateRoot, pageSegmentationMode: 4 });
      for (const pageNumber of args.ocrPageNumbers) {
        const page = inventory.pages[pageNumber - 1];
        if (!page || page.pageNumber !== pageNumber || !page.renderedImagePath
          || !page.renderedImageSha256 || !page.renderedImageSizeBytes) {
          throw new Error("catalog_remediation_render_identity_missing");
        }
        const download = await service.storage.from(BUCKET).download(page.renderedImagePath);
        if (download.error || !download.data) throw new Error("catalog_remediation_render_download_failed");
        const png = Buffer.from(await download.data.arrayBuffer());
        if (png.byteLength !== exactSafeByteCount(page.renderedImageSizeBytes)
          || sha256(png) !== page.renderedImageSha256) throw new Error("catalog_remediation_render_identity_changed");
        renderEvidence.push({
          pageNumber, source: "prepared_page", imageSha256: page.renderedImageSha256,
          rendererVersionHash: null,
        });
        const geometry = pngGeometry(png);
        const recognized = await ocrProvider.recognize({ png, ...geometry, scale: 1 });
        pages[pageNumber - 1]!.lines.push(...catalogLinesFromNativeOcr(recognized));
        ocrProcessed.push(pageNumber);
      }
      result = inferCatalogRemediation({
        pageCount: scope.pageCount, pages, lessons: inventory.lessons,
        instructionalPageEnd: inventory.instructionalPageEnd,
      });
    }
    const acceptedResult = result.status === "accepted" ? result : undefined;
    const ambiguousResult = result.status === "ambiguous" ? result : undefined;
    const base = acceptedResult ? {
      scope, pages: inventory.pages, lessons: inventory.lessons, result: acceptedResult,
      extractorVersionHash: poppler.extractorVersionHash,
      ocrModelSha256: nativeOcr.modelSha256,
      renderEvidence,
    } : undefined;
    const resultHash = base ? createCatalogRemediationResultHash(base) : sha256(Buffer.from(stableJson({
      version: 3, editionId: scope.editionId, fileId: scope.fileId,
      ingestionRunId: scope.ingestionRunId, preparationRunId: scope.preparationRunId,
      sourceFingerprint: scope.sourceFingerprint, sourceFileSha256: scope.sourceFileSha256,
      extractorVersionHash: poppler.extractorVersionHash, ocrModelSha256: nativeOcr.modelSha256,
      renderEvidence: [...renderEvidence].sort((left, right) => left.pageNumber - right.pageNumber),
      locatorEvidenceHash: sha256(Buffer.from(stableJson(catalogScanEvidence?.locatorEvidence ?? null))),
      pageIdentities: inventory.pages.map((page) => [page.id, page.pageNumber, page.contentHash]),
      lessonIdentities: inventory.lessons.map((lesson) => [lesson.id, sha256(Buffer.from(stableJson(lesson)))]),
      status: "ambiguous", reasonCode: ambiguousResult!.reasonCode,
    })));
    const evidence: CatalogRemediationCheckpointEvidence = {
      sourceFileSha256: scope.sourceFileSha256,
      extractorVersionHash: poppler.extractorVersionHash,
      modelSha256: nativeOcr.modelSha256,
      rendererVersionHash: localRendererVersionHash,
      matcherVersionHash: usesLocalScan ? sha256(Buffer.from(stableJson({
        headingMatcher: CATALOG_OCR_HEADING_MATCHER_VERSION_HASH,
        tocProfile: NATIVE_TESSERACT_CATALOG_TOC_PROFILE_HASH,
        anchorProfile: NATIVE_TESSERACT_PRINTED_PAGE_PROFILE_HASH,
        anchorProfiles: NATIVE_TESSERACT_PRINTED_PAGE_PROFILE_HASHES,
        cropperVersionHash,
      }))) : CATALOG_OCR_HEADING_MATCHER_VERSION_HASH,
      renderedPageEvidenceHash: sha256(Buffer.from(stableJson(catalogScanEvidence?.pages ?? renderEvidence))),
      resultHash,
      reasonCode: result.status === "ambiguous" ? result.reasonCode : null,
      acceptedRangeCount: result.status === "accepted" ? result.ranges.length : 0,
    };
    const checkpoint = usesLocalScan
      ? args.mode === "apply"
        ? await loadRemediationCheckpoint(args.checkpointFile, {
            operation: "catalog-remediate", editionId: scope.editionId, ingestionRunId: scope.ingestionRunId,
            sourceFingerprint: scope.sourceFingerprint, evidence,
          }, { requireExisting: true })
        : resumableCheckpoint!
      : await loadRemediationCheckpoint(args.checkpointFile, {
          operation: "catalog-remediate", editionId: scope.editionId, ingestionRunId: scope.ingestionRunId,
          sourceFingerprint: scope.sourceFingerprint, evidence,
        }, { requireExisting: args.mode === "apply" });
    if (args.mode === "dry-run") {
      await writeRemediationCheckpoint(args.checkpointFile, {
        key: checkpoint.key, operation: checkpoint.operation, editionId: checkpoint.editionId,
        ingestionRunId: checkpoint.ingestionRunId, sourceFingerprint: checkpoint.sourceFingerprint,
        completedPageNumbers: catalogScanEvidence?.pages.map((page) => page.pageNumber) ?? ocrProcessed,
        evidence, ...(catalogScanEvidence ? { catalogScanEvidence } : {}),
      });
    } else {
      if (!base || !acceptedResult) throw new Error(`catalog_remediation_${ambiguousResult!.reasonCode}`);
      if (catalogScanEvidence && catalogScanEvidence.pages.length !== scope.pageCount) {
        throw new Error("catalog_remediation_apply_requires_complete_scan");
      }
      const applied = await applyCatalogRemediation(database, {
        ...base, resultHash, expectedAuditFingerprint: args.expectedAuditFingerprint!,
      });
      await writeRemediationCheckpoint(args.checkpointFile, {
        key: checkpoint.key, operation: checkpoint.operation, editionId: checkpoint.editionId,
        ingestionRunId: checkpoint.ingestionRunId, sourceFingerprint: checkpoint.sourceFingerprint,
        completedPageNumbers: catalogScanEvidence?.pages.map((page) => page.pageNumber)
          ?? [...checkpoint.completedPageNumbers, ...ocrProcessed],
        evidence, ...(catalogScanEvidence ? { catalogScanEvidence } : {}),
      });
      console.log(JSON.stringify({
        mode: "applied", editionId: scope.editionId, ingestionRunId: scope.ingestionRunId,
        status: acceptedResult.status, rangeCount: acceptedResult.ranges.length, createdLessonCount: applied.createdLessonCount,
        locatorCounts: countLocators(acceptedResult.ranges.map((range) => range.locatorKind)),
        finalBoundaryKind: acceptedResult.finalBoundaryKind, resultHash, nextAuditFingerprint: applied.nextAuditFingerprint,
        ocrProcessedCount: ocrProcessed.length, localRenderCount: args.localRenderPageNumbers.length,
        targetIdentityVerified: true,
      }));
      return;
    }
    console.log(JSON.stringify({
      mode: "dry_run", editionId: scope.editionId, ingestionRunId: scope.ingestionRunId,
      status: result.status,
      ...(result.status === "ambiguous" ? { reasonCode: result.reasonCode } : {
        rangeCount: result.ranges.length,
        locatorCounts: countLocators(result.ranges.map((range) => range.locatorKind)),
        finalBoundaryKind: result.finalBoundaryKind,
      }),
      resultHash, ocrProcessedCount: ocrProcessed.length, localRenderCount: args.localRenderPageNumbers.length,
      completedPageCount: catalogScanEvidence?.pages.length ?? ocrProcessed.length,
      pageCount: scope.pageCount, scanComplete: catalogScanEvidence?.pages.length === scope.pageCount,
      ...(catalogScanEvidence?.locatorEvidence.matcherDiagnostics ? {
        matcherDiagnostics: summarizeCatalogMatcherDiagnostics(
          catalogScanEvidence.locatorEvidence.matcherDiagnostics,
        ),
      } : {}),
      printedPageAnchorCount: catalogScanEvidence?.locatorEvidence.printedPageAnchors?.length ?? 0,
      tocCandidateCount: catalogScanEvidence?.locatorEvidence.tocCandidates?.length ?? 0,
      ...(catalogScanEvidence?.locatorEvidence.printedPageAnchorDiagnostics ? {
        printedPageAnchorDiagnostics: summarizePrintedPageAnchorDiagnostics(
          catalogScanEvidence.locatorEvidence.printedPageAnchorDiagnostics,
        ),
      } : {}),
      popplerVersion: poppler.engineVersion, nativeOcrVersion: nativeOcr.engineVersion,
      targetIdentityVerified: true,
    }));
  } finally {
    await ocrProvider?.close();
    await Promise.all([...anchorOcrProviders.values()].map((provider) => provider.close()));
    await database.end();
  }
}

function countLocators(kinds: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const kind of kinds) counts[kind] = (counts[kind] ?? 0) + 1;
  return counts;
}

function pngGeometry(png: Buffer): { pageWidth: number; pageHeight: number; pixelWidth: number; pixelHeight: number } {
  const signature = "89504e470d0a1a0a";
  if (png.byteLength < 24 || png.subarray(0, 8).toString("hex") !== signature
    || png.subarray(12, 16).toString("ascii") !== "IHDR") throw new Error("catalog_remediation_render_format_invalid");
  const pixelWidth = png.readUInt32BE(16);
  const pixelHeight = png.readUInt32BE(20);
  if (pixelWidth < 1 || pixelHeight < 1 || pixelWidth > 20_000 || pixelHeight > 20_000) {
    throw new Error("catalog_remediation_render_geometry_invalid");
  }
  return { pageWidth: pixelWidth, pageHeight: pixelHeight, pixelWidth, pixelHeight };
}

function exactSafeByteCount(value: string): number {
  if (!/^[1-9][0-9]*$/u.test(value)) throw new Error("catalog_remediation_byte_count_invalid");
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new Error("catalog_remediation_byte_count_invalid");
  return parsed;
}

function assertCatalogScanInventory(
  scan: CatalogRemediationScanEvidence,
  pages: Array<{ id: string; pageNumber: number; contentHash: string }>,
): void {
  if (scan.pages.some((evidence, index) => {
    const current = pages[evidence.pageNumber - 1];
    return evidence.pageNumber !== index + 1 || !current || current.pageNumber !== evidence.pageNumber
      || current.id !== evidence.pageId || current.contentHash !== evidence.pageContentHash;
  })) throw new Error("catalog_remediation_checkpoint_page_identity_changed");
}

function parsePages(value: string | undefined): number[] {
  if (!value) return [];
  const pages = value.split(",").map(parseInteger);
  if (pages.some((page) => page === null || page < 1 || page > 10_000)) throw new Error("catalog_remediation_ocr_pages_invalid");
  return [...new Set(pages as number[])].sort((left, right) => left - right);
}

function parseInteger(value: string): number | null {
  if (!/^[0-9]+$/u.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function isUuid(value: string | undefined): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value);
}

function sha256(value: Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(",")}}`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  void main().catch((error) => {
    console.error(contentFreeOperatorError(error, "remediate_sgk_catalog_failed"));
    process.exitCode = 1;
  });
}
