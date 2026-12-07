import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { normalizeLessonPlan } from "../src/lesson-plan/normalize.js";

// Reuse the ai-contracts fixture (same pattern as
// packages/ai-contracts/test/lesson-plan-v1.test.ts) rather than duplicating
// a sample lesson plan here.
const __dirname = dirname(fileURLToPath(import.meta.url));
const sample = JSON.parse(
  readFileSync(join(__dirname, "../../ai-contracts/test/fixtures/lesson_plan_example.json"), "utf8")
);

describe("normalizeLessonPlan", () => {
  it("returns the parsed plan for a valid lesson plan", () => {
    const result = normalizeLessonPlan(sample);
    expect(result.schemaVersion).toBe("lesson-plan-v1");
    expect(result.metadata.title).toBe(sample.metadata.title);
    expect(result.schemaVersion === "lesson-plan-v1" && result.activities.length).toBe(sample.activities.length);
  });

  it("accepts a lesson-plan-custom-v1 plan built on a teacher's sample form", () => {
    const custom = {
      schemaVersion: "lesson-plan-custom-v1",
      metadata: { title: "Tia số", grade: 3, subject: "Toán", durationMinutes: 35 },
      form: { id: null, name: "Mẫu tổ Toán" },
      nodes: [
        { kind: "section", id: "s1", title: "I. MỤC TIÊU", children: [
          { kind: "field", id: "f1", label: "Về kiến thức", hint: "", value: "Nhận biết tia số", multiline: true, bind: null },
        ] },
      ],
    };
    expect(normalizeLessonPlan(custom).schemaVersion).toBe("lesson-plan-custom-v1");
    expect(() => normalizeLessonPlan({ ...custom, nodes: [] })).toThrow(/Invalid lesson plan/);
  });

  it("throws an Error listing the validation errors for an invalid plan", () => {
    const bad = structuredClone(sample);
    delete bad.activities[0].teacherActions;

    expect(() => normalizeLessonPlan(bad)).toThrow(/teacherActions/);
  });

  it("throws for a plan missing schemaVersion entirely", () => {
    expect(() => normalizeLessonPlan({})).toThrow(Error);
  });

  it("returns the parsed plan for a valid v2 (Công văn 5512) lesson plan", () => {
    const v2Sample = {
      schemaVersion: "lesson-plan-v2",
      metadata: { title: "Phép cộng trong phạm vi 100", grade: 3, subject: "Toán", durationMinutes: 40 },
      objectives: {
        knowledge: ["Nhận biết phép cộng có nhớ trong phạm vi 100."],
        competencies: {
          general: [{ name: "Tự chủ và tự học", text: "Tự giác hoàn thành nhiệm vụ học tập." }],
          specific: [{ name: "Tư duy và lập luận toán học", text: "Giải thích được cách đặt tính." }],
        },
        qualities: [{ name: "Chăm chỉ", text: "Tích cực tham gia hoạt động học tập." }],
      },
      materials: { teacher: ["Bảng phụ"], students: ["Sách giáo khoa"] },
      activities: [
        {
          id: "hd1",
          title: "Hoạt động 1: Khởi động",
          phase: "khoi_dong",
          durationMinutes: 5,
          objective: ["Tạo hứng thú học tập."],
          content: ["Trò chơi khởi động."],
          product: ["Câu trả lời của học sinh."],
          organization: {
            transfer: ["Giáo viên nêu luật chơi."],
            perform: ["Học sinh tham gia trò chơi."],
            report: ["Học sinh trình bày kết quả."],
            conclude: ["Giáo viên nhận xét, dẫn dắt vào bài."],
          },
          sourceRefs: [],
        },
      ],
      citations: [],
      assumptions: [],
    };

    const result = normalizeLessonPlan(v2Sample);
    expect(result.schemaVersion).toBe("lesson-plan-v2");
    expect(result.metadata.title).toBe(v2Sample.metadata.title);
  });

  it("throws an Error listing the validation errors for an invalid v2 plan", () => {
    const bad = { schemaVersion: "lesson-plan-v2", metadata: {} };
    expect(() => normalizeLessonPlan(bad)).toThrow(/metadata/);
  });
});
