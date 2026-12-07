import { describe, expect, it } from "vitest";
import {
  parseDerivativeConfig,
  parseQuizV1,
  parseWorksheetV1,
} from "../src/derivatives/contracts.js";

describe("derivative contracts", () => {
  it("normalizes strict kind-specific generation config within server-side bounds", () => {
    const quiz = parseDerivativeConfig("quiz", {
      questionCount: 1,
      questionTypes: ["true_false", "short_answer", "true_false"],
      difficultyDistribution: { remember: 25, understand: 35, apply: 30, advanced: 10 },
    });
    const worksheet = parseDerivativeConfig("worksheet", { grouping: "single_section", taskCount: 60, includeAnswerKey: false });

    expect(quiz).toMatchObject({ ok: true, value: { questionCount: 1, questionTypes: ["short_answer", "true_false"] } });
    expect(worksheet).toMatchObject({ ok: true, value: { grouping: "single_section", taskCount: 60, includeAnswerKey: false } });
  });

  it("rejects counts outside server-owned generation limits", () => {
    expect(parseDerivativeConfig("quiz", { questionCount: 0 }).ok).toBe(false);
    expect(parseDerivativeConfig("worksheet", { sectionCount: 13 }).ok).toBe(false);
    expect(parseDerivativeConfig("worksheet", { taskCount: 61 }).ok).toBe(false);
  });

  it("bounds selected source documents to the worker retrieval budget", () => {
    const sourceDocumentIds = Array.from({ length: 13 }, (_value, index) =>
      `00000000-0000-0000-0000-${String(index + 1).padStart(12, "0")}`,
    );

    expect(parseDerivativeConfig("quiz", { sourceDocumentIds: sourceDocumentIds.slice(0, 12) }).ok).toBe(true);
    expect(parseDerivativeConfig("quiz", { sourceDocumentIds }).ok).toBe(false);
  });

  it("rejects config keys that do not belong to the selected derivative kind", () => {
    expect(parseDerivativeConfig("worksheet", { questionCount: 10 }).ok).toBe(false);
    expect(parseDerivativeConfig("quiz", { slideCount: 10 }).ok).toBe(false);
    expect(parseDerivativeConfig("worksheet", { includeAnswerKey: true, surprise: true }).ok).toBe(false);
  });

  it("rejects a quiz question without an answer", () => {
    const parsed = parseQuizV1({
      schemaVersion: "quiz-v1",
      sourceLessonPlanVersionId: "version-1",
      title: "Bài kiểm tra",
      questions: [{
        id: "q-1",
        kind: "short_answer",
        prompt: "2 + 2 bằng bao nhiêu?",
        correctAnswer: "",
        explanation: "",
        difficulty: "Nhận biết",
        objectiveIds: [],
      }],
    });

    expect(parsed.ok).toBe(false);
  });

  it("requires a non-empty answer key for every worksheet task", () => {
    const parsed = parseWorksheetV1({
      schemaVersion: "worksheet-v1",
      sourceLessonPlanVersionId: "version-1",
      title: "Phiếu bài tập",
      instructions: ["Làm bài vào vở."],
      sections: [{
        id: "section-1",
        title: "Phép cộng",
        tasks: [{ id: "task-1", prompt: "3 + 4 = ?", objectiveIds: ["obj-1"] }],
      }],
      answerKey: [{ taskId: "task-1", answer: "" }],
    });

    expect(parsed.ok).toBe(false);
  });
});
