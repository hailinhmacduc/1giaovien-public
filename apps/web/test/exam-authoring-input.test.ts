import { describe, expect, it } from "vitest";
import { suggestBlueprint } from "@soanday/domain";
import {
  authoringFailureCode,
  authoringJobsForBlueprint,
  examAuthorJobId,
  parseAuthoringRequest,
  withSpareQuestions,
} from "../lib/exams/authoring-input.js";

const V1 = "11111111-1111-4111-8111-111111111111";
const V2 = "22222222-2222-4222-8222-222222222222";

describe("parseAuthoringRequest", () => {
  it("accepts adding questions from a few lessons to the bank", () => {
    const parsed = parseAuthoringRequest({ mode: "bank", lessonPlanVersionIds: [V1, V2] });
    expect(parsed.ok).toBe(true);
  });

  it("accepts authoring for a saved matrix", () => {
    const parsed = parseAuthoringRequest({ mode: "blueprint", blueprintId: V1 });
    expect(parsed.ok).toBe(true);
  });

  it("can chain exam generation after authoring, so closing the tab does not lose the exam", () => {
    const parsed = parseAuthoringRequest({ mode: "blueprint", blueprintId: V1, generate: { variantCount: 4 } });
    expect(parsed.ok && parsed.value.mode === "blueprint" && parsed.value.generate).toEqual({ variantCount: 4 });
  });

  it("refuses more exam codes than the generator prints", () => {
    expect(parseAuthoringRequest({ mode: "blueprint", blueprintId: V1, generate: { variantCount: 9 } }).ok).toBe(false);
  });

  it("accepts a one-click exam carrying its matrix draft, so the plan check runs before anything is saved", () => {
    const parsed = parseAuthoringRequest({
      mode: "quick",
      variantCount: 2,
      draft: {
        title: "Đề kiểm tra giữa học kỳ — Lớp 3 · Toán",
        gradeId: 3,
        subjectId: V2,
        educationLevel: "primary",
        assessmentType: "midterm",
        topics: [{ id: "t1", name: "Bài 12. Phép cộng", lessonPlanVersionIds: [V1] }],
      },
    });
    expect(parsed.ok).toBe(true);
  });

  it("refuses a one-click exam whose topics have no lesson behind them", () => {
    const parsed = parseAuthoringRequest({
      mode: "quick",
      draft: {
        title: "Đề", gradeId: 3, subjectId: V2, educationLevel: "primary", assessmentType: "midterm",
        topics: [{ id: "t1", name: "Bài 12", lessonPlanVersionIds: [] }],
      },
    });
    expect(parsed.ok).toBe(false);
  });

  it("rejects an empty lesson list, which would enqueue nothing", () => {
    expect(parseAuthoringRequest({ mode: "bank", lessonPlanVersionIds: [] }).ok).toBe(false);
  });

  it("caps how many lessons one click can send to the AI", () => {
    const many = Array.from({ length: 11 }, (_, index) => `${String(index).padStart(8, "0")}-1111-4111-8111-111111111111`);
    expect(parseAuthoringRequest({ mode: "bank", lessonPlanVersionIds: many }).ok).toBe(false);
  });

  it("drops a lesson picked twice instead of paying the AI twice", () => {
    const parsed = parseAuthoringRequest({ mode: "bank", lessonPlanVersionIds: [V1, V1] });
    expect(parsed.ok && parsed.value.mode === "bank" && parsed.value.lessonPlanVersionIds).toEqual([V1]);
  });
});

describe("withSpareQuestions", () => {
  it("asks for a few more than the matrix needs, so a rejected question does not leave a gap", () => {
    const spec = withSpareQuestions([
      { cognitiveLevel: "NB", format: "multiple_choice", count: 8, pointsPerQuestion: 0.25 },
      { cognitiveLevel: "VD", format: "essay", count: 1, pointsPerQuestion: 1 },
    ]);
    expect(spec.map((cell) => cell.count)).toEqual([10, 2]);
  });

  it("keeps level, format and points untouched", () => {
    const [cell] = withSpareQuestions([{ cognitiveLevel: "TH", format: "short_answer", count: 2, pointsPerQuestion: 0.5 }]);
    expect(cell).toMatchObject({ cognitiveLevel: "TH", format: "short_answer", pointsPerQuestion: 0.5 });
  });
});

describe("authoringJobsForBlueprint", () => {
  const blueprint = suggestBlueprint({
    title: "Kiểm tra giữa kì I — Toán 8",
    educationLevel: "lower_secondary",
    assessmentType: "midterm",
    periodsPerYear: 140,
    topics: [
      { id: "t1", name: "Bài 1. Đơn thức", lessonPlanVersionIds: [V1] },
      { id: "t2", name: "Bài 3. Hằng đẳng thức", lessonPlanVersionIds: [V2] },
    ],
  });

  it("makes one job per lesson, named after the matrix topic so assembly finds the questions", () => {
    const jobs = authoringJobsForBlueprint(blueprint);
    expect(jobs.map((job) => [job.lessonPlanVersionId, job.topic])).toEqual([
      [V1, "Bài 1. Đơn thức"],
      [V2, "Bài 3. Hằng đẳng thức"],
    ]);
  });

  it("asks each lesson for at least what its own cells need", () => {
    const jobs = authoringJobsForBlueprint(blueprint);
    for (const job of jobs) {
      const topicId = blueprint.topics.find((topic) => topic.name === job.topic)!.id;
      const needed = blueprint.cells.filter((cell) => cell.topicId === topicId).reduce((sum, cell) => sum + cell.questionCount, 0);
      const asked = job.spec.reduce((sum, cell) => sum + cell.count, 0);
      expect(asked).toBeGreaterThanOrEqual(needed);
    }
  });

  it("skips a topic with no lesson behind it — there is nothing for the AI to read", () => {
    const orphan = { ...blueprint, topics: blueprint.topics.map((topic) => ({ ...topic, lessonPlanVersionIds: topic.id === "t1" ? [] : topic.lessonPlanVersionIds })) };
    expect(authoringJobsForBlueprint(orphan).map((job) => job.topic)).toEqual(["Bài 3. Hằng đẳng thức"]);
  });
});

describe("job ids and failures", () => {
  it("never puts a colon in the job id, which BullMQ rejects", () => {
    expect(examAuthorJobId()).not.toContain(":");
    expect(examAuthorJobId()).not.toBe(examAuthorJobId());
  });

  it("reads the error code the worker puts in front of its message", () => {
    expect(authoringFailureCode("no_valid_question: Không câu nào hợp lệ")).toBe("no_valid_question");
  });

  it("does not leak a raw provider message as a code", () => {
    expect(authoringFailureCode("fetch failed: ECONNRESET")).toBe("authoring_failed");
    expect(authoringFailureCode(undefined)).toBe("authoring_failed");
  });
});
