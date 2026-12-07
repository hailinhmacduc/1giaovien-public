import { describe, expect, it } from "vitest";
import { buildVariants } from "../src/exams/variants.js";
import type { ExamQuestionV1 } from "../src/exams/question.js";

function choice(id: string, topic: string, choices: string[], correctChoiceIndex: number): ExamQuestionV1 {
  return {
    id,
    format: "multiple_choice",
    topic,
    cognitiveLevel: "NB",
    points: 0.25,
    prompt: `Câu hỏi ${id}`,
    choices,
    correctChoiceIndex,
    explanation: `Giải thích ${id}`,
    provenance: { kind: "extracted" },
  };
}

const essay: ExamQuestionV1 = {
  id: "e-1",
  format: "essay",
  topic: "Tứ giác",
  cognitiveLevel: "VD",
  points: 2,
  prompt: "Tính diện tích hình thang cân.",
  gradingSteps: [{ text: "Áp dụng công thức", points: 2 }],
  explanation: "S = 28 cm²",
  provenance: { kind: "extracted" },
};

const objectiveQuestions = [
  choice("m-1", "Đa thức", ["1", "2", "3", "4"], 0),
  choice("m-2", "Đa thức", ["5", "6", "7", "8"], 1),
  choice("m-3", "Đa thức", ["9", "10", "11", "12"], 2),
  choice("m-4", "Đa thức", ["13", "14", "15", "16"], 3),
];

const baseOptions = { seed: "toan8-gk1", shuffleQuestions: true, shuffleChoices: true };

describe("buildVariants", () => {
  it("numbers the exam codes from 101 the way schools do", () => {
    const variants = buildVariants([...objectiveQuestions, essay], { ...baseOptions, count: 3 });
    expect(variants.map((variant) => variant.code)).toEqual(["101", "102", "103"]);
  });

  it("leaves a single-variant exam in its original order", () => {
    const variants = buildVariants([...objectiveQuestions, essay], { ...baseOptions, count: 1 });
    expect(variants[0]?.questions.map((question) => question.id))
      .toEqual(["m-1", "m-2", "m-3", "m-4", "e-1"]);
  });

  it("gives two codes two different question orders", () => {
    const variants = buildVariants(objectiveQuestions, { ...baseOptions, count: 2 });
    expect(variants[1]?.questions.map((q) => q.id)).not.toEqual(variants[0]?.questions.map((q) => q.id));
  });

  it("keeps every variant carrying the same questions, only rearranged", () => {
    const variants = buildVariants(objectiveQuestions, { ...baseOptions, count: 2 });
    const ids = (index: number) => [...(variants[index]?.questions ?? [])].map((q) => q.id).sort();
    expect(ids(1)).toEqual(ids(0));
  });

  it("keeps the correct answer correct after the options are shuffled", () => {
    const variants = buildVariants([choice("m-1", "Đa thức", ["1", "2", "3", "4"], 2)], {
      ...baseOptions,
      count: 4,
    });
    for (const variant of variants) {
      const question = variant.questions[0];
      if (question?.format !== "multiple_choice") throw new Error("mong đợi câu trắc nghiệm");
      expect(question.choices[question.correctChoiceIndex]).toBe("3");
    }
  });

  it("does not shuffle options when one of them is 'Cả ba đáp án trên'", () => {
    const withAllOfAbove = choice("m-9", "Đa thức", ["17", "18", "19", "Cả ba đáp án trên"], 3);
    const variants = buildVariants([withAllOfAbove], { ...baseOptions, count: 4 });
    for (const variant of variants) {
      const question = variant.questions[0];
      if (question?.format !== "multiple_choice") throw new Error("mong đợi câu trắc nghiệm");
      expect(question.choices).toEqual(["17", "18", "19", "Cả ba đáp án trên"]);
    }
  });

  it("keeps essay questions after the objective ones in every variant", () => {
    const variants = buildVariants([...objectiveQuestions, essay], { ...baseOptions, count: 4 });
    for (const variant of variants) {
      expect(variant.questions[variant.questions.length - 1]?.id).toBe("e-1");
    }
  });

  it("leaves the order alone when the teacher turns question shuffling off", () => {
    const variants = buildVariants(objectiveQuestions, {
      ...baseOptions,
      count: 2,
      shuffleQuestions: false,
    });
    expect(variants[1]?.questions.map((q) => q.id)).toEqual(["m-1", "m-2", "m-3", "m-4"]);
  });

  it("reproduces the same variants for the same seed", () => {
    const first = buildVariants(objectiveQuestions, { ...baseOptions, count: 2 });
    const second = buildVariants(objectiveQuestions, { ...baseOptions, count: 2 });
    expect(second[1]?.questions.map((q) => q.id)).toEqual(first[1]?.questions.map((q) => q.id));
  });
});
