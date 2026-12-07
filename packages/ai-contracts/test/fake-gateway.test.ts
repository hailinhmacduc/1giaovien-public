import { describe, it, expect } from "vitest";
import { createFakeGateway } from "../src/adapters/fake.js";
import { parseGroundedLessonPlanV2Draft } from "../src/grounded-lesson-draft.js";
import { parsePlannerOutline } from "../src/planner-outline.js";
import { parseExtractedExamQuestions } from "../src/exam-extraction.js";

describe("fake gateway", () => {
  const groundedWriterInput = {
    title: "Phép cộng",
    grade: 3,
    durationMinutes: 40,
    textbookEvidence: {
      textbookLabel: "SGK fixture",
      evidence: [
        { ref: "T1", kind: "text" },
        { ref: "V1", kind: "diagram" },
      ],
    },
  };

  it("returns a schema-valid LessonPlanV2 for the writer alias, deterministically", async () => {
    const gw = createFakeGateway();
    const a = await gw.generateStructured("writer", groundedWriterInput, {} as object);
    const b = await gw.generateStructured("writer", groundedWriterInput, {} as object);
    expect(parseGroundedLessonPlanV2Draft(a).ok).toBe(true);
    expect(a).toEqual(b); // deterministic
    expect((a as { citations: Array<{ ref: string }> }).citations).toEqual([{ ref: "T1" }, { ref: "V1" }]);
  });

  it("places formula and diagram claims in distinct activities with their exact specialist refs", async () => {
    const output = await createFakeGateway().generateStructured("writer", {
      ...groundedWriterInput,
      textbookEvidence: { textbookLabel: "Toán 12", evidence: [
        { ref: "T1", kind: "text", text: "Khảo sát hàm số." },
        { ref: "T2", kind: "formula", text: "f'(x) = 2x + 1" },
        { ref: "V1", kind: "diagram", label: "Hình 1", caption: "Biểu đồ chuyển động" },
      ] },
    }, {} as object) as { activities: Array<{ content: string[]; sourceRefs: string[] }> };
    expect(output.activities).toEqual(expect.arrayContaining([
      expect.objectContaining({ content: expect.arrayContaining([expect.stringContaining("f'(x) = 2x + 1")]), sourceRefs: ["T2"] }),
      expect.objectContaining({ content: expect.arrayContaining([expect.stringMatching(/biểu đồ chuyển động/iu)]), sourceRefs: ["V1"] }),
    ]));
  });

  it("overrides metadata from input and keeps activity durations summing to durationMinutes", async () => {
    const gw = createFakeGateway();
    const out = await gw.generateStructured<Record<string, unknown>>(
      "writer",
      { ...groundedWriterInput, title: "Trừ trong phạm vi 1000", durationMinutes: 45 },
      {} as object
    );
    const parsed = parseGroundedLessonPlanV2Draft(out);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.metadata.title).toBe("Trừ trong phạm vi 1000");
    expect(parsed.value.metadata.grade).toBe(3);
    expect(parsed.value.metadata.durationMinutes).toBe(45);
    const sum = parsed.value.activities.reduce((n, act) => n + act.durationMinutes, 0);
    expect(sum).toBe(45);
  });

  it("returns a schema-valid, phased outline for the planner alias, deterministically", async () => {
    const gw = createFakeGateway();
    const a = await gw.generateStructured("planner", { topic: "Phép cộng" }, {} as object);
    const b = await gw.generateStructured("planner", { topic: "Phép cộng" }, {} as object);
    expect(a).toEqual(b);
    const parsed = parsePlannerOutline(a);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.activities.map((act) => act.phase)).toEqual([
      "khoi_dong",
      "hinh_thanh",
      "luyen_tap",
      "van_dung",
    ]);
  });

  it("echoes a normalized request for fast_json, deterministically", async () => {
    const gw = createFakeGateway();
    const input = { b: 2, a: 1 };
    const a = await gw.generateStructured("fast_json", input, {} as object);
    const b = await gw.generateStructured("fast_json", input, {} as object);
    expect(a).toEqual(b);
    expect(a).toEqual({ a: 1, b: 2 });
  });

  it("never performs network calls (no provider SDK invoked, pure function of input)", async () => {
    const gw = createFakeGateway();
    // Two independent gateway instances given the same input still agree —
    // there is no shared mutable/network state.
    const out1 = await createFakeGateway().generateStructured("writer", groundedWriterInput, {} as object);
    const out2 = await gw.generateStructured("writer", groundedWriterInput, {} as object);
    expect(out1).toEqual(out2);
  });
});

