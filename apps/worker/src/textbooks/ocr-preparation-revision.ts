import { createHash } from "node:crypto";

import {
  assessSgkAiPreparationPage,
  normalizeSgkAiText,
  prepareSgkAiChunks,
  SGK_AI_PREPARATION_VERSION,
  type SgkAiPreparationPage,
} from "./ai-preparation.js";
import type { PaddleLayoutOcrResult } from "./paddle-layout-ocr-adapter.js";
import type { TextBlock } from "./page-types.js";
import { pageContentHash } from "./persisted-page.js";
import type { OcrPageResult } from "./tesseract-ocr.js";

const SHA256 = /^[a-f0-9]{64}$/u;
const MIN_LINE_CONFIDENCE = 0.85;
const MIN_TEXT_SIMILARITY = 0.85;
const MIN_LENGTH_RATIO = 0.85;
const MAX_LENGTH_RATIO = 1.15;
const MIN_PROSE_LINE_CONFIDENCE = 0.93;
const MIN_PROSE_LINE_CHARACTERS = 20;
const MIN_PROSE_LESSON_SEGMENTS = 3;
const MIN_PROSE_LESSON_CHARACTERS = 160;
const MIN_PROSE_LESSON_COVERAGE = 0.5;
const FORMULA_SIGNAL = /[=±×÷√∫∑≤≥≈∞]/gu;
const NUMERIC_SIGNAL = /\p{N}+/gu;
const SYSTEM_ALLOWED_QUALITY_REASONS = new Set([
  "formula_source_unreviewed", "visual_source_unreviewed", "soft_hyphen_removed",
  "invisible_characters_removed", "control_characters_removed",
]);

export interface OcrPreparationProjectionIdentity {
  expectedRenderImageSha256: string;
  expectedEngineHash: string;
  expectedModelManifestHash: string;
  expectedConfigHash: string;
  expectedCurrentPageContentHash: string;
  sourcePageWidth: number;
  sourcePageHeight: number;
}

export type OcrPreparationLineResult = Pick<PaddleLayoutOcrResult,
  "imageSha256" | "width" | "height" | "engineHash" | "modelManifestHash" | "configHash" | "lines">;

export interface OcrPreparationProjectionEvidence {
  renderImageSha256: string;
  engineHash: string;
  modelManifestHash: string;
  configHash: string;
  lineCount: number;
  confidenceBucket: "accepted" | "high";
  similarityBucket: "exact_or_near_exact" | "strict_match";
  lengthRatioBucket: "balanced";
  formulaSignalsBefore: number;
  formulaSignalsAfter: number;
  numericSignalsBefore: number;
  numericSignalsAfter: number;
  projectedPageContentHash: string;
  evidenceHash: string;
}

export interface OcrPreparationPageProjection {
  page: SgkAiPreparationPage;
  evidence: OcrPreparationProjectionEvidence;
}

export interface OcrPreparationProfileCandidate {
  profileHash: string;
  projection: OcrPreparationPageProjection | null;
}

export type OcrPreparationProfileSelection = {
  accepted: true;
  evaluatedProfileCount: number;
  selectedProfileHash: string;
  projection: OcrPreparationPageProjection;
} | {
  accepted: false;
  evaluatedProfileCount: number;
  reasonCode: "ocr_revision_no_profile_accepted" | "ocr_revision_profile_conflict";
};

export interface OcrPreparationProjectionDiagnostic {
  accepted: boolean;
  reasonCode: string | null;
  lineCount: number;
  confidenceBucketCounts: { below_strict: number; accepted: number; high: number };
  similarityBucket: "below_half" | "below_strict" | "strict_match" | "exact_or_near_exact";
  lengthRatioBucket: "short" | "balanced" | "long";
  formulaSignalsBefore: number;
  formulaSignalsAfter: number;
  numericSignalsBefore: number;
  numericSignalsAfter: number;
  diagnosticHash: string;
}

export interface OcrPreparationLessonRange {
  lessonId: string;
  pageStart: number;
  pageEnd: number;
}

export interface OcrPreparationRevisionCanaryResult {
  currentSourceFingerprint: string;
  currentPageFingerprint: string;
  proposedPageFingerprint: string;
  proposedRevisionEvidenceFingerprint: string;
  currentPageInventoryHash: string;
  proposedPageInventoryHash: string;
  currentChunkEvidenceHash: string;
  proposedChunkEvidenceHash: string;
  sourcePageCount: number;
  projectedPageCount: number;
  lessonCount: number;
  preTrustedLessonCount: number;
  postTrustedLessonCount: number;
  preProhibitedDebtLessonCount: number;
  postProhibitedDebtLessonCount: number;
  preProhibitedPageReasonCounts: Record<string, number>;
  postProhibitedPageReasonCounts: Record<string, number>;
  formulaCorruptionSignalCount: number;
  visualCorruptionSignalCount: number;
  strictlyImproved: true;
}

export type OcrProseCoverageBucket = "none" | "sparse" | "partial" | "substantial" | "high";

export interface OcrProseLinePageProjection {
  pageIdentityHash: string;
  pageNumber: number;
  currentPageContentHash: string;
  renderImageSha256: string;
  engineHash: string;
  modelManifestHash: string;
  configHash: string;
  acceptedSegmentCount: number;
  rejectedSegmentCount: number;
  acceptedCharacterCount: number;
  currentCharacterCount: number;
  coverageBucket: OcrProseCoverageBucket;
  confidenceBucketCounts: { high: number };
  rejectionReasonCounts: Record<string, number>;
  segmentEvidenceHashes: string[];
  evidenceHash: string;
}

