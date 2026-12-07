import { createHash } from "node:crypto";

export const SGK_AI_PREPARATION_VERSION = "sgk-ai-prep-v1" as const;
export const SGK_AI_PREPARATION_COMPATIBLE_VERSIONS = [SGK_AI_PREPARATION_VERSION] as const;
export type SgkAiPreparationCompatibleVersion = typeof SGK_AI_PREPARATION_COMPATIBLE_VERSIONS[number];
export const OCR_REVIEW_CONFIDENCE = 0.75;
const MAX_PREPARED_CHUNK_GRAPHEMES = 3_000;
const RETRIEVAL_DEBT_REASONS = new Set(["empty_text", "very_short_text", "replacement_character"]);

export type SgkAiAssetType = "image" | "table" | "diagram" | "formula" | "callout";
export type SgkAiAssetReviewStatus = "unreviewed" | "reviewed" | "rejected";
export type SgkAiQualityStatus = "clean" | "needs_review";

export interface SgkAiPreparationAsset {
  assetType: SgkAiAssetType;
  reviewStatus: SgkAiAssetReviewStatus;
}

export interface SgkAiPreparationBlock {
  blockIndex: number;
  text: string;
}

export interface SgkAiPreparationPage {
  id: string;
  pdfPageNumber: number;
  contentHash: string;
  rawText: string;
  normalizedText: string;
  blocks: SgkAiPreparationBlock[];
  ocrUsed: boolean;
  ocrConfidence: number | null;
  assets: SgkAiPreparationAsset[];
  /** Existing immutable page attestation, if any; raw asset status is insufficient. */
  assetReviewCurrent?: boolean;
}

export interface SgkAiPreparedChunkDraft {
  chunkIndex: number;
  sourcePageId: string;
  sourcePageContentHash: string;
  pdfPageNumber: number;
  sourceBlockIndex: number | null;
  sourceCharStart: number;
  sourceCharEnd: number;
  sourceText: string;
  content: string;
  normalizedContent: string;
  contentHash: string;
  tokenCount: number;
  qualityStatus: SgkAiQualityStatus;
  qualityReasons: string[];
  retrievalEligible: boolean;
  duplicateOfChunkIndex: number | null;
}

export interface SgkAiTextNormalization {
  text: string;
  removedSoftHyphen: boolean;
  removedInvisibleCharacters: boolean;
  removedControlCharacters: boolean;
  joinedHyphenatedLineBreaks: number;
}

export interface SgkAiSourcePageSnapshotEntry {
  id: string;
  pdfPageNumber: number;
  contentHash: string;
}

export function isCurrentSgkAiPreparedChunk(
  chunk: Pick<SgkAiPreparedChunkDraft, "sourcePageId" | "sourcePageContentHash" | "content" | "contentHash">,
  page: Pick<SgkAiPreparationPage, "id" | "contentHash">,
): boolean {
  return chunk.sourcePageId === page.id
    && chunk.sourcePageContentHash === page.contentHash
    && sha256(chunk.content) === chunk.contentHash;
}

/**
 * Applies only deterministic presentation cleanup. The original text and all
 * source offsets remain with the prepared chunk, so this function must never
 * infer, correct, translate, or complete content.
 */
export function normalizeSgkAiText(source: string): SgkAiTextNormalization {
  let value = source.normalize("NFC");
  let removedSoftHyphen = false;
  let removedInvisibleCharacters = false;
  let removedControlCharacters = false;
  let joinedHyphenatedLineBreaks = 0;

  value = value.replace(/\u00AD/gu, () => {
    removedSoftHyphen = true;
    return "";
  });
  value = value.replace(/[\u200B-\u200D\u2060\uFEFF]/gu, () => {
    removedInvisibleCharacters = true;
    return "";
  });
  value = value.replace(/(\p{L})-\r?\n(?=\p{Ll})/gu, (_match, previous: string) => {
    joinedHyphenatedLineBreaks += 1;
    return `${previous} `;
  });
  // Cover non-whitespace C0/C1 control characters explicitly. This is more
  // portable than Unicode set intersections across supported Node runtimes.
  value = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/gu, () => {
    removedControlCharacters = true;
    return " ";
  });

  return {
    text: value.trim().replace(/\s+/gu, " "),
    removedSoftHyphen,
    removedInvisibleCharacters,
    removedControlCharacters,
    joinedHyphenatedLineBreaks,
  };
}

export function createSgkAiSourcePageSnapshot(
  pages: SgkAiSourcePageSnapshotEntry[],
): SgkAiSourcePageSnapshotEntry[] {
  return pages
    .map(({ id, pdfPageNumber, contentHash }) => ({ id, pdfPageNumber, contentHash }))
    .sort((left, right) => left.pdfPageNumber - right.pdfPageNumber || left.id.localeCompare(right.id));
}

