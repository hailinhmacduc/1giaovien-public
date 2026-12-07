import { execFile as nodeExecFile } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, lstat, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";

import type { CatalogPaddlePrintedPageLineAnchor } from "./catalog-remediation-parser.js";

export const PADDLE_PRINTED_PAGE_LINE_ANCHOR_VERSION_HASH = createHash("sha256")
  .update("paddle-printed-page-line-anchor-v2:strict-top-bottom:unique-line:full-render-bound:image-container-excluded")
  .digest("hex");

export type PaddleModelArtifact = { path: string; bytes: number; sha256: string };

export const PADDLE_SGK_MODEL_ARTIFACTS: readonly PaddleModelArtifact[] = Object.freeze([
  { path: "official_models/PP-DocLayout-S/inference.json", bytes: 339876, sha256: "ac09e931895d4c442e5379ab3b7e9b583baf288e816ab7675ca519da9eb2a9d7" },
  { path: "official_models/PP-DocLayout-S/inference.pdiparams", bytes: 4804904, sha256: "491c3382d84ca04d2033afbee0c105942ed82fea392bb4a19170646adebe088a" },
  { path: "official_models/PP-DocLayout-S/inference.yml", bytes: 1579, sha256: "6f690098c438214c67822239a568f0bc2bbe97a8f02fba93e492d4f2c47523c3" },
  { path: "official_models/PP-OCRv5_mobile_det/inference.json", bytes: 229777, sha256: "05feef1acb00aa4cd7362b15f7f501fc4f99d7b1fa73c1c871e0c7b1504b0f5c" },
  { path: "official_models/PP-OCRv5_mobile_det/inference.pdiparams", bytes: 4692937, sha256: "afa1820cb16c1fd0dad589d0f8b389139061c1ef6d68019685fd07be997dda5b" },
  { path: "official_models/PP-OCRv5_mobile_det/inference.yml", bytes: 903, sha256: "98069072e1b6b37d727fd9d9f11725faa46d6ea0de012f2ed26caea011c37699" },
  { path: "official_models/latin_PP-OCRv5_mobile_rec/inference.json", bytes: 217712, sha256: "820b2ee8e5072de5156c3d55124c2b03c82ef278d59f453f857c0789bacb4da1" },
  { path: "official_models/latin_PP-OCRv5_mobile_rec/inference.pdiparams", bytes: 7965915, sha256: "53cdc8b481a7394bb108f96d0fb3432b0a8f392e22c7d18f06dbb2d42b8b25f9" },
  { path: "official_models/latin_PP-OCRv5_mobile_rec/inference.yml", bytes: 6817, sha256: "0bbe984570f597af3638e50bdf2e8276f3ab26a61966096538b3b0d1849f5c84" },
]);

export const PADDLE_SGK_CONFIG = Object.freeze({
  paddleVersion: "3.2.0", paddleOcrVersion: "3.2.0", paddleXVersion: "3.2.1",
  layoutModel: "PP-DocLayout-S", detectionModel: "PP-OCRv5_mobile_det",
  recognitionModel: "latin_PP-OCRv5_mobile_rec", device: "cpu",
  layoutThreshold: 0.5, recognitionThreshold: 0.5,
  useDocOrientationClassify: false, useDocUnwarping: false, useTextlineOrientation: false,
  useFormula: false, useSeal: false, useTable: false, useChart: false,
  batchPolicy: "strict-first-lazy-zero-threshold-v1", batchWorkerCount: 1,
  catalogFallbackPolicy: "exclude-image-container-v1",
  resultSchema: "paddle-3.2-batch-final-rec-polys-v4",
});

export type PaddleCanonicalLayoutLabel =
  | "title" | "paragraph_title" | "table_of_contents" | "page_number" | "header" | "footer" | "formula";

type RawPaddleResult = {
  imageSha256: string;
  width: number;
  height: number;
  engineHash: string;
  modelManifestHash: string;
  configHash: string;
  paddleVersion: string;
  paddleOcrVersion: string;
  paddleXVersion: string;
  settings: Record<string, unknown>;
  finalPolygonCount: number;
  finalBoxCount: number;
  finalTextCount: number;
  finalScoreCount: number;
  layout: Array<{ label: string; score: number; bbox: unknown }>;
  ocr: Array<{ text: string; score: number; bbox: unknown }>;
};

type ConfidenceBuckets = {
  zero_to_quarter: number;
  quarter_to_half: number;
  half_to_high: number;
  high: number;
};

export type PaddleDiagnosticResult = {
  width: number;
  height: number;
  imageContentHashBucket: string;
  entropyBucket: "near_blank" | "low" | "medium" | "high";
  inkCoverageBucket: "near_blank" | "sparse" | "moderate" | "dense";
  rawLayoutBoxCount: number;
  rawLayoutClassCount: number;
  rawLayoutClassHash: string;
  selectedLayoutBoxCount: number;
  selectedLayoutAboveAcceptanceCount: number;
  rawTextDetectorBoxCount: number;
  recognizerResultCount: number;
  ocrResultKeyCount: number;
  ocrResultKeyHash: string;
  finalPolygonCount: number;
  finalBoxCount: number;
  finalTextCount: number;
  finalScoreCount: number;
  layoutConfidenceBuckets: ConfidenceBuckets;
  detectorConfidenceBuckets: ConfidenceBuckets;
  recognizerConfidenceBuckets: ConfidenceBuckets;
};

