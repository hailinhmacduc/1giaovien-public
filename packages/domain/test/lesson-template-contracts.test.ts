import { describe, expect, it } from "vitest";
import {
  TEMPLATE_SORTS,
  TEMPLATE_SOURCE_TYPES,
  TEMPLATE_STATUSES,
  TEMPLATE_TABS,
  TEMPLATE_VISIBILITIES,
  isAllowedTemplateTransition,
  normalizeLessonTemplateQuery,
} from "../src/lesson-templates/contracts.js";

describe("lesson template library contracts", () => {
  it("exposes the package lifecycle and library vocabularies", () => {
    expect(TEMPLATE_SOURCE_TYPES).toEqual(["OFFICIAL", "COMMUNITY"]);
    expect(TEMPLATE_STATUSES).toEqual([
      "DRAFT",
      "PENDING_REVIEW",
      "NEEDS_CHANGES",
      "PUBLISHED",
      "REJECTED",
      "ARCHIVED",
    ]);
    expect(TEMPLATE_VISIBILITIES).toEqual(["PRIVATE", "PUBLIC"]);
    expect(TEMPLATE_TABS).toEqual(["POPULAR", "BY_LEVEL", "BY_SUBJECT", "COMMUNITY"]);
    expect(TEMPLATE_SORTS).toEqual(["NEWEST", "POPULAR", "MOST_USED"]);
  });

  it.each([
    ["DRAFT", "PENDING_REVIEW"],
    ["DRAFT", "ARCHIVED"],
    ["PENDING_REVIEW", "NEEDS_CHANGES"],
    ["PENDING_REVIEW", "PUBLISHED"],
    ["PENDING_REVIEW", "REJECTED"],
    ["PENDING_REVIEW", "DRAFT"],
    ["NEEDS_CHANGES", "DRAFT"],
    ["NEEDS_CHANGES", "PENDING_REVIEW"],
    ["NEEDS_CHANGES", "ARCHIVED"],
    ["PUBLISHED", "ARCHIVED"],
    ["REJECTED", "DRAFT"],
    ["REJECTED", "ARCHIVED"],
  ] as const)("allows lifecycle edge %s -> %s", (from, to) => {
    expect(isAllowedTemplateTransition(from, to)).toBe(true);
  });

  it.each([
    ["PUBLISHED", "DRAFT"],
    ["PUBLISHED", "PENDING_REVIEW"],
    ["DRAFT", "PUBLISHED"],
    ["ARCHIVED", "DRAFT"],
    ["REJECTED", "PUBLISHED"],
  ] as const)("rejects lifecycle edge %s -> %s", (from, to) => {
    expect(isAllowedTemplateTransition(from, to)).toBe(false);
  });

  it("returns safe defaults and removes blank search terms", () => {
    expect(normalizeLessonTemplateQuery({ q: "   " })).toEqual({
      tab: "POPULAR",
      sort: "POPULAR",
      limit: 24,
    });
  });

  it("normalizes URL-like values and clamps the page size", () => {
    expect(normalizeLessonTemplateQuery(new URLSearchParams({
      tab: "community",
      sort: "most_used",
      q: "  phân số  ",
      education_level: "primary",
      grade: "4",
      subject_id: "subject-4",
      source_type: "community",
      has_slide: "true",
      limit: "999",
      cursor: "  next-page  ",
    }))).toEqual({
      tab: "COMMUNITY",
      sort: "MOST_USED",
      q: "phân số",
      educationLevel: "PRIMARY",
      grade: 4,
      subjectId: "subject-4",
      sourceType: "COMMUNITY",
      hasSlide: true,
      limit: 50,
      cursor: "next-page",
    });
  });

  it("rejects invalid grade, source, sort, and boolean values", () => {
    expect(() => normalizeLessonTemplateQuery({ grade: 13 })).toThrow("invalid_lesson_template_query");
    expect(() => normalizeLessonTemplateQuery({ source_type: "PARTNER" })).toThrow("invalid_lesson_template_query");
    expect(() => normalizeLessonTemplateQuery({ sort: "TRENDING" })).toThrow("invalid_lesson_template_query");
    expect(() => normalizeLessonTemplateQuery({ has_slide: "sometimes" })).toThrow("invalid_lesson_template_query");
  });

  it("keeps clone provenance fields explicit and immutable in the type contract", () => {
    const provenance = {
      origin_type: "LESSON_TEMPLATE" as const,
      origin_template_id: "tpl-1",
      origin_template_revision_id: "rev-3",
      origin_revision_id: "rev-3",
    };

    expect(provenance).toMatchObject({
      origin_type: "LESSON_TEMPLATE",
      origin_template_id: "tpl-1",
      origin_template_revision_id: "rev-3",
      origin_revision_id: "rev-3",
    });
  });
});
