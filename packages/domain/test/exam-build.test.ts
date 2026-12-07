import { describe, expect, it } from "vitest";
import { buildExam } from "../src/exams/exam.js";
import { parseExamBlueprint, type ExamBlueprintV1 } from "../src/exams/blueprint.js";
import type { ExamQuestionV1 } from "../src/exams/question.js";

const blueprint: ExamBlueprintV1 = (() => {
  const parsed = parseExamBlueprint({
    schemaVersion: "exam-blueprint-v1",
    title: "Đề kiểm tra giữa học kì I — Toán 8",
    educationLevel: "lower_secondary",
    assessmentType: "midterm",
    durationMinutes: 90,
    periodsPerYear: 140,
    totalPoints: 10,
    topics: [
      { id: "t1", name: "Hằng đẳng thức đáng nhớ" },
      { id: "t2", name: "Định lí Pythagore" },
    ],
    cells: [
      { topicId: "t1", cognitiveLevel: "NB", format: "multiple_choice", questionCount: 2, pointsPerQuestion: 0.25 },
      { topicId: "t2", cognitiveLevel: "TH", format: "true_false_group", questionCount: 1, pointsPerQuestion: 1 },
      { topicId: "t1", cognitiveLevel: "NB", format: "short_answer", questionCount: 1, pointsPerQuestion: 0.5 },
      { topicId: "t2", cognitiveLevel: "VD", format: "essay", questionCount: 1, pointsPerQuestion: 8 },
    ],
  });
  if (!parsed.ok) throw new Error(parsed.errors.join("; "));
  return parsed.value;
})();

const questions: ExamQuestionV1[] = [
  {
    id: "mc-1", format: "multiple_choice", topic: "Hằng đẳng thức đáng nhớ", cognitiveLevel: "NB", points: 0.25,
    prompt: "Khai triển (x + 3)² ta được:", choices: ["x² + 9", "x² + 6x + 9", "x² + 3x + 9", "x² − 6x + 9"],
    correctChoiceIndex: 1, explanation: "Áp dụng (a + b)².", provenance: { kind: "extracted" },
  },
  {
    id: "mc-2", format: "multiple_choice", topic: "Hằng đẳng thức đáng nhớ", cognitiveLevel: "NB", points: 0.25,
    prompt: "Khai triển (x − 1)² ta được:", choices: ["x² − 1", "x² − 2x + 1", "x² + 2x + 1", "x² + 1"],
    correctChoiceIndex: 1, explanation: "Áp dụng (a − b)².", provenance: { kind: "extracted" },
  },
  {
    id: "tf-1", format: "true_false_group", topic: "Định lí Pythagore", cognitiveLevel: "TH", points: 1,
    prompt: "Cho tam giác ABC vuông tại A, AB = 6 cm, AC = 8 cm.",
    statements: [
      { text: "BC = 10 cm", isTrue: true },
      { text: "Chu vi bằng 24 cm", isTrue: true },
      { text: "Diện tích bằng 48 cm²", isTrue: false },
      { text: "Tam giác ABC đều", isTrue: false },
    ],
    explanation: "BC = 10; S = 24 cm².", provenance: { kind: "extracted" },
  },
  {
    id: "sa-1", format: "short_answer", topic: "Hằng đẳng thức đáng nhớ", cognitiveLevel: "NB", points: 0.5,
    prompt: "Giá trị của (x + 1)² − (x − 1)² khi x = 3 là bao nhiêu?",
    acceptedAnswers: ["12"], explanation: "Bằng 4x = 12.", provenance: { kind: "extracted" },
  },
  {
    id: "es-1", format: "essay", topic: "Định lí Pythagore", cognitiveLevel: "VD", points: 8,
    prompt: "Một chiếc thang dài 5 m dựa vào tường, chân thang cách chân tường 3 m. Tính chiều cao đầu thang.",
    gradingSteps: [
      { text: "Nhận ra tam giác vuông", points: 3 },
      { text: "Áp dụng định lí Pythagore, tính được 4 m", points: 5 },
    ],
    explanation: "√(5² − 3²) = 4 m.", provenance: { kind: "extracted" },
  },
];

const exam = buildExam({ blueprint, questions, seed: "toan8-gk1", variantCount: 2, shuffleQuestions: true, shuffleChoices: true });