type RawPaddleDiagnosticEnvelope = Omit<RawPaddleResult,
  "layout" | "ocr" | "finalPolygonCount" | "finalBoxCount" | "finalTextCount" | "finalScoreCount"> & {
  diagnosticMode: unknown;
  diagnostic: unknown;
};

export type PaddleLayoutOcrResult = {
  imageSha256: string;
  width: number;
  height: number;
  engineHash: string;
  modelManifestHash: string;
  configHash: string;
  regions: Array<{ label: PaddleCanonicalLayoutLabel; score: number; bbox: [number, number, number, number] }>;
  lines: Array<{ text: string; score: number; bbox: [number, number, number, number];
    regionLabel: PaddleCanonicalLayoutLabel | "unassigned";
    matchKind: "layout" | "ocr_line_fallback";
    evidenceHash: string;
    confidenceBucket: "accepted" | "high" }>;
};

export type PaddleBatchPageIdentity = {
  pageNumber: number;
  pageId: string;
  pageContentHash: string;
  imageSha256: string;
};

export type PaddleBatchOutcome = (PaddleBatchPageIdentity & {
  outcome: "accepted";
  result: PaddleLayoutOcrResult;
  diagnostic?: PaddleDiagnosticResult;
}) | (PaddleBatchPageIdentity & {
  outcome: "failed";
  reasonCode: string;
  diagnostic?: PaddleDiagnosticResult;
});

const SHA256 = /^[a-f0-9]{64}$/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const KNOWN_LAYOUT_LABELS = new Set([
  "paragraph_title", "image", "text", "number", "abstract", "content", "figure_title", "formula", "table",
  "table_title", "reference", "doc_title", "footnote", "header", "algorithm", "footer", "seal", "chart_title",
  "chart", "formula_number", "header_image", "footer_image", "aside_text",
  "title", "table_of_contents", "page_number",
]);
const LABEL_MAP = new Map<string, PaddleCanonicalLayoutLabel>([
  ["doc_title", "title"], ["title", "title"], ["paragraph_title", "paragraph_title"],
  ["table_of_contents", "table_of_contents"], ["number", "page_number"], ["page_number", "page_number"],
  ["header", "header"], ["footer", "footer"], ["formula", "formula"],
]);

export function normalizePaddleLayoutOcrResult(
  raw: RawPaddleResult,
  expected: { expectedImageSha256: string; expectedEngineHash: string;
    expectedModelManifestHash: string; expectedConfigHash: string },
): PaddleLayoutOcrResult {
  assertPaddleIdentity(raw, expected);
  if (!Number.isSafeInteger(raw.width) || !Number.isSafeInteger(raw.height) || raw.width < 1 || raw.height < 1
    || raw.width > 20_000 || raw.height > 20_000 || !Array.isArray(raw.layout) || !Array.isArray(raw.ocr)
    || raw.layout.length > 1_000 || raw.ocr.length > 10_000) throw new Error("paddle_result_invalid");
  const finalCounts = [raw.finalPolygonCount, raw.finalBoxCount, raw.finalTextCount, raw.finalScoreCount];
  if (finalCounts.some((count) => !Number.isSafeInteger(count) || count < 0 || count > 10_000
    || count !== raw.ocr.length)) throw new Error("paddle_ocr_cardinality_invalid");
  const regions: PaddleLayoutOcrResult["regions"] = [];
  const catalogFallbackExcludedRegions: Array<[number, number, number, number]> = [];
  for (const region of raw.layout) {
    if (!KNOWN_LAYOUT_LABELS.has(region.label)) throw new Error("paddle_layout_label_unknown");
    if (!Number.isFinite(region.score) || region.score < PADDLE_SGK_CONFIG.layoutThreshold || region.score > 1) {
      throw new Error("paddle_layout_confidence_invalid");
    }
    const bbox = normalizeBbox(region.bbox, raw.width, raw.height, "paddle_layout_bbox_invalid");
    if (region.label === "image") catalogFallbackExcludedRegions.push(bbox);
    const label = LABEL_MAP.get(region.label);
    if (label) regions.push({ label, score: region.score, bbox });
  }
  regions.sort(byGeometry);
  const parsedLines: Array<{ text: string; score: number; bbox: [number, number, number, number];
    region: PaddleLayoutOcrResult["regions"][number] | undefined; excludedFromCatalog: boolean }> = [];
  for (const line of raw.ocr) {
    if (typeof line.text !== "string" || line.text.length < 1 || line.text.length > 2_000
      || !Number.isFinite(line.score) || line.score < PADDLE_SGK_CONFIG.recognitionThreshold || line.score > 1) {
      throw new Error("paddle_ocr_evidence_invalid");
    }
    const bbox = normalizeBbox(line.bbox, raw.width, raw.height, "paddle_ocr_bbox_invalid");
    const centerX = (bbox[0] + bbox[2]) / 2;
    const centerY = (bbox[1] + bbox[3]) / 2;
    const region = regions.find((candidate) => centerX >= candidate.bbox[0] && centerX <= candidate.bbox[2]
      && centerY >= candidate.bbox[1] && centerY <= candidate.bbox[3]);
    const excludedFromCatalog = catalogFallbackExcludedRegions.some((candidate) =>
      centerX >= candidate[0] && centerX <= candidate[2] && centerY >= candidate[1] && centerY <= candidate[3]);
    parsedLines.push({ text: line.text.normalize("NFC"), score: line.score, bbox, region, excludedFromCatalog });
  }
  const fallbackCandidates = parsedLines.filter((line) =>
    !line.region && !line.excludedFromCatalog && line.score >= 0.85);
  if (hasOverlappingDuplicateBoxes(fallbackCandidates.map((line) => line.bbox))) {
    throw new Error("paddle_ocr_bbox_overlap");
  }
  const lines: PaddleLayoutOcrResult["lines"] = parsedLines.flatMap((line) => {
    if (line.excludedFromCatalog) return [];
    if (!line.region && line.score < 0.85) return [];
    const matchKind = line.region ? "layout" as const : "ocr_line_fallback" as const;
    return [{ text: line.text, score: line.score, bbox: line.bbox,
      regionLabel: line.region?.label ?? "unassigned", matchKind,
      evidenceHash: sha256(stableJson({ text: line.text.normalize("NFKC"), bbox: line.bbox })),
      confidenceBucket: line.score >= 0.93 ? "high" as const : "accepted" as const }];
  });
  lines.sort(byGeometry);
  return { imageSha256: raw.imageSha256, width: raw.width, height: raw.height,
    engineHash: raw.engineHash, modelManifestHash: raw.modelManifestHash, configHash: raw.configHash, regions, lines };
}