export interface OcrProseLessonCoverageResult {
  lessonCount: number;
  eligibleLessonCount: number;
  coverageBuckets: Record<OcrProseCoverageBucket, number>;
  rejectionReasonCounts: Record<string, number>;
  lessons: Array<{
    lessonIdentityHash: string;
    eligible: boolean;
    coverageBucket: OcrProseCoverageBucket;
    acceptedSegmentCount: number;
    acceptedCharacterCount: number;
    currentCharacterCount: number;
    pageEvidenceCount: number;
    expectedPageCount: number;
    pageEvidenceComplete: boolean;
  }>;
  evidenceHash: string;
}

export interface OcrProseProjectionQuarantinedPage {
  status: "quarantined";
  pageNumber: number;
  pageIdentityHash: string;
  currentPageContentHash: string;
  renderImageSha256: string;
  engineHash: string;
  modelManifestHash: string;
  configHash: string;
  reasonCode: string;
  evidenceHash: string;
}

export type OcrProseProjectionPageOutcome =
  | { status: "completed"; projection: OcrProseLinePageProjection }
  | OcrProseProjectionQuarantinedPage;

/**
 * Builds an in-memory candidate page for an append-only preparation revision.
 *
 * This function deliberately does not persist or reclassify anything. It
 * accepts only an OCR result which is bound to the exact render and pinned
 * engine, retains formula/numeric signals, and remains very close to the
 * existing source text. The caller must still create a new ingestion and
 * preparation revision before any candidate can become current.
 */
export function projectPaddleOcrPreparationPage(
  current: SgkAiPreparationPage,
  result: OcrPreparationLineResult,
  identity: OcrPreparationProjectionIdentity,
): OcrPreparationPageProjection {
  assertIdentity(result, identity, current.contentHash);
  if (current.assets.length > 0) throw new Error("ocr_revision_visual_source_present");
  if (!Number.isSafeInteger(result.width) || !Number.isSafeInteger(result.height)
    || result.width < 1 || result.height < 1 || result.lines.length < 1 || result.lines.length > 10_000) {
    throw new Error("ocr_revision_evidence_invalid");
  }

  const lines = result.lines.map((line) => {
    if (typeof line.text !== "string" || line.text.length < 1 || line.text.length > 2_000
      || !Number.isFinite(line.score) || line.score < MIN_LINE_CONFIDENCE || line.score > 1
      || !isValidBbox(line.bbox, result.width, result.height)) {
      if (Number.isFinite(line.score) && line.score < MIN_LINE_CONFIDENCE) {
        throw new Error("ocr_revision_confidence_low");
      }
      throw new Error("ocr_revision_evidence_invalid");
    }
    return { ...line, text: line.text.normalize("NFC") };
  }).sort(byGeometry);

  const rawText = lines.map((line) => line.text).join("\n");
  const normalizedBefore = normalizeSgkAiText(current.rawText).text;
  const normalizedAfter = normalizeSgkAiText(rawText).text;
  if (!normalizedBefore || !normalizedAfter) throw new Error("ocr_revision_evidence_invalid");

  const similarity = trigramDice(normalizedBefore, normalizedAfter);
  if (similarity < MIN_TEXT_SIMILARITY) throw new Error("ocr_revision_similarity_low");
  const lengthRatio = Array.from(normalizedAfter).length / Array.from(normalizedBefore).length;
  if (lengthRatio < MIN_LENGTH_RATIO || lengthRatio > MAX_LENGTH_RATIO) {
    throw new Error("ocr_revision_length_ratio_unbalanced");
  }

  const formulaBefore = signals(normalizedBefore, FORMULA_SIGNAL);
  const formulaAfter = signals(normalizedAfter, FORMULA_SIGNAL);
  if (!containsSignalMultiset(formulaAfter, formulaBefore)) {
    throw new Error("ocr_revision_formula_signal_lost");
  }
  if (!containsSignalMultiset(formulaBefore, formulaAfter)) {
    throw new Error("ocr_revision_formula_signal_added");
  }
  const numericBefore = signals(normalizedBefore, NUMERIC_SIGNAL);
  const numericAfter = signals(normalizedAfter, NUMERIC_SIGNAL);
  if (!containsSignalMultiset(numericAfter, numericBefore)) {
    throw new Error("ocr_revision_numeric_signal_lost");
  }
  if (!containsSignalMultiset(numericBefore, numericAfter)) {
    throw new Error("ocr_revision_numeric_signal_added");
  }

  const hashBlocks: TextBlock[] = lines.map((line) => ({
    text: line.text,
    x: line.bbox[0] / result.width * identity.sourcePageWidth,
    y: line.bbox[1] / result.height * identity.sourcePageHeight,
    width: (line.bbox[2] - line.bbox[0]) / result.width * identity.sourcePageWidth,
    height: (line.bbox[3] - line.bbox[1]) / result.height * identity.sourcePageHeight,
    fontName: null,
  }));
  const projectedPageContentHash = pageContentHash(
    current.pdfPageNumber,
    normalizedAfter,
    hashBlocks,
    true,
  );
  const minimumConfidence = Math.min(...lines.map((line) => line.score));
  const evidenceWithoutHash = {
    renderImageSha256: result.imageSha256,
    engineHash: result.engineHash,
    modelManifestHash: result.modelManifestHash,
    configHash: result.configHash,
    lineCount: lines.length,
    confidenceBucket: minimumConfidence >= 0.93 ? "high" as const : "accepted" as const,
    similarityBucket: similarity >= 0.95 ? "exact_or_near_exact" as const : "strict_match" as const,
    lengthRatioBucket: "balanced" as const,
    formulaSignalsBefore: formulaBefore.length,
    formulaSignalsAfter: formulaAfter.length,
    numericSignalsBefore: numericBefore.length,
    numericSignalsAfter: numericAfter.length,
    projectedPageContentHash,
  };
  const evidenceHash = sha256(stableJson(evidenceWithoutHash));

  return {
    page: {
      ...current,
      contentHash: projectedPageContentHash,
      rawText,
      normalizedText: normalizedAfter,
      blocks: lines.map((line, blockIndex) => ({ blockIndex, text: line.text })),
      ocrUsed: true,
      ocrConfidence: minimumConfidence,
    },
    evidence: { ...evidenceWithoutHash, evidenceHash },
  };
}

