import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  SGK_AI_PREPARATION_VERSION,
  assessSgkAiPreparationPage,
  buildSgkAiPreparationMetrics,
  createSgkAiSourcePageSnapshot,
  isSameSgkAiSourcePageSnapshot,
  normalizeSgkAiText,
  prepareSgkAiChunks,
} from "../src/textbooks/ai-preparation.js";

const pageId = "11111111-1111-1111-1111-111111111111";

function page(overrides: Partial<Parameters<typeof prepareSgkAiChunks>[0]["pages"][number]> = {}) {
  return {
    id: pageId,
    pdfPageNumber: 12,
    contentHash: "a".repeat(64),
    rawText: "Bài học về hàm số.\nNội dung cần ghi nhớ.",
    normalizedText: "Bài học về hàm số. Nội dung cần ghi nhớ.",
    blocks: [],
    ocrUsed: false,
    ocrConfidence: null,
    assets: [],
    ...overrides,
  };
}

describe("SGK AI preparation", () => {
  it("uses only reversible normalization and retains the exact source offsets", () => {
    const source = "Hàm\u00ad\n số\u200b  liên\n-tục\r\n";
    const normalized = normalizeSgkAiText(source);

    expect(normalized.text).toBe("Hàm số liên -tục");
    expect(normalized.removedSoftHyphen).toBe(true);
    expect(normalized.removedInvisibleCharacters).toBe(true);
    expect(normalized.joinedHyphenatedLineBreaks).toBe(0);

    const prepared = prepareSgkAiChunks({
      preparationVersion: SGK_AI_PREPARATION_VERSION,
      pages: [page({ rawText: source, normalizedText: normalized.text })],
    });
    expect(prepared).toHaveLength(1);
    expect(prepared[0]).toMatchObject({
      sourcePageId: pageId,
      sourceCharStart: 0,
      sourceCharEnd: Array.from(source).length,
      sourceText: source,
      normalizedContent: "Hàm số liên -tục",
      qualityStatus: "needs_review",
      qualityReasons: ["invisible_characters_removed", "soft_hyphen_removed"],
    });
  });

  it("joins only a safe lower-case hyphenated line break without inventing text", () => {
    const source = "Hoạt động học-\ntập giúp các em tự tin.";
    const normalized = normalizeSgkAiText(source);

    expect(normalized.text).toBe("Hoạt động học tập giúp các em tự tin.");
    expect(normalized.joinedHyphenatedLineBreaks).toBe(1);
    expect(normalized.text).not.toContain("sáng tạo");
  });

  it("preserves newline-before-hyphen and uppercase-next-letter boundaries", () => {
    expect(normalizeSgkAiText("A\n-B")).toMatchObject({
      text: "A -B",
      joinedHyphenatedLineBreaks: 0,
    });
    expect(normalizeSgkAiText("Học-\nTập")).toMatchObject({
      text: "Học- Tập",
      joinedHyphenatedLineBreaks: 0,
    });
  });

  it("records review debt for blank, replacement-character, and very short pages without inventing a chunk", () => {
    const reasons = assessSgkAiPreparationPage(page({ rawText: "\uFFFD" }));

    expect([...reasons].sort()).toEqual(["replacement_character", "very_short_text"]);
    expect(prepareSgkAiChunks({
      preparationVersion: SGK_AI_PREPARATION_VERSION,
      pages: [page({ rawText: "\uFFFD" })],
    })).toEqual(expect.arrayContaining([
      expect.objectContaining({
        qualityStatus: "needs_review",
        qualityReasons: ["replacement_character", "very_short_text"],
        retrievalEligible: false,
        duplicateOfChunkIndex: null,
      }),
    ]));
    expect(prepareSgkAiChunks({
      preparationVersion: SGK_AI_PREPARATION_VERSION,
      pages: [page({ rawText: "\u200B" })],
    })).toHaveLength(0);
    expect([...assessSgkAiPreparationPage(page({ rawText: "\u200B" }))]).toContain("empty_text");
  });

  it("summarizes unusable pages as bounded retrieval-ineligible needs-review debt", () => {
    const pages = [
      page({ id: "11111111-1111-1111-1111-111111111111", pdfPageNumber: 1, rawText: "\u200B" }),
      page({ id: "22222222-2222-2222-2222-222222222222", pdfPageNumber: 2, rawText: "Ngắn" }),
      page({ id: "33333333-3333-3333-3333-333333333333", pdfPageNumber: 3, rawText: "\uFFFD" }),
    ];
    const chunks = prepareSgkAiChunks({ preparationVersion: SGK_AI_PREPARATION_VERSION, pages });

    expect(buildSgkAiPreparationMetrics(chunks, pages)).toMatchObject({
      source_page_count: 3,
      prepared_page_count: 2,
      unprepared_page_count: 1,
      review_debt: {
        quality_status: "needs_review",
        retrieval_eligible: false,
        page_count: 3,
        reasons: {
          empty_text: 1,
          replacement_character: 1,
          very_short_text: 2,
        },
      },
    });
  });

  it("keeps OCR and asset review reasons out of retrieval-ineligible page debt", () => {
    const pages = [page({
      rawText: "f(x) = x² + 1. Quan sát hình minh hoạ.",
      ocrUsed: true,
      ocrConfidence: 0.42,
      assets: [{ assetType: "diagram", reviewStatus: "unreviewed" }],
    })];
    const chunks = prepareSgkAiChunks({ preparationVersion: SGK_AI_PREPARATION_VERSION, pages });

    expect(buildSgkAiPreparationMetrics(chunks, pages)).toMatchObject({
      page_quality_reasons: {
        formula_source_unreviewed: 1,
        low_ocr_confidence: 1,
        visual_source_unreviewed: 1,
      },
      review_debt: {
        quality_status: "needs_review",
        retrieval_eligible: false,
        page_count: 0,
        reasons: {},
      },
    });
  });

  it("treats page identity replacement and page-set growth as source snapshot changes", () => {
    const initial = createSgkAiSourcePageSnapshot([
      page({ id: "11111111-1111-1111-1111-111111111111", pdfPageNumber: 1, contentHash: "a".repeat(64) }),
      page({ id: "22222222-2222-2222-2222-222222222222", pdfPageNumber: 2, contentHash: "b".repeat(64) }),
    ]);

    expect(isSameSgkAiSourcePageSnapshot(initial, [...initial].reverse())).toBe(true);
    expect(isSameSgkAiSourcePageSnapshot(initial, [
      { ...initial[0]!, id: "33333333-3333-3333-3333-333333333333" },
      initial[1]!,
    ])).toBe(false);
    expect(isSameSgkAiSourcePageSnapshot(initial, [
      ...initial,
      { id: "33333333-3333-3333-3333-333333333333", pdfPageNumber: 3, contentHash: "c".repeat(64) },
    ])).toBe(false);
  });

  it("flags low-confidence OCR plus formula and visual material until independently reviewed", () => {
    const prepared = prepareSgkAiChunks({
      preparationVersion: SGK_AI_PREPARATION_VERSION,
      pages: [page({
        rawText: "f(x) = x² + 1. Quan sát đồ thị bên dưới.",
        normalizedText: "f(x) = x² + 1. Quan sát đồ thị bên dưới.",
        ocrUsed: true,
        ocrConfidence: 0.62,
        assets: [
          { assetType: "formula", reviewStatus: "unreviewed" },
          { assetType: "diagram", reviewStatus: "unreviewed" },
        ],
      })],
    });

    expect(prepared).toHaveLength(1);
    expect(prepared[0]!.qualityStatus).toBe("needs_review");
    expect(prepared[0]!.qualityReasons).toEqual([
      "formula_source_unreviewed",
      "low_ocr_confidence",
      "visual_source_unreviewed",
    ]);
  });

  it("does not treat a reviewed asset as formula or visual evidence without its immutable page attestation", () => {
    const prepared = prepareSgkAiChunks({
      preparationVersion: SGK_AI_PREPARATION_VERSION,
      pages: [page({
        rawText: "f(x) = x². Hình minh hoạ.",
        normalizedText: "f(x) = x². Hình minh hoạ.",
        assets: [
          { assetType: "formula", reviewStatus: "reviewed" },
          { assetType: "diagram", reviewStatus: "reviewed" },
        ],
        assetReviewCurrent: false,
      })],
    });

    expect(prepared[0]).toMatchObject({
      qualityStatus: "needs_review",
      qualityReasons: ["formula_source_unreviewed", "visual_source_unreviewed"],
    });
  });

  it("keeps duplicate evidence but only the first exact normalized chunk retrieval eligible", () => {
    const duplicate = "Đọc kĩ nội dung và trao đổi với bạn.";
    const prepared = prepareSgkAiChunks({
      preparationVersion: SGK_AI_PREPARATION_VERSION,
      pages: [
        page({ id: pageId, pdfPageNumber: 1, contentHash: "b".repeat(64), rawText: duplicate, normalizedText: duplicate }),
        page({ id: "22222222-2222-2222-2222-222222222222", pdfPageNumber: 2, contentHash: "c".repeat(64), rawText: duplicate, normalizedText: duplicate }),
      ],
    });

    expect(prepared).toHaveLength(2);
    expect(prepared[0]).toMatchObject({ retrievalEligible: true, duplicateOfChunkIndex: null });
    expect(prepared[1]).toMatchObject({ retrievalEligible: false, duplicateOfChunkIndex: 0, qualityStatus: "needs_review", qualityReasons: ["duplicate_text"] });
    expect(prepared[0]!.contentHash).toBe(createHash("sha256").update(duplicate).digest("hex"));
    expect(prepared[1]!.contentHash).toBe(prepared[0]!.contentHash);
  });
});