export function normalizePaddleDiagnosticResult(
  raw: RawPaddleDiagnosticEnvelope,
  expected: { expectedImageSha256: string; expectedEngineHash: string;
    expectedModelManifestHash: string; expectedConfigHash: string },
): PaddleDiagnosticResult {
  assertPaddleIdentity(raw, expected);
  if (raw.diagnosticMode !== "zero_threshold" || !isRecord(raw.diagnostic)) {
    throw new Error("paddle_diagnostic_invalid");
  }
  const diagnostic = raw.diagnostic;
  const width = diagnostic.width;
  const height = diagnostic.height;
  const rawLayoutBoxCount = diagnostic.rawLayoutBoxCount;
  const rawLayoutClassCount = diagnostic.rawLayoutClassCount;
  const rawTextDetectorBoxCount = diagnostic.rawTextDetectorBoxCount;
  const recognizerResultCount = diagnostic.recognizerResultCount;
  const ocrResultKeyCount = diagnostic.ocrResultKeyCount;
  const finalPolygonCount = diagnostic.finalPolygonCount;
  const finalBoxCount = diagnostic.finalBoxCount;
  const finalTextCount = diagnostic.finalTextCount;
  const finalScoreCount = diagnostic.finalScoreCount;
  const selectedLayoutBoxCount = diagnostic.selectedLayoutBoxCount;
  const selectedLayoutAboveAcceptanceCount = diagnostic.selectedLayoutAboveAcceptanceCount;
  if (!isBoundedCount(width, 20_000, 1) || !isBoundedCount(height, 20_000, 1)
    || width !== raw.width || height !== raw.height
    || typeof diagnostic.imageContentHashBucket !== "string" || !/^[a-f0-9]{2}$/u.test(diagnostic.imageContentHashBucket)
    || !isEntropyBucket(diagnostic.entropyBucket) || !isInkCoverageBucket(diagnostic.inkCoverageBucket)
    || !isBoundedCount(rawLayoutBoxCount, 1_000) || !isBoundedCount(rawLayoutClassCount, 1_000)
    || rawLayoutClassCount > rawLayoutBoxCount
    || typeof diagnostic.rawLayoutClassHash !== "string" || !SHA256.test(diagnostic.rawLayoutClassHash)
    || !isBoundedCount(selectedLayoutBoxCount, 1_000) || selectedLayoutBoxCount > rawLayoutBoxCount
    || !isBoundedCount(selectedLayoutAboveAcceptanceCount, 1_000)
    || selectedLayoutAboveAcceptanceCount > selectedLayoutBoxCount
    || !isBoundedCount(rawTextDetectorBoxCount, 10_000) || !isBoundedCount(recognizerResultCount, 10_000)
    || !isBoundedCount(ocrResultKeyCount, 1_000)
    || typeof diagnostic.ocrResultKeyHash !== "string" || !SHA256.test(diagnostic.ocrResultKeyHash)
    || !isBoundedCount(finalPolygonCount, 10_000) || !isBoundedCount(finalBoxCount, 10_000)
    || !isBoundedCount(finalTextCount, 10_000) || !isBoundedCount(finalScoreCount, 10_000)
    || recognizerResultCount !== finalScoreCount || finalPolygonCount !== finalBoxCount
    || finalBoxCount !== finalTextCount || finalTextCount !== finalScoreCount) {
    throw new Error("paddle_diagnostic_invalid");
  }
  const layoutConfidenceBuckets = normalizeConfidenceBuckets(diagnostic.layoutConfidenceBuckets, rawLayoutBoxCount);
  const detectorConfidenceBuckets = normalizeConfidenceBuckets(
    diagnostic.detectorConfidenceBuckets, rawTextDetectorBoxCount,
  );
  const recognizerConfidenceBuckets = normalizeConfidenceBuckets(
    diagnostic.recognizerConfidenceBuckets, recognizerResultCount,
  );
  return {
    width, height, imageContentHashBucket: diagnostic.imageContentHashBucket,
    entropyBucket: diagnostic.entropyBucket, inkCoverageBucket: diagnostic.inkCoverageBucket,
    rawLayoutBoxCount, rawLayoutClassCount, rawLayoutClassHash: diagnostic.rawLayoutClassHash,
    selectedLayoutBoxCount, selectedLayoutAboveAcceptanceCount,
    rawTextDetectorBoxCount, recognizerResultCount,
    ocrResultKeyCount, ocrResultKeyHash: diagnostic.ocrResultKeyHash,
    finalPolygonCount, finalBoxCount, finalTextCount, finalScoreCount,
    layoutConfidenceBuckets, detectorConfidenceBuckets, recognizerConfidenceBuckets,
  };
}

