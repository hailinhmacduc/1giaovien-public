import { describe, expect, it } from "vitest";
import { deriveWorksheet, parseWorksheetV1 } from "../src/index.js";
import type { LessonPlanV1 } from "@soanday/ai-contracts";

const plan: LessonPlanV1 = {
  schemaVersion: "lesson-plan-v1",
  metadata: { title: "Đọc hiểu văn bản", grade: 4, subject: "Tiếng Việt", durationMinutes: 35, educationLevel: "primary" },
  objectives: [
    { id: "obj-read", category: "knowledge_skill", text: "Nhận biết chi tiết quan trọng", sourceRefs: [] },
    { id: "obj-apply", category: "competency", text: "Trình bày ý kiến có căn cứ", sourceRefs: [] },
  ],
  preparation: { teacher: ["Tranh minh họa"], students: ["Vở bài tập"] },
  activities: [
    {
      id: "act-start", title: "Khởi động", durationMinutes: 8, objectiveIds: ["obj-read"],
      teacherActions: ["Gợi mở tình huống"], studentActions: ["Quan sát"], expectedProducts: [],
      assessment: { method: ["Quan sát"], evidence: ["Câu trả lời"] }, resources: [], sourceRefs: [], locked: false,
    },
    {
      id: "act-practice", title: "Luyện tập", durationMinutes: 20, objectiveIds: ["obj-apply"],
      teacherActions: ["Giao nhiệm vụ"], studentActions: ["Trao đổi"], expectedProducts: ["Ý kiến có dẫn chứng", "Phiếu học tập hoàn chỉnh"],
      assessment: { method: ["Sản phẩm"], evidence: ["Phiếu học tập"] }, resources: [], sourceRefs: [], locked: false,
    },
  ],
  assessment: { duringLesson: ["Quan sát"], afterLesson: ["Bài tập"] }, citations: [], assumptions: [],
};

const config = {
  sourceDocumentIds: [],
  sectionCount: 2,
  grouping: "by_activity" as const,
  taskCount: 3,
  difficulty: "advanced" as const,
  includeAnswerKey: true,
};

describe("worksheet derivation", () => {
  it("keeps activity order and creates an objective-mapped fallback task for an empty activity", () => {
    const worksheet = deriveWorksheet(plan, "version-worksheet-2", config);

    expect(worksheet.sourceLessonPlanVersionId).toBe("version-worksheet-2");
    expect(worksheet.sections.map((section) => section.id)).toEqual(["section-act-start", "section-act-practice"]);
    expect(worksheet.sections.flatMap((section) => section.tasks.map((task) => task.id))).toEqual([
      "task-act-start-1", "task-act-practice-1", "task-act-practice-2",
    ]);
    expect(worksheet.sections[0]?.tasks[0]?.objectiveIds).toEqual(["obj-read"]);
    expect(worksheet.sections[0]?.tasks[0]?.prompt).toContain("Phân tích");
    expect(worksheet.sections[1]?.tasks[0]?.objectiveIds).toEqual(["obj-apply"]);
    expect(worksheet.answerKey.map((entry) => entry.taskId)).toEqual([
      "task-act-start-1", "task-act-practice-1", "task-act-practice-2",
    ]);
    expect(parseWorksheetV1(worksheet).ok).toBe(true);
  });

  it("uses objective sections in lesson-objective order and keeps every task answerable exactly once", () => {
    const worksheet = deriveWorksheet(plan, "version-worksheet-2", { ...config, grouping: "by_objective", sectionCount: 2, taskCount: 2 });

    expect(worksheet.sections.map((section) => section.id)).toEqual(["section-objective-obj-read", "section-objective-obj-apply"]);
    expect(worksheet.sections.flatMap((section) => section.tasks.map((task) => task.objectiveIds))).toEqual([["obj-read"], ["obj-apply"]]);
    expect(new Set(worksheet.answerKey.map((entry) => entry.taskId)).size).toBe(2);
  });

  it("rejects an orphan or duplicate answer key entry", () => {
    const worksheet = deriveWorksheet(plan, "version-worksheet-2", config);
    const orphan = structuredClone(worksheet);
    orphan.answerKey.push({ taskId: "task-not-in-worksheet", answer: "Không hợp lệ" });
    const duplicate = structuredClone(worksheet);
    duplicate.answerKey.push({ ...duplicate.answerKey[0]! });

    expect(parseWorksheetV1(orphan).ok).toBe(false);
    expect(parseWorksheetV1(duplicate).ok).toBe(false);
  });

  it("falls back to one mapped task when a lesson has no activities and fails closed without objectives", () => {
    const withoutActivities = { ...plan, activities: [] };
    const fallback = deriveWorksheet(withoutActivities, "version-worksheet-2", config);
    expect(fallback.sections[0]?.tasks[0]).toMatchObject({ id: "task-1", objectiveIds: ["obj-read"] });
    expect(fallback.answerKey).toEqual([{ taskId: "task-1", answer: "Nhận biết chi tiết quan trọng" }]);

    expect(() => deriveWorksheet({ ...withoutActivities, objectives: [] }, "version-worksheet-2", config)).toThrow("invalid_worksheet_quality: missing lesson objectives");
  });

  it("never copies an activity objective id that is absent from the frozen lesson version", () => {
    const planWithStaleActivityObjective = structuredClone(plan);
    planWithStaleActivityObjective.activities[0]!.objectiveIds = ["obj-deleted-or-typo"];

    const worksheet = deriveWorksheet(planWithStaleActivityObjective, "version-worksheet-2", config);
    const sourceObjectiveIds = new Set(planWithStaleActivityObjective.objectives.map((objective) => objective.id));

    expect(worksheet.sections.flatMap((section) => section.tasks).every((task) => task.objectiveIds.every((id) => sourceObjectiveIds.has(id)))).toBe(true);
    expect(worksheet.sections[0]?.tasks[0]?.objectiveIds).toEqual(["obj-read"]);
  });
});
