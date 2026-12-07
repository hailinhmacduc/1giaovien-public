import { describe, expect, it } from "vitest";

import { arbitratePageText } from "../src/textbooks/page-arbitration.js";
import { assessPageText } from "../src/textbooks/page-quality.js";
import { pageContentHash, toPersistedPageLayout } from "../src/textbooks/persisted-page.js";

const page = {
  pdfPageNumber: 25,
  width: 595,
  height: 842,
  text: "native text that is deliberately too short",
  blocks: [{ text: "native text", x: 10, y: 20, width: 100, height: 12, fontName: "F1" }],
};

describe("persisted textbook page contract", () => {
  it("builds the same v2 layout contract for ingestion and remediation", () => {
    const assessment = assessPageText(page);
    const arbitration = arbitratePageText(page, assessment, {
      text: "Nội dung OCR đã được nhận dạng rõ ràng và đủ dài để sử dụng trong dữ liệu nguồn.",
      confidence: 0.91,
      blocks: [{ text: "Nội dung OCR", x: 11, y: 21, width: 120, height: 13, fontName: null }],
      provenance: { engine: "tesseract-native", engineVersion: "5.5.1", language: "vie", modelSha256: "a".repeat(64) },
    });

    expect(toPersistedPageLayout(page, assessment, arbitration)).toEqual({
      version: 2,
      source: "ocr",
      needsOcr: true,
      assessment,
      width: 595,
      height: 842,
      coordinateSpace: { kind: "pdf_viewport_top_left", width: 595, height: 842 },
      blocks: arbitration.selected.blocks,
      native: arbitration.native,
      ocr: arbitration.ocr,
      arbitration: arbitration.arbitration,
    });
  });

  it("keeps the historical textbook-ingest-v1 page hash shape", () => {
    expect(pageContentHash(25, "Nội dung chuẩn", page.blocks, true)).toBe(
      "b7cede2365207f4fd67101a05c62aeed597349a44d318ae378c31bff30611ab9",
    );
    expect(pageContentHash(25, "Nội dung chuẩn", page.blocks, false)).not.toBe(
      pageContentHash(25, "Nội dung chuẩn", page.blocks, true),
    );
  });
});
