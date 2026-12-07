import { describe, expect, it } from "vitest";
import { LessonTemplateQueryError } from "@soanday/domain";
import { parseLessonTemplateQuery } from "../lib/lesson-templates/library-query.js";

describe("lesson template library query", () => {
  it("keeps browse state in a normalized URL query", () => {
    expect(parseLessonTemplateQuery(new URLSearchParams({
      tab: "BY_LEVEL",
      education_level: "LOWER_SECONDARY",
      grade: "7",
      subject_id: "subject-7",
      q: "  tỉ lệ  ",
      source_type: "COMMUNITY",
      has_slide: "true",
      duration: "30-60",
      sort: "NEWEST",
      cursor: "cursor-1",
      limit: "12",
    }))).toEqual({
      tab: "BY_LEVEL",
      sort: "NEWEST",
      limit: 12,
      educationLevel: "LOWER_SECONDARY",
      grade: 7,
      subjectId: "subject-7",
      q: "tỉ lệ",
      sourceType: "COMMUNITY",
      hasSlide: true,
      durationMin: 30,
      durationMax: 60,
      cursor: "cursor-1",
    });
  });

  it("accepts object records and normalizes a single duration", () => {
    expect(parseLessonTemplateQuery({ grade: "4", duration: "45" })).toMatchObject({
      grade: 4,
      durationMin: 45,
      durationMax: 45,
    });
  });

  it("rejects invalid taxonomy combinations and duplicate query values", () => {
    expect(() => parseLessonTemplateQuery({ education_level: "PRIMARY", grade: "7" }))
      .toThrowError(LessonTemplateQueryError);
    expect(() => parseLessonTemplateQuery({ sort: ["POPULAR", "NEWEST"] }))
      .toThrowError(LessonTemplateQueryError);
    expect(() => parseLessonTemplateQuery({ duration: "60-30" }))
      .toThrowError(LessonTemplateQueryError);
  });
});
