import { describe, expect, it } from "vitest";
import { parseExamQuestion } from "../src/exams/question.js";

const provenance = { kind: "extracted", examPaperId: "11111111-1111-4111-8111-111111111111", page: 2 } as const;

const multipleChoice = {
  id: "q-1",
  format: "multiple_choice",
  topic: "Hằng đẳng thức đáng nhớ",
  cognitiveLevel: "NB",
  points: 0.25,
  prompt: "Khai triển (x + 3)² ta được:",
  choices: ["x² + 9", "x² + 6x + 9", "x² + 3x + 9", "x² − 6x + 9"],
  correctChoiceIndex: 1,
  explanation: "Áp dụng (a + b)² = a² + 2ab + b².",
  provenance,
};

describe("parseExamQuestion — trắc nghiệm nhiều lựa chọn", () => {
  it("accepts a well-formed four-option question", () => {
    const result = parseExamQuestion(multipleChoice);
    expect(result.ok).toBe(true);
  });

  it("rejects a correct answer that points past the last choice", () => {
    const result = parseExamQuestion({ ...multipleChoice, correctChoiceIndex: 4 });
    expect(result.ok).toBe(false);
  });

  it("rejects duplicated choices, which give the answer away", () => {
    const result = parseExamQuestion({
      ...multipleChoice,
      choices: ["x² + 6x + 9", "x² + 6x + 9", "x² + 3x + 9", "x² − 6x + 9"],
    });
    expect(result.ok).toBe(false);
  });
});

describe("parseExamQuestion — trắc nghiệm Đúng/Sai theo Quyết định 764", () => {
  const trueFalseGroup = {
    id: "q-2",
    format: "true_false_group",
    topic: "Định lí Pythagore",
    cognitiveLevel: "TH",
    points: 1,
    prompt: "Cho tam giác ABC vuông tại A, AB = 6 cm, AC = 8 cm.",
    statements: [
      { text: "BC = 10 cm", isTrue: true },
      { text: "Chu vi tam giác bằng 24 cm", isTrue: true },
      { text: "Diện tích tam giác bằng 48 cm²", isTrue: false },
      { text: "Tam giác ABC là tam giác đều", isTrue: false },
    ],
    explanation: "BC = √(6² + 8²) = 10; diện tích = 6·8/2 = 24 cm².",
    provenance,
  };

  it("accepts a group of exactly four statements", () => {
    expect(parseExamQuestion(trueFalseGroup).ok).toBe(true);
  });

  it("rejects a group of three statements, because the format fixes four", () => {
    const result = parseExamQuestion({
      ...trueFalseGroup,
      statements: trueFalseGroup.statements.slice(0, 3),
    });
    expect(result.ok).toBe(false);
  });
});

describe("parseExamQuestion — trả lời ngắn", () => {
  it("accepts several spellings of the same short answer", () => {
    const result = parseExamQuestion({
      id: "q-3",
      format: "short_answer",
      topic: "Thu thập và phân loại dữ liệu",
      cognitiveLevel: "NB",
      points: 0.25,
      prompt: "Trung bình cộng của 4; 6; 8 là bao nhiêu?",
      acceptedAnswers: ["6", "6,0"],
      explanation: "(4 + 6 + 8) / 3 = 6.",
      provenance,
    });
    expect(result.ok).toBe(true);
  });
});

describe("parseExamQuestion — tự luận", () => {
  const essay = {
    id: "q-4",
    format: "essay",
    topic: "Tứ giác — hình thang cân",
    cognitiveLevel: "VD",
    points: 2,
    prompt: "Cho hình thang cân ABCD (AB // CD), AB = 4 cm, CD = 10 cm, đường cao AH = 4 cm. Tính diện tích hình thang và độ dài cạnh bên AD.",
    gradingSteps: [
      { text: "Tính diện tích S = (4 + 10)·4/2 = 28 cm²", points: 1 },
      { text: "Tính AD = √(3² + 4²) = 5 cm", points: 1 },
    ],
    explanation: "S = 28 cm²; AD = 5 cm.",
    provenance,
  };

  it("accepts grading steps that add up to the question's points", () => {
    expect(parseExamQuestion(essay).ok).toBe(true);
  });

  it("rejects grading steps that do not add up to the question's points", () => {
    const result = parseExamQuestion({
      ...essay,
      gradingSteps: [{ text: "Tính diện tích", points: 0.5 }],
    });
    expect(result.ok).toBe(false);
  });
});

describe("parseExamQuestion — ràng buộc chung", () => {
  it("rejects a question worth zero points", () => {
    expect(parseExamQuestion({ ...multipleChoice, points: 0 }).ok).toBe(false);
  });

  it("rejects a question with no topic, because the blueprint files questions by topic", () => {
    expect(parseExamQuestion({ ...multipleChoice, topic: "   " }).ok).toBe(false);
  });

  it("keeps the page the question was extracted from, so the teacher can check the source", () => {
    const result = parseExamQuestion(multipleChoice);
    expect(result.ok && result.value.provenance).toEqual(provenance);
  });
});