export function normalizePaddleBatchRunnerOutput(
  raw: unknown,
  inputs: PaddleBatchPageIdentity[],
  expected: { expectedEngineHash: string; expectedModelManifestHash: string; expectedConfigHash: string },
): PaddleBatchOutcome[] {
  if (inputs.length < 1 || inputs.length > 25 || !isRecord(raw)
    || !exactKeys(raw, ["version", "results"]) || raw.version !== 2 || !Array.isArray(raw.results)
    || raw.results.length !== inputs.length) throw new Error("paddle_runner_batch_identity_invalid");
  const inputKeys = new Set<string>();
  const pageNumbers = new Set<number>();
  const pageIds = new Set<string>();
  let previousPageNumber = 0;
  for (const input of inputs) {
    if (!Number.isSafeInteger(input.pageNumber) || input.pageNumber <= previousPageNumber || !UUID.test(input.pageId)
      || !SHA256.test(input.pageContentHash) || !SHA256.test(input.imageSha256)
      || pageNumbers.has(input.pageNumber) || pageIds.has(input.pageId)
      || inputKeys.has(`${input.pageNumber}|${input.pageId}|${input.pageContentHash}|${input.imageSha256}`)) {
      throw new Error("paddle_runner_batch_input_invalid");
    }
    pageNumbers.add(input.pageNumber);
    pageIds.add(input.pageId);
    inputKeys.add(`${input.pageNumber}|${input.pageId}|${input.pageContentHash}|${input.imageSha256}`);
    previousPageNumber = input.pageNumber;
  }
  return raw.results.map((entry, index): PaddleBatchOutcome => {
    const input = inputs[index]!;
    if (!isRecord(entry) || entry.ordinal !== index + 1 || entry.pageNumber !== input.pageNumber
      || entry.pageId !== input.pageId || entry.pageContentHash !== input.pageContentHash
      || entry.imageSha256 !== input.imageSha256 || (entry.outcome !== "accepted" && entry.outcome !== "failed")) {
      throw new Error("paddle_runner_batch_identity_invalid");
    }
    const identity = { pageNumber: input.pageNumber, pageId: input.pageId,
      pageContentHash: input.pageContentHash, imageSha256: input.imageSha256 };
    const nestedExpected = { expectedImageSha256: input.imageSha256, ...expected };
    if (entry.outcome === "accepted") {
      if (!isRecord(entry.recognition)
        || !exactKeys(entry.recognition, ["imageSha256", "width", "height", "paddleVersion", "paddleOcrVersion",
          "paddleXVersion", "settings", "finalPolygonCount", "finalBoxCount", "finalTextCount", "finalScoreCount",
          "layout", "ocr"])) {
        throw new Error("paddle_runner_batch_result_invalid");
      }
      const attach = (value: Record<string, unknown>) => ({ ...value, engineHash: expected.expectedEngineHash,
        modelManifestHash: expected.expectedModelManifestHash, configHash: expected.expectedConfigHash });
      const result = normalizePaddleLayoutOcrResult(attach(entry.recognition) as RawPaddleResult, nestedExpected);
      const strictZero = result.regions.length === 0 && result.lines.length === 0;
      if (strictZero && entry.diagnostic === undefined) throw new Error("paddle_runner_diagnostic_required");
      if (!strictZero && entry.diagnostic !== undefined) throw new Error("paddle_runner_diagnostic_unexpected");
      const expectedEntryKeys = strictZero
        ? ["ordinal", "pageNumber", "pageId", "pageContentHash", "imageSha256", "outcome", "diagnostic", "recognition"]
        : ["ordinal", "pageNumber", "pageId", "pageContentHash", "imageSha256", "outcome", "recognition"];
      if (!exactKeys(entry, expectedEntryKeys)) throw new Error("paddle_runner_batch_result_invalid");
      if (!strictZero) return { ...identity, outcome: "accepted", result };
      if (!isRecord(entry.diagnostic)
        || !exactKeys(entry.diagnostic, ["imageSha256", "width", "height", "paddleVersion", "paddleOcrVersion",
          "paddleXVersion", "settings", "diagnosticMode", "diagnostic"])) {
        throw new Error("paddle_runner_diagnostic_required");
      }
      return { ...identity, outcome: "accepted", result,
        diagnostic: normalizePaddleDiagnosticResult(
          attach(entry.diagnostic) as RawPaddleDiagnosticEnvelope, nestedExpected,
        ) };
    }
    if (!exactKeys(entry, entry.diagnostic === undefined
      ? ["ordinal", "pageNumber", "pageId", "pageContentHash", "imageSha256", "outcome", "reasonCode"]
      : ["ordinal", "pageNumber", "pageId", "pageContentHash", "imageSha256", "outcome", "reasonCode", "diagnostic"])
      || typeof entry.reasonCode !== "string" || !/^[a-z][a-z0-9_]+$/u.test(entry.reasonCode)
      || (entry.diagnostic !== undefined && (!isRecord(entry.diagnostic)
        || !exactKeys(entry.diagnostic, ["imageSha256", "width", "height", "paddleVersion", "paddleOcrVersion",
          "paddleXVersion", "settings", "diagnosticMode", "diagnostic"])))) {
      throw new Error("paddle_runner_batch_result_invalid");
    }
    const diagnostic = entry.diagnostic === undefined ? undefined : normalizePaddleDiagnosticResult({
      ...entry.diagnostic, engineHash: expected.expectedEngineHash,
      modelManifestHash: expected.expectedModelManifestHash, configHash: expected.expectedConfigHash,
    } as RawPaddleDiagnosticEnvelope, nestedExpected);
    return { ...identity, outcome: "failed", reasonCode: entry.reasonCode, ...(diagnostic ? { diagnostic } : {}) };
  });
}