/** Content-free diagnostics only; never returns OCR/source text or geometry. */
export function diagnosePaddleOcrPreparationProjection(
  current: SgkAiPreparationPage,
  result: OcrPreparationLineResult,
  identity: OcrPreparationProjectionIdentity,
): OcrPreparationProjectionDiagnostic {
  let reasonCode: string | null = null;
  try {
    projectPaddleOcrPreparationPage(current, result, identity);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (!/^ocr_revision_[a-z0-9_]+$/u.test(message)) throw error;
    if (["ocr_revision_render_identity_changed", "ocr_revision_engine_changed", "ocr_revision_model_changed",
      "ocr_revision_config_changed", "ocr_revision_current_page_changed", "ocr_revision_identity_invalid"].includes(message)) {
      throw error;
    }
    reasonCode = message;
  }
  const rawText = result.lines.map((line) => line.text.normalize("NFC")).join("\n");
  const normalizedBefore = normalizeSgkAiText(current.rawText).text;
  const normalizedAfter = normalizeSgkAiText(rawText).text;
  const similarity = normalizedBefore && normalizedAfter ? trigramDice(normalizedBefore, normalizedAfter) : 0;
  const lengthRatio = normalizedBefore
    ? Array.from(normalizedAfter).length / Array.from(normalizedBefore).length
    : 0;
  const confidenceBucketCounts = { below_strict: 0, accepted: 0, high: 0 };
  for (const line of result.lines) {
    const bucket = line.score >= 0.93 ? "high" : line.score >= MIN_LINE_CONFIDENCE ? "accepted" : "below_strict";
    confidenceBucketCounts[bucket] += 1;
  }
  const formulaBefore = signals(normalizedBefore, FORMULA_SIGNAL);
  const formulaAfter = signals(normalizedAfter, FORMULA_SIGNAL);
  const numericBefore = signals(normalizedBefore, NUMERIC_SIGNAL);
  const numericAfter = signals(normalizedAfter, NUMERIC_SIGNAL);
  const withoutHash = {
    accepted: reasonCode === null,
    reasonCode,
    lineCount: result.lines.length,
    confidenceBucketCounts,
    similarityBucket: similarity >= 0.95 ? "exact_or_near_exact" as const
      : similarity >= MIN_TEXT_SIMILARITY ? "strict_match" as const
        : similarity >= 0.5 ? "below_strict" as const : "below_half" as const,
    lengthRatioBucket: lengthRatio < MIN_LENGTH_RATIO ? "short" as const
      : lengthRatio > MAX_LENGTH_RATIO ? "long" as const : "balanced" as const,
    formulaSignalsBefore: formulaBefore.length,
    formulaSignalsAfter: formulaAfter.length,
    numericSignalsBefore: numericBefore.length,
    numericSignalsAfter: numericAfter.length,
  };
  return { ...withoutHash, diagnosticHash: sha256(stableJson(withoutHash)) };
}

export function adaptTesseractOcrPreparationResult(
  result: OcrPageResult,
  identity: {
    imageSha256: string;
    pixelWidth: number;
    pixelHeight: number;
    engineHash: string;
    modelManifestHash: string;
    configHash: string;
  },
): OcrPreparationLineResult {
  if (![identity.imageSha256, identity.engineHash, identity.modelManifestHash, identity.configHash]
    .every((value) => SHA256.test(value))
    || !Number.isSafeInteger(identity.pixelWidth) || !Number.isSafeInteger(identity.pixelHeight)
    || identity.pixelWidth < 1 || identity.pixelHeight < 1
    || !result.lineEvidence || result.lineEvidence.length < 1 || result.lineEvidence.length > 10_000
    || result.coordinateSpace.kind !== "pdf_viewport_top_left"
    || result.coordinateSpace.width <= 0 || result.coordinateSpace.height <= 0) {
    throw new Error("ocr_revision_tesseract_evidence_invalid");
  }
  const scaleX = identity.pixelWidth / result.coordinateSpace.width;
  const scaleY = identity.pixelHeight / result.coordinateSpace.height;
  const lines: OcrPreparationLineResult["lines"] = result.lineEvidence.map((line): OcrPreparationLineResult["lines"][number] => {
    const bbox: [number, number, number, number] = [line.x * scaleX, line.y * scaleY,
      (line.x + line.width) * scaleX, (line.y + line.height) * scaleY];
    if (typeof line.text !== "string" || line.text.length < 1 || line.text.length > 2_000
      || !Number.isFinite(line.confidence) || line.confidence < 0 || line.confidence > 1
      || !isValidBbox(bbox, identity.pixelWidth, identity.pixelHeight)) {
      throw new Error("ocr_revision_tesseract_evidence_invalid");
    }
    const text = line.text.normalize("NFC");
    return { text, score: line.confidence, bbox, regionLabel: "unassigned",
      matchKind: "ocr_line_fallback", evidenceHash: sha256(stableJson({ text: text.normalize("NFKC"), bbox })),
      confidenceBucket: line.confidence >= 0.93 ? "high" : "accepted" };
  }).sort(byGeometry);
  return { imageSha256: identity.imageSha256, width: identity.pixelWidth, height: identity.pixelHeight,
    engineHash: identity.engineHash, modelManifestHash: identity.modelManifestHash,
    configHash: identity.configHash, lines };
}

