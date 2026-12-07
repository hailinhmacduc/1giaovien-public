import { describe, it, expect } from "vitest";
import {
  parseLessonPlanV2,
  LESSON_PLAN_V2_SCHEMA,
  type LessonPlanV2,
} from "../src/lesson-plan-v2.js";

const valid: LessonPlanV2 = {
  schemaVersion: "lesson-plan-v2",
  metadata: { title: "Phương trình đường thẳng", grade: 12, subject: "Toán", durationMinutes: 45 },
  objectives: {
    knowledge: ["Nêu được khái niệm vectơ chỉ phương."],
    competencies: {
      general: [{ name: "Tự chủ và tự học", text: "Chủ động ôn lại kiến thức nền." }],
      specific: [{ name: "Tư duy và lập luận toán học", text: "Lập luận các bước viết phương trình." }],
    },
    qualities: [{ name: "Chăm chỉ", text: "Kiên trì hoàn thành bài tập." }],
  },
  materials: { teacher: ["SGK, máy chiếu"], students: ["SGK, vở ghi"] },
  activities: [
    {
      id: "a1", title: "Khởi động", phase: "khoi_dong", durationMinutes: 5,
      objective: ["Gợi động cơ học tập."],
      content: ["Tình huống thực tiễn về đường thẳng."],
      product: ["HS nêu được nhu cầu biểu diễn đường thẳng."],
      organization: {
        transfer: ["GV nêu tình huống."],
        perform: ["HS suy nghĩ cá nhân."],
        report: ["HS phát biểu."],
        conclude: ["GV dẫn vào bài."],
      },
      sourceRefs: [],
    },
  ],
  citations: [],
  assumptions: [],
};

describe("parseLessonPlanV2", () => {
  it("accepts a well-formed v2 plan", () => {
    expect(parseLessonPlanV2(valid).ok).toBe(true);
  });
  it("rejects a plan missing the phẩm chất group", () => {
    const bad = JSON.parse(JSON.stringify(valid));
    bad.objectives.qualities = [];
    expect(parseLessonPlanV2(bad).ok).toBe(false);
  });
  it("rejects an unknown activity phase", () => {
    const bad = JSON.parse(JSON.stringify(valid));
    bad.activities[0].phase = "wrap_up";
    expect(parseLessonPlanV2(bad).ok).toBe(false);
  });
  it("rejects an activity missing a d) organization step", () => {
    const bad = JSON.parse(JSON.stringify(valid));
    delete bad.activities[0].organization.conclude;
    expect(parseLessonPlanV2(bad).ok).toBe(false);
  });
  it("agrees with zod on the top-level required keys", () => {
    expect(LESSON_PLAN_V2_SCHEMA.required).toEqual([
      "schemaVersion",
      "metadata",
      "objectives",
      "materials",
      "activities",
      "citations",
      "assumptions",
    ]);
  });
});