export function inferPaddlePrintedPageAnchor(result: PaddleLayoutOcrResult): number | null {
  return selectPaddlePrintedPageAnchorLine(result)?.printedPage ?? null;
}

export function buildPaddlePrintedPageLineAnchor(
  result: PaddleLayoutOcrResult,
  page: { physicalPageNumber: number; pageId: string; pageContentHash: string },
): CatalogPaddlePrintedPageLineAnchor | null {
  const selected = selectPaddlePrintedPageAnchorLine(result);
  if (!selected) return null;
  return {
    physicalPageNumber: page.physicalPageNumber,
    pageId: page.pageId,
    pageContentHash: page.pageContentHash,
    renderImageSha256: result.imageSha256,
    printedPage: selected.printedPage,
    confidenceBucket: selected.line.confidenceBucket,
    lineBand: selected.lineBand,
    lineEvidenceHash: selected.line.evidenceHash,
    lineAnchorVersionHash: PADDLE_PRINTED_PAGE_LINE_ANCHOR_VERSION_HASH,
    ocrModelManifestHash: result.modelManifestHash,
  };
}

function selectPaddlePrintedPageAnchorLine(result: PaddleLayoutOcrResult): {
  printedPage: number;
  line: PaddleLayoutOcrResult["lines"][number];
  lineBand: "top" | "bottom";
} | null {
  const candidates = result.lines.flatMap((line) => {
    if (line.score < 0.85 || !new Set(["page_number", "header", "footer", "unassigned"]).has(line.regionLabel)) return [];
    const lineBand = line.bbox[3] / result.height <= 0.12 ? "top" as const
      : line.bbox[1] / result.height >= 0.88 ? "bottom" as const : null;
    return lineBand ? [{ line, lineBand }] : [];
  });
  const parsed = candidates.flatMap((line) => {
    const normalized = line.line.text.normalize("NFKC").trim();
    if (!/^\d{1,3}$/u.test(normalized)) return [];
    const value = Number(normalized);
    return value >= 1 && value <= 600 ? [{ printedPage: value, ...line }] : [];
  });
  if (parsed.length !== 1) return null;
  return parsed[0]!;
}

export function summarizePaddleLayoutOcrResults(results: PaddleLayoutOcrResult[]) {
  const regionCounts: Partial<Record<PaddleCanonicalLayoutLabel, number>> = {};
  for (const region of results.flatMap((result) => result.regions)) {
    regionCounts[region.label] = (regionCounts[region.label] ?? 0) + 1;
  }
  return { pageCount: results.length, regionCounts,
    recognizedLineCount: results.reduce((sum, result) => sum + result.lines.length, 0),
    fallbackLineCount: results.reduce((sum, result) => sum
      + result.lines.filter((line) => line.matchKind === "ocr_line_fallback").length, 0),
    directAnchorCount: results.filter((result) => inferPaddlePrintedPageAnchor(result) !== null).length };
}

