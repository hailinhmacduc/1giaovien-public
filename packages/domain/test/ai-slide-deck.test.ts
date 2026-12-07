import { describe, expect, it } from "vitest";
import { parseAiSlideDeckDocumentV1, QUEUE } from "../src/index.js";

function doc(slideCount: number, overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: "ai-slide-deck-v1",
    title: "Bài 21",
    themeCss: ".slide{color:#111}",
    slides: Array.from({ length: slideCount }, (_, i) => ({
      id: `s${i + 1}`,
      html: `<h1 data-slot="t1">Slide ${i + 1}</h1>`,
      notes: "",
      image: i === 0 ? { prompt: "an apple", aspect: "square", storagePath: null } : null,
    })),
    ...overrides,
  };
}

describe("parseAiSlideDeckDocumentV1", () => {
  it("chấp nhận tài liệu hợp lệ", () => {
    const result = parseAiSlideDeckDocumentV1(doc(3));
    expect(result.ok).toBe(true);
  });

  it("từ chối id slide trùng nhau", () => {
    const value = doc(2);
    value.slides[1]!.id = "s1";
    expect(parseAiSlideDeckDocumentV1(value).ok).toBe(false);
  });

  it("từ chối hơn 24 slide", () => {
    expect(parseAiSlideDeckDocumentV1(doc(25)).ok).toBe(false);
  });

  it("từ chối schemaVersion khác", () => {
    expect(parseAiSlideDeckDocumentV1(doc(2, { schemaVersion: "slide-deck-v2" })).ok).toBe(false);
  });
});

describe("QUEUE.slideCanvas", () => {
  it("có tên queue riêng", () => {
    expect(QUEUE.slideCanvas).toBe("slide.canvas");
  });
});
