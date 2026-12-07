import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  chunkReviewedLesson,
  estimateTokens,
  normalizeChunkText,
  type ReviewedLessonChunkInput,
} from "../src/textbooks/chunking.js";

const editionId = "11111111-1111-4111-8111-111111111111";
const ingestionRunId = "22222222-2222-4222-8222-222222222222";
const lessonId = "33333333-3333-4333-8333-333333333333";
const structureHash = "4".repeat(64);
const sourceHash = "5".repeat(64);

function repeatedSentence(sentence: string, count: number) {
  return Array.from({ length: count }, () => sentence).join(" ");
}

function oneLetterSentence(wordCount: number) {
  return `${Array.from({ length: wordCount }, () => "a").join(" ")}.`;
}

function lessonInput(): ReviewedLessonChunkInput {
  return {
    editionId,
    ingestionRunId,
    structureRevision: 2,
    structureHash,
    sourceHash,
    lesson: {
      id: lessonId,
      title: "Bài 1: Khám phá công nghệ số",
      path: "/chapter-1/lesson-1",
      pageStart: 1,
      pageEnd: 4,
    },
    sections: [
      { id: "section-definition", title: "Định nghĩa", path: "/chapter-1/lesson-1/section-1", pageStart: 1, pageEnd: 1 },
      { id: "section-exercise", title: "Luyện tập", path: "/chapter-1/lesson-1/section-2", pageStart: 2, pageEnd: 2 },
      { id: "section-summary", title: "Ghi nhớ", path: "/chapter-1/lesson-1/section-3", pageStart: 3, pageEnd: 3 },
    ],
    pages: [
      page(1, `ĐỊNH NGHĨA. ${repeatedSentence("Công nghệ số là công cụ giúp học sinh quan sát, trao đổi và giải quyết vấn đề trong lớp học.", 18)}`),
      page(2, `BÀI TẬP. ${repeatedSentence("Em hãy quan sát thiết bị, nêu công dụng và chia sẻ cách sử dụng an toàn với bạn trong nhóm.", 18)}`),
      page(3, `GHI NHỚ. ${repeatedSentence("Sử dụng thiết bị số đúng mục đích giúp việc học hiệu quả và bảo vệ thông tin cá nhân.", 15)}`),
      page(4, repeatedSentence("Đoạn văn dài này kiểm tra việc chia ở ranh giới câu mà không cắt đôi từ tiếng Việt hoặc ký tự Unicode như 😀.", 60)),
      page(5, "Nội dung của Bài 2 không được phép lọt vào Bài 1."),
    ],
  };
}

function page(pdfPageNumber: number, text: string) {
  return {
    id: `00000000-0000-4000-8000-${String(pdfPageNumber).padStart(12, "0")}`,
    pdfPageNumber,
    rawText: text,
    normalizedText: text,
    contentHash: createHash("sha256").update(text).digest("hex"),
    blocks: [] as Array<{ blockIndex: number; text: string }>,
  };
}

