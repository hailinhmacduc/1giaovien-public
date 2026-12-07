import { describe, expect, it } from "vitest";
import { deriveQuiz, deriveWorksheet } from "@soanday/domain";
import { renderDerivative } from "../src/jobs/generate-derivative.js";
import type { LessonPlanV1 } from "@soanday/ai-contracts";

const plan: LessonPlanV1 = {
  schemaVersion: "lesson-plan-v1", metadata: { title: "Bài mẫu", grade: 1, subject: "Toán", durationMinutes: 35 },
  objectives: [{ id: "o1", category: "knowledge_skill", text: "Nhận biết số", sourceRefs: [] }],
  preparation: { teacher: ["Bảng"], students: ["Vở"] }, activities: [{ id: "a1", title: "Khám phá", durationMinutes: 20, objectiveIds: ["o1"], teacherActions: ["Hỏi"], studentActions: ["Trả lời"], expectedProducts: ["Phiếu"], assessment: { method: [], evidence: [] }, resources: [], sourceRefs: [], locked: false }],
  assessment: { duringLesson: [], afterLesson: [] }, citations: [], assumptions: [],
};

describe("derivative renderers", () => {
  it("renders quiz and worksheet docx zips", async () => {
    const quiz = await renderDerivative("quiz", deriveQuiz(plan, "v1"));
    const worksheet = await renderDerivative("worksheet", deriveWorksheet(plan, "v1"));
    expect(quiz.subarray(0, 2).toString()).toBe("PK");
    expect(worksheet.subarray(0, 2).toString()).toBe("PK");
  });
});
