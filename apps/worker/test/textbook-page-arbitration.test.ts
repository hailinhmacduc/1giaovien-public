import { describe, expect, it } from "vitest";

import { arbitratePageText } from "../src/textbooks/page-arbitration.js";
import { assessPageText } from "../src/textbooks/page-quality.js";
import type { ExtractedPdfPage } from "../src/textbooks/page-types.js";

function page(text: string): ExtractedPdfPage {
  return { pdfPageNumber: 1, width: 595, height: 842, text, blocks: [] };
}

describe("page text arbitration", () => {
  it("keeps a clean native layer without review", () => {
    const native = page("Nội dung bài học tiếng Việt rõ ràng cho học sinh trong lớp học và gia đình.");
    expect(arbitratePageText(native, assessPageText(native))).toMatchObject({
      arbitration: { selectedSource: "native", reviewRequired: false, machineBlank: false },
    });
  });

  it("preserves both candidates and requires review for mojibake disagreement", () => {
    const native = page("PhÃ©p tÃ­nh vÃ  bÃ i há»c ".repeat(8));
    const result = arbitratePageText(native, assessPageText(native), {
      text: "Phép tính và bài học giúp học sinh hiểu nội dung tiếng Việt chính xác.".repeat(2),
      confidence: 0.95,
      blocks: [],
    });
    expect(result.arbitration).toMatchObject({ selectedSource: "ocr", reviewRequired: true });
    expect(result.arbitration.reasons).toContain("native_mojibake");
    expect(result.native.raw).toContain("PhÃ©p");
    expect(result.ocr?.raw).toContain("Phép tính");
  });

  it("requires explicit review for low-confidence or blank OCR", () => {
    const native = page("");
    expect(arbitratePageText(native, assessPageText(native), { text: "Nội dung", confidence: 0.4, blocks: [] }).arbitration)
      .toMatchObject({ reviewRequired: true, reasons: expect.arrayContaining(["low_ocr_confidence"]) });
    expect(arbitratePageText(native, assessPageText(native), { text: "", confidence: 0.9, blocks: [] }).arbitration)
      .toMatchObject({ reviewRequired: true, machineBlank: true, reasons: expect.arrayContaining(["both_candidates_blank"]) });
  });
});