/** Selects the first pinned profile only when every accepted profile agrees on normalized text. */
export function selectOcrPreparationProfile(
  candidates: readonly OcrPreparationProfileCandidate[],
): OcrPreparationProfileSelection {
  if (candidates.length < 1 || candidates.length > 16
    || candidates.some((candidate) => !SHA256.test(candidate.profileHash))
    || new Set(candidates.map((candidate) => candidate.profileHash)).size !== candidates.length) {
    throw new Error("ocr_revision_profile_inventory_invalid");
  }
  const accepted = candidates.filter((candidate): candidate is OcrPreparationProfileCandidate & {
    projection: OcrPreparationPageProjection;
  } => candidate.projection !== null);
  if (accepted.length === 0) {
    return { accepted: false, evaluatedProfileCount: candidates.length,
      reasonCode: "ocr_revision_no_profile_accepted" };
  }
  const normalizedTextHashes = new Set(accepted.map((candidate) => sha256(
    candidate.projection.page.normalizedText.normalize("NFKC"),
  )));
  if (normalizedTextHashes.size !== 1) {
    return { accepted: false, evaluatedProfileCount: candidates.length,
      reasonCode: "ocr_revision_profile_conflict" };
  }
  return { accepted: true, evaluatedProfileCount: candidates.length,
    selectedProfileHash: accepted[0]!.profileHash, projection: accepted[0]!.projection };
}

/**
 * Projects only exact, high-confidence prose lines as content-free evidence.
 * Formula/numeric/visual or structural lines are never promoted, and the
 * current page bytes remain unchanged.
 */
export function projectPaddleProseLineSegments(
  current: SgkAiPreparationPage,
  result: OcrPreparationLineResult,
  identity: OcrPreparationProjectionIdentity,
): OcrProseLinePageProjection {
  assertIdentity(result, identity, current.contentHash);
  if (!Number.isSafeInteger(current.pdfPageNumber) || current.pdfPageNumber < 1
    || !SHA256.test(current.contentHash) || !Number.isSafeInteger(result.width)
    || !Number.isSafeInteger(result.height) || result.width < 1 || result.height < 1
    || result.lines.length > 10_000) {
    throw new Error("ocr_prose_segment_evidence_invalid");
  }
  const ordered = result.lines.map((line) => {
    if (typeof line.text !== "string" || line.text.length < 1 || line.text.length > 2_000
      || !Number.isFinite(line.score) || line.score < 0 || line.score > 1
      || !isValidBbox(line.bbox, result.width, result.height)) {
      throw new Error("ocr_prose_segment_evidence_invalid");
    }
    return line;
  }).sort(byGeometry);
  if (hasOverlappingProseBoxes(ordered.map((line) => line.bbox))) {
    throw new Error("ocr_prose_segment_bbox_overlap");
  }

  const rejectionReasonCounts: Record<string, number> = {};
  const reject = (reason: string): void => {
    rejectionReasonCounts[reason] = (rejectionReasonCounts[reason] ?? 0) + 1;
  };
  const currentText = normalizeProseMatchText(current.rawText);
  const accepted: Array<{ start: number; end: number; evidenceHash: string }> = [];
  for (const line of ordered) {
    if (current.assets.length > 0) {
      reject("visual_page_present");
      continue;
    }
    if (line.score < MIN_PROSE_LINE_CONFIDENCE) {
      reject("confidence_below_high");
      continue;
    }
    if (!["unassigned", "title", "paragraph_title"].includes(line.regionLabel)) {
      reject(line.regionLabel === "formula" ? "formula_or_numeric_risk" : "structural_region_excluded");
      continue;
    }
    const normalized = normalizeProseMatchText(line.text);
    if (normalized.length < MIN_PROSE_LINE_CHARACTERS || normalized.split(" ").length < 4) {
      reject("prose_segment_too_short");
      continue;
    }
    if (signals(normalized, FORMULA_SIGNAL).length > 0 || signals(normalized, NUMERIC_SIGNAL).length > 0) {
      reject("formula_or_numeric_risk");
      continue;
    }
    const start = currentText.indexOf(normalized);
    if (start < 0) {
      reject("current_text_exact_match_missing");
      continue;
    }
    if (currentText.indexOf(normalized, start + 1) >= 0) {
      reject("current_text_match_ambiguous");
      continue;
    }
    const end = start + normalized.length;
    if (accepted.some((item) => start < item.end && end > item.start)) {
      reject("current_text_match_overlap");
      continue;
    }
    accepted.push({ start, end, evidenceHash: sha256(stableJson({
      pageContentHash: current.contentHash,
      renderImageSha256: result.imageSha256,
      lineTextHash: sha256(normalized),
      bboxHash: sha256(stableJson(line.bbox)),
      confidenceBucket: "high",
    })) });
  }
  accepted.sort((left, right) => left.start - right.start || left.end - right.end);
  const acceptedCharacterCount = accepted.reduce((sum, item) => sum + item.end - item.start, 0);
  const currentCharacterCount = currentText.length;
  const coverageBucket = proseCoverageBucket(currentCharacterCount > 0
    ? acceptedCharacterCount / currentCharacterCount : 0);
  const withoutHash = {
    pageIdentityHash: sha256(`${current.id}:${current.pdfPageNumber}:${current.contentHash}`),
    pageNumber: current.pdfPageNumber,
    currentPageContentHash: current.contentHash,
    renderImageSha256: result.imageSha256,
    engineHash: result.engineHash,
    modelManifestHash: result.modelManifestHash,
    configHash: result.configHash,
    acceptedSegmentCount: accepted.length,
    rejectedSegmentCount: ordered.length - accepted.length,
    acceptedCharacterCount,
    currentCharacterCount,
    coverageBucket,
    confidenceBucketCounts: { high: accepted.length },
    rejectionReasonCounts,
    segmentEvidenceHashes: accepted.map((item) => item.evidenceHash),
  };
  return { ...withoutHash, evidenceHash: sha256(stableJson(withoutHash)) };
}