export function paddleOcrLinesForCatalog(result: PaddleLayoutOcrResult): Array<{
  text: string;
  source: "native_ocr";
  confidence: number;
  topRatio: number;
  rightRatio: number;
  heightRatioToPageMedian: number;
}> {
  const heights = result.lines.map((line) => line.bbox[3] - line.bbox[1]).sort((left, right) => left - right);
  const median = medianValue(heights);
  return result.lines.map((line) => ({ text: line.text, source: "native_ocr",
    confidence: line.score, topRatio: line.bbox[1] / result.height, rightRatio: line.bbox[2] / result.width,
    heightRatioToPageMedian: median > 0 ? (line.bbox[3] - line.bbox[1]) / median : 1 }));
}

export function validatePaddleArtifactInventory(
  expected: readonly PaddleModelArtifact[], actual: readonly PaddleModelArtifact[],
): void {
  if (stableJson([...expected].sort(byPath)) !== stableJson([...actual].sort(byPath))) {
    throw new Error("paddle_model_artifact_changed");
  }
}

export async function createPaddleLayoutOcrProvider(options: {
  engineRoot: string;
  runnerPath: string;
}): Promise<{
  engineHash: string;
  modelManifestHash: string;
  configHash: string;
  processBatch(inputs: Array<PaddleBatchPageIdentity & { png: Buffer }>): Promise<PaddleBatchOutcome[]>;
  recognize(input: { png: Buffer; imageSha256: string }): Promise<PaddleLayoutOcrResult>;
  diagnose(input: { png: Buffer; imageSha256: string }): Promise<PaddleDiagnosticResult>;
}> {
  const root = await assertPrivateDirectory(options.engineRoot);
  const cache = await assertPrivateDirectory(join(root, "model-cache"));
  const runtime = await assertPrivateDirectory(join(root, "runtime"));
  const pythonPath = join(root, "venv-paddle-attempt1", "bin", "python");
  const runnerPath = await realpath(options.runnerPath);
  if (runnerPath !== resolve(options.runnerPath)) throw new Error("paddle_runner_path_invalid");
  const runner = await readFile(runnerPath);
  const runnerHash = sha256(runner);
  const actualArtifacts = await readArtifactInventory(cache);
  validatePaddleArtifactInventory(PADDLE_SGK_MODEL_ARTIFACTS, actualArtifacts);
  const modelManifestHash = sha256(stableJson(PADDLE_SGK_MODEL_ARTIFACTS));
  const configHash = sha256(stableJson(PADDLE_SGK_CONFIG));
  const engineHash = sha256(stableJson({ versions: {
    paddle: PADDLE_SGK_CONFIG.paddleVersion, paddleocr: PADDLE_SGK_CONFIG.paddleOcrVersion,
    paddlex: PADDLE_SGK_CONFIG.paddleXVersion,
  }, runnerHash, modelManifestHash, configHash }));
  const run = async (input: { png: Buffer; imageSha256: string }, diagnostic: boolean): Promise<unknown> => {
      if (!SHA256.test(input.imageSha256) || sha256(input.png) !== input.imageSha256) {
        throw new Error("paddle_render_identity_changed");
      }
      const directory = await mkdtemp(join(runtime, ".paddle-page-"));
      await chmod(directory, 0o700);
      const imagePath = join(directory, "page.png");
      try {
        await writeFile(imagePath, input.png, { mode: 0o600, flag: "wx" });
        const stdout = await execPython(pythonPath, [runnerPath, imagePath, input.imageSha256,
          join(cache, "official_models", "PP-DocLayout-S"),
          join(cache, "official_models", "PP-OCRv5_mobile_det"),
          join(cache, "official_models", "latin_PP-OCRv5_mobile_rec"),
          ...(diagnostic ? ["diagnostic_zero_threshold"] : [])]);
        let raw: unknown;
        try { raw = JSON.parse(stdout); } catch { throw new Error("paddle_runner_output_invalid"); }
        if (!isRecord(raw) || typeof raw.error === "string") {
          throw new Error(typeof raw === "object" && raw !== null && "error" in raw
            && typeof (raw as { error?: unknown }).error === "string"
            && /^[a-z][a-z0-9_]+$/u.test((raw as { error: string }).error)
            ? (raw as { error: string }).error : "paddle_runner_output_invalid");
        }
        return { ...raw, engineHash, modelManifestHash, configHash };
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
  };
  const expected = (imageSha256: string) => ({ expectedImageSha256: imageSha256,
    expectedEngineHash: engineHash, expectedModelManifestHash: modelManifestHash, expectedConfigHash: configHash });
  return { engineHash, modelManifestHash, configHash,
    async processBatch(inputs: Array<PaddleBatchPageIdentity & { png: Buffer }>) {
      if (inputs.length < 1 || inputs.length > 25) throw new Error("paddle_runner_batch_input_invalid");
      const directory = await mkdtemp(join(runtime, ".paddle-batch-"));
      await chmod(directory, 0o700);
      const manifestPath = join(directory, "batch-manifest.json");
      try {
        const pages = [];
        for (const [index, input] of inputs.entries()) {
          if (!SHA256.test(input.imageSha256) || sha256(input.png) !== input.imageSha256
            || !Number.isSafeInteger(input.pageNumber) || input.pageNumber < 1 || !UUID.test(input.pageId)
            || !SHA256.test(input.pageContentHash)) throw new Error("paddle_runner_batch_input_invalid");
          const imageFile = `page-${String(index + 1).padStart(2, "0")}.png`;
          const imagePath = join(directory, imageFile);
          await writeFile(imagePath, input.png, { mode: 0o600, flag: "wx" });
          await chmod(imagePath, 0o600);
          pages.push({ ordinal: index + 1, pageNumber: input.pageNumber, pageId: input.pageId,
            pageContentHash: input.pageContentHash, imageFile, imageSha256: input.imageSha256 });
        }
        await writeFile(manifestPath, `${JSON.stringify({ version: 1, pages })}\n`, { mode: 0o600, flag: "wx" });
        await chmod(manifestPath, 0o600);
        const stdout = await execPython(pythonPath, [runnerPath, "batch", manifestPath,
          join(cache, "official_models", "PP-DocLayout-S"),
          join(cache, "official_models", "PP-OCRv5_mobile_det"),
          join(cache, "official_models", "latin_PP-OCRv5_mobile_rec"), "batch_v2"], 64 * 1024 * 1024, 1_800_000);
        let raw: unknown;
        try { raw = JSON.parse(stdout); } catch { throw new Error("paddle_runner_output_invalid"); }
        if (!isRecord(raw) || typeof raw.error === "string") {
          throw new Error(typeof raw === "object" && raw !== null && "error" in raw
            && typeof (raw as { error?: unknown }).error === "string"
            && /^[a-z][a-z0-9_]+$/u.test((raw as { error: string }).error)
            ? (raw as { error: string }).error : "paddle_runner_output_invalid");
        }
        return normalizePaddleBatchRunnerOutput(raw, inputs, {
          expectedEngineHash: engineHash, expectedModelManifestHash: modelManifestHash,
          expectedConfigHash: configHash,
        });
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
    async recognize(input) {
      return normalizePaddleLayoutOcrResult(await run(input, false) as RawPaddleResult, expected(input.imageSha256));
    },
    async diagnose(input) {
      return normalizePaddleDiagnosticResult(
        await run(input, true) as RawPaddleDiagnosticEnvelope, expected(input.imageSha256),
      );
    } };
}

async function readArtifactInventory(cache: string): Promise<PaddleModelArtifact[]> {
  const files: string[] = [];
  const walk = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isSymbolicLink()) throw new Error("paddle_model_artifact_changed");
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile()) files.push(path);
      else throw new Error("paddle_model_artifact_changed");
    }
  };
  await walk(join(cache, "official_models"));
  const result: PaddleModelArtifact[] = [];
  for (const path of files) {
    const metadata = await lstat(path);
    if ((metadata.mode & 0o077) !== 0) throw new Error("paddle_model_artifact_permissions_invalid");
    const bytes = await readFile(path);
    result.push({ path: relative(cache, path), bytes: bytes.byteLength, sha256: sha256(bytes) });
  }
  return result;
}

