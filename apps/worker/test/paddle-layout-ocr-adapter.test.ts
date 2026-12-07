import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";

import {
  PADDLE_PRINTED_PAGE_LINE_ANCHOR_VERSION_HASH,
  PADDLE_SGK_CONFIG,
  buildPaddlePrintedPageLineAnchor,
  inferPaddlePrintedPageAnchor,
  normalizePaddleDiagnosticResult,
  normalizePaddleBatchRunnerOutput,
  normalizePaddleLayoutOcrResult,
  paddleOcrLinesForCatalog,
  summarizePaddleLayoutOcrResults,
  validatePaddleArtifactInventory,
} from "../src/textbooks/paddle-layout-ocr-adapter.js";
import { collectExistingCatalogLocatorEvidence } from "../src/textbooks/catalog-remediation-parser.js";

const hash = (digit: string) => digit.repeat(64);
const finalCounts = (count: number) => ({ finalPolygonCount: count, finalBoxCount: count,
  finalTextCount: count, finalScoreCount: count });
const base = {
  imageSha256: hash("1"), width: 1000, height: 1400,
  engineHash: hash("2"), modelManifestHash: hash("3"), configHash: hash("4"),
  paddleVersion: "3.2.0", paddleOcrVersion: "3.2.0", paddleXVersion: "3.2.1",
  settings: { useDocOrientationClassify: false, useDocUnwarping: false, useTextlineOrientation: false,
    useFormula: false, useSeal: false, useTable: false, useChart: false },
  ...finalCounts(0),
};

