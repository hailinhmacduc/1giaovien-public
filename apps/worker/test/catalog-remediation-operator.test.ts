import { describe, expect, it } from "vitest";

import {
  assertSequentialLocalRenderBatch,
  catalogLinesFromNativeOcr,
  parseCatalogRemediationCliArgs,
  summarizeCatalogMatcherDiagnostics,
  summarizePrintedPageAnchorDiagnostics,
} from "../scripts/remediate-sgk-catalog.js";
import { createCatalogRemediationResultHash } from "../src/textbooks/catalog-remediation-operator.js";

const editionId = "00000000-0000-4000-8000-000000000001";
const fileId = "00000000-0000-4000-8000-000000000002";
const ingestionRunId = "00000000-0000-4000-8000-000000000003";
const preparationRunId = "00000000-0000-4000-8000-000000000004";
const lessonId = "00000000-0000-4000-8000-000000000005";
const hash = (digit: string) => digit.repeat(64);

describe("catalog remediation operator", () => {
  it("defaults to one-source dry-run and requires exact private checkpoint paths", () => {
    expect(parseCatalogRemediationCliArgs([
      `--edition-id=${editionId}`, `--ingestion-run-id=${ingestionRunId}`,
      "--private-root=/private/catalog", "--checkpoint-file=/private/catalog/checkpoint.json",
    ])).toMatchObject({ mode: "dry-run", limit: 1, ocrPageNumbers: [], localRenderPageNumbers: [] });
    expect(() => parseCatalogRemediationCliArgs([
      `--edition-id=${editionId}`, `--ingestion-run-id=${ingestionRunId}`,
      "--private-root=/private/catalog", "--checkpoint-file=/different/checkpoint.json",
    ])).toThrow("catalog_remediation_private_paths_required");
  });

  it("requires both exact fingerprints for apply and caps OCR at 25 pages", () => {
    expect(() => parseCatalogRemediationCliArgs([
      "--mode=apply", `--edition-id=${editionId}`, `--ingestion-run-id=${ingestionRunId}`,
      "--private-root=/private/catalog", "--checkpoint-file=/private/catalog/checkpoint.json",
    ])).toThrow("catalog_remediation_apply_fingerprints_required");
    expect(() => parseCatalogRemediationCliArgs([
      `--edition-id=${editionId}`, `--ingestion-run-id=${ingestionRunId}`, "--limit=25",
      `--ocr-pages=${Array.from({ length: 26 }, (_, index) => index + 1).join(",")}`,
      "--private-root=/private/catalog", "--checkpoint-file=/private/catalog/checkpoint.json",
    ])).toThrow("catalog_remediation_ocr_batch_too_large");
    expect(() => parseCatalogRemediationCliArgs([
      `--edition-id=${editionId}`, `--ingestion-run-id=${ingestionRunId}`,
      "--ocr-pages=1", "--local-render-pages=2",
      "--private-root=/private/catalog", "--checkpoint-file=/private/catalog/checkpoint.json",
    ])).toThrow("catalog_remediation_render_sources_conflict");
  });

  it("changes the deterministic result hash on source, page or range drift", () => {
    const scope = {
      editionId, fileId, ingestionRunId, preparationRunId,
      sourceFingerprint: hash("a"), sourceFileSha256: hash("b"), sourceFileSizeBytes: "100",
      sourceStoragePath: `${editionId}/${fileId}/source.pdf`, pageCount: 1,
      classificationSourceFingerprint: null,
    };
    const pages = [{ id: "00000000-0000-4000-8000-000000000006", pageNumber: 1,
      printedPageLabel: "1", contentHash: hash("c"), trustedText: true,
      renderedImagePath: null, renderedImageSha256: null, renderedImageSizeBytes: null }];
    const lessons = [{ id: lessonId, title: "fixture title", chapterTitle: null, lessonCode: "Bài 1",
      sortOrder: 1, pageStart: 1, pageEnd: 1 }];
    const result = { status: "accepted" as const, mode: "existing_lessons" as const,
      finalBoundaryKind: "existing_last_lesson_end" as const,
      ranges: [{ lessonId, pageStart: 1, pageEnd: 1, locatorKind: "pdf_text_heading" as const }] };
    const input = { scope, pages, lessons, result, extractorVersionHash: hash("d"), ocrModelSha256: hash("e"),
      renderEvidence: [{ pageNumber: 1, source: "local_source_pdf" as const,
        imageSha256: hash("9"), rendererVersionHash: hash("8") }] };
    const initial = createCatalogRemediationResultHash(input);
    expect(createCatalogRemediationResultHash({ ...input, scope: { ...scope, sourceFingerprint: hash("f") } })).not.toBe(initial);
    expect(createCatalogRemediationResultHash({ ...input, pages: [{ ...pages[0]!, contentHash: hash("1") }] })).not.toBe(initial);
    expect(createCatalogRemediationResultHash({ ...input, result: { ...result,
      ranges: [{ ...result.ranges[0]!, pageEnd: 2 }] } })).not.toBe(initial);
    expect(createCatalogRemediationResultHash({ ...input, renderEvidence: [{ ...input.renderEvidence[0]!,
      imageSha256: hash("7") }] })).not.toBe(initial);
  });

  it("accepts only sequential resumable local-render batches of at most 25", () => {
    expect(() => assertSequentialLocalRenderBatch(
      Array.from({ length: 25 }, (_, index) => index + 1), [], 39,
    )).not.toThrow();
    expect(() => assertSequentialLocalRenderBatch(
      Array.from({ length: 14 }, (_, index) => index + 26),
      Array.from({ length: 25 }, (_, index) => index + 1), 39,
    )).not.toThrow();
    expect(() => assertSequentialLocalRenderBatch([2, 3], [], 39))
      .toThrow("catalog_remediation_local_render_batch_not_sequential");
    expect(() => assertSequentialLocalRenderBatch([25, 26], Array.from({ length: 25 }, (_, index) => index + 1), 39))
      .toThrow("catalog_remediation_local_render_batch_not_sequential");
  });

  it("converts only bounded native TSV line evidence into in-memory catalog lines", () => {
    expect(catalogLinesFromNativeOcr({
      text: "fixture",
      confidence: 0.9,
      blocks: [],
      lineEvidence: [{ text: "fixture", x: 10, y: 84.2, width: 100, height: 20, confidence: 0.88 }],
      coordinateSpace: { kind: "pdf_viewport_top_left", width: 595, height: 842 },
    })).toEqual([{ text: "fixture", source: "native_ocr", confidence: 0.88,
      topRatio: 0.1, heightRatioToPageMedian: 1, rightRatio: 110 / 595 }]);
    expect(() => catalogLinesFromNativeOcr({
      text: "fixture", confidence: 0.9, blocks: [],
      coordinateSpace: { kind: "pdf_viewport_top_left", width: 595, height: 842 },
    })).toThrow("catalog_remediation_native_ocr_line_evidence_missing");
  });

  it("summarizes matcher diagnostics using content-free distributions only", () => {
    const candidate = {
      page: 2,
      reasonCode: "window_exceeds_matcher_limit" as const,
      editCountBucket: "0" as const,
      editRatioBucket: "0" as const,
      tokenCoverageBucket: "complete" as const,
      numericTokenMatch: true,
      yBucket: "top" as const,
      confidenceBucket: "high" as const,
      lineHeightBucket: "prominent" as const,
      lineCount: 4 as const,
      structuralPrefixKind: "lesson_code" as const,
    };
    const summary = summarizeCatalogMatcherDiagnostics({ version: 1, lessons: [
      { lessonId, titleHash: hash("1"), bestCandidate: candidate },
      { lessonId: "00000000-0000-4000-8000-000000000007", titleHash: hash("2"), bestCandidate: null },
    ] });
    expect(summary).toEqual({
      lessonCount: 2,
      candidateCount: 1,
      noCandidateCount: 1,
      reasonCounts: { window_exceeds_matcher_limit: 1 },
      editCountBuckets: { "0": 1 },
      editRatioBuckets: { "0": 1 },
      tokenCoverageBuckets: { complete: 1 },
      numericTokenMatchCounts: { true: 1 },
      yBuckets: { top: 1 },
      confidenceBuckets: { high: 1 },
      lineHeightBuckets: { prominent: 1 },
      lineCountCounts: { "4": 1 },
      structuralPrefixCounts: { lesson_code: 1 },
    });
    expect(JSON.stringify(summary)).not.toMatch(/fixture|titleHash|lessonId|candidateText|ocrText|raw/u);
  });

  it("summarizes printed-page diagnostics without candidate integers or source text", () => {
    const summary = summarizePrintedPageAnchorDiagnostics([{
      physicalPageNumber: 8, pageId: "00000000-0000-4000-8000-000000000008",
      pageContentHash: hash("1"), renderImageSha256: hash("2"),
      candidates: [{ printedPage: 6, confidenceBucket: "low", band: "footer_left",
        cropSha256: hash("3"), profileHash: hash("4") }],
      rejectReasonCounts: { no_token: 20, low_conf: 1, ambiguous: 2, out_of_range: 3, profile_conflict: 0 },
      acceptedAnchor: null,
    }]);
    expect(summary).toEqual({ pageCount: 1, acceptedAnchorCount: 0, candidateCount: 1,
      candidateConfidenceBuckets: { low: 1 }, candidateBandCounts: { footer_left: 1 },
      reasonCounts: { no_token: 20, low_conf: 1, ambiguous: 2, out_of_range: 3, profile_conflict: 0 } });
    expect(JSON.stringify(summary)).not.toMatch(/printedPage|pageId|title|ocr|raw|sourceText/u);
  });
});
