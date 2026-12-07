import { describe, expect, it } from "vitest";
import { toBankQuestions } from "../src/exams/from-extraction.js";

const paperId = "11111111-1111-4111-8111-111111111111";

const extractedChoice = {
  prompt: "Khai triển (x + 3)² ta được:",
  format: "multiple_choice" as const,
  topic: "Hằng đẳng thức đáng nhớ",
  topicConfidence: "high" as const,
  cognitiveLevel: "NB" as const,
  points: 0.25,
  choices: ["x² + 9", "x² + 6x + 9", "x² + 3x + 9", "x² − 6x + 9"],
  correctChoiceIndex: 1,
  explanation: "Áp dụng (a + b)².",
  sourcePage: 2,
};

const extractedEssay = {
  prompt: "Tính diện tích hình thang cân ABCD.",
  format: "essay" as const,
  topic: "Tứ giác",
  topicConfidence: "high" as const,
  cognitiveLevel: "VD" as const,
  points: 2,
  gradingSteps: [
    { text: "Viết công thức", points: 1 },
    { text: "Thay số và tính", points: 1 },
  ],
  explanation: "S = 28 cm².",
  sourcePage: 3,
};

describe("toBankQuestions", () => {
  it("turns an extracted multiple-choice question into a bank question", () => {
    const result = toBankQuestions({ questions: [extractedChoice] }, { examPaperId: paperId });
    expect(result.accepted).toHaveLength(1);
    expect(result.accepted[0]?.question.format).toBe("multiple_choice");
  });

  it("records which paper and which page the question came from", () => {
    const result = toBankQuestions({ questions: [extractedChoice] }, { examPaperId: paperId });
    expect(result.accepted[0]?.question.provenance).toEqual({ kind: "extracted", examPaperId: paperId, page: 2 });
  });

  it("flags a question the model was unsure about for the teacher to confirm", () => {
    const result = toBankQuestions(
      { questions: [{ ...extractedChoice, topicConfidence: "low" }] },
      { examPaperId: paperId },
    );
    expect(result.accepted[0]?.needsReview).toBe(true);
  });

  it("still asks the teacher to confirm a confident question, because extraction is not proof", () => {
    const result = toBankQuestions({ questions: [extractedChoice] }, { examPaperId: paperId });
    expect(result.accepted[0]?.needsReview).toBe(true);
  });

  it("gives each question a dedupe key taken from its wording", () => {
    const spaced = { ...extractedChoice, prompt: "  Khai   triển (x + 3)²   ta được:  " };
    const first = toBankQuestions({ questions: [extractedChoice] }, { examPaperId: paperId });
    const second = toBankQuestions({ questions: [spaced] }, { examPaperId: paperId });
    expect(second.accepted[0]?.dedupeKey).toBe(first.accepted[0]?.dedupeKey);
  });

  it("drops a question that the domain contract rejects rather than writing junk into the bank", () => {
    const broken = { ...extractedEssay, gradingSteps: [{ text: "Chỉ một bước", points: 0.5 }] };
    const result = toBankQuestions({ questions: [broken] }, { examPaperId: paperId });
    expect(result.accepted).toHaveLength(0);
    expect(result.rejected).toHaveLength(1);
  });

  it("says why a question was dropped, so the failure is not silent", () => {
    const broken = { ...extractedEssay, gradingSteps: [{ text: "Chỉ một bước", points: 0.5 }] };
    const result = toBankQuestions({ questions: [broken] }, { examPaperId: paperId });
    expect(result.rejected[0]?.errors.join(" ")).toContain("gradingSteps");
  });

  it("keeps the good questions when one question in the batch is broken", () => {
    const broken = { ...extractedEssay, gradingSteps: [{ text: "Chỉ một bước", points: 0.5 }] };
    const result = toBankQuestions({ questions: [extractedChoice, broken] }, { examPaperId: paperId });
    expect(result.accepted).toHaveLength(1);
    expect(result.rejected).toHaveLength(1);
  });

  it("does not hand back two questions with the same wording", () => {
    const result = toBankQuestions(
      { questions: [extractedChoice, { ...extractedChoice, sourcePage: 4 }] },
      { examPaperId: paperId },
    );
    expect(result.accepted).toHaveLength(1);
    expect(result.duplicateCount).toBe(1);
  });

  it("strips the original question number, because the new exam numbers its own", () => {
    const numbered = { ...extractedChoice, prompt: "Câu 1. Khai triển (x + 3)² ta được:" };
    const result = toBankQuestions({ questions: [numbered] }, { examPaperId: paperId });
    expect(result.accepted[0]?.question.prompt).toBe("Khai triển (x + 3)² ta được:");
  });

  it("strips the marks printed in the wording, because points are their own field", () => {
    const numbered = { ...extractedEssay, prompt: "Bài 1. (2,0 điểm) Tính diện tích hình thang cân ABCD." };
    const result = toBankQuestions({ questions: [numbered] }, { examPaperId: paperId });
    expect(result.accepted[0]?.question.prompt).toBe("Tính diện tích hình thang cân ABCD.");
  });

  it("leaves a sentence that merely starts with the word Câu alone", () => {
    const tricky = { ...extractedChoice, prompt: "Câu nào sau đây là hằng đẳng thức đúng?" };
    const result = toBankQuestions({ questions: [tricky] }, { examPaperId: paperId });
    expect(result.accepted[0]?.question.prompt).toBe("Câu nào sau đây là hằng đẳng thức đúng?");
  });

  it("gives every question its own id", () => {
    const result = toBankQuestions(
      { questions: [extractedChoice, extractedEssay] },
      { examPaperId: paperId },
    );
    const ids = result.accepted.map((entry) => entry.question.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
