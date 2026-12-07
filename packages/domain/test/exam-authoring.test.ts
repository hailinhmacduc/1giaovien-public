import { describe, expect, it } from "vitest";
import {
  authoringSpecForTopic,
  defaultAuthoringSpec,
  normalizeAuthoredExtraction,
  rescaleGradingSteps,
} from "../src/exams/authoring.js";
import { suggestBlueprint } from "../src/exams/suggest-blueprint.js";
import { toBankQuestions } from "../src/exams/from-extraction.js";

const blueprint = suggestBlueprint({
  title: "Đề kiểm tra giữa học kì I — Toán 8",
  educationLevel: "lower_secondary",
  assessmentType: "midterm",
  periodsPerYear: 140,
  topics: [
    { id: "t1", name: "Bài 3. Hằng đẳng thức đáng nhớ" },
    { id: "t2", name: "Bài 12. Định lí Pythagore" },
  ],
});

describe("authoringSpecForTopic", () => {
  it("asks for exactly the questions the matrix needs for that topic", () => {
    const spec = authoringSpecForTopic(blueprint, "t1");
    const needed = blueprint.cells
      .filter((cell) => cell.topicId === "t1")
      .reduce((sum, cell) => sum + cell.questionCount, 0);
    const requested = spec.reduce((sum, cell) => sum + cell.count, 0);
    expect(requested).toBe(needed);
  });

  it("carries the mark each cell expects, so the questions fit the matrix", () => {
    const spec = authoringSpecForTopic(blueprint, "t1");
    for (const entry of spec) {
      const cell = blueprint.cells.find((item) =>
        item.topicId === "t1" && item.cognitiveLevel === entry.cognitiveLevel && item.format === entry.format);
      expect(entry.pointsPerQuestion).toBe(cell?.pointsPerQuestion);
    }
  });

  it("returns nothing for a topic the matrix does not contain", () => {
    expect(authoringSpecForTopic(blueprint, "t9")).toEqual([]);
  });
});

describe("defaultAuthoringSpec", () => {
  it("covers every level of the primary framework", () => {
    const levels = new Set(defaultAuthoringSpec("primary").map((entry) => entry.cognitiveLevel));
    expect([...levels].sort()).toEqual(["M1", "M2", "M3"]);
  });

  it("covers every level of the secondary framework", () => {
    const levels = new Set(defaultAuthoringSpec("lower_secondary").map((entry) => entry.cognitiveLevel));
    expect([...levels].sort()).toEqual(["NB", "TH", "VD", "VDC"]);
  });
});

describe("rescaleGradingSteps", () => {
  it("keeps steps that already add up", () => {
    const steps = rescaleGradingSteps([{ text: "a", points: 1 }, { text: "b", points: 1 }], 2);
    expect(steps.map((step) => step.points)).toEqual([1, 1]);
  });

  it("scales steps so they add up to the mark the cell expects", () => {
    const steps = rescaleGradingSteps([{ text: "a", points: 3 }, { text: "b", points: 5 }], 2);
    expect(steps.reduce((sum, step) => sum + step.points, 0)).toBe(2);
  });

  it("keeps every step a positive multiple of a quarter mark", () => {
    const steps = rescaleGradingSteps(
      [{ text: "a", points: 1 }, { text: "b", points: 1 }, { text: "c", points: 1 }],
      2.25,
    );
    for (const step of steps) {
      expect(step.points).toBeGreaterThan(0);
      expect(Math.round(step.points * 100) % 25).toBe(0);
    }
    expect(steps.reduce((sum, step) => sum + step.points, 0)).toBe(2.25);
  });

  it("drops extra steps when the mark is too small to give each one a quarter", () => {
    const steps = rescaleGradingSteps(
      [{ text: "a", points: 1 }, { text: "b", points: 1 }, { text: "c", points: 1 }],
      0.5,
    );
    expect(steps).toHaveLength(2);
    expect(steps.reduce((sum, step) => sum + step.points, 0)).toBe(0.5);
  });
});

describe("normalizeAuthoredExtraction", () => {
  const spec = [
    { cognitiveLevel: "NB" as const, format: "multiple_choice" as const, count: 1, pointsPerQuestion: 0.25 },
    { cognitiveLevel: "VD" as const, format: "essay" as const, count: 1, pointsPerQuestion: 2 },
  ];

  const raw = {
    questions: [
      {
        prompt: "Khai triển (x + 3)² ta được:",
        format: "multiple_choice" as const,
        topic: "Đại số",
        topicConfidence: "low" as const,
        cognitiveLevel: "NB" as const,
        points: 1,
        choices: ["x² + 9", "x² + 6x + 9", "x² + 3x + 9", "x² − 6x + 9"],
        correctChoiceIndex: 1,
        explanation: "Áp dụng (a + b)².",
      },
      {
        prompt: "Rút gọn A = (x + 2)² − (x − 2)².",
        format: "essay" as const,
        topic: "Biểu thức",
        topicConfidence: "high" as const,
        cognitiveLevel: "VD" as const,
        points: 3,
        gradingSteps: [{ text: "Khai triển", points: 1 }, { text: "Rút gọn được 8x", points: 2 }],
        explanation: "A = 8x.",
      },
    ],
  };

  const normalized = normalizeAuthoredExtraction(raw, { topic: "Bài 3. Hằng đẳng thức đáng nhớ", spec });

  it("files every question under the lesson, so the matrix can find it", () => {
    for (const question of normalized.questions) {
      expect(question.topic).toBe("Bài 3. Hằng đẳng thức đáng nhớ");
    }
  });

  it("marks the topic as certain, because it came from the lesson not a guess", () => {
    for (const question of normalized.questions) expect(question.topicConfidence).toBe("high");
  });

  it("gives a multiple-choice question the mark its matrix cell expects", () => {
    expect(normalized.questions[0]?.points).toBe(0.25);
  });

  it("fits an essay's marking steps to the mark its matrix cell expects", () => {
    const essay = normalized.questions[1];
    expect(essay?.points).toBe(2);
    expect(essay?.gradingSteps?.reduce((sum, step) => sum + step.points, 0)).toBe(2);
  });

  it("produces questions the bank gate accepts", () => {
    const intake = toBankQuestions(normalized, {
      provenance: { kind: "ai_authored", lessonPlanVersionId: "11111111-1111-4111-8111-111111111111" },
    });
    expect(intake.rejected).toEqual([]);
    expect(intake.accepted).toHaveLength(2);
  });

  it("records which lesson an authored question came from", () => {
    const intake = toBankQuestions(normalized, {
      provenance: { kind: "ai_authored", lessonPlanVersionId: "11111111-1111-4111-8111-111111111111" },
    });
    expect(intake.accepted[0]?.question.provenance).toEqual({
      kind: "ai_authored",
      lessonPlanVersionId: "11111111-1111-4111-8111-111111111111",
    });
  });
});
