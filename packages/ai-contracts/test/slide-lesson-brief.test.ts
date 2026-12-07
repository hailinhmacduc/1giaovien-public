import { describe, expect, it } from "vitest";
import {
  parseSlideLessonBriefV1,
  SLIDE_LESSON_BRIEF_V1_JSON_SCHEMA,
} from "../src/slide-lesson-brief.js";

export const VALID_SLIDE_LESSON_BRIEF = {
  schemaVersion: "slide-lesson-brief-v1",
  title: "Phân số bằng nhau",
  gradeLabel: "Lớp 4",
  subjectLabel: "Toán",
  durationMinutes: 35,
  objectives: ["Nhận biết hai phân số bằng nhau"],
  focusPoints: ["Nhân hoặc chia cả tử và mẫu cho cùng một số"],
  activities: [
    {
      id: "warmup",
      title: "Khởi động",
      purpose: "Gợi nhớ phân số",
      teacherActions: ["Nêu tình huống"],
      studentActions: ["Quan sát và trả lời"],
      minutes: 5,
    },
    {
      id: "practice",
      title: "Luyện tập",
      purpose: "Củng cố",
      teacherActions: ["Giao bài tập"],
      studentActions: ["Làm bài và giải thích"],
      minutes: 30,
    },
  ],
  uncertainties: [],
} as const;

describe("SlideLessonBriefV1", () => {
  it("accepts a bounded brief and preserves nullable unknown metadata", () => {
    expect(parseSlideLessonBriefV1(VALID_SLIDE_LESSON_BRIEF)).toMatchObject({ ok: true });
    expect(parseSlideLessonBriefV1({
      ...VALID_SLIDE_LESSON_BRIEF,
      gradeLabel: null,
      subjectLabel: null,
      durationMinutes: null,
    })).toMatchObject({ ok: true });
  });

  it("rejects unknown keys and the wrong schema version", () => {
    expect(parseSlideLessonBriefV1({ ...VALID_SLIDE_LESSON_BRIEF, invented: true })).toMatchObject({ ok: false });
    expect(parseSlideLessonBriefV1({ ...VALID_SLIDE_LESSON_BRIEF, schemaVersion: "slide-lesson-brief-v2" })).toMatchObject({ ok: false });
  });

  it("rejects arrays and strings beyond their reviewable bounds", () => {
    expect(parseSlideLessonBriefV1({ ...VALID_SLIDE_LESSON_BRIEF, objectives: [] })).toMatchObject({ ok: false });
    expect(parseSlideLessonBriefV1({ ...VALID_SLIDE_LESSON_BRIEF, focusPoints: Array.from({ length: 11 }, (_, i) => `Trọng tâm ${i}`) })).toMatchObject({ ok: false });
    expect(parseSlideLessonBriefV1({ ...VALID_SLIDE_LESSON_BRIEF, activities: [VALID_SLIDE_LESSON_BRIEF.activities[0]] })).toMatchObject({ ok: false });
    expect(parseSlideLessonBriefV1({
      ...VALID_SLIDE_LESSON_BRIEF,
      activities: VALID_SLIDE_LESSON_BRIEF.activities.map((activity, index) => index === 0
        ? { ...activity, teacherActions: ["x".repeat(501)] }
        : activity),
    })).toMatchObject({ ok: false });
  });

  it("exports the real strict JSON schema handed to the planner", () => {
    expect(SLIDE_LESSON_BRIEF_V1_JSON_SCHEMA).toMatchObject({
      type: "object",
      additionalProperties: false,
      required: [
        "schemaVersion",
        "title",
        "gradeLabel",
        "subjectLabel",
        "durationMinutes",
        "objectives",
        "focusPoints",
        "activities",
        "uncertainties",
      ],
    });
  });
});