describe("Paddle SGK layout/OCR adapter", () => {
  it("accepts strict-positive pages without diagnostics and requires diagnostics only for strict-zero pages", () => {
    const { engineHash: _engine, modelManifestHash: _model, configHash: _config, ...runnerBase } = base;
    const { finalPolygonCount: _polygons, finalBoxCount: _boxes, finalTextCount: _texts,
      finalScoreCount: _scores, ...diagnosticBase } = runnerBase;
    const inputs = [1, 2].map((pageNumber) => ({ pageNumber,
      pageId: `10000000-0000-4000-8000-00000000000${pageNumber}`,
      pageContentHash: hash(String(pageNumber + 4)), imageSha256: hash(String(pageNumber)) }));
    const diagnostic = { ...diagnosticBase, diagnosticMode: "zero_threshold", diagnostic: {
      width: 1000, height: 1400, imageContentHashBucket: "1f", entropyBucket: "medium",
      inkCoverageBucket: "sparse", rawLayoutBoxCount: 0, rawLayoutClassCount: 0,
      rawLayoutClassHash: hash("5"), selectedLayoutBoxCount: 0, selectedLayoutAboveAcceptanceCount: 0,
      rawTextDetectorBoxCount: 0, recognizerResultCount: 0, ocrResultKeyCount: 4,
      ocrResultKeyHash: hash("6"), finalPolygonCount: 0, finalBoxCount: 0,
      finalTextCount: 0, finalScoreCount: 0,
      layoutConfidenceBuckets: { zero_to_quarter: 0, quarter_to_half: 0, half_to_high: 0, high: 0 },
      detectorConfidenceBuckets: { zero_to_quarter: 0, quarter_to_half: 0, half_to_high: 0, high: 0 },
      recognizerConfidenceBuckets: { zero_to_quarter: 0, quarter_to_half: 0, half_to_high: 0, high: 0 },
    } };
    const raw = { version: 2, results: [
      { ...inputs[0], ordinal: 1, outcome: "accepted",
        recognition: { ...runnerBase, imageSha256: inputs[0]!.imageSha256, ...finalCounts(1),
          layout: [{ label: "header", score: 0.95, bbox: [10, 10, 900, 100] }],
          ocr: [{ text: "Strict positive", score: 0.96, bbox: [20, 20, 800, 80] }] } },
      { ...inputs[1], ordinal: 2, outcome: "accepted",
        diagnostic: { ...diagnostic, imageSha256: inputs[1]!.imageSha256 },
        recognition: { ...runnerBase, imageSha256: inputs[1]!.imageSha256, layout: [], ocr: [] } },
    ] };
    const expected = { expectedEngineHash: hash("2"), expectedModelManifestHash: hash("3"),
      expectedConfigHash: hash("4") };
    const normalized = normalizePaddleBatchRunnerOutput(raw, inputs, expected);
    expect(normalized).toHaveLength(2);
    expect(normalized[0]).toMatchObject({ outcome: "accepted" });
    expect(normalized[0]).not.toHaveProperty("diagnostic");
    expect(normalized[1]).toMatchObject({ outcome: "accepted", diagnostic: expect.any(Object) });
    for (const corrupt of [
      { ...raw, results: raw.results.slice(0, 1) },
      { ...raw, results: [raw.results[0], raw.results[0]] },
      { ...raw, results: [...raw.results].reverse() },
      { ...raw, results: raw.results.map((result, index) => index === 1
        ? { ...result, imageSha256: hash("9") } : result) },
    ]) expect(() => normalizePaddleBatchRunnerOutput(corrupt, inputs, expected))
      .toThrow("paddle_runner_batch_identity_invalid");
    expect(() => normalizePaddleBatchRunnerOutput({ version: 2,
      results: [{ ...raw.results[1], ordinal: 1, pageNumber: inputs[0]!.pageNumber,
        pageId: inputs[0]!.pageId, pageContentHash: inputs[0]!.pageContentHash,
        imageSha256: inputs[0]!.imageSha256,
        recognition: { ...runnerBase, imageSha256: inputs[0]!.imageSha256, layout: [], ocr: [] },
        diagnostic: undefined }] }, inputs.slice(0, 1), expected))
      .toThrow("paddle_runner_diagnostic_required");
    expect(() => normalizePaddleBatchRunnerOutput({ version: 2,
      results: [{ ...raw.results[0], diagnostic: { ...diagnostic, imageSha256: inputs[0]!.imageSha256 } }] },
    inputs.slice(0, 1), expected)).toThrow("paddle_runner_diagnostic_unexpected");
    expect(normalizePaddleBatchRunnerOutput({ version: 2, results: [{ ...inputs[0], ordinal: 1,
      outcome: "failed", reasonCode: "paddle_runner_diagnostic_shape_invalid" }] },
    inputs.slice(0, 1), expected)).toEqual([{ ...inputs[0], outcome: "failed",
      reasonCode: "paddle_runner_diagnostic_shape_invalid" }]);
    const strictZero = { ...raw.results[1], ordinal: 1, pageNumber: inputs[0]!.pageNumber,
      pageId: inputs[0]!.pageId, pageContentHash: inputs[0]!.pageContentHash,
      imageSha256: inputs[0]!.imageSha256,
      recognition: { ...runnerBase, imageSha256: inputs[0]!.imageSha256, layout: [], ocr: [] },
      diagnostic: { ...diagnostic, imageSha256: inputs[0]!.imageSha256 } };
    expect(() => normalizePaddleBatchRunnerOutput({ version: 2, results: [{ ...strictZero,
      diagnostic: { ...strictZero.diagnostic, imageSha256: hash("9") } }] }, inputs.slice(0, 1), expected))
      .toThrow("paddle_render_identity_changed");
    expect(() => normalizePaddleBatchRunnerOutput({ version: 2, results: [{ ...strictZero,
      diagnostic: { ...strictZero.diagnostic, diagnostic: {
        ...strictZero.diagnostic.diagnostic, finalBoxCount: 1,
      } } }] }, inputs.slice(0, 1), expected)).toThrow("paddle_diagnostic_invalid");
  });

  it("accepts only selected layout regions and associates OCR by bounded geometry", () => {
    const result = normalizePaddleLayoutOcrResult({ ...base, ...finalCounts(4),
      layout: [
        { label: "doc_title", score: 0.91, bbox: [50, 40, 950, 180] },
        { label: "paragraph_title", score: 0.88, bbox: [70, 250, 930, 400] },
        { label: "text", score: 0.99, bbox: [70, 450, 930, 1000] },
        { label: "number", score: 0.94, bbox: [450, 1300, 550, 1380] },
      ],
      ocr: [
        { text: "Fixture title", score: 0.94, bbox: [60, 70, 600, 150] },
        { text: "Bai 1 Fixture", score: 0.91, bbox: [90, 280, 700, 350] },
        { text: "7", score: 0.97, bbox: [480, 1310, 520, 1360] },
        { text: "ignored body", score: 0.99, bbox: [100, 500, 500, 600] },
      ],
    }, { expectedImageSha256: hash("1"), expectedEngineHash: hash("2"),
      expectedModelManifestHash: hash("3"), expectedConfigHash: hash("4") });
    expect(result.regions.map((region) => region.label)).toEqual(["title", "paragraph_title", "page_number"]);
    expect(result.lines.map((line) => line.regionLabel)).toEqual([
      "title", "paragraph_title", "unassigned", "page_number",
    ]);
    expect(inferPaddlePrintedPageAnchor(result)).toBe(7);
    const anchor = buildPaddlePrintedPageLineAnchor(result, {
      physicalPageNumber: 27, pageId: "10000000-0000-4000-8000-000000000027",
      pageContentHash: hash("5"),
    });
    expect(anchor).toMatchObject({ physicalPageNumber: 27, printedPage: 7,
      renderImageSha256: hash("1"), ocrModelManifestHash: hash("3"), lineBand: "bottom",
      lineEvidenceHash: result.lines[3]!.evidenceHash,
      lineAnchorVersionHash: expect.stringMatching(/^[a-f0-9]{64}$/u) });
    expect(JSON.stringify(anchor)).not.toMatch(/Fixture|bbox|text|coordinate|crop/u);
    const summary = summarizePaddleLayoutOcrResults([result]);
    expect(summary).toMatchObject({ pageCount: 1, regionCounts: { title: 1, paragraph_title: 1, page_number: 1 },
      recognizedLineCount: 4, fallbackLineCount: 1, directAnchorCount: 1 });
    expect(JSON.stringify(summary)).not.toMatch(/Fixture|Bai|ignored|text/u);
  });

  it("rejects center-body, duplicate and conflicting printed-page line anchors", () => {
    const normalize = (layout: unknown[], ocr: unknown[]) => normalizePaddleLayoutOcrResult({
      ...base, ...finalCounts(ocr.length), layout, ocr,
    } as never, { expectedImageSha256: hash("1"), expectedEngineHash: hash("2"),
      expectedModelManifestHash: hash("3"), expectedConfigHash: hash("4") });
    const identity = { physicalPageNumber: 4, pageId: "10000000-0000-4000-8000-000000000004",
      pageContentHash: hash("5") };
    const center = normalize([{ label: "number", score: 0.96, bbox: [450, 600, 550, 700] }],
      [{ text: "7", score: 0.97, bbox: [470, 620, 530, 680] }]);
    expect(buildPaddlePrintedPageLineAnchor(center, identity)).toBeNull();
    const duplicate = normalize([], [
      { text: "7", score: 0.97, bbox: [100, 20, 150, 70] },
      { text: "7", score: 0.96, bbox: [850, 20, 900, 70] },
    ]);
    expect(buildPaddlePrintedPageLineAnchor(duplicate, identity)).toBeNull();
    const conflict = normalize([], [
      { text: "7", score: 0.97, bbox: [100, 20, 150, 70] },
      { text: "8", score: 0.96, bbox: [850, 20, 900, 70] },
    ]);
    expect(buildPaddlePrintedPageLineAnchor(conflict, identity)).toBeNull();
  });

  it("retains a high-confidence formula region as crop-only evidence without treating its OCR line as prose", () => {
    const result = normalizePaddleLayoutOcrResult({ ...base, ...finalCounts(1),
      layout: [{ label: "formula", score: 0.96, bbox: [100, 300, 900, 520] }],
      ocr: [{ text: "x squared", score: 0.97, bbox: [140, 340, 760, 470] }],
    }, { expectedImageSha256: hash("1"), expectedEngineHash: hash("2"),
      expectedModelManifestHash: hash("3"), expectedConfigHash: hash("4") });
    expect(result.regions).toEqual([{ label: "formula", score: 0.96, bbox: [100, 300, 900, 520] }]);
    expect(result.lines).toMatchObject([{ regionLabel: "formula", matchKind: "layout" }]);
    expect(summarizePaddleLayoutOcrResults([result])).toMatchObject({ regionCounts: { formula: 1 } });
  });

  it("rejects unknown labels, low confidence, bbox tamper and engine/model drift", () => {
    const call = (override: Record<string, unknown>, expected = {}) => () => normalizePaddleLayoutOcrResult({
      ...base, layout: [{ label: "header", score: 0.9, bbox: [0, 0, 1000, 100] }], ocr: [], ...override,
    }, { expectedImageSha256: hash("1"), expectedEngineHash: hash("2"),
      expectedModelManifestHash: hash("3"), expectedConfigHash: hash("4"), ...expected });
    expect(call({ layout: [{ label: "new_unknown", score: 0.9, bbox: [0, 0, 10, 10] }] }))
      .toThrow("paddle_layout_label_unknown");
    expect(call({ layout: [{ label: "header", score: 0.2, bbox: [0, 0, 10, 10] }] }))
      .toThrow("paddle_layout_confidence_invalid");
    expect(call({ layout: [{ label: "header", score: 0.9, bbox: [0, 0, 1200, 10] }] }))
      .toThrow("paddle_layout_bbox_invalid");
    expect(call({ imageSha256: hash("9") })).toThrow("paddle_render_identity_changed");
    expect(call({ modelManifestHash: hash("8") })).toThrow("paddle_model_manifest_changed");
    expect(call({ engineHash: hash("7") })).toThrow("paddle_engine_changed");
  });

  it("accepts only the exact pinned model artifact inventory", () => {
    const expected = [{ path: "a/model", bytes: 3, sha256: hash("a") }];
    expect(() => validatePaddleArtifactInventory(expected, expected)).not.toThrow();
    expect(() => validatePaddleArtifactInventory(expected, [{ ...expected[0]!, sha256: hash("b") }]))
      .toThrow("paddle_model_artifact_changed");
    expect(() => validatePaddleArtifactInventory(expected, [...expected, { path: "extra", bytes: 1, sha256: hash("c") }]))
      .toThrow("paddle_model_artifact_changed");
  });

  it("accepts only content-free zero-threshold diagnostics bound to the pinned image and engine", () => {
    const result = normalizePaddleDiagnosticResult({ ...base,
      diagnosticMode: "zero_threshold",
      diagnostic: {
        width: 1000, height: 1400, imageContentHashBucket: "1f", entropyBucket: "medium",
        inkCoverageBucket: "sparse", rawLayoutBoxCount: 4, rawLayoutClassCount: 2,
        rawLayoutClassHash: hash("5"), selectedLayoutBoxCount: 2, selectedLayoutAboveAcceptanceCount: 1,
        rawTextDetectorBoxCount: 8, recognizerResultCount: 7,
        ocrResultKeyCount: 9, ocrResultKeyHash: hash("6"),
        finalPolygonCount: 7, finalBoxCount: 7, finalTextCount: 7, finalScoreCount: 7,
        layoutConfidenceBuckets: { zero_to_quarter: 1, quarter_to_half: 1, half_to_high: 1, high: 1 },
        detectorConfidenceBuckets: { zero_to_quarter: 2, quarter_to_half: 1, half_to_high: 3, high: 2 },
        recognizerConfidenceBuckets: { zero_to_quarter: 1, quarter_to_half: 1, half_to_high: 2, high: 3 },
      },
    }, { expectedImageSha256: hash("1"), expectedEngineHash: hash("2"),
      expectedModelManifestHash: hash("3"), expectedConfigHash: hash("4") });
    expect(result).toMatchObject({ rawLayoutBoxCount: 4, rawLayoutClassCount: 2,
      selectedLayoutBoxCount: 2, selectedLayoutAboveAcceptanceCount: 1,
      rawTextDetectorBoxCount: 8, recognizerResultCount: 7, entropyBucket: "medium",
      ocrResultKeyCount: 9, finalPolygonCount: 7, finalBoxCount: 7, finalTextCount: 7, finalScoreCount: 7 });
    expect(JSON.stringify(result)).not.toMatch(/Fixture|Bai|ignored|coordinate|bbox/iu);
  });

  it("rejects malformed diagnostic buckets and image/model drift", () => {
    const call = (diagnostic: Record<string, unknown>, imageSha256 = hash("1")) => () =>
      normalizePaddleDiagnosticResult({ ...base, imageSha256, diagnosticMode: "zero_threshold", diagnostic }, {
        expectedImageSha256: hash("1"), expectedEngineHash: hash("2"),
        expectedModelManifestHash: hash("3"), expectedConfigHash: hash("4"),
      });
    const valid = { width: 1000, height: 1400, imageContentHashBucket: "1f", entropyBucket: "medium",
      inkCoverageBucket: "sparse", rawLayoutBoxCount: 0, rawLayoutClassCount: 0,
      rawLayoutClassHash: hash("5"), selectedLayoutBoxCount: 0, selectedLayoutAboveAcceptanceCount: 0,
      rawTextDetectorBoxCount: 0, recognizerResultCount: 0,
      ocrResultKeyCount: 4, ocrResultKeyHash: hash("6"),
      finalPolygonCount: 0, finalBoxCount: 0, finalTextCount: 0, finalScoreCount: 0,
      layoutConfidenceBuckets: { zero_to_quarter: 0, quarter_to_half: 0, half_to_high: 0, high: 0 },
      detectorConfidenceBuckets: { zero_to_quarter: 0, quarter_to_half: 0, half_to_high: 0, high: 0 },
      recognizerConfidenceBuckets: { zero_to_quarter: 0, quarter_to_half: 0, half_to_high: 0, high: 0 } };
    expect(call({ ...valid, entropyBucket: "raw pixels" })).toThrow("paddle_diagnostic_invalid");
    expect(call({ ...valid, rawLayoutBoxCount: -1 })).toThrow("paddle_diagnostic_invalid");
    expect(call({ ...valid, finalBoxCount: 10_001 })).toThrow("paddle_diagnostic_invalid");
    expect(call(valid, hash("9"))).toThrow("paddle_render_identity_changed");
  });

  it("feeds high-confidence detector/recognizer lines to strict heading, TOC and page-anchor parsers without layout", () => {
    const raw = { ...base, ...finalCounts(4), layout: [], ocr: [
      { text: "Mục lục", score: 0.96, bbox: [40, 20, 400, 70] },
      { text: "Bài 1. Hàm số 3", score: 0.95, bbox: [60, 100, 920, 150] },
      { text: "Bài 2. Đạo hàm 5", score: 0.94, bbox: [60, 170, 930, 220] },
      { text: "7", score: 0.97, bbox: [470, 1300, 530, 1370] },
    ] };
    const result = normalizePaddleLayoutOcrResult(raw, { expectedImageSha256: hash("1"),
      expectedEngineHash: hash("2"), expectedModelManifestHash: hash("3"), expectedConfigHash: hash("4") });
    expect(result.regions).toEqual([]);
    expect(result.lines).toHaveLength(4);
    expect(result.lines.every((line) => line.matchKind === "ocr_line_fallback")).toBe(true);
    expect(inferPaddlePrintedPageAnchor(result)).toBe(7);
    const lines = paddleOcrLinesForCatalog(result);
    const evidence = collectExistingCatalogLocatorEvidence([{ id: "00000000-0000-4000-8000-000000000001",
      pageNumber: 1, printedPageLabel: null, contentHash: hash("6"), trustedText: true, lines }], [
      { id: "l1", title: "Bài 1. Hàm số", chapterTitle: null, lessonCode: "Bài 1", sortOrder: 1,
        pageStart: null, pageEnd: null },
      { id: "l2", title: "Bài 2. Đạo hàm", chapterTitle: null, lessonCode: "Bài 2", sortOrder: 2,
        pageStart: null, pageEnd: null },
    ], "native_ocr");
    expect(evidence.tocCandidates).toHaveLength(2);
    expect(evidence.lessons.map((lesson) => lesson.matches)).toEqual([[], []]);
  });

  it("rejects low-confidence, duplicate-overlap and detector/recognizer mismatch fallback evidence", () => {
    const call = (override: Record<string, unknown>) => () => normalizePaddleLayoutOcrResult({ ...base,
      ...finalCounts(1), layout: [], ocr: [{ text: "Bài 1. Hàm số", score: 0.84,
        bbox: [40, 40, 500, 100] }], ...override,
    }, { expectedImageSha256: hash("1"), expectedEngineHash: hash("2"),
      expectedModelManifestHash: hash("3"), expectedConfigHash: hash("4") });
    expect(call({})).not.toThrow();
    expect(call({ finalPolygonCount: 2 })).toThrow("paddle_ocr_cardinality_invalid");
    expect(call({ ...finalCounts(2), ocr: [
      { text: "Bài 1. Hàm số", score: 0.95, bbox: [40, 40, 500, 100] },
      { text: "Bài 1. Hàm số", score: 0.96, bbox: [42, 41, 498, 99] },
    ] })).toThrow("paddle_ocr_bbox_overlap");
    expect(call({ ocr: [{ text: "Bài 1. Hàm số", score: 0.95 }] }))
      .toThrow("paddle_ocr_bbox_invalid");
    const low = call({})();
    expect(low.lines).toEqual([]);
    const body = call({ ocr: [{ text: "Trong Bài 1. Hàm số chúng ta đã học", score: 0.97,
      bbox: [40, 40, 700, 100] }] })();
    const bodyEvidence = collectExistingCatalogLocatorEvidence([{ id: "00000000-0000-4000-8000-000000000001",
      pageNumber: 1, printedPageLabel: null, contentHash: hash("6"), trustedText: true,
      lines: paddleOcrLinesForCatalog(body) }], [
      { id: "l1", title: "Bài 1. Hàm số", chapterTitle: null, lessonCode: "Bài 1", sortOrder: 1,
        pageStart: null, pageEnd: null },
    ], "native_ocr");
    expect(bodyEvidence.lessons[0]!.matches).toEqual([]);
  });

  it("keeps a tiny sub-glyph box nested in a larger fallback box (not a duplicate detection)", () => {
    const call = (ocr: Array<{ text: string; score: number; bbox: number[] }>) => () =>
      normalizePaddleLayoutOcrResult({ ...base,
      ...finalCounts(ocr.length), layout: [], ocr }, { expectedImageSha256: hash("1"),
      expectedEngineHash: hash("2"), expectedModelManifestHash: hash("3"), expectedConfigHash: hash("4") });
    // A tiny 6x6 speck fully inside a normal 460x60 text box is OCR noise, not a duplicate detection.
    expect(call([
      { text: "Bài 1. Hàm số", score: 0.95, bbox: [40, 40, 500, 100] },
      { text: "·", score: 0.9, bbox: [100, 60, 106, 66] },
    ])).not.toThrow();
    // Genuine same-size duplicate detections are still rejected.
    expect(call([
      { text: "Bài 1. Hàm số", score: 0.95, bbox: [40, 40, 500, 100] },
      { text: "Bài 1. Hàm số", score: 0.96, bbox: [42, 41, 498, 99] },
    ])).toThrow("paddle_ocr_bbox_overlap");
    // Two equal-size boxes overlapping ~82% of each area are a genuine duplicate and stay rejected —
    // the size gate preserves the original 0.8 mutual-overlap boundary for comparable-size pairs.
    expect(call([
      { text: "Bài 1. Hàm số", score: 0.95, bbox: [0, 0, 100, 100] },
      { text: "Bài 1. Hàm số", score: 0.96, bbox: [18, 0, 118, 100] },
    ])).toThrow("paddle_ocr_bbox_overlap");
  });

  it("suppresses overlapping OCR fallback inside an image container but still rejects it outside", () => {
    const normalize = (imageBbox: [number, number, number, number]) => normalizePaddleLayoutOcrResult({
      ...base, ...finalCounts(2),
      layout: [{ label: "image", score: 0.97, bbox: imageBbox }],
      ocr: [
        { text: "Bài 1. Nhiễu trong hình", score: 0.96, bbox: [200, 200, 600, 300] },
        { text: "Bài 2. Nhiễu khác", score: 0.95, bbox: [220, 195, 620, 295] },
      ],
    }, { expectedImageSha256: hash("1"), expectedEngineHash: hash("2"),
      expectedModelManifestHash: hash("3"), expectedConfigHash: hash("4") });
    const inside = normalize([100, 100, 900, 900]);
    expect(inside.regions).toEqual([]);
    expect(inside.lines).toEqual([]);
    expect(paddleOcrLinesForCatalog(inside)).toEqual([]);
    expect(() => normalize([0, 0, 100, 100])).toThrow("paddle_ocr_bbox_overlap");
  });

  it("lets image exclusion win over overlapping canonical regions while retaining their metadata", () => {
    for (const [label, canonical] of [
      ["header", "header"], ["paragraph_title", "paragraph_title"], ["formula", "formula"],
    ] as const) {
      const result = normalizePaddleLayoutOcrResult({ ...base, ...finalCounts(1),
        layout: [
          { label: "image", score: 0.97, bbox: [100, 100, 900, 900] },
          { label, score: 0.96, bbox: [150, 150, 850, 850] },
        ],
        ocr: [{ text: "Bài 1. Nhiễu trong hình", score: 0.96, bbox: [200, 200, 800, 300] }],
      }, { expectedImageSha256: hash("1"), expectedEngineHash: hash("2"),
        expectedModelManifestHash: hash("3"), expectedConfigHash: hash("4") });
      expect(result.regions.map((region) => region.label)).toEqual([canonical]);
      expect(result.lines).toEqual([]);
      expect(paddleOcrLinesForCatalog(result)).toEqual([]);
    }
  });

  it("keeps valid heading and page-number evidence outside image noise", () => {
    const result = normalizePaddleLayoutOcrResult({ ...base, ...finalCounts(4), layout: [
      { label: "image", score: 0.97, bbox: [100, 200, 900, 900] },
      { label: "paragraph_title", score: 0.96, bbox: [50, 20, 850, 150] },
      { label: "number", score: 0.96, bbox: [450, 1280, 550, 1380] },
    ], ocr: [
      { text: "Bài 8. Nhiễu trong hình", score: 0.96, bbox: [200, 300, 600, 400] },
      { text: "Bài 9. Nhiễu khác", score: 0.95, bbox: [220, 295, 620, 395] },
      { text: "Bài 1. Hàm số", score: 0.97, bbox: [80, 50, 700, 120] },
      { text: "7", score: 0.98, bbox: [470, 1300, 530, 1360] },
    ] }, { expectedImageSha256: hash("1"), expectedEngineHash: hash("2"),
      expectedModelManifestHash: hash("3"), expectedConfigHash: hash("4") });
    expect(result.lines.map((line) => line.regionLabel)).toEqual(["paragraph_title", "page_number"]);
    expect(inferPaddlePrintedPageAnchor(result)).toBe(7);
  });

  it("requires and accepts diagnostics for an image-only batch after catalog suppression", () => {
    const { engineHash: _engine, modelManifestHash: _model, configHash: _config, ...runnerBase } = base;
    const { finalPolygonCount: _polygons, finalBoxCount: _boxes, finalTextCount: _texts,
      finalScoreCount: _scores, ...diagnosticBase } = runnerBase;
    const input = { pageNumber: 1, pageId: "10000000-0000-4000-8000-000000000001",
      pageContentHash: hash("5"), imageSha256: hash("1") };
    const recognition = { ...runnerBase, ...finalCounts(1), layout: [
      { label: "image", score: 0.97, bbox: [100, 100, 900, 900] },
    ], ocr: [{ text: "visual noise", score: 0.96, bbox: [200, 200, 800, 300] }] };
    const entry = { ...input, ordinal: 1, outcome: "accepted", recognition };
    const expected = { expectedEngineHash: hash("2"), expectedModelManifestHash: hash("3"),
      expectedConfigHash: hash("4") };
    expect(() => normalizePaddleBatchRunnerOutput({ version: 2, results: [entry] }, [input], expected))
      .toThrow("paddle_runner_diagnostic_required");
    const diagnostic = { ...diagnosticBase, diagnosticMode: "zero_threshold", diagnostic: {
      width: 1000, height: 1400, imageContentHashBucket: "1f", entropyBucket: "medium",
      inkCoverageBucket: "sparse", rawLayoutBoxCount: 1, rawLayoutClassCount: 1,
      rawLayoutClassHash: hash("5"), selectedLayoutBoxCount: 0, selectedLayoutAboveAcceptanceCount: 0,
      rawTextDetectorBoxCount: 0, recognizerResultCount: 0, ocrResultKeyCount: 4,
      ocrResultKeyHash: hash("6"), finalPolygonCount: 0, finalBoxCount: 0,
      finalTextCount: 0, finalScoreCount: 0,
      layoutConfidenceBuckets: { zero_to_quarter: 0, quarter_to_half: 0, half_to_high: 0, high: 1 },
      detectorConfidenceBuckets: { zero_to_quarter: 0, quarter_to_half: 0, half_to_high: 0, high: 0 },
      recognizerConfidenceBuckets: { zero_to_quarter: 0, quarter_to_half: 0, half_to_high: 0, high: 0 },
    } };
    expect(normalizePaddleBatchRunnerOutput({ version: 2,
      results: [{ ...entry, diagnostic }] }, [input], expected)[0]).toMatchObject({
      outcome: "accepted", result: { regions: [], lines: [] }, diagnostic: expect.any(Object),
    });
  });

  it("does not create a printed-page anchor from a numeric line inside an image", () => {
    const result = normalizePaddleLayoutOcrResult({ ...base, ...finalCounts(1), layout: [
      { label: "image", score: 0.97, bbox: [400, 1200, 600, 1400] },
      { label: "number", score: 0.96, bbox: [450, 1280, 550, 1380] },
    ], ocr: [{ text: "7", score: 0.98, bbox: [470, 1300, 530, 1360] }] }, {
      expectedImageSha256: hash("1"), expectedEngineHash: hash("2"),
      expectedModelManifestHash: hash("3"), expectedConfigHash: hash("4"),
    });
    expect(result.regions.map((region) => region.label)).toEqual(["page_number"]);
    expect(result.lines).toEqual([]);
    expect(inferPaddlePrintedPageAnchor(result)).toBeNull();
  });

  it("binds the image-only catalog policy into schema and printed-page anchor hashes", () => {
    expect(PADDLE_SGK_CONFIG.catalogFallbackPolicy).toBe("exclude-image-container-v1");
    expect(PADDLE_SGK_CONFIG.resultSchema).toBe("paddle-3.2-batch-final-rec-polys-v4");
    expect(PADDLE_PRINTED_PAGE_LINE_ANCHOR_VERSION_HASH).not.toBe(
      createHash("sha256").update("paddle-printed-page-line-anchor-v1:strict-top-bottom:unique-line:full-render-bound")
        .digest("hex"),
    );
  });
});
