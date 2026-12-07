import { describe, expect, it } from "vitest";
import {
  isPersistableMachineProposal,
  proposeTextbookUnits,
  validateReviewedUnitTree,
  type ReviewedTextbookUnitInput,
} from "../src/textbooks/structure-proposal.js";

const pages = [
  {
    pdfPageNumber: 1,
    blocks: [
      { text: "CHƯƠNG 1. CÔNG NGHỆ VÀ ĐỜI SỐNG", x: 20, y: 20, width: 400, height: 28, fontName: null },
      { text: "Bài 1: Vai trò của công nghệ", x: 20, y: 100, width: 350, height: 22, fontName: null },
      { text: "KHÁM PHÁ", x: 20, y: 180, width: 100, height: 18, fontName: null },
    ],
  },
  {
    pdfPageNumber: 2,
    blocks: [
      { text: "LUYỆN TẬP/THỰC HÀNH", x: 20, y: 70, width: 220, height: 18, fontName: null },
      { text: "VẬN DỤNG", x: 20, y: 150, width: 110, height: 18, fontName: null },
    ],
  },
  {
    pdfPageNumber: 3,
    blocks: [{ text: "GHI NHỚ", x: 20, y: 70, width: 90, height: 18, fontName: null }],
  },
  {
    pdfPageNumber: 4,
    blocks: [{ text: "Bài 2: Sử dụng thiết bị số", x: 20, y: 70, width: 280, height: 22, fontName: null }],
  },
];

describe("proposeTextbookUnits", () => {
  it("rejects an invalid machine-only range so source ingestion can continue without it", () => {
    expect(isPersistableMachineProposal([{
      clientKey: "lesson:9:0",
      parentClientKey: null,
      unitType: "lesson",
      code: "1",
      title: "Bài 1",
      pageStart: 9,
      pageEnd: 8,
      path: "/lesson-1",
      depth: 0,
      sortOrder: 0,
      reviewStatus: "machine",
      confidence: "low",
      ambiguous: true,
      provenance: {
        pageNumber: 9,
        blockIndex: 0,
        sourceText: "Bài 1",
        bbox: { x: 0, y: 0, width: 1, height: 1 },
        headingKind: "lesson_marker",
      },
    }])).toBe(false);
  });

  it("normalizes Vietnamese heading markers into a deterministic nested proposal with page provenance", () => {
    const proposal = proposeTextbookUnits(pages);

    expect(proposal).toEqual([
      expect.objectContaining({
        clientKey: "chapter:1:0",
        parentClientKey: null,
        unitType: "chapter",
        code: "1",
        title: "CHƯƠNG 1. CÔNG NGHỆ VÀ ĐỜI SỐNG",
        pageStart: 1,
        pageEnd: 4,
        path: "/chapter-1",
        depth: 0,
        sortOrder: 0,
        reviewStatus: "machine",
        confidence: "high",
        ambiguous: false,
        provenance: expect.objectContaining({ pageNumber: 1, blockIndex: 0 }),
      }),
      expect.objectContaining({
        clientKey: "lesson:1:1",
        parentClientKey: "chapter:1:0",
        unitType: "lesson",
        code: "1",
        title: "Bài 1: Vai trò của công nghệ",
        pageStart: 1,
        pageEnd: 3,
        path: "/chapter-1/lesson-1",
        depth: 1,
        sortOrder: 0,
        confidence: "high",
        ambiguous: false,
      }),
      expect.objectContaining({
        unitType: "section",
        title: "KHÁM PHÁ",
        parentClientKey: "lesson:1:1",
        pageStart: 1,
        pageEnd: 1,
        path: "/chapter-1/lesson-1/section-1",
        depth: 2,
        sortOrder: 0,
      }),
      expect.objectContaining({
        unitType: "section",
        title: "LUYỆN TẬP/THỰC HÀNH",
        parentClientKey: "lesson:1:1",
        pageStart: 2,
        pageEnd: 2,
      }),
      expect.objectContaining({ unitType: "section", title: "VẬN DỤNG", parentClientKey: "lesson:1:1", pageStart: 2, pageEnd: 2 }),
      expect.objectContaining({ unitType: "section", title: "GHI NHỚ", parentClientKey: "lesson:1:1", pageStart: 3, pageEnd: 3 }),
      expect.objectContaining({
        clientKey: "lesson:4:0",
        parentClientKey: "chapter:1:0",
        unitType: "lesson",
        code: "2",
        title: "Bài 2: Sử dụng thiết bị số",
        pageStart: 4,
        pageEnd: 4,
        path: "/chapter-1/lesson-2",
        depth: 1,
        sortOrder: 1,
      }),
    ]);
    expect(proposeTextbookUnits([...pages].reverse())).toEqual(proposal);
  });

  it("keeps an ambiguous uppercase heading as a section when no lesson exists", () => {
    const proposal = proposeTextbookUnits([
      {
        pdfPageNumber: 2,
        blocks: [
          { text: "NỘI DUNG MỞ ĐẦU", x: 0, y: 0, width: 160, height: 30, fontName: null },
          { text: "đoạn văn thường", x: 0, y: 40, width: 160, height: 10, fontName: null },
        ],
      },
    ]);

    expect(proposal.map((unit) => [unit.unitType, unit.title, unit.parentClientKey, unit.ambiguous])).toEqual([
      ["section", "NỘI DUNG MỞ ĐẦU", null, true],
    ]);
  });

  it("recognizes NFC case-folded known sections and suppresses a section after a chapter closes its lesson", () => {
    const proposal = proposeTextbookUnits([
      { pdfPageNumber: 1, blocks: [{ text: "Bài 1: Mở đầu", x: 0, y: 0, width: 160, height: 24, fontName: null }] },
      { pdfPageNumber: 2, blocks: [{ text: "Khám phá", x: 0, y: 0, width: 100, height: 18, fontName: null }] },
      { pdfPageNumber: 3, blocks: [{ text: "CHƯƠNG 2. TIẾP NỐI", x: 0, y: 0, width: 180, height: 28, fontName: null }] },
      { pdfPageNumber: 4, blocks: [{ text: "vận dụng", x: 0, y: 0, width: 100, height: 18, fontName: null }] },
    ]);

    expect(proposal.map((unit) => [unit.unitType, unit.title, unit.parentClientKey])).toEqual([
      ["lesson", "Bài 1: Mở đầu", null],
      ["section", "Khám phá", "lesson:1:0"],
      ["chapter", "CHƯƠNG 2. TIẾP NỐI", null],
    ]);
  });
});

