import { describe, expect, it } from "vitest";
import { assembleFromBank } from "../src/exams/assemble.js";
import { parseExamBlueprint, type ExamBlueprintV1 } from "../src/exams/blueprint.js";
import type { ExamQuestionV1 } from "../src/exams/question.js";

function blueprintOf(cells: ExamBlueprintV1["cells"], totalPoints: number): ExamBlueprintV1 {
  const parsed = parseExamBlueprint({
    schemaVersion: "exam-blueprint-v1",
    title: "Đề thử",
    educationLevel: "lower_secondary",
    assessmentType: "midterm",
    durationMinutes: 90,
    periodsPerYear: 140,
    totalPoints,
    topics: [{ id: "t1", name: "Hằng đẳng thức đáng nhớ" }],
    cells,
  });
  if (!parsed.ok) throw new Error(parsed.errors.join("; "));
  return parsed.value;
}

function choiceQuestion(id: string, prompt: string): ExamQuestionV1 {
  return {
    id,
    format: "multiple_choice",
    topic: "Hằng đẳng thức đáng nhớ",
    cognitiveLevel: "NB",
    points: 0.25,
    prompt,
    choices: ["A1", "B1", "C1", "D1"],
    correctChoiceIndex: 0,
    explanation: `Giải thích cho ${id}`,
    provenance: { kind: "extracted" },
  };
}

const bankOfEight = Array.from({ length: 8 }, (_, index) =>
  choiceQuestion(`q-${index + 1}`, `Câu hỏi số ${index + 1} về hằng đẳng thức`));

const threeChoiceCell = blueprintOf(
  [{ topicId: "t1", cognitiveLevel: "NB", format: "multiple_choice", questionCount: 3, pointsPerQuestion: 0.25 }],
  0.75,
);

describe("assembleFromBank", () => {
  it("draws exactly as many questions as the cell asks for", () => {
    const result = assembleFromBank(threeChoiceCell, bankOfEight, { seed: "de-101" });
    expect(result.selections).toHaveLength(1);
    expect(result.selections[0]?.questions).toHaveLength(3);
  });

  it("reports no shortage when the bank covers every cell", () => {
    const result = assembleFromBank(threeChoiceCell, bankOfEight, { seed: "de-101" });
    expect(result.shortages).toEqual([]);
  });

  it("gives the same draw twice for the same seed, so a teacher can reproduce an exam", () => {
    const first = assembleFromBank(threeChoiceCell, bankOfEight, { seed: "de-101" });
    const second = assembleFromBank(threeChoiceCell, bankOfEight, { seed: "de-101" });
    expect(second.selections[0]?.questions.map((q) => q.id))
      .toEqual(first.selections[0]?.questions.map((q) => q.id));
  });

  it("gives a different draw for a different seed, so 'bốc lại' really changes the exam", () => {
    const first = assembleFromBank(threeChoiceCell, bankOfEight, { seed: "de-101" });
    const second = assembleFromBank(threeChoiceCell, bankOfEight, { seed: "de-102" });
    expect(second.selections[0]?.questions.map((q) => q.id))
      .not.toEqual(first.selections[0]?.questions.map((q) => q.id));
  });

  it("only draws questions matching the cell's topic, level and format", () => {
    const offTopic: ExamQuestionV1 = { ...choiceQuestion("q-off", "Câu lạc đề"), topic: "Định lí Pythagore" };
    const wrongLevel: ExamQuestionV1 = { ...choiceQuestion("q-vd", "Câu sai mức độ"), cognitiveLevel: "VD" };
    const result = assembleFromBank(threeChoiceCell, [...bankOfEight, offTopic, wrongLevel], { seed: "de-101" });
    const drawnIds = result.selections[0]?.questions.map((q) => q.id) ?? [];
    expect(drawnIds).not.toContain("q-off");
    expect(drawnIds).not.toContain("q-vd");
  });

  it("never puts two questions with the same wording into one exam", () => {
    const twin = choiceQuestion("q-twin", "Câu hỏi số 1 về hằng đẳng thức");
    const result = assembleFromBank(threeChoiceCell, [...bankOfEight.slice(0, 3), twin], { seed: "de-101" });
    const drawnIds = result.selections[0]?.questions.map((q) => q.id) ?? [];
    expect(drawnIds).toHaveLength(3);
    expect(new Set(drawnIds).size).toBe(3);
    expect(drawnIds.includes("q-1") && drawnIds.includes("q-twin")).toBe(false);
  });

  it("reports a shortage instead of quietly handing back a shorter exam", () => {
    const result = assembleFromBank(threeChoiceCell, bankOfEight.slice(0, 2), { seed: "de-101" });
    expect(result.shortages).toEqual([
      { topicId: "t1", cognitiveLevel: "NB", format: "multiple_choice", needed: 3, available: 2 },
    ]);
    expect(result.selections[0]?.questions).toHaveLength(2);
  });

  it("reports a shortage of the full cell when the bank has nothing for it", () => {
    const result = assembleFromBank(threeChoiceCell, [], { seed: "de-101" });
    expect(result.shortages[0]).toMatchObject({ needed: 3, available: 0 });
  });
});
