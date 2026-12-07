import { describe, expect, it } from "vitest";
import type { LessonPlanV1 } from "@soanday/ai-contracts";
import { deriveQuiz } from "../src/derivatives/derive-quiz.js";
import {
  parseDerivativeConfig,
  parseQuizAnswerKey,
  parseQuizV1,
} from "../src/derivatives/contracts.js";

const plan: LessonPlanV1 = {
  schemaVersion: "lesson-plan-v1",
  metadata: { title: "Phép cộng", grade: 3, subject: "Toán", durationMinutes: 35, educationLevel: "primary" },
  objectives: [
    { id: "obj-knowledge", category: "knowledge_skill", text: "Thực hiện phép cộng", sourceRefs: [] },
    { id: "obj-competency", category: "competency", text: "Trình bày cách tính", sourceRefs: [] },
    { id: "obj-digital", category: "digital_competency", text: "Kiểm tra kết quả bằng công cụ số", sourceRefs: [] },
  ],
  preparation: { teacher: ["Que tính"], students: ["Bảng con"] },
  activities: [
    {
      id: "act-knowledge",
      title: "Khám phá",
      durationMinutes: 10,
      objectiveIds: ["obj-knowledge"],
      teacherActions: ["Nêu tình huống"],
      studentActions: ["Tính"],
      expectedProducts: ["Kết quả phép cộng chính xác"],
      assessment: { method: ["Quan sát"], evidence: ["Bảng con"] },
      resources: [],
      sourceRefs: [],
      locked: false,
    },
    {
      id: "act-competency",
      title: "Trình bày",
      durationMinutes: 10,
      objectiveIds: ["obj-competency"],
      teacherActions: ["Mời trình bày"],
      studentActions: ["Giải thích"],
      expectedProducts: ["Lời giải thích theo từng bước"],
      assessment: { method: ["Hỏi đáp"], evidence: ["Phần trình bày"] },
      resources: [],
      sourceRefs: [],
      locked: false,
    },
    {
      id: "act-digital",
      title: "Kiểm tra",
      durationMinutes: 15,
      objectiveIds: ["obj-digital"],
      teacherActions: ["Hướng dẫn kiểm tra"],
      studentActions: ["Đối chiếu"],
      expectedProducts: ["Bản đối chiếu kết quả"],
      assessment: { method: ["Sản phẩm"], evidence: ["Bản đối chiếu"] },
      resources: [],
      sourceRefs: [],
      locked: false,
    },
  ],
  assessment: { duringLesson: ["Quan sát"], afterLesson: ["Bài tập"] },
  citations: [],
  assumptions: [],
};

const config = {
  sourceDocumentIds: [],
  questionCount: 6,
  questionTypes: ["multiple_choice", "short_answer", "true_false"] as const,
  difficultyDistribution: { remember: 2, understand: 2, apply: 1, advanced: 1 },
  includeAnswerKey: true,
};

describe("quiz derivation", () => {
  it("normalizes difficulty weights and rejects question counts outside server bounds", () => {
    const parsed = parseDerivativeConfig("quiz", config);

    expect(parsed).toMatchObject({
      ok: true,
      value: {
        questionCount: 6,
        difficultyDistribution: { remember: 33, understand: 33, apply: 17, advanced: 17 },
      },
    });
    expect(parseDerivativeConfig("quiz", { ...config, questionCount: 0 }).ok).toBe(false);
    expect(parseDerivativeConfig("quiz", { ...config, questionCount: 51 }).ok).toBe(false);
    expect(parseDerivativeConfig("quiz", { ...config, unexpected: true }).ok).toBe(false);
  });

  it("covers every objective with stable kind and normalized-difficulty mappings", () => {
    const parsed = parseDerivativeConfig("quiz", config);
    if (!parsed.ok) throw new Error(parsed.errors.join("; "));

    const first = deriveQuiz(plan, "version-7", parsed.value);
    const second = deriveQuiz(plan, "version-7", parsed.value);

    expect(second).toEqual(first);
    expect(first.sourceLessonPlanVersionId).toBe("version-7");
    expect(first.questions).toHaveLength(6);
    expect(first.questions.map((question) => question.id)).toEqual([
      "question-1", "question-2", "question-3", "question-4", "question-5", "question-6",
    ]);
    expect(first.questions.map((question) => question.kind)).toEqual([
      "multiple_choice", "short_answer", "true_false", "multiple_choice", "short_answer", "true_false",
    ]);
    expect(first.questions.map((question) => question.difficulty)).toEqual([
      "Nhận biết", "Nhận biết", "Thông hiểu", "Thông hiểu", "Vận dụng", "Vận dụng cao",
    ]);
    expect(new Set(first.questions.flatMap((question) => question.objectiveIds))).toEqual(
      new Set(["obj-knowledge", "obj-competency", "obj-digital"]),
    );
    expect(first.questions.every((question) => question.explanation.length >= question.correctAnswer.length)).toBe(true);
    expect(new Set(first.questions.map((question) => question.prompt)).size).toBe(6);
    expect(parseQuizV1(first).ok).toBe(true);
  });

  it("covers all lesson objectives even when there are fewer questions than objectives", () => {
    const quiz = deriveQuiz(plan, "version-7", {
      sourceDocumentIds: [],
      questionCount: 1,
      questionTypes: ["short_answer"],
      difficultyDistribution: { remember: 100, understand: 0, apply: 0, advanced: 0 },
      includeAnswerKey: false,
    });

    expect(quiz.questions).toHaveLength(1);
    expect(quiz.questions[0]?.objectiveIds).toEqual(["obj-knowledge", "obj-competency", "obj-digital"]);
  });

  it("rejects duplicate prompts, invalid choices, short explanations, and incomplete answer keys", () => {
    const quiz = deriveQuiz(plan, "version-7", {
      sourceDocumentIds: [],
      questionCount: 3,
      questionTypes: ["multiple_choice"],
      difficultyDistribution: { remember: 100, understand: 0, apply: 0, advanced: 0 },
      includeAnswerKey: true,
    });
    const duplicatePrompt = structuredClone(quiz);
    duplicatePrompt.questions[1]!.prompt = duplicatePrompt.questions[0]!.prompt;
    const invalidChoices = structuredClone(quiz);
    invalidChoices.questions[0]!.choices = ["Một lựa chọn"];
    const shortExplanation = structuredClone(quiz);
    shortExplanation.questions[0]!.explanation = "Ngắn";

    expect(parseQuizV1(duplicatePrompt).ok).toBe(false);
    expect(parseQuizV1(invalidChoices).ok).toBe(false);
    expect(parseQuizV1(shortExplanation).ok).toBe(false);

    const incompleteKey = quiz.questions.slice(0, 2).map((question) => ({
      id: question.id,
      answer: question.correctAnswer,
      explanation: question.explanation,
    }));
    expect(parseQuizAnswerKey(quiz, incompleteKey).ok).toBe(false);
  });
});
