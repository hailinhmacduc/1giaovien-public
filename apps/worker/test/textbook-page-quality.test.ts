import { describe, expect, it } from "vitest";
import { assessPageText } from "../src/textbooks/page-quality.js";
import type { ExtractedPdfPage } from "../src/textbooks/page-types.js";

function pageWithText(text: string): ExtractedPdfPage {
  return {
    pdfPageNumber: 1,
    width: 595,
    height: 842,
    text,
    blocks: [],
  };
}

describe("assessPageText", () => {
  it("marks an empty text layer for OCR", () => {
    expect(assessPageText(pageWithText(" \n\t "))).toMatchObject({
      needsOcr: true,
      reason: "empty",
      letterRatio: 0,
      replacementCharCount: 0,
    });
  });

  it("marks a sparse text layer for OCR", () => {
    expect(assessPageText(pageWithText("Bài 1"))).toMatchObject({
      needsOcr: true,
      reason: "too_short",
    });
  });

  it("accepts exactly 40 letters or numbers", () => {
    expect(assessPageText(pageWithText("a".repeat(40)))).toMatchObject({
      needsOcr: false,
      reason: "text_layer_ok",
    });
  });

  it("marks 39 letters or numbers as too short", () => {
    expect(assessPageText(pageWithText("a".repeat(39)))).toMatchObject({
      needsOcr: true,
      reason: "too_short",
    });
  });

  it("rejects replacement characters after a sufficiently long text layer", () => {
    expect(assessPageText(pageWithText(`${"Nội dung bài học ".repeat(4)}��`))).toMatchObject({
      needsOcr: true,
      reason: "replacement_chars",
      replacementCharCount: 2,
    });
  });

  it("marks symbol-heavy text for OCR", () => {
    expect(assessPageText(pageWithText(`${"!@#$%^&*() ".repeat(30)}${"Nội dung bài học ".repeat(8)}`))).toMatchObject({
      needsOcr: true,
      reason: "low_letter_ratio",
    });
  });

  it("marks a 0.44 Unicode letter ratio for OCR", () => {
    expect(assessPageText(pageWithText(`${"a".repeat(44)}${"!".repeat(56)}`))).toMatchObject({
      needsOcr: true,
      reason: "low_letter_ratio",
      letterRatio: 0.44,
    });
  });

  it("accepts a 0.45 Unicode letter ratio", () => {
    expect(assessPageText(pageWithText(`${"a".repeat(45)}${"!".repeat(55)}`))).toMatchObject({
      needsOcr: false,
      reason: "text_layer_ok",
      letterRatio: 0.45,
    });
  });

  it("prioritizes too_short over replacement characters", () => {
    expect(assessPageText(pageWithText(`${"a".repeat(39)}��`))).toMatchObject({
      needsOcr: true,
      reason: "too_short",
      replacementCharCount: 2,
    });
  });

  it("prioritizes replacement characters over a low letter ratio", () => {
    expect(assessPageText(pageWithText(`${"a".repeat(40)}��${"!".repeat(100)}`))).toMatchObject({
      needsOcr: true,
      reason: "replacement_chars",
      replacementCharCount: 2,
    });
  });

  it("accepts a substantial Vietnamese text layer", () => {
    const assessment = assessPageText(pageWithText("Công nghệ 5 giúp học sinh tìm hiểu máy tính và an toàn số trong lớp học."));

    expect(assessment).toMatchObject({
      needsOcr: false,
      reason: "text_layer_ok",
      replacementCharCount: 0,
    });
    expect(assessment.letterRatio).toBeGreaterThanOrEqual(0.45);
  });

  it("routes repeated Vietnamese mojibake to OCR even when the Unicode letter ratio is high", () => {
    expect(assessPageText(pageWithText("PhÃ©p tÃ­nh vÃ  bÃ i há»c ".repeat(8)))).toMatchObject({
      needsOcr: true,
      reason: "mojibake",
      mojibakeCount: expect.any(Number),
    });
  });

  it("does not accept a single sparse watermark as a usable text layer", () => {
    const page = pageWithText("BẢN XEM TRƯỚC KHÔNG DÙNG ĐỂ GIẢNG DẠY ".repeat(2));
    page.blocks = [{
      text: page.text,
      x: 80,
      y: 320,
      width: 435,
      height: 90,
      fontName: "watermark",
    }];

    expect(assessPageText(page)).toMatchObject({
      needsOcr: true,
      reason: "sparse_layout",
    });
  });
});