async function assertPrivateDirectory(path: string): Promise<string> {
  if (!resolve(path).startsWith(sep)) throw new Error("paddle_private_root_invalid");
  const canonical = await realpath(path);
  const metadata = await lstat(canonical);
  if (canonical !== resolve(path) || !metadata.isDirectory() || metadata.isSymbolicLink() || (metadata.mode & 0o077) !== 0) {
    throw new Error("paddle_private_root_invalid");
  }
  return canonical;
}

function normalizeBbox(value: unknown, width: number, height: number, code: string): [number, number, number, number] {
  if (!Array.isArray(value) || value.length !== 4 || value.some((item) => !Number.isFinite(item))) throw new Error(code);
  const bbox = value.map(Number) as [number, number, number, number];
  if (bbox[0] < 0 || bbox[1] < 0 || bbox[2] <= bbox[0] || bbox[3] <= bbox[1]
    || bbox[2] > width || bbox[3] > height) throw new Error(code);
  return bbox;
}

function settingsFromConfig(): Record<string, boolean> {
  return { useDocOrientationClassify: false, useDocUnwarping: false, useTextlineOrientation: false,
    useFormula: false, useSeal: false, useTable: false, useChart: false };
}

function assertPaddleIdentity(
  raw: Pick<RawPaddleResult, "imageSha256" | "engineHash" | "modelManifestHash" | "configHash"
    | "paddleVersion" | "paddleOcrVersion" | "paddleXVersion" | "settings">,
  expected: { expectedImageSha256: string; expectedEngineHash: string;
    expectedModelManifestHash: string; expectedConfigHash: string },
): void {
  if (!SHA256.test(raw.imageSha256) || raw.imageSha256 !== expected.expectedImageSha256) {
    throw new Error("paddle_render_identity_changed");
  }
  if (raw.engineHash !== expected.expectedEngineHash) throw new Error("paddle_engine_changed");
  if (raw.modelManifestHash !== expected.expectedModelManifestHash) throw new Error("paddle_model_manifest_changed");
  if (raw.configHash !== expected.expectedConfigHash) throw new Error("paddle_config_changed");
  if (raw.paddleVersion !== PADDLE_SGK_CONFIG.paddleVersion
    || raw.paddleOcrVersion !== PADDLE_SGK_CONFIG.paddleOcrVersion
    || raw.paddleXVersion !== PADDLE_SGK_CONFIG.paddleXVersion
    || stableJson(raw.settings) !== stableJson(settingsFromConfig())) throw new Error("paddle_engine_changed");
}