export function isSameSgkAiSourcePageSnapshot(
  expected: SgkAiSourcePageSnapshotEntry[],
  actual: SgkAiSourcePageSnapshotEntry[],
): boolean {
  const left = createSgkAiSourcePageSnapshot(expected);
  const right = createSgkAiSourcePageSnapshot(actual);
  return left.length === right.length && left.every((page, index) => {
    const candidate = right[index];
    return candidate !== undefined
      && page.id === candidate.id
      && page.pdfPageNumber === candidate.pdfPageNumber
      && page.contentHash === candidate.contentHash;
  });
}

export function buildSgkAiPreparationMetrics(
  chunks: SgkAiPreparedChunkDraft[],
  pages: SgkAiPreparationPage[],
) {
  const chunkReasons: Record<string, number> = {};
  for (const chunk of chunks) {
    for (const reason of chunk.qualityReasons) chunkReasons[reason] = (chunkReasons[reason] ?? 0) + 1;
  }
  const pageReasonCounts = new Map<string, number>();
  const reviewDebtReasonCounts = new Map<string, number>();
  let reviewRequiredPageCount = 0;
  let reviewDebtPageCount = 0;
  for (const page of pages) {
    const reasons = assessSgkAiPreparationPage(page);
    if (reasons.size > 0) reviewRequiredPageCount += 1;
    const debtReasons = [...reasons].filter((reason) => RETRIEVAL_DEBT_REASONS.has(reason));
    if (debtReasons.length > 0) reviewDebtPageCount += 1;
    for (const reason of reasons) pageReasonCounts.set(reason, (pageReasonCounts.get(reason) ?? 0) + 1);
    for (const reason of debtReasons) reviewDebtReasonCounts.set(reason, (reviewDebtReasonCounts.get(reason) ?? 0) + 1);
  }
  const pageQualityReasons = Object.fromEntries([...pageReasonCounts.entries()].sort(([left], [right]) => left.localeCompare(right)));
  const reviewDebtReasons = Object.fromEntries([...reviewDebtReasonCounts.entries()].sort(([left], [right]) => left.localeCompare(right)));
  const preparedPageCount = new Set(chunks.map((chunk) => chunk.sourcePageId)).size;
  return {
    source_page_count: pages.length,
    prepared_page_count: preparedPageCount,
    unprepared_page_count: pages.length - preparedPageCount,
    prepared_chunk_count: chunks.length,
    clean_chunk_count: chunks.filter((chunk) => chunk.qualityStatus === "clean").length,
    needs_review_chunk_count: chunks.filter((chunk) => chunk.qualityStatus === "needs_review").length,
    duplicate_chunk_count: chunks.filter((chunk) => chunk.duplicateOfChunkIndex !== null).length,
    quality_reasons: chunkReasons,
    page_quality_reasons: pageQualityReasons,
    review_required_page_count: reviewRequiredPageCount,
    review_debt: {
      quality_status: "needs_review" as const,
      retrieval_eligible: false as const,
      page_count: reviewDebtPageCount,
      reasons: reviewDebtReasons,
    },
  };
}

export function prepareSgkAiChunks(input: {
  preparationVersion: SgkAiPreparationCompatibleVersion;
  pages: SgkAiPreparationPage[];
}): SgkAiPreparedChunkDraft[] {
  if (!(SGK_AI_PREPARATION_COMPATIBLE_VERSIONS as readonly string[]).includes(input.preparationVersion)) {
    throw new Error("unsupported_sgk_ai_preparation_version");
  }
  const drafts: SgkAiPreparedChunkDraft[] = [];
  const canonicalByHash = new Map<string, number>();

  for (const page of [...input.pages].sort((left, right) => left.pdfPageNumber - right.pdfPageNumber || left.id.localeCompare(right.id))) {
    const pageReasons = assessSgkAiPreparationPage(page);
    // Page-level source slices are deliberately used here. OCR layout blocks
    // are not guaranteed to be a lossless substring of `raw_text`; treating a
    // block as authoritative would break the source-offset proof. A later
    // block-aware version may opt in only after it can preserve that invariant.
    const sources = [{ text: page.rawText, blockIndex: null }];
    for (const source of sources) {
      for (const slice of splitSourceSlices(source.text)) {
        const normalized = normalizeSgkAiText(slice.text);
        if (!normalized.text) continue;
        const qualityReasons = new Set(pageReasons);
        if (normalized.removedSoftHyphen) qualityReasons.add("soft_hyphen_removed");
        if (normalized.removedInvisibleCharacters) qualityReasons.add("invisible_characters_removed");
        if (normalized.removedControlCharacters) qualityReasons.add("control_characters_removed");
        const contentHash = sha256(normalized.text);
        const duplicateOfChunkIndex = canonicalByHash.get(contentHash) ?? null;
        if (duplicateOfChunkIndex !== null) qualityReasons.add("duplicate_text");
        else canonicalByHash.set(contentHash, drafts.length);
        const orderedReasons = [...qualityReasons].sort();
        const hasRetrievalDebt = orderedReasons.some((reason) => RETRIEVAL_DEBT_REASONS.has(reason));
        drafts.push({
          chunkIndex: drafts.length,
          sourcePageId: page.id,
          sourcePageContentHash: page.contentHash,
          pdfPageNumber: page.pdfPageNumber,
          sourceBlockIndex: source.blockIndex,
          sourceCharStart: slice.charStart,
          sourceCharEnd: slice.charEnd,
          sourceText: slice.text,
          content: normalized.text,
          normalizedContent: normalized.text,
          contentHash,
          tokenCount: estimateTokens(normalized.text),
          qualityStatus: orderedReasons.length > 0 ? "needs_review" : "clean",
          qualityReasons: orderedReasons,
          retrievalEligible: duplicateOfChunkIndex === null && !hasRetrievalDebt,
          duplicateOfChunkIndex,
        });
      }
    }
  }
  return drafts;
}