describe("chunkReviewedLesson", () => {
  it("preserves every source code point around abbreviations, decimals, and leading punctuation", () => {
    const raw = "... TP.HCM có 3.14 triệu dân. Kết thúc.";
    const chunks = chunkReviewedLesson({
      ...lessonInput(),
      lesson: { ...lessonInput().lesson, pageStart: 1, pageEnd: 1 },
      sections: [],
      pages: [page(1, raw)],
    });
    expect(chunks.map((chunk) => chunk.content).join("")).toBe(raw);
    const locators = chunks.flatMap((chunk) => chunk.sourceProvenance);
    expect(locators[0]?.charStart).toBe(0);
    expect(locators.at(-1)?.charEnd).toBe(Array.from(raw).length);
    for (let index = 1; index < locators.length; index += 1) {
      expect(locators[index]!.charStart).toBe(locators[index - 1]!.charEnd);
    }
  });

  it("keeps reviewed content within one lesson with deterministic order, provenance, hashes, and a short final chunk", () => {
    const input = lessonInput();
    const chunks = chunkReviewedLesson(input);
    const chunkAgain = chunkReviewedLesson(input);

    expect(chunks.length).toBeGreaterThan(3);
    expect(chunks.map((chunk) => chunk.chunkIndex)).toEqual(chunks.map((_, index) => index));
    expect(chunks.every((chunk) => chunk.unitId === lessonId)).toBe(true);
    expect(chunks.every((chunk) => chunk.pageStart >= 1 && chunk.pageEnd <= 4)).toBe(true);
    expect(chunks.every((chunk) => chunk.tokenCount <= 800)).toBe(true);
    expect(chunks.every((chunk, index) => chunk.tokenCount >= 350 || index === chunks.length - 1)).toBe(true);
    expect(chunks.every((chunk) => chunk.content.includes("Bài 2"))).toBe(false);
    expect(chunks.some((chunk) => chunk.contentKind === "definition")).toBe(true);
    expect(chunks.some((chunk) => chunk.contentKind === "exercise")).toBe(true);
    expect(chunks.some((chunk) => chunk.contentKind === "summary")).toBe(true);
    expect(chunks.at(-1)?.tokenCount).toBeLessThan(350);
    expect(chunks.some((chunk) => chunk.headingPath.includes("Ghi nhớ"))).toBe(true);
    expect(chunks.map((chunk) => chunk.contentHash)).toEqual(chunkAgain.map((chunk) => chunk.contentHash));

    for (const chunk of chunks) {
      expect(chunk.contentHash).toMatch(/^[a-f0-9]{64}$/u);
      expect(chunk.content).not.toContain("�");
    }
  });

  it("splits a very long paragraph only on sentence or whitespace boundaries without splitting Unicode code points", () => {
    const longParagraph = repeatedSentence("Đoạn văn dài này kiểm tra việc chia ở ranh giới câu mà không cắt đôi từ tiếng Việt hoặc ký tự Unicode như 😀.", 60);
    const chunks = chunkReviewedLesson({
      ...lessonInput(),
      lesson: { ...lessonInput().lesson, pageStart: 1, pageEnd: 1 },
      sections: [],
      pages: [page(1, longParagraph)],
    });

    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.tokenCount <= 800)).toBe(true);
    expect(chunks.every((chunk) => /[.!?…]$/u.test(chunk.content) || chunk === chunks.at(-1))).toBe(true);
    expect(chunks.every((chunk) => !/^\p{M}/u.test(chunk.content) && !/\p{M}$/u.test(chunk.content))).toBe(true);
    expect(chunks.map((chunk) => chunk.content).join("")).toBe(longParagraph);
    const sourcePoints = Array.from(longParagraph);
    const ranges = chunks.flatMap((chunk) => chunk.sourceProvenance.map((locator) => ({ chunk, locator })));
    expect(ranges.map(({ locator }) => [locator.charStart, locator.charEnd])).toEqual(
      ranges.map((_entry, index) => [
        index === 0 ? 0 : ranges[index - 1]!.locator.charEnd,
        index === ranges.length - 1 ? sourcePoints.length : ranges[index]!.locator.charEnd,
      ]),
    );
    for (const { chunk, locator } of ranges) {
      expect(locator.separatorBefore).toBe("");
      expect(chunk.content).toBe(sourcePoints.slice(locator.charStart, locator.charEnd).join(""));
    }
  });

  it("rebalances the exact [340, 601] sentence probe so every non-final chunk remains in the required range", () => {
    const firstSentence = oneLetterSentence(595);
    const secondSentence = oneLetterSentence(1051);
    expect(estimateTokens(firstSentence)).toBe(340);
    expect(estimateTokens(secondSentence)).toBe(601);
    const text = `${firstSentence} ${secondSentence}`;
    const chunks = chunkReviewedLesson({
      ...lessonInput(),
      lesson: { ...lessonInput().lesson, pageStart: 1, pageEnd: 1 },
      sections: [],
      pages: [page(1, text)],
    });

    expect(chunks).toHaveLength(2);
    expect(chunks[0]!.tokenCount).toBeGreaterThanOrEqual(350);
    expect(chunks[0]!.tokenCount).toBeLessThanOrEqual(800);
    expect(chunks[1]!.tokenCount).toBeLessThanOrEqual(800);
    expect(chunks.map((chunk) => chunk.content).join("")).toBe(text);
    expect(chunks[0]!.content).not.toMatch(/[.!?…]$/u);
    expect(chunks[0]!.content).toMatch(/\s$/u);
  });

  it("uses only the common lesson provenance when short adjacent sections must combine", () => {
    const definition = `ĐỊNH NGHĨA. ${repeatedSentence("Khái niệm này giúp học sinh hiểu nội dung bài học.", 5)}`;
    const exercise = `BÀI TẬP. ${repeatedSentence("Em hãy vận dụng khái niệm để giải quyết tình huống.", 5)}`;
    expect(estimateTokens(definition)).toBeLessThan(350);
    expect(estimateTokens(exercise)).toBeLessThan(350);
    const chunks = chunkReviewedLesson({
      ...lessonInput(),
      lesson: { ...lessonInput().lesson, pageStart: 1, pageEnd: 2 },
      sections: [
        { id: "short-definition", title: "Định nghĩa", path: "/chapter-1/lesson-1/section-1", pageStart: 1, pageEnd: 1 },
        { id: "short-exercise", title: "Luyện tập", path: "/chapter-1/lesson-1/section-2", pageStart: 2, pageEnd: 2 },
      ],
      pages: [
        page(1, definition),
        page(2, exercise),
      ],
    });

    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toMatchObject({
      headingPath: ["Bài 1: Khám phá công nghệ số"],
      contentKind: "other",
    });
    expect(chunks[0]!.content).toContain("ĐỊNH NGHĨA");
    expect(chunks[0]!.content).toContain("BÀI TẬP");
  });

  it("preserves raw source text and records every same-page reviewed section locator", () => {
    const rawDefinition = "ĐỊNH   NGHĨA.  Dữ liệu gốc.";
    const rawExercise = "LUYỆN   TẬP.  Em hãy thử.";
    const input = lessonInput();
    const result = chunkReviewedLesson({
      ...input,
      lesson: { ...input.lesson, pageStart: 1, pageEnd: 1 },
      sections: [
        {
          id: "00000000-0000-4000-8000-000000000101",
          title: "Định nghĩa",
          path: "/chapter-1/lesson-1/section-1",
          pageStart: 1,
          pageEnd: 1,
          provenance: { pageNumber: 1, blockIndex: 0 },
        },
        {
          id: "00000000-0000-4000-8000-000000000102",
          title: "Luyện tập",
          path: "/chapter-1/lesson-1/section-2",
          pageStart: 1,
          pageEnd: 1,
          provenance: { pageNumber: 1, blockIndex: 1 },
        },
      ],
      pages: [{
        ...page(1, `${rawDefinition}\n${rawExercise}`),
        blocks: [
          { blockIndex: 0, text: rawDefinition },
          { blockIndex: 1, text: rawExercise },
        ],
      }],
    });

    expect(result).toHaveLength(1);
    expect(result[0]!.content).toBe(`${rawDefinition}\n${rawExercise}`);
    expect(result[0]!.chunkingVersion).toBe("textbook-chunk-v2");
    expect(result[0]!.normalizedContent).toBe(normalizeChunkText(result[0]!.content));
    expect(result[0]!.content).toContain("ĐỊNH   NGHĨA");
    expect(result[0]!.normalizedContent).toContain("ĐỊNH NGHĨA");
    expect(result[0]!.content).not.toBe(result[0]!.normalizedContent);
    expect(result[0]!.sectionIds).toEqual([
      "00000000-0000-4000-8000-000000000101",
      "00000000-0000-4000-8000-000000000102",
    ]);
    expect(result[0]!.sourceProvenance).toEqual([
      expect.objectContaining({ pageId: "00000000-0000-4000-8000-000000000001", pdfPageNumber: 1, blockIndex: 0, sectionId: "00000000-0000-4000-8000-000000000101", charStart: 0, charEnd: Array.from(rawDefinition).length, separatorBefore: "" }),
      expect.objectContaining({ pageId: "00000000-0000-4000-8000-000000000001", pdfPageNumber: 1, blockIndex: 1, sectionId: "00000000-0000-4000-8000-000000000102", charStart: 0, charEnd: Array.from(rawExercise).length, separatorBefore: "\n" }),
    ]);
  });

  it("does not attribute text to a reviewed section whose heading occurs later", () => {
    const input = lessonInput();
    const futureSectionId = "00000000-0000-4000-8000-000000000202";
    const result = chunkReviewedLesson({
      ...input,
      lesson: { ...input.lesson, pageStart: 1, pageEnd: 2 },
      sections: [{
        id: futureSectionId,
        title: "Mục bắt đầu ở trang sau",
        path: "/chapter-1/lesson-1/section-future",
        pageStart: 1,
        pageEnd: 2,
        provenance: { pageNumber: 2, blockIndex: 0 },
      }],
      pages: [
        { ...page(1, "Mở đầu."), blocks: [{ blockIndex: 0, text: "Mở đầu." }] },
        { ...page(2, "Nội dung mục."), blocks: [{ blockIndex: 0, text: "Nội dung mục." }] },
      ],
    });

    expect(result).toHaveLength(1);
    expect(result[0]!.sourceProvenance).toEqual([
      expect.objectContaining({ pdfPageNumber: 1, sectionId: null }),
      expect.objectContaining({ pdfPageNumber: 2, sectionId: futureSectionId }),
    ]);
  });
});