describe("validateReviewedUnitTree", () => {
  const valid: ReviewedTextbookUnitInput[] = [
    { clientKey: "lesson-1", parentClientKey: null, unitType: "lesson", code: "1", title: "Bài 1", pageStart: 1, pageEnd: 2, path: "/lesson-1", depth: 0, sortOrder: 0 },
    { clientKey: "section-1", parentClientKey: "lesson-1", unitType: "section", code: null, title: "Khám phá", pageStart: 1, pageEnd: 1, path: "/lesson-1/section-1", depth: 1, sortOrder: 0 },
  ];

  it("rejects malformed reviewed hierarchy before a database write", () => {
    expect(() => validateReviewedUnitTree([...valid, { ...valid[1]!, clientKey: "section-2", path: "/lesson-1" }], 2)).toThrow("duplicate_path");
    expect(() => validateReviewedUnitTree([{ ...valid[1]!, parentClientKey: "missing" }, valid[0]!], 2)).toThrow("missing_parent");
    expect(() => validateReviewedUnitTree([{ ...valid[0]!, pageEnd: 3 }, valid[1]!], 2)).toThrow("page_range_out_of_bounds");
    expect(() => validateReviewedUnitTree([{ ...valid[0]!, depth: 1 }, valid[1]!], 2)).toThrow("depth_path_mismatch");
    expect(() => validateReviewedUnitTree([{ ...valid[0]!, unitType: "chapter" }, valid[1]!], 2)).toThrow("missing_lesson");
  });

  it("rejects overlapping sibling lessons except an appendix", () => {
    const overlapping = [
      valid[0]!,
      { clientKey: "lesson-2", parentClientKey: null, unitType: "lesson" as const, code: "2", title: "Bài 2", pageStart: 2, pageEnd: 2, path: "/lesson-2", depth: 0, sortOrder: 1 },
    ];
    expect(() => validateReviewedUnitTree(overlapping, 2)).toThrow("overlapping_sibling_lessons");
    expect(validateReviewedUnitTree([overlapping[0]!, { ...overlapping[1]!, unitType: "appendix" }], 2)).toHaveLength(2);
  });
});