function normalizeConfidenceBuckets(value: unknown, expectedTotal: number): ConfidenceBuckets {
  if (!isRecord(value)) throw new Error("paddle_diagnostic_invalid");
  const keys: Array<keyof ConfidenceBuckets> = ["zero_to_quarter", "quarter_to_half", "half_to_high", "high"];
  if (Object.keys(value).sort().join(",") !== [...keys].sort().join(",")
    || keys.some((key) => !isBoundedCount(value[key], 10_000))
    || keys.reduce((sum, key) => sum + Number(value[key]), 0) !== expectedTotal) {
    throw new Error("paddle_diagnostic_invalid");
  }
  return { zero_to_quarter: Number(value.zero_to_quarter), quarter_to_half: Number(value.quarter_to_half),
    half_to_high: Number(value.half_to_high), high: Number(value.high) };
}

function isBoundedCount(value: unknown, maximum: number, minimum = 0): value is number {
  return Number.isSafeInteger(value) && Number(value) >= minimum && Number(value) <= maximum;
}
function isEntropyBucket(value: unknown): value is PaddleDiagnosticResult["entropyBucket"] {
  return value === "near_blank" || value === "low" || value === "medium" || value === "high";
}
function isInkCoverageBucket(value: unknown): value is PaddleDiagnosticResult["inkCoverageBucket"] {
  return value === "near_blank" || value === "sparse" || value === "moderate" || value === "dense";
}

function hasOverlappingDuplicateBoxes(boxes: Array<[number, number, number, number]>): boolean {
  for (let leftIndex = 0; leftIndex < boxes.length; leftIndex += 1) {
    const left = boxes[leftIndex]!;
    const leftArea = (left[2] - left[0]) * (left[3] - left[1]);
    for (let rightIndex = leftIndex + 1; rightIndex < boxes.length; rightIndex += 1) {
      const right = boxes[rightIndex]!;
      const intersectionWidth = Math.max(0, Math.min(left[2], right[2]) - Math.max(left[0], right[0]));
      const intersectionHeight = Math.max(0, Math.min(left[3], right[3]) - Math.max(left[1], right[1]));
      const intersection = intersectionWidth * intersectionHeight;
      const rightArea = (right[2] - right[0]) * (right[3] - right[1]);
      // Genuine duplicate detections are comparable-size boxes that nearly coincide. Keep the strict
      // 0.8 mutual-overlap threshold (unchanged, incl. the equal-size boundary), but additionally
      // require comparable size (smaller >= half the larger) so a tiny sub-glyph speck fully contained
      // in a large text box is not scored as a false 100% overlap. This only ever removes such
      // size-asymmetric false positives from the original min(area) check; it never relaxes it for
      // comparable-size pairs.
      const smaller = Math.min(leftArea, rightArea);
      if (intersection / smaller >= 0.8 && smaller / Math.max(leftArea, rightArea) >= 0.5) return true;
    }
  }
  return false;
}

function medianValue(values: number[]): number {
  if (values.length === 0) return 0;
  const middle = Math.floor(values.length / 2);
  return values.length % 2 === 1 ? values[middle]! : (values[middle - 1]! + values[middle]!) / 2;
}

function byGeometry<T extends { bbox: [number, number, number, number] }>(left: T, right: T): number {
  return left.bbox[1] - right.bbox[1] || left.bbox[0] - right.bbox[0]
    || left.bbox[3] - right.bbox[3] || left.bbox[2] - right.bbox[2];
}
function byPath(left: PaddleModelArtifact, right: PaddleModelArtifact): number { return left.path.localeCompare(right.path); }
function sha256(value: string | Buffer): string { return createHash("sha256").update(value).digest("hex"); }
function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(",")}}`;
}
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const expected = new Set(keys);
  return Object.keys(value).length === keys.length && Object.keys(value).every((key) => expected.has(key));
}
function execPython(command: string, args: string[], maxBuffer = 8 * 1024 * 1024, timeout = 180_000): Promise<string> {
  return new Promise((resolveRun, rejectRun) => nodeExecFile(command, args,
    { encoding: "utf8", maxBuffer, timeout,
      env: { ...process.env, PADDLE_PDX_MODEL_SOURCE: "BOS", FLAGS_use_mkldnn: "0" } },
    (error, stdout) => error ? rejectRun(new Error("paddle_runner_failed")) : resolveRun(stdout.trim())));
}
