import { describe, expect, it } from "vitest";
import { blueprintSummary, parseExamBlueprint } from "../src/exams/blueprint.js";

/**
 * Ma trận thật của một đề Toán 8 giữa học kì I: 12 câu trắc nghiệm 0,25 điểm
 * (3,0 điểm) + 4 câu tự luận (7,0 điểm), tỉ lệ mức độ 40-30-20-10.
 *
 * Toán lớp 8 có 140 tiết/năm, tức trên 70 tiết, nên theo Thông tư 22/2021 Điều 7
 * thời gian làm bài phải nằm trong khoảng 60–90 phút — không phải 45 phút.
 */
const toan8MidTerm = {
  schemaVersion: "exam-blueprint-v1",
  title: "Đề kiểm tra giữa học kì I — Toán 8",
  educationLevel: "lower_secondary",
  assessmentType: "midterm",
  durationMinutes: 90,
  periodsPerYear: 140,
  totalPoints: 10,
  topics: [
    { id: "t1", name: "Đơn thức và đa thức nhiều biến" },
    { id: "t2", name: "Hằng đẳng thức đáng nhớ" },
    { id: "t3", name: "Tứ giác — hình thang cân" },
    { id: "t4", name: "Định lí Pythagore" },
    { id: "t5", name: "Thu thập và phân loại dữ liệu" },
  ],
  cells: [
    { topicId: "t1", cognitiveLevel: "NB", format: "multiple_choice", questionCount: 3, pointsPerQuestion: 0.25 },
    { topicId: "t1", cognitiveLevel: "TH", format: "multiple_choice", questionCount: 1, pointsPerQuestion: 0.25 },
    { topicId: "t2", cognitiveLevel: "NB", format: "multiple_choice", questionCount: 2, pointsPerQuestion: 0.25 },
    { topicId: "t2", cognitiveLevel: "NB", format: "essay", questionCount: 1, pointsPerQuestion: 2 },
    { topicId: "t2", cognitiveLevel: "TH", format: "multiple_choice", questionCount: 1, pointsPerQuestion: 0.25 },
    { topicId: "t3", cognitiveLevel: "NB", format: "multiple_choice", questionCount: 1, pointsPerQuestion: 0.25 },
    { topicId: "t3", cognitiveLevel: "TH", format: "multiple_choice", questionCount: 1, pointsPerQuestion: 0.25 },
    { topicId: "t3", cognitiveLevel: "TH", format: "essay", questionCount: 1, pointsPerQuestion: 2 },
    { topicId: "t4", cognitiveLevel: "NB", format: "multiple_choice", questionCount: 1, pointsPerQuestion: 0.25 },
    { topicId: "t4", cognitiveLevel: "TH", format: "multiple_choice", questionCount: 1, pointsPerQuestion: 0.25 },
    { topicId: "t4", cognitiveLevel: "VD", format: "essay", questionCount: 1, pointsPerQuestion: 2 },
    { topicId: "t4", cognitiveLevel: "VDC", format: "essay", questionCount: 1, pointsPerQuestion: 1 },
    { topicId: "t5", cognitiveLevel: "NB", format: "multiple_choice", questionCount: 1, pointsPerQuestion: 0.25 },
  ],
};

describe("parseExamBlueprint", () => {
  it("accepts a blueprint whose cells add up to ten points", () => {
    const result = parseExamBlueprint(toan8MidTerm);
    expect(result.ok).toBe(true);
  });

  it("rejects a blueprint whose cells add up to less than the declared total", () => {
    const result = parseExamBlueprint({
      ...toan8MidTerm,
      cells: toan8MidTerm.cells.slice(0, -1),
    });
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.errors.join(" ")).toContain("9,75");
  });

  it("rejects a primary blueprint that uses the four-level secondary framework", () => {
    const result = parseExamBlueprint({
      ...toan8MidTerm,
      educationLevel: "primary",
      durationMinutes: 40,
    });
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.errors.join(" ")).toContain("VDC");
  });

  it("accepts a primary blueprint that uses the three levels of Thông tư 27", () => {
    const result = parseExamBlueprint({
      schemaVersion: "exam-blueprint-v1",
      title: "Đề kiểm tra cuối học kì I — Toán 3",
      educationLevel: "primary",
      assessmentType: "final",
      durationMinutes: 40,
      totalPoints: 10,
      topics: [{ id: "t1", name: "Phép cộng, phép trừ trong phạm vi 1000" }],
      cells: [
        { topicId: "t1", cognitiveLevel: "M1", format: "multiple_choice", questionCount: 8, pointsPerQuestion: 0.5 },
        { topicId: "t1", cognitiveLevel: "M2", format: "short_answer", questionCount: 4, pointsPerQuestion: 1 },
        { topicId: "t1", cognitiveLevel: "M3", format: "essay", questionCount: 1, pointsPerQuestion: 2 },
      ],
    });
    expect(result.ok).toBe(true);
  });

  it("rejects a cell pointing at a topic the blueprint never declared", () => {
    const result = parseExamBlueprint({
      ...toan8MidTerm,
      cells: [...toan8MidTerm.cells, { topicId: "t9", cognitiveLevel: "NB", format: "essay", questionCount: 1, pointsPerQuestion: 1 }],
    });
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.errors.join(" ")).toContain("t9");
  });

  it("rejects two cells competing for the same topic, level and format", () => {
    const result = parseExamBlueprint({
      ...toan8MidTerm,
      cells: [...toan8MidTerm.cells, toan8MidTerm.cells[0]],
    });
    expect(result.ok).toBe(false);
  });

  it("rejects a duration outside what the circular allows for the subject", () => {
    const result = parseExamBlueprint({ ...toan8MidTerm, durationMinutes: 150 });
    expect(result.ok).toBe(false);
  });
});

describe("blueprintSummary", () => {
  const blueprint = (() => {
    const parsed = parseExamBlueprint(toan8MidTerm);
    if (!parsed.ok) throw new Error(parsed.errors.join("; "));
    return parsed.value;
  })();

  it("counts every question the blueprint asks for", () => {
    expect(blueprintSummary(blueprint).totalQuestions).toBe(16);
  });

  it("splits the ten points across the four levels as 40-30-20-10", () => {
    expect(blueprintSummary(blueprint).pointsByLevel).toEqual({ NB: 4, TH: 3, VD: 2, VDC: 1 });
  });

  it("reports the objective-versus-essay split the teacher agreed with the department", () => {
    const summary = blueprintSummary(blueprint);
    expect(summary.objectivePoints).toBe(3);
    expect(summary.essayPoints).toBe(7);
  });
});