/** Creates content-free evidence for a page rejected by the strict OCR adapter. */
export function quarantineOcrProseProjectionPage(input: {
  pageNumber: number;
  pageIdentityHash: string;
  currentPageContentHash: string;
  renderImageSha256: string;
  engineHash: string;
  modelManifestHash: string;
  configHash: string;
  reasonCode: string;
}): OcrProseProjectionQuarantinedPage {
  if (!Number.isSafeInteger(input.pageNumber) || input.pageNumber < 1
    || ![input.pageIdentityHash, input.currentPageContentHash, input.renderImageSha256,
      input.engineHash, input.modelManifestHash, input.configHash].every((value) => SHA256.test(value))
    || !/^(?:paddle|ocr_prose)_[a-z0-9_]+$/u.test(input.reasonCode)) {
    throw new Error("ocr_prose_projection_quarantine_invalid");
  }
  const withoutHash = {
    status: "quarantined" as const,
    pageNumber: input.pageNumber,
    pageIdentityHash: input.pageIdentityHash,
    currentPageContentHash: input.currentPageContentHash,
    renderImageSha256: input.renderImageSha256,
    engineHash: input.engineHash,
    modelManifestHash: input.modelManifestHash,
    configHash: input.configHash,
    reasonCode: input.reasonCode,
  };
  return { ...withoutHash, evidenceHash: sha256(stableJson(withoutHash)) };
}

/** Deterministic, idempotent resume merge for content-free page outcomes. */
export function mergeOcrProseProjectionPageOutcomes(
  existing: readonly OcrProseProjectionPageOutcome[],
  incoming: readonly OcrProseProjectionPageOutcome[],
  expected: { pageNumbers: readonly number[]; engineHash: string; modelManifestHash: string; configHash: string },
): OcrProseProjectionPageOutcome[] {
  if (expected.pageNumbers.length < 1 || expected.pageNumbers.length > 10_000
    || new Set(expected.pageNumbers).size !== expected.pageNumbers.length
    || expected.pageNumbers.some((pageNumber) => !Number.isSafeInteger(pageNumber) || pageNumber < 1)
    || ![expected.engineHash, expected.modelManifestHash, expected.configHash].every((value) => SHA256.test(value))
    || existing.length + incoming.length > 20_000) {
    throw new Error("ocr_prose_projection_checkpoint_invalid");
  }
  const expectedPages = new Set(expected.pageNumbers);
  const outcomes = new Map<number, OcrProseProjectionPageOutcome>();
  for (const outcome of [...existing, ...incoming]) {
    const pageNumber = outcome.status === "completed" ? outcome.projection.pageNumber : outcome.pageNumber;
    if (!expectedPages.has(pageNumber)) throw new Error("ocr_prose_projection_checkpoint_page_invalid");
    if (outcome.status === "completed") {
      const page = outcome.projection;
      if (page.engineHash !== expected.engineHash || page.modelManifestHash !== expected.modelManifestHash
        || page.configHash !== expected.configHash) {
        throw new Error("ocr_prose_projection_checkpoint_identity_changed");
      }
      validateOcrProseLinePageProjection(page);
    } else {
      if (outcome.engineHash !== expected.engineHash || outcome.modelManifestHash !== expected.modelManifestHash
        || outcome.configHash !== expected.configHash) {
        throw new Error("ocr_prose_projection_checkpoint_identity_changed");
      }
      const expectedQuarantine = quarantineOcrProseProjectionPage(outcome);
      if (expectedQuarantine.evidenceHash !== outcome.evidenceHash) {
        throw new Error("ocr_prose_projection_checkpoint_evidence_changed");
      }
    }
    const previous = outcomes.get(pageNumber);
    if (previous && stableJson(previous) !== stableJson(outcome)) {
      throw new Error("ocr_prose_projection_checkpoint_conflict");
    }
    outcomes.set(pageNumber, outcome);
  }
  return [...outcomes.entries()].sort(([left], [right]) => left - right).map(([, outcome]) => outcome);
}

