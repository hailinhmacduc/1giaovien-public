import type { OcrPageResult, OcrProvenance } from "./tesseract-ocr.js";
import type { ExtractedPdfPage, PageTextAssessment, TextBlock } from "./page-types.js";

export const OCR_AUTO_ACCEPT_CONFIDENCE = 0.75;
export const CANDIDATE_SIMILARITY_REVIEW_THRESHOLD = 0.6;

export interface PageCandidate {
  raw: string;
  normalized: string;
  blocks: TextBlock[];
}

export interface PageArbitration {
  selectedSource: "native" | "ocr";
  reviewRequired: boolean;
  reasons: string[];
  similarity: number | null;
  machineBlank: boolean;
}

export interface ArbitratedPageText {
  selected: PageCandidate;
  native: PageCandidate & { assessment: PageTextAssessment };
  ocr: (PageCandidate & { confidence: number; provenance: OcrProvenance | null }) | null;
  arbitration: PageArbitration;
}

export function arbitratePageText(
  page: ExtractedPdfPage,
  assessment: PageTextAssessment,
  ocrResult?: Pick<OcrPageResult, "text" | "confidence" | "blocks"> & { provenance?: OcrProvenance },
): ArbitratedPageText {
  const native = candidate(page.text, page.blocks);
  if (!ocrResult) {
    return {
      selected: native,
      native: { ...native, assessment },
      ocr: null,
      arbitration: {
        selectedSource: "native",
        reviewRequired: assessment.needsOcr,
        reasons: assessment.needsOcr ? [assessment.reason] : [],
        similarity: null,
        machineBlank: native.normalized.length === 0,
      },
    };
  }

  const ocr = {
    ...candidate(ocrResult.text, ocrResult.blocks),
    confidence: ocrResult.confidence,
    provenance: ocrResult.provenance ?? null,
  };
  const selectOcr = ocr.normalized.length > 0 && ocr.confidence >= OCR_AUTO_ACCEPT_CONFIDENCE;
  const selectedSource = selectOcr || native.normalized.length === 0 ? "ocr" : "native";
  const selected = selectedSource === "ocr" ? ocr : native;
  const similarity = native.normalized && ocr.normalized
    ? trigramDice(native.normalized, ocr.normalized)
    : null;
  const reasons = new Set<string>();
  if (assessment.reason === "mojibake") reasons.add("native_mojibake");
  if (ocr.confidence < OCR_AUTO_ACCEPT_CONFIDENCE) reasons.add("low_ocr_confidence");
  if (!ocr.normalized) reasons.add("ocr_blank");
  if (!native.normalized && !ocr.normalized) reasons.add("both_candidates_blank");
  if (native.normalized.length >= 40 && ocr.normalized.length >= 40
    && similarity !== null && similarity < CANDIDATE_SIMILARITY_REVIEW_THRESHOLD) {
    reasons.add("candidate_disagreement");
  }
  if (!selected.normalized) reasons.add("selected_blank");
  return {
    selected,
    native: { ...native, assessment },
    ocr,
    arbitration: {
      selectedSource,
      reviewRequired: reasons.size > 0,
      reasons: [...reasons].sort(),
      similarity,
      machineBlank: selected.normalized.length === 0,
    },
  };
}

function candidate(rawText: string, blocks: TextBlock[]): PageCandidate {
  const raw = rawText.normalize("NFC");
  return { raw, normalized: raw.trim().replace(/\s+/gu, " "), blocks };
}

function trigramDice(left: string, right: string): number {
  const leftTrigrams = trigrams(left.toLocaleLowerCase("vi-VN"));
  const rightTrigrams = trigrams(right.toLocaleLowerCase("vi-VN"));
  if (leftTrigrams.size === 0 || rightTrigrams.size === 0) return left === right ? 1 : 0;
  let overlap = 0;
  for (const value of leftTrigrams) if (rightTrigrams.has(value)) overlap += 1;
  return (2 * overlap) / (leftTrigrams.size + rightTrigrams.size);
}

function trigrams(value: string): Set<string> {
  const padded = `  ${value}  `;
  return new Set(Array.from({ length: Math.max(0, padded.length - 2) }, (_item, index) => padded.slice(index, index + 3)));
}