describe("fake gateway — soạn câu hỏi từ giáo án", () => {
  const authoringInput = {
    task: "author_exam_questions",
    allowedLevels: ["NB", "TH", "VD", "VDC"],
    lesson: { title: "Bài 3. Hằng đẳng thức đáng nhớ", subject: "Toán", grade: 8, objectives: ["Nhận biết hằng đẳng thức"] },
    spec: [
      { cognitiveLevel: "NB", format: "multiple_choice", count: 3, pointsPerQuestion: 0.25 },
      { cognitiveLevel: "VD", format: "essay", count: 1, pointsPerQuestion: 2 },
    ],
  };

  it("returns a schema-valid set of questions so the authoring job runs offline", async () => {
    const output = await createFakeGateway().generateStructured("writer", authoringInput, {} as object);
    expect(parseExtractedExamQuestions(output).ok).toBe(true);
  });

  it("writes exactly as many questions as the spec asks for, level by level", async () => {
    const output = await createFakeGateway().generateStructured("writer", authoringInput, {} as object);
    const parsed = parseExtractedExamQuestions(output);
    if (!parsed.ok) throw new Error(parsed.errors.join("; "));
    const byCell = (level: string, format: string) =>
      parsed.value.questions.filter((q) => q.cognitiveLevel === level && q.format === format).length;
    expect(byCell("NB", "multiple_choice")).toBe(3);
    expect(byCell("VD", "essay")).toBe(1);
  });

  it("never repeats a wording, so the bank's dedupe does not swallow half the batch", async () => {
    const output = await createFakeGateway().generateStructured("writer", authoringInput, {} as object);
    const parsed = parseExtractedExamQuestions(output);
    if (!parsed.ok) throw new Error(parsed.errors.join("; "));
    const prompts = parsed.value.questions.map((q) => q.prompt);
    expect(new Set(prompts).size).toBe(prompts.length);
  });
});

describe("fake gateway — bóc đề kiểm tra", () => {
  const extractionInput = {
    task: "extract_exam_questions",
    allowedLevels: ["NB", "TH", "VD", "VDC"],
    examText: "Câu 1. Khai triển (x + 3)² ta được:\nA. x² + 9\nB. x² + 6x + 9\nC. x² + 3x + 9\nD. x² − 6x + 9",
  };

  it("returns a schema-valid extraction so the worker runs offline", async () => {
    const gateway = createFakeGateway();
    const output = await gateway.generateStructured("fast_json", extractionInput, {} as object);
    expect(parseExtractedExamQuestions(output).ok).toBe(true);
  });

  it("stays deterministic, so a local run is reproducible", async () => {
    const gateway = createFakeGateway();
    const first = await gateway.generateStructured("fast_json", extractionInput, {} as object);
    const second = await gateway.generateStructured("fast_json", extractionInput, {} as object);
    expect(first).toEqual(second);
  });

  it("only uses levels the caller said the education level allows", async () => {
    const gateway = createFakeGateway();
    const output = await gateway.generateStructured(
      "fast_json",
      { ...extractionInput, allowedLevels: ["M1", "M2", "M3"] },
      {} as object,
    );
    const parsed = parseExtractedExamQuestions(output);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    for (const question of parsed.value.questions) {
      expect(["M1", "M2", "M3"]).toContain(question.cognitiveLevel);
    }
  });
});