export function evaluatePaddleProseLessonCoverage(
  pages: OcrProseLinePageProjection[],
  lessons: OcrPreparationLessonRange[],
): OcrProseLessonCoverageResult {
  if (pages.length < 1 || pages.length > 10_000 || lessons.length < 1 || lessons.length > 1_000
    || new Set(pages.map((page) => page.pageNumber)).size !== pages.length
    || pages.some((page) => {
      try {
        validateOcrProseLinePageProjection(page);
        return false;
      } catch {
        return true;
      }
    })) {
    throw new Error("ocr_prose_lesson_evidence_invalid");
  }
  const coverageBuckets: Record<OcrProseCoverageBucket, number> = {
    none: 0, sparse: 0, partial: 0, substantial: 0, high: 0,
  };
  const rejectionReasonCounts: Record<string, number> = {};
  const results = lessons.map((lesson) => {
    if (!lesson.lessonId || !Number.isSafeInteger(lesson.pageStart) || !Number.isSafeInteger(lesson.pageEnd)
      || lesson.pageStart < 1 || lesson.pageEnd < lesson.pageStart) {
      throw new Error("ocr_prose_lesson_range_invalid");
    }
    const evidence = pages.filter((page) => page.pageNumber >= lesson.pageStart && page.pageNumber <= lesson.pageEnd);
    const acceptedSegmentCount = evidence.reduce((sum, page) => sum + page.acceptedSegmentCount, 0);
    const acceptedCharacterCount = evidence.reduce((sum, page) => sum + page.acceptedCharacterCount, 0);
    const currentCharacterCount = evidence.reduce((sum, page) => sum + page.currentCharacterCount, 0);
    const coverage = currentCharacterCount > 0 ? acceptedCharacterCount / currentCharacterCount : 0;
    const coverageBucket = proseCoverageBucket(coverage);
    coverageBuckets[coverageBucket] += 1;
    let rejectionReason: string | null = null;
    const expectedPageCount = lesson.pageEnd - lesson.pageStart + 1;
    const pageEvidenceComplete = evidence.length === expectedPageCount;
    if (!pageEvidenceComplete) {
      rejectionReason = "prose_page_evidence_incomplete";
    } else if (evidence.some((page) => page.acceptedSegmentCount < 1)) {
      rejectionReason = "prose_page_zero_segments";
    } else if (acceptedSegmentCount < MIN_PROSE_LESSON_SEGMENTS) {
      rejectionReason = "prose_segment_count_below_minimum";
    } else if (acceptedCharacterCount < MIN_PROSE_LESSON_CHARACTERS) {
      rejectionReason = "prose_character_count_below_minimum";
    } else if (coverage < MIN_PROSE_LESSON_COVERAGE) {
      rejectionReason = "prose_coverage_below_minimum";
    }
    if (rejectionReason) {
      rejectionReasonCounts[rejectionReason] = (rejectionReasonCounts[rejectionReason] ?? 0) + 1;
    }
    return {
      lessonIdentityHash: sha256(`${lesson.lessonId}:${lesson.pageStart}:${lesson.pageEnd}`),
      eligible: rejectionReason === null,
      coverageBucket,
      acceptedSegmentCount,
      acceptedCharacterCount,
      currentCharacterCount,
      pageEvidenceCount: evidence.length,
      expectedPageCount,
      pageEvidenceComplete,
    };
  });
  const withoutHash = { lessonCount: results.length,
    eligibleLessonCount: results.filter((lesson) => lesson.eligible).length,
    coverageBuckets, rejectionReasonCounts, lessons: results };
  return { ...withoutHash, evidenceHash: sha256(stableJson(withoutHash)) };
}

function validateOcrProseLinePageProjection(page: OcrProseLinePageProjection): void {
  if (!Number.isSafeInteger(page.pageNumber) || page.pageNumber < 1
    || !SHA256.test(page.evidenceHash) || page.evidenceHash !== sha256(stableJson(stripEvidenceHash(page)))) {
    throw new Error("ocr_prose_projection_page_evidence_invalid");
  }
}

export function computeOcrRevisionPageFingerprint(
  sourceFileSha256: string,
  pages: Pick<SgkAiPreparationPage, "pdfPageNumber" | "contentHash">[],
): string {
  if (!SHA256.test(sourceFileSha256)) throw new Error("ocr_revision_source_file_identity_invalid");
  const ordered = validatedPageInventory(pages);
  return sha256(`${sourceFileSha256}|${ordered.map((page) => `${page.pdfPageNumber}:${page.contentHash}`).join(",")}`);
}