describe("buildExam — cấu trúc đề", () => {
  it("splits the paper into an objective part and an essay part", () => {
    expect(exam.variants[0]?.sections.map((section) => section.kind)).toEqual(["objective", "essay"]);
  });

  it("numbers questions continuously across both parts", () => {
    const numbers = exam.variants[0]?.sections.flatMap((section) => section.items.map((item) => item.number));
    expect(numbers).toEqual([1, 2, 3, 4, 5]);
  });

  it("states how many points each part carries, the way a real paper does", () => {
    const [objective, essay] = exam.variants[0]?.sections ?? [];
    expect(objective?.points).toBe(2);
    expect(essay?.points).toBe(8);
  });

  it("produces one paper per requested exam code", () => {
    expect(exam.variants.map((variant) => variant.code)).toEqual(["101", "102"]);
  });
});

describe("buildExam — hướng dẫn chấm", () => {
  const key = exam.variants[0]?.answerKey ?? [];

  it("writes a multiple-choice answer as the letter the student circles", () => {
    expect(key.find((entry) => entry.questionId === "mc-1")?.answer).toBe("B");
  });

  it("writes a true-false group answer ý by ý", () => {
    expect(key.find((entry) => entry.questionId === "tf-1")?.answer).toBe("a) Đúng · b) Đúng · c) Sai · d) Sai");
  });

  it("writes a short answer as the accepted wording", () => {
    expect(key.find((entry) => entry.questionId === "sa-1")?.answer).toBe("12");
  });

  it("writes an essay answer as the marking steps with their points", () => {
    expect(key.find((entry) => entry.questionId === "es-1")?.answer)
      .toBe("Nhận ra tam giác vuông (3 điểm); Áp dụng định lí Pythagore, tính được 4 m (5 điểm)");
  });

  it("follows the shuffled options, so code 102's letter is its own", () => {
    const original = exam.variants[0]?.answerKey.find((entry) => entry.questionId === "mc-1");
    const second = exam.variants[1]?.answerKey.find((entry) => entry.questionId === "mc-1");
    const secondQuestion = exam.variants[1]?.sections[0]?.items
      .find((item) => item.question.id === "mc-1")?.question;
    if (secondQuestion?.format !== "multiple_choice") throw new Error("mong đợi câu trắc nghiệm");
    expect(secondQuestion.choices[secondQuestion.correctChoiceIndex]).toBe("x² + 6x + 9");
    expect(second?.answer).toBe("ABCD"[secondQuestion.correctChoiceIndex]);
    expect(original?.answer).toBe("B");
  });
});

describe("buildExam — bản đặc tả", () => {
  it("lists one row per blueprint cell", () => {
    expect(exam.specification).toHaveLength(blueprint.cells.length);
  });

  it("names the topic and says which question numbers cover the cell", () => {
    const row = exam.specification.find((entry) => entry.topicId === "t2" && entry.format === "essay");
    expect(row?.topicName).toBe("Định lí Pythagore");
    expect(row?.questionNumbers).toEqual([5]);
    expect(row?.points).toBe(8);
  });
});

describe("buildExam — khi ngân hàng thiếu câu", () => {
  it("reports the shortage instead of shipping a paper that misses the blueprint", () => {
    const thin = buildExam({
      blueprint, questions: questions.slice(0, 1), seed: "toan8-gk1",
      variantCount: 1, shuffleQuestions: true, shuffleChoices: true,
    });
    expect(thin.shortages.length).toBeGreaterThan(0);
    expect(thin.totalPoints).toBeLessThan(blueprint.totalPoints);
  });
});

describe("buildExam — điểm theo ma trận", () => {
  // Cùng một câu trong ngân hàng, nhưng ma trận lần này chấm khác: đề phải theo
  // ma trận, không thì tổng điểm lệch thang 10 dù đủ câu.
  const reweighted = buildExam({
    blueprint: {
      ...blueprint,
      cells: blueprint.cells.map((cell) => cell.format === "multiple_choice"
        ? { ...cell, pointsPerQuestion: 0.5 }
        : cell.format === "essay" ? { ...cell, pointsPerQuestion: 7.5 } : cell),
    },
    questions,
    seed: "toan8-gk1",
    variantCount: 1,
    shuffleQuestions: false,
    shuffleChoices: false,
  });
  const items = reweighted.variants[0]!.sections.flatMap((section) => section.items);

  it("scores each question with its matrix cell's points, not the bank's", () => {
    expect(items.find((item) => item.question.id === "mc-1")?.question.points).toBe(0.5);
    expect(reweighted.totalPoints).toBe(10);
  });

  it("rescales an essay's grading steps so they still add up to the new points", () => {
    const essay = items.find((item) => item.question.id === "es-1")?.question;
    expect(essay?.format).toBe("essay");
    if (essay?.format !== "essay") return;
    expect(essay.gradingSteps.reduce((sum, step) => sum + step.points, 0)).toBe(7.5);
  });
});