/** Returns page-level debt even when a page has no usable text chunk. */
export function assessSgkAiPreparationPage(page: SgkAiPreparationPage): Set<string> {
  const reasons = new Set<string>();
  const normalized = normalizeSgkAiText(page.rawText);
  if (!normalized.text) reasons.add("empty_text");
  else if (Array.from(normalized.text).length < 8) reasons.add("very_short_text");
  if (page.rawText.includes("\uFFFD")) reasons.add("replacement_character");
  if (normalized.removedSoftHyphen) reasons.add("soft_hyphen_removed");
  if (normalized.removedInvisibleCharacters) reasons.add("invisible_characters_removed");
  if (normalized.removedControlCharacters) reasons.add("control_characters_removed");
  if (page.ocrUsed && (page.ocrConfidence === null || page.ocrConfidence < OCR_REVIEW_CONFIDENCE)) {
    reasons.add("low_ocr_confidence");
  }
  const hasFormulaText = /[=±×÷√∫∑≤≥≈∞]/u.test(page.rawText);
  const reviewedFormula = page.assetReviewCurrent === true
    && page.assets.some((asset) => asset.assetType === "formula" && asset.reviewStatus === "reviewed");
  const formulaNeedsReview = page.assets.some((asset) => asset.assetType === "formula" && asset.reviewStatus !== "reviewed");
  if (formulaNeedsReview || (hasFormulaText && !reviewedFormula)) reasons.add("formula_source_unreviewed");
  const hasVisual = page.assets.some((asset) => ["image", "table", "diagram", "callout"].includes(asset.assetType));
  const visualNeedsReview = hasVisual && (page.assetReviewCurrent !== true || page.assets.some((asset) => (
    ["image", "table", "diagram", "callout"].includes(asset.assetType) && asset.reviewStatus !== "reviewed"
  )));
  if (visualNeedsReview) reasons.add("visual_source_unreviewed");
  return reasons;
}

function splitSourceSlices(source: string): Array<{ text: string; charStart: number; charEnd: number }> {
  const graphemes = Array.from(source);
  if (graphemes.length <= MAX_PREPARED_CHUNK_GRAPHEMES) {
    return graphemes.length > 0 ? [{ text: source, charStart: 0, charEnd: graphemes.length }] : [];
  }
  const slices: Array<{ text: string; charStart: number; charEnd: number }> = [];
  let start = 0;
  let cursor = 0;
  while (cursor < graphemes.length) {
    const current = graphemes[cursor]!;
    const next = graphemes[cursor + 1];
    const boundary = ".!?…".includes(current) && (next === undefined || /\s/u.test(next));
    const oversized = cursor - start + 1 >= MAX_PREPARED_CHUNK_GRAPHEMES;
    if (oversized || (boundary && cursor - start + 1 >= Math.floor(MAX_PREPARED_CHUNK_GRAPHEMES / 2))) {
      const end = cursor + 1;
      slices.push({ text: graphemes.slice(start, end).join(""), charStart: start, charEnd: end });
      start = end;
    }
    cursor += 1;
  }
  if (start < graphemes.length) {
    slices.push({ text: graphemes.slice(start).join(""), charStart: start, charEnd: graphemes.length });
  }
  return slices;
}

function estimateTokens(value: string): number {
  return Math.max(1, Math.ceil(Array.from(value).length / 3.5));
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
