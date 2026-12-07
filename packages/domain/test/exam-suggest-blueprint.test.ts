import { describe, expect, it } from "vitest";
import { suggestBlueprint } from "../src/exams/suggest-blueprint.js";
import { blueprintSummary, parseExamBlueprint } from "../src/exams/blueprint.js";

const fourTopics = [
  { id: "t1", name: "Đơn thức và đa thức nhiều biến" },
  { id: "t2", name: "Hằng đẳng thức đáng nhớ" },
  { id: "t3", name: "Tứ giác — hình thang cân" },
  { id: "t4", name: "Định lí Pythagore" },
];

describe("suggestBlueprint — trung học", () => {
  const blueprint = suggestBlueprint({
    title: "Đề kiểm tra giữa học kì I — Toán 8",
    educationLevel: "lower_secondary",
    assessmentType: "midterm",
    periodsPerYear: 140,
    topics: fourTopics,
  });

  it("produces a blueprint the validator accepts", () => {
    const parsed = parseExamBlueprint(blueprint);
    expect(parsed.ok).toBe(true);
  });

  it("adds up to exactly ten points", () => {
    expect(blueprintSummary(blueprint).totalPoints).toBe(10);
  });

  it("splits the marks 40-30-20-10 across the four levels", () => {
    expect(blueprintSummary(blueprint).percentByLevel).toEqual({ NB: 40, TH: 30, VD: 20, VDC: 10 });
  });

  it("gives every topic the teacher chose at least one cell", () => {
    const covered = new Set(blueprint.cells.map((cell) => cell.topicId));
    expect([...covered].sort()).toEqual(fourTopics.map((topic) => topic.id));
  });

  it("picks a duration the circular allows for the subject", () => {
    expect(blueprint.durationMinutes).toBe(90);
  });
});

describe("suggestBlueprint — tiểu học", () => {
  const blueprint = suggestBlueprint({
    title: "Đề kiểm tra cuối học kì I — Toán 3",
    educationLevel: "primary",
    assessmentType: "final",
    periodsPerYear: 175,
    topics: [{ id: "t1", name: "Phép cộng, phép trừ trong phạm vi 1000" }, { id: "t2", name: "Hình học" }],
  });

  it("produces a blueprint the validator accepts", () => {
    const parsed = parseExamBlueprint(blueprint);
    expect(parsed.ok).toBe(true);
  });

  it("only uses the three levels of Thông tư 27", () => {
    const levels = new Set(blueprint.cells.map((cell) => cell.cognitiveLevel));
    expect([...levels].every((level) => ["M1", "M2", "M3"].includes(level))).toBe(true);
  });

  it("keeps a primary paper inside one lesson period", () => {
    expect(blueprint.durationMinutes).toBeLessThanOrEqual(40);
  });

  it("still adds up to ten points", () => {
    expect(blueprintSummary(blueprint).totalPoints).toBe(10);
  });
  it("keeps a primary paper short enough for a 40-minute Lớp 3 test", () => {
    const questions = blueprint.cells.reduce((sum, cell) => sum + cell.questionCount, 0);
    expect(questions).toBeLessThanOrEqual(16);
  });

  it("gives primary multiple-choice questions half a mark each, as primary papers do", () => {
    const objective = blueprint.cells.filter((cell) => cell.format === "multiple_choice");
    expect(objective.length).toBeGreaterThan(0);
    for (const cell of objective) expect(cell.pointsPerQuestion).toBe(0.5);
  });

  it("asks Mức 2 as written work, so a primary paper is not mostly ticking boxes", () => {
    const m2 = blueprint.cells.filter((cell) => cell.cognitiveLevel === "M2");
    expect(m2.length).toBeGreaterThan(0);
    expect(m2.every((cell) => cell.format === "essay")).toBe(true);
  });
});

describe("suggestBlueprint — thời lượng theo số tiết", () => {
  it("uses 45 minutes for a subject of at most 70 periods a year", () => {
    const blueprint = suggestBlueprint({
      title: "Đề kiểm tra giữa học kì I — Lịch sử 8",
      educationLevel: "lower_secondary",
      assessmentType: "midterm",
      periodsPerYear: 52,
      topics: fourTopics.slice(0, 2),
    });
    expect(blueprint.durationMinutes).toBe(45);
  });
});

describe("suggestBlueprint — ràng buộc đầu vào", () => {
  it("refuses to invent a matrix with no topic to hang it on", () => {
    expect(() => suggestBlueprint({
      title: "Đề rỗng",
      educationLevel: "lower_secondary",
      assessmentType: "midterm",
      periodsPerYear: 140,
      topics: [],
    })).toThrow();
  });

  it("keeps every cell worth a whole number of quarter marks", () => {
    const blueprint = suggestBlueprint({
      title: "Đề ba chủ đề",
      educationLevel: "lower_secondary",
      assessmentType: "final",
      periodsPerYear: 140,
      topics: fourTopics.slice(0, 3),
    });
    for (const cell of blueprint.cells) {
      expect(Math.round(cell.pointsPerQuestion * 100) % 25).toBe(0);
    }
  });
});
