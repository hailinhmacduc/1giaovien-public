import { describe, expect, it } from "vitest";
import { deriveQuiz, deriveWorksheet, parseQuizV1, parseWorksheetV1 } from "../src/index.js";
import type { LessonPlanV1 } from "@soanday/ai-contracts";

const plan: LessonPlanV1 = {
  schemaVersion: "lesson-plan-v1",
  metadata: { title: "Phép cộng", grade: 1, subject: "Toán", durationMinutes: 35, educationLevel: "primary" },
  objectives: [{ id: "obj-1", category: "knowledge_skill", text: "Thực hiện phép cộng trong phạm vi 10", sourceRefs: [] }],
  preparation: { teacher: ["Que tính"], students: ["Vở"] },
  activities: [{
    id: "act-1", title: "Khởi động", durationMinutes: 10, objectiveIds: ["obj-1"],
    teacherActions: ["Nêu tình huống"], studentActions: ["Thảo luận"], expectedProducts: ["Câu trả lời"],
    assessment: { method: ["Quan sát"], evidence: ["Phiếu trả lời"] }, resources: ["Que tính"], sourceRefs: [], locked: false,
  }],
  assessment: { duringLesson: ["Quan sát"], afterLesson: ["Bài tập" ] }, citations: [], assumptions: [],
};

describe("derivative derivation", () => {
  it("produces quiz answers tied to objectives", () => {
    const result = deriveQuiz(plan, "version-1");
    expect(parseQuizV1(result).ok).toBe(true);
    expect(result.questions[0]?.objectiveIds).toEqual(["obj-1"]);
  });

  it("produces a worksheet answer for every task", () => {
    const result = deriveWorksheet(plan, "version-1");
    expect(parseWorksheetV1(result).ok).toBe(true);
    expect(result.answerKey.map((entry) => entry.taskId)).toEqual(["task-act-1-1"]);
  });
});
