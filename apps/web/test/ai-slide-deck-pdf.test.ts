import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { buildDeckPdfBytes } from "../lib/ai-slides/deck-pdf.js";

// Smallest valid baseline JPEG (1×1) — what html-to-image's toJpeg hands back, only tiny.
const JPEG_1X1 =
  "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=";

describe("buildDeckPdfBytes", () => {
  it("mỗi slide một trang 16:9, đúng thứ tự", async () => {
    const bytes = await buildDeckPdfBytes([
      { data: JPEG_1X1, w: 1280, h: 720 },
      { data: JPEG_1X1, w: 1280, h: 720 },
    ], { title: "Bài 21" });
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(2);
    const { width, height } = pdf.getPage(0).getSize();
    expect(width / height).toBeCloseTo(16 / 9, 2);
    expect(pdf.getTitle()).toBe("Bài 21");
  });

  it("không có slide thì báo lỗi", async () => {
    await expect(buildDeckPdfBytes([], {})).rejects.toThrow("no-slides");
  });
});