export function evaluateOcrPreparationRevisionCanary(input: {
  sourceFileSha256: string;
  currentSourceFingerprint: string;
  expectedCurrentPageFingerprint: string;
  currentPages: SgkAiPreparationPage[];
  projectedPages: SgkAiPreparationPage[];
  lessonRanges: OcrPreparationLessonRange[];
}): OcrPreparationRevisionCanaryResult {
  if (!SHA256.test(input.currentSourceFingerprint) || !SHA256.test(input.expectedCurrentPageFingerprint)) {
    throw new Error("ocr_revision_current_fingerprint_invalid");
  }
  if (input.currentPages.length < 1 || input.currentPages.length > 10_000
    || input.projectedPages.length < 1 || input.projectedPages.length > 25
    || input.lessonRanges.length < 1 || input.lessonRanges.length > 1_000) {
    throw new Error("ocr_revision_canary_bounds_invalid");
  }
  const currentOrdered = validatedPageInventory(input.currentPages);
  const currentPageFingerprint = computeOcrRevisionPageFingerprint(input.sourceFileSha256, currentOrdered);
  if (currentPageFingerprint !== input.expectedCurrentPageFingerprint) {
    throw new Error("ocr_revision_current_fingerprint_changed");
  }
  const currentById = new Map(input.currentPages.map((page) => [page.id, page]));
  const projectedById = new Map<string, SgkAiPreparationPage>();
  for (const projected of input.projectedPages) {
    const current = currentById.get(projected.id);
    if (!current || projectedById.has(projected.id)
      || projected.pdfPageNumber !== current.pdfPageNumber || projected.contentHash === current.contentHash) {
      throw new Error("ocr_revision_projected_page_identity_invalid");
    }
    projectedById.set(projected.id, projected);
  }
  const proposedPages = input.currentPages.map((page) => projectedById.get(page.id) ?? page);
  const proposedPageFingerprint = computeOcrRevisionPageFingerprint(input.sourceFileSha256, proposedPages);
  if (proposedPageFingerprint === currentPageFingerprint) {
    throw new Error("ocr_revision_source_fingerprint_unchanged");
  }

  const pageNumbers = new Set(currentOrdered.map((page) => page.pdfPageNumber));
  for (const lesson of input.lessonRanges) {
    if (!lesson.lessonId || !Number.isSafeInteger(lesson.pageStart) || !Number.isSafeInteger(lesson.pageEnd)
      || lesson.pageStart < 1 || lesson.pageEnd < lesson.pageStart
      || !pageNumbers.has(lesson.pageStart) || !pageNumbers.has(lesson.pageEnd)) {
      throw new Error("ocr_revision_lesson_range_invalid");
    }
  }

  const currentChunks = prepareSgkAiChunks({ preparationVersion: SGK_AI_PREPARATION_VERSION, pages: input.currentPages });
  const proposedChunks = prepareSgkAiChunks({ preparationVersion: SGK_AI_PREPARATION_VERSION, pages: proposedPages });
  const preTrustedLessonCount = trustedLessonCount(input.lessonRanges, currentChunks);
  const postTrustedLessonCount = trustedLessonCount(input.lessonRanges, proposedChunks);
  const formulaSignalsBefore = input.currentPages.reduce((sum, page) => sum + signals(page.rawText, FORMULA_SIGNAL).length, 0);
  const formulaSignalsAfter = proposedPages.reduce((sum, page) => sum + signals(page.rawText, FORMULA_SIGNAL).length, 0);
  const visualSignalsBefore = input.currentPages.reduce((sum, page) => sum + page.assets.length, 0);
  const visualSignalsAfter = proposedPages.reduce((sum, page) => sum + page.assets.length, 0);
  const formulaCorruptionSignalCount = Math.max(0, formulaSignalsBefore - formulaSignalsAfter);
  const visualCorruptionSignalCount = Math.max(0, visualSignalsBefore - visualSignalsAfter);
  if (formulaCorruptionSignalCount > 0 || visualCorruptionSignalCount > 0) {
    throw new Error("ocr_revision_corruption_signal_detected");
  }
  const preProhibitedDebtLessonCount = input.lessonRanges.length - preTrustedLessonCount;
  const postProhibitedDebtLessonCount = input.lessonRanges.length - postTrustedLessonCount;
  if (postTrustedLessonCount <= preTrustedLessonCount
    || postProhibitedDebtLessonCount >= preProhibitedDebtLessonCount) {
    throw new Error("ocr_revision_quality_not_strictly_improved");
  }

  return {
    currentSourceFingerprint: input.currentSourceFingerprint,
    currentPageFingerprint,
    proposedPageFingerprint,
    proposedRevisionEvidenceFingerprint: sha256(
      `sgk-ocr-revision-projection-v1|${input.currentSourceFingerprint}|${proposedPageFingerprint}`,
    ),
    currentPageInventoryHash: pageInventoryHash(input.currentPages),
    proposedPageInventoryHash: pageInventoryHash(proposedPages),
    currentChunkEvidenceHash: chunkEvidenceHash(currentChunks),
    proposedChunkEvidenceHash: chunkEvidenceHash(proposedChunks),
    sourcePageCount: input.currentPages.length,
    projectedPageCount: input.projectedPages.length,
    lessonCount: input.lessonRanges.length,
    preTrustedLessonCount,
    postTrustedLessonCount,
    preProhibitedDebtLessonCount,
    postProhibitedDebtLessonCount,
    preProhibitedPageReasonCounts: prohibitedPageReasonCounts(input.currentPages),
    postProhibitedPageReasonCounts: prohibitedPageReasonCounts(proposedPages),
    formulaCorruptionSignalCount,
    visualCorruptionSignalCount,
    strictlyImproved: true,
  };
}

function assertIdentity(
  result: OcrPreparationLineResult,
  identity: OcrPreparationProjectionIdentity,
  currentContentHash: string,
): void {
  const expectedValues = [identity.expectedRenderImageSha256, identity.expectedEngineHash,
    identity.expectedModelManifestHash, identity.expectedConfigHash, identity.expectedCurrentPageContentHash];
  if (expectedValues.some((value) => !SHA256.test(value))) throw new Error("ocr_revision_identity_invalid");
  if (!Number.isFinite(identity.sourcePageWidth) || !Number.isFinite(identity.sourcePageHeight)
    || identity.sourcePageWidth <= 0 || identity.sourcePageHeight <= 0
    || identity.sourcePageWidth > 20_000 || identity.sourcePageHeight > 20_000) {
    throw new Error("ocr_revision_identity_invalid");
  }
  if (identity.expectedCurrentPageContentHash !== currentContentHash) {
    throw new Error("ocr_revision_current_page_changed");
  }
  if (result.imageSha256 !== identity.expectedRenderImageSha256) {
    throw new Error("ocr_revision_render_identity_changed");
  }
  if (result.engineHash !== identity.expectedEngineHash) throw new Error("ocr_revision_engine_changed");
  if (result.modelManifestHash !== identity.expectedModelManifestHash) throw new Error("ocr_revision_model_changed");
  if (result.configHash !== identity.expectedConfigHash) throw new Error("ocr_revision_config_changed");
}

function validatedPageInventory<T extends Pick<SgkAiPreparationPage, "pdfPageNumber" | "contentHash">>(pages: T[]): T[] {
  const ordered = [...pages].sort((left, right) => left.pdfPageNumber - right.pdfPageNumber);
  if (ordered.some((page, index) => !Number.isSafeInteger(page.pdfPageNumber) || page.pdfPageNumber < 1
    || !SHA256.test(page.contentHash) || (index > 0 && page.pdfPageNumber === ordered[index - 1]!.pdfPageNumber))) {
    throw new Error("ocr_revision_page_inventory_invalid");
  }
  return ordered;
}

function trustedLessonCount(
  lessons: OcrPreparationLessonRange[],
  chunks: ReturnType<typeof prepareSgkAiChunks>,
): number {
  return lessons.filter((lesson) => chunks.some((chunk) => chunk.pdfPageNumber >= lesson.pageStart
    && chunk.pdfPageNumber <= lesson.pageEnd && chunk.retrievalEligible && chunk.duplicateOfChunkIndex === null
    && chunk.qualityReasons.every((reason) => SYSTEM_ALLOWED_QUALITY_REASONS.has(reason)))).length;
}

