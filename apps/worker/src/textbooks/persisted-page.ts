import { createHash } from "node:crypto";

import type { ArbitratedPageText } from "./page-arbitration.js";
import type { ExtractedPdfPage, PageTextAssessment, TextBlock } from "./page-types.js";

export const TEXTBOOK_INGEST_PIPELINE_VERSION = "textbook-ingest-v1" as const;

export type PersistedPageLayout = {
  version: 2;
  source: "text_layer" | "ocr";
  needsOcr: boolean;
  assessment: PageTextAssessment;
  width: number;
  height: number;
  coordinateSpace: { kind: "pdf_viewport_top_left"; width: number; height: number };
  blocks: TextBlock[];
  native: ArbitratedPageText["native"];
  ocr: ArbitratedPageText["ocr"];
  arbitration: ArbitratedPageText["arbitration"];
};

export function toPersistedPageLayout(
  page: ExtractedPdfPage,
  assessment: PageTextAssessment,
  result: ArbitratedPageText,
): PersistedPageLayout {
  return {
    version: 2,
    source: result.arbitration.selectedSource === "ocr" ? "ocr" : "text_layer",
    needsOcr: assessment.needsOcr,
    assessment,
    width: page.width,
    height: page.height,
    coordinateSpace: { kind: "pdf_viewport_top_left", width: page.width, height: page.height },
    blocks: result.selected.blocks,
    native: result.native,
    ocr: result.ocr,
    arbitration: result.arbitration,
  };
}

export function pageContentHash(
  pdfPageNumber: number,
  normalizedText: string,
  blocks: TextBlock[],
  ocrUsed: boolean,
): string {
  return createHash("sha256")
    .update(JSON.stringify({
      pipelineVersion: TEXTBOOK_INGEST_PIPELINE_VERSION,
      pdfPageNumber,
      normalizedText,
      blocks,
      ocrUsed,
    }))
    .digest("hex");
}
