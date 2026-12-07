import { describe, expect, it } from "vitest";
import {
  EXAM_EXTRACTION_JSON_SCHEMA,
  parseExtractedExamQuestions,
} from "../src/exam-extraction.js";

const goodMultipleChoice = {
  prompt: "Khai triển (x + 3)² ta được:",
  format: "multiple_choice",
  topic: "Hằng đẳng thức đáng nhớ",
  topicConfidence: "high",
  cognitiveLevel: "NB",
  points: 0.25,
  choices: ["x² + 9", "x² + 6x + 9", "x² + 3x + 9", "x² − 6x + 9"],
  correctChoiceIndex: 1,
  explanation: "Áp dụng hằng đẳng thức (a + b)².",
  sourcePage: 1,
};

describe("parseExtractedExamQuestions", () => {
  it("accepts a page of well-formed extracted questions", () => {
    const result = parseExtractedExamQuestions({ questions: [goodMultipleChoice] });
    expect(result.ok).toBe(true);
  });

  it("rejects a bare array, because the live gateway only returns one JSON object", () => {
    expect(parseExtractedExamQuestions([goodMultipleChoice]).ok).toBe(false);
  });

  it("rejects a multiple-choice question the model returned without options", () => {
    const { choices, ...withoutChoices } = goodMultipleChoice;
    expect(parseExtractedExamQuestions({ questions: [withoutChoices] }).ok).toBe(false);
  });

  it("rejects a multiple-choice answer index outside the options", () => {
    const result = parseExtractedExamQuestions({
      questions: [{ ...goodMultipleChoice, correctChoiceIndex: 9 }],
    });
    expect(result.ok).toBe(false);
  });

  it("accepts a true-false group of exactly four statements", () => {
    const result = parseExtractedExamQuestions({
      questions: [{
        prompt: "Cho tam giác ABC vuông tại A, AB = 6 cm, AC = 8 cm.",
        format: "true_false_group",
        topic: "Định lí Pythagore",
        topicConfidence: "low",
        cognitiveLevel: "TH",
        points: 1,
        statements: [
          { text: "BC = 10 cm", isTrue: true },
          { text: "Chu vi bằng 24 cm", isTrue: true },
          { text: "Diện tích bằng 48 cm²", isTrue: false },
          { text: "Tam giác ABC đều", isTrue: false },
        ],
        explanation: "BC = 10 cm; S = 24 cm².",
        sourcePage: 2,
      }],
    });
    expect(result.ok).toBe(true);
  });

  it("rejects a true-false group the model cut short at three statements", () => {
    const result = parseExtractedExamQuestions({
      questions: [{
        prompt: "Cho tam giác ABC vuông tại A.",
        format: "true_false_group",
        topic: "Định lí Pythagore",
        topicConfidence: "high",
        cognitiveLevel: "TH",
        points: 1,
        statements: [
          { text: "BC = 10 cm", isTrue: true },
          { text: "Chu vi bằng 24 cm", isTrue: true },
          { text: "Tam giác ABC đều", isTrue: false },
        ],
        explanation: "…",
        sourcePage: 2,
      }],
    });
    expect(result.ok).toBe(false);
  });

  it("rejects points that are not a multiple of a quarter mark", () => {
    const result = parseExtractedExamQuestions({
      questions: [{ ...goodMultipleChoice, points: 0.3 }],
    });
    expect(result.ok).toBe(false);
  });

  it("rejects a cognitive level the circulars do not define", () => {
    const result = parseExtractedExamQuestions({
      questions: [{ ...goodMultipleChoice, cognitiveLevel: "M4" }],
    });
    expect(result.ok).toBe(false);
  });

  it("keeps the page number so the teacher can check the question against the paper", () => {
    const result = parseExtractedExamQuestions({ questions: [goodMultipleChoice] });
    expect(result.ok && result.value.questions[0]?.sourcePage).toBe(1);
  });

  it("keeps the model's own doubt about the topic, which drives the review queue", () => {
    const result = parseExtractedExamQuestions({
      questions: [{ ...goodMultipleChoice, topicConfidence: "low" }],
    });
    expect(result.ok && result.value.questions[0]?.topicConfidence).toBe("low");
  });
});

describe("EXAM_EXTRACTION_JSON_SCHEMA", () => {
  it("is an object schema, because the gateway never accepts a bare array", () => {
    expect(EXAM_EXTRACTION_JSON_SCHEMA.type).toBe("object");
  });

  it("requires the questions array the zod schema also requires", () => {
    expect(EXAM_EXTRACTION_JSON_SCHEMA.required).toContain("questions");
  });
});