function prohibitedPageReasonCounts(pages: SgkAiPreparationPage[]): Record<string, number> {
  const counts = new Map<string, number>();
  for (const page of pages) {
    for (const reason of assessSgkAiPreparationPage(page)) {
      if (SYSTEM_ALLOWED_QUALITY_REASONS.has(reason)) continue;
      counts.set(reason, (counts.get(reason) ?? 0) + 1);
    }
  }
  return Object.fromEntries([...counts].sort(([left], [right]) => left.localeCompare(right)));
}

function pageInventoryHash(pages: SgkAiPreparationPage[]): string {
  return sha256(validatedPageInventory(pages).map((page) => `${page.id}:${page.pdfPageNumber}:${page.contentHash}`).join(","));
}

function chunkEvidenceHash(chunks: ReturnType<typeof prepareSgkAiChunks>): string {
  return sha256(stableJson(chunks.map((chunk) => ({ chunkIndex: chunk.chunkIndex,
    sourcePageId: chunk.sourcePageId, sourcePageContentHash: chunk.sourcePageContentHash,
    pdfPageNumber: chunk.pdfPageNumber, contentHash: chunk.contentHash,
    qualityReasons: chunk.qualityReasons, retrievalEligible: chunk.retrievalEligible,
    duplicateOfChunkIndex: chunk.duplicateOfChunkIndex }))));
}

function isValidBbox(
  bbox: [number, number, number, number],
  width: number,
  height: number,
): boolean {
  return bbox.length === 4 && bbox.every(Number.isFinite)
    && bbox[0] >= 0 && bbox[1] >= 0 && bbox[2] <= width && bbox[3] <= height
    && bbox[2] > bbox[0] && bbox[3] > bbox[1];
}

function byGeometry(
  left: OcrPreparationLineResult["lines"][number],
  right: OcrPreparationLineResult["lines"][number],
): number {
  return left.bbox[1] - right.bbox[1] || left.bbox[0] - right.bbox[0]
    || left.bbox[3] - right.bbox[3] || left.bbox[2] - right.bbox[2];
}

function normalizeProseMatchText(value: string): string {
  return value.normalize("NFKC").toLocaleLowerCase("vi-VN")
    .replace(/[^\p{L}\p{N}=±×÷√∫∑≤≥≈∞]+/gu, " ").replace(/\s+/gu, " ").trim();
}

function proseCoverageBucket(value: number): OcrProseCoverageBucket {
  if (value <= 0) return "none";
  if (value < 0.25) return "sparse";
  if (value < 0.5) return "partial";
  if (value < 0.75) return "substantial";
  return "high";
}

function stripEvidenceHash(page: OcrProseLinePageProjection): Omit<OcrProseLinePageProjection, "evidenceHash"> {
  const { evidenceHash: _evidenceHash, ...withoutHash } = page;
  return withoutHash;
}

function hasOverlappingProseBoxes(boxes: Array<[number, number, number, number]>): boolean {
  for (let leftIndex = 0; leftIndex < boxes.length; leftIndex += 1) {
    const left = boxes[leftIndex]!;
    for (let rightIndex = leftIndex + 1; rightIndex < boxes.length; rightIndex += 1) {
      const right = boxes[rightIndex]!;
      const intersectionWidth = Math.max(0, Math.min(left[2], right[2]) - Math.max(left[0], right[0]));
      const intersectionHeight = Math.max(0, Math.min(left[3], right[3]) - Math.max(left[1], right[1]));
      const intersection = intersectionWidth * intersectionHeight;
      const smaller = Math.min((left[2] - left[0]) * (left[3] - left[1]),
        (right[2] - right[0]) * (right[3] - right[1]));
      if (smaller > 0 && intersection / smaller >= 0.8) return true;
    }
  }
  return false;
}

function trigramDice(left: string, right: string): number {
  const leftGrams = ngrams(left.normalize("NFKC").toLocaleLowerCase("vi"), 3);
  const rightGrams = ngrams(right.normalize("NFKC").toLocaleLowerCase("vi"), 3);
  if (leftGrams.size === 0 || rightGrams.size === 0) return left === right ? 1 : 0;
  let intersection = 0;
  const remaining = new Map(rightGrams);
  for (const [value, count] of leftGrams) {
    const candidate = remaining.get(value) ?? 0;
    intersection += Math.min(count, candidate);
  }
  const leftCount = [...leftGrams.values()].reduce((sum, count) => sum + count, 0);
  const rightCount = [...rightGrams.values()].reduce((sum, count) => sum + count, 0);
  return (2 * intersection) / (leftCount + rightCount);
}

function ngrams(value: string, size: number): Map<string, number> {
  const normalized = Array.from(value.replace(/\s+/gu, " ").trim());
  const grams = new Map<string, number>();
  if (normalized.length < size) return grams;
  for (let index = 0; index <= normalized.length - size; index += 1) {
    const gram = normalized.slice(index, index + size).join("");
    grams.set(gram, (grams.get(gram) ?? 0) + 1);
  }
  return grams;
}

function signals(value: string, pattern: RegExp): string[] {
  pattern.lastIndex = 0;
  return [...value.matchAll(pattern)].map((match) => match[0]!).sort();
}

function containsSignalMultiset(actual: string[], required: string[]): boolean {
  const counts = new Map<string, number>();
  for (const value of actual) counts.set(value, (counts.get(value) ?? 0) + 1);
  for (const value of required) {
    const count = counts.get(value) ?? 0;
    if (count < 1) return false;
    counts.set(value, count - 1);
  }
  return true;
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
