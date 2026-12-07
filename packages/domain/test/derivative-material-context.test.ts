import { describe, expect, it } from "vitest";
import type { LessonPlanV1 } from "@soanday/ai-contracts";
import { deriveQuiz, deriveWorksheet, type DerivativeSourceContext } from "../src/index.js";

const plan: LessonPlanV1 = {
  schemaVersion: "lesson-plan-v1",
  metadata: { title: "Phép cộng", grade: 1, subject: "Toán", durationMinutes: 35, educationLevel: "primary" },
  objectives: [{ id: "obj-1", category: "knowledge_skill", text: "Thực hiện phép cộng trong phạm vi 10", sourceRefs: [] }],
  preparation: { teacher: ["Que tính"], students: ["Vở"] },
  activities: [{
    id: "act-1", title: "Khởi động", durationMinutes: 10, objectiveIds: ["obj-1"],
    teacherActions: ["Nêu tình huống"], studentActions: ["Thảo luận"], expectedProducts: ["Câu trả lời"],
    assessment: { method: ["Quan sát"], evidence: ["Phiếu trả lời"] }, resources: [], sourceRefs: [], locked: false,
  }],
  assessment: { duringLesson: ["Quan sát"], afterLesson: ["Bài tập"] }, citations: [], assumptions: [],
};

const sourceContext: DerivativeSourceContext[] = [{
  sourceId: "11111111-1111-1111-1111-111111111111",
  filename: "SGK Toán 1.pdf",
  text: "Khi thực hiện phép cộng, có thể dùng que tính để gộp hai nhóm rồi đếm tổng số que.",
  pageStart: 12,
  pageEnd: 12,
}];

describe("derivative material grounding", () => {
  it("changes every derivative and records the selected source id", () => {
    const plainQuiz = deriveQuiz(plan, "version-1");
    const groundedQuiz = deriveQuiz(plan, "version-1", undefined, sourceContext);
    expect(groundedQuiz).not.toEqual(plainQuiz);
    expect(groundedQuiz.sourceDocumentIds).toEqual([sourceContext[0]!.sourceId]);
    expect(groundedQuiz.questions[0]?.prompt).toContain("que tính");

    const plainWorksheet = deriveWorksheet(plan, "version-1");
    const groundedWorksheet = deriveWorksheet(plan, "version-1", undefined, sourceContext);
    expect(groundedWorksheet).not.toEqual(plainWorksheet);
    expect(groundedWorksheet.sourceDocumentIds).toEqual([sourceContext[0]!.sourceId]);
    expect(groundedWorksheet.instructions.join(" ")).toContain("SGK Toán 1.pdf");
  });
});
