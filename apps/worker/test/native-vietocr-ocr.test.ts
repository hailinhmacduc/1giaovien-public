import { describe, expect, it } from "vitest";
import { parseVietOcrPayload, NATIVE_VIETOCR_MODEL, NATIVE_VIETOCR_PROFILE_HASH } from "../src/textbooks/native-vietocr-ocr.js";
import type { RenderedPdfPage } from "../src/textbooks/page-types.js";

// 1190x1684 px rendered at 595x842 pt viewport → uniform 0.5 scale.
const geometry = { png: Buffer.from("rendered"), pageWidth: 595, pageHeight: 842, pixelWidth: 1190, pixelHeight: 1684 } as unknown as RenderedPdfPage;

describe("parseVietOcrPayload", () => {
  it("scales pixel line evidence to pdf viewport, sorts by geometry, keeps NFC Vietnamese text", () => {
    const payload = JSON.stringify({
      imageWidth: 1190, imageHeight: 1684, lineEvidence: [
        { x: 100, y: 200, width: 400, height: 40, text: "Truyện cổ tích Việt Nam", confidence: 0.93 },
        { x: 100, y: 100, width: 300, height: 40, text: "con rồng cháu Tiên", confidence: 0.90 },
      ],
    });
    const result = parseVietOcrPayload(payload, geometry);
    expect(result.coordinateSpace).toEqual({ kind: "pdf_viewport_top_left", width: 595, height: 842 });
    expect(result.blocks.map((block) => block.text)).toEqual(["con rồng cháu Tiên", "Truyện cổ tích Việt Nam"]);
    expect(result.blocks[0]).toMatchObject({ x: 50, y: 50, width: 150, height: 20, fontName: null });
    expect(result.lineEvidence?.[1]).toMatchObject({ x: 50, y: 100, width: 200, height: 20 });
    expect(result.confidence).toBeCloseTo(0.915, 3);
    expect(result.text).toBe("con rồng cháu Tiên\nTruyện cổ tích Việt Nam");
  });

  it("rejects a payload whose image dimensions disagree with the render geometry", () => {
    const payload = JSON.stringify({ imageWidth: 999, imageHeight: 1684, lineEvidence: [] });
    expect(() => parseVietOcrPayload(payload, geometry)).toThrow();
  });

  it("rejects a line box that exceeds the page bounds", () => {
    const payload = JSON.stringify({ imageWidth: 1190, imageHeight: 1684, lineEvidence: [
      { x: 1180, y: 0, width: 100, height: 20, text: "x", confidence: 0.9 },
    ] });
    expect(() => parseVietOcrPayload(payload, geometry)).toThrow();
  });

  it("rejects a confidence outside [0,1]", () => {
    const payload = JSON.stringify({ imageWidth: 1190, imageHeight: 1684, lineEvidence: [
      { x: 0, y: 0, width: 100, height: 20, text: "x", confidence: 1.5 },
    ] });
    expect(() => parseVietOcrPayload(payload, geometry)).toThrow();
  });

  it("pins the VietOCR model + profile identity", () => {
    expect(NATIVE_VIETOCR_MODEL.sha256).toMatch(/^[a-f0-9]{64}$/u);
    expect(NATIVE_VIETOCR_PROFILE_HASH).toMatch(/^[a-f0-9]{64}$/u);
  });
});
