import { describe, expect, it } from "vitest";

import { inferLessonRanges } from "../src/textbooks/lesson-range-inference.js";

const lessons = [
  { id: "l1", title: "Hàm số", sortOrder: 1, pageStart: null, pageEnd: null },
  { id: "l2", title: "Ứng dụng đạo hàm", sortOrder: 2, pageStart: null, pageEnd: null },
];

describe("inferLessonRanges", () => {
  it("accepts exact existing catalog ranges without inventing an instructional end", () => {
    const result = inferLessonRanges({
      pageCount: 24,
      instructionalPageEnd: null,
      lessons: [
        { ...lessons[0]!, pageStart: 3, pageEnd: 5 },
        { ...lessons[1]!, pageStart: 9, pageEnd: 12 },
      ],
      locators: [],
      physicalPages: Array.from({ length: 24 }, (_, index) => index + 1),
    });

    expect(result).toEqual({
      status: "accepted",
      provenance: "existing_catalog",
      classificationReasonCode: "lesson_catalog_present",
      ranges: [
        { lessonId: "l1", pageStart: 3, pageEnd: 5, locatorSource: "existing_catalog", normalizedTitle: "hàm số" },
        { lessonId: "l2", pageStart: 9, pageEnd: 12, locatorSource: "existing_catalog", normalizedTitle: "ứng dụng đạo hàm" },
      ],
    });
  });

  it.each([
    ["absent", lessons],
    ["partial", [{ ...lessons[0]!, pageStart: 3, pageEnd: 5 }, lessons[1]!]],
    ["overlapping", [{ ...lessons[0]!, pageStart: 3, pageEnd: 10 }, { ...lessons[1]!, pageStart: 9, pageEnd: 12 }]],
    ["non-monotonic", [{ ...lessons[0]!, pageStart: 9, pageEnd: 12 }, { ...lessons[1]!, pageStart: 3, pageEnd: 5 }]],
    ["outside inventory", [{ ...lessons[0]!, pageStart: 3, pageEnd: 5 }, { ...lessons[1]!, pageStart: 9, pageEnd: 25 }]],
  ])("does not accept %s existing catalog ranges", (_label, existingLessons) => {
    expect(inferLessonRanges({
      pageCount: 24,
      instructionalPageEnd: null,
      lessons: existingLessons,
      locators: [],
      physicalPages: Array.from({ length: 24 }, (_, index) => index + 1),
    })).toMatchObject({ status: "ambiguous" });
  });

  it("derives contiguous source-located ranges through the instructional boundary", () => {
    const result = inferLessonRanges({
      pageCount: 24,
      instructionalPageEnd: 20,
      lessons,
      locators: [
        { lessonId: "l1", page: 3, source: "heading", normalizedTitle: "ham so" },
        { lessonId: "l2", page: 9, source: "heading", normalizedTitle: "ung dung dao ham" },
      ],
    });

    expect(result).toMatchObject({
      status: "accepted",
      provenance: "source_structure",
      classificationReasonCode: "lesson_structure_inferred",
      ranges: [
        { lessonId: "l1", pageStart: 3, pageEnd: 8 },
        { lessonId: "l2", pageStart: 9, pageEnd: 20 },
      ],
    });
  });

  it("rejects duplicate title locators instead of choosing one", () => {
    expect(inferLessonRanges({
      pageCount: 24,
      instructionalPageEnd: 20,
      lessons,
      locators: [
        { lessonId: "l1", page: 3, source: "heading", normalizedTitle: "ham so" },
        { lessonId: "l1", page: 4, source: "heading", normalizedTitle: "ham so" },
        { lessonId: "l2", page: 9, source: "heading", normalizedTitle: "ung dung dao ham" },
      ],
    })).toMatchObject({ status: "ambiguous", reasonCode: "duplicate_locator" });
  });

  it("rejects decreasing locator pages", () => {
    expect(inferLessonRanges({
      pageCount: 24,
      instructionalPageEnd: 20,
      lessons,
      locators: [
        { lessonId: "l1", page: 9, source: "heading", normalizedTitle: "ham so" },
        { lessonId: "l2", page: 3, source: "heading", normalizedTitle: "ung dung dao ham" },
      ],
    })).toMatchObject({ status: "ambiguous", reasonCode: "non_monotonic_locator" });
  });

  it("rejects a missing middle lesson locator", () => {
    expect(inferLessonRanges({
      pageCount: 24,
      instructionalPageEnd: 20,
      lessons: [...lessons, { id: "l3", title: "Khảo sát hàm số", sortOrder: 3, pageStart: null, pageEnd: null }],
      locators: [
        { lessonId: "l1", page: 3, source: "heading", normalizedTitle: "ham so" },
        { lessonId: "l3", page: 15, source: "heading", normalizedTitle: "khao sat ham so" },
      ],
    })).toMatchObject({ status: "ambiguous", reasonCode: "missing_locator" });
  });

  it("rejects a reviewed locator range that overlaps the next lesson", () => {
    expect(inferLessonRanges({
      pageCount: 24,
      instructionalPageEnd: 20,
      lessons,
      locators: [
        { lessonId: "l1", page: 3, pageEnd: 9, source: "reviewed_unit", normalizedTitle: "ham so" },
        { lessonId: "l2", page: 9, source: "heading", normalizedTitle: "ung dung dao ham" },
      ],
    })).toMatchObject({ status: "ambiguous", reasonCode: "range_overlap" });
  });

  it("rejects a source unit whose end would require guessed intervening pages", () => {
    expect(inferLessonRanges({
      pageCount: 24,
      instructionalPageEnd: 20,
      lessons,
      locators: [
        { lessonId: "l1", page: 3, pageEnd: 5, source: "machine_unit", normalizedTitle: "ham so" },
        { lessonId: "l2", page: 9, source: "heading", normalizedTitle: "ung dung dao ham" },
      ],
    })).toMatchObject({ status: "ambiguous", reasonCode: "range_overlap" });
  });

  it("rejects a range when a physical page in that range is absent", () => {
    expect(inferLessonRanges({
      pageCount: 8,
      physicalPages: [1, 2, 3, 4, 6, 7, 8],
      instructionalPageEnd: 8,
      lessons,
      locators: [
        { lessonId: "l1", page: 3, source: "heading", normalizedTitle: "ham so" },
        { lessonId: "l2", page: 6, source: "heading", normalizedTitle: "ung dung dao ham" },
      ],
    })).toMatchObject({ status: "ambiguous", reasonCode: "physical_page_missing" });
  });

  it("rejects an incomplete physical inventory even when the omitted page is outside every lesson", () => {
    expect(inferLessonRanges({
      pageCount: 8,
      physicalPages: [1, 2, 3, 4, 5, 6, 7],
      instructionalPageEnd: 6,
      lessons,
      locators: [
        { lessonId: "l1", page: 3, source: "heading", normalizedTitle: "ham so" },
        { lessonId: "l2", page: 5, source: "heading", normalizedTitle: "ung dung dao ham" },
      ],
    })).toMatchObject({ status: "ambiguous", reasonCode: "physical_page_missing" });
  });

  it("rejects duplicate physical page rows instead of collapsing them into a set", () => {
    expect(inferLessonRanges({
      pageCount: 8,
      physicalPages: [1, 2, 3, 4, 5, 5, 6, 7, 8],
      instructionalPageEnd: 6,
      lessons,
      locators: [
        { lessonId: "l1", page: 3, source: "heading", normalizedTitle: "ham so" },
        { lessonId: "l2", page: 5, source: "heading", normalizedTitle: "ung dung dao ham" },
      ],
    })).toMatchObject({ status: "ambiguous", reasonCode: "physical_page_missing" });
  });

  it("rejects a duplicate catalog sort order rather than UUID tie-breaking", () => {
    expect(inferLessonRanges({
      pageCount: 24,
      instructionalPageEnd: 20,
      lessons: [{ ...lessons[0]!, sortOrder: 1 }, { ...lessons[1]!, sortOrder: 1 }],
      locators: [
        { lessonId: "l1", page: 3, source: "heading", normalizedTitle: "ham so" },
        { lessonId: "l2", page: 9, source: "heading", normalizedTitle: "ung dung dao ham" },
      ],
    })).toMatchObject({ status: "ambiguous", reasonCode: "duplicate_sort_order" });
  });

  it("requires a parsed instructional end and an explicit non-lesson classification", () => {
    expect(inferLessonRanges({
      pageCount: 24,
      instructionalPageEnd: null,
      lessons,
      locators: [],
    })).toMatchObject({ status: "ambiguous", reasonCode: "instructional_end_missing" });

    expect(inferLessonRanges({
      pageCount: 24,
      instructionalPageEnd: 20,
      sourceClassification: { sourceKind: "non_lesson_source", reasonCode: "non_lesson_source_verified" },
      lessons: [],
      locators: [],
    })).toMatchObject({
      status: "non_lesson_source",
      sourceClassification: { sourceKind: "non_lesson_source", reasonCode: "non_lesson_source_verified" },
    });
  });
});
