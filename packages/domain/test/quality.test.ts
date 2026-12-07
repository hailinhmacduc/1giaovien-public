import { describe, it, expect } from "vitest";
import { runDeterministicQuality, runDeterministicQualityV2 } from "../src/quality/rules.js";
import type { LessonPlanV1, LessonPlanV2 } from "@soanday/ai-contracts";

function plan(overrides: Partial<LessonPlanV1> = {}): LessonPlanV1 {
  return {
    schemaVersion: "lesson-plan-v1",
    metadata: { title: "Bài", grade: 3, subject: "Toán", durationMinutes: 40 },
    objectives: [{ id: "o1", category: "knowledge_skill", text: "x", sourceRefs: [] }],
    preparation: { teacher: ["a"], students: ["b"] },
    activities: [{
      id: "a1", title: "Khởi động", durationMinutes: 40, objectiveIds: ["o1"],
      teacherActions: ["t"], studentActions: ["s"], expectedProducts: ["p"],
      assessment: { method: ["quan sát"], evidence: ["câu trả lời"] },
      resources: [], sourceRefs: [], locked: false,
    }],
    assessment: { duringLesson: ["x"], afterLesson: ["y"] },
    citations: [{ ref: "C1", sourceId: "src-1" }],
    assumptions: [],
    ...overrides,
  };
}

describe("deterministic quality", () => {
  it("clean plan scores high, no error issues", () => {
    const r = runDeterministicQuality(plan(), ["src-1"]);
    expect(r.issues.filter(i => i.severity === "error")).toHaveLength(0);
    expect(r.score).toBeGreaterThanOrEqual(90);
  });
  it("flags TIME_SUM when activity durations != lesson duration", () => {
    const p = plan(); p.activities[0]!.durationMinutes = 10; // lesson says 40
    const r = runDeterministicQuality(p, ["src-1"]);
    expect(r.issues.some(i => i.ruleKey === "TIME_SUM")).toBe(true);
  });
  it("flags SOURCE_CITATION_EXISTS for unknown sourceId", () => {
    const r = runDeterministicQuality(plan(), []); // src-1 not known
    expect(r.issues.some(i => i.ruleKey === "SOURCE_CITATION_EXISTS")).toBe(true);
  });
  it("flags ACTIVITY_FIELDS when assessment evidence empty", () => {
    const p = plan(); p.activities[0]!.assessment.evidence = [];
    const r = runDeterministicQuality(p, ["src-1"]);
    expect(r.issues.some(i => i.ruleKey === "ACTIVITY_FIELDS")).toBe(true);
  });
});

function planV2(overrides: Partial<LessonPlanV2> = {}): LessonPlanV2 {
  return {
    schemaVersion: "lesson-plan-v2",
    metadata: { title: "Bài 12. Phép cộng trong phạm vi 10", grade: 3, subject: "Toán", durationMinutes: 40 },
    objectives: {
      knowledge: [
        "Học sinh thực hiện được phép cộng hai số trong phạm vi 10 và nêu được cách đếm thêm để tìm kết quả.",
      ],
      competencies: {
        general: [{ name: "Tự chủ và tự học", text: "Chủ động ôn lại kiến thức nền." }],
        specific: [{ name: "Tư duy và lập luận toán học", text: "Lập luận các bước." }],
      },
      qualities: [{ name: "Chăm chỉ", text: "Kiên trì hoàn thành bài tập." }],
    },
    materials: { teacher: ["Que tính"], students: ["Vở ô li"] },
    activities: [
      {
        id: "a1", title: "Khởi động", phase: "khoi_dong", durationMinutes: 10,
        objective: ["Tạo hứng thú và ôn lại phép đếm trong phạm vi 10 trước khi vào bài mới."],
        content: ["Tổ chức trò chơi đếm nhanh: giáo viên giơ số que tính, học sinh đếm to và nêu kết quả trong 5 giây."],
        product: ["Học sinh đếm đúng số que tính giáo viên giơ lên."],
        organization: {
          transfer: ["gv giao"], perform: ["hs thực hiện"],
          report: ["hs báo cáo"], conclude: ["gv kết luận"],
        },
        sourceRefs: [],
      },
      {
        id: "a2", title: "Hình thành kiến thức", phase: "hinh_thanh", durationMinutes: 30,
        objective: ["Học sinh nêu được cách thực hiện phép cộng trong phạm vi 10."],
        content: [
          "Ví dụ minh hoạ: Tính 3 + 4. Giáo viên hướng dẫn đếm thêm 4 đơn vị từ số 3. Lời giải: 3 + 4 = 7.",
        ],
        product: ["Học sinh ghi được ví dụ và nêu lại cách đếm thêm bằng lời của mình."],
        organization: {
          transfer: ["gv giao"], perform: ["hs thực hiện"],
          report: ["hs báo cáo"], conclude: ["gv kết luận"],
        },
        sourceRefs: [],
      },
    ],
    citations: [{ ref: "C1", sourceId: "src-1" }],
    assumptions: [],
    ...overrides,
  };
}

describe("deterministic quality (v2)", () => {
  it("substantive v2 plan scores 100, no issues", () => {
    const r = runDeterministicQualityV2(planV2(), ["src-1"]);
    expect(r.issues).toHaveLength(0);
    expect(r.score).toBe(100);
  });
  it("flags TIME_SUM when activity durations != lesson duration", () => {
    const p = planV2(); p.activities[0]!.durationMinutes = 1; // lesson says 40
    const r = runDeterministicQualityV2(p, ["src-1"]);
    expect(r.issues.some(i => i.ruleKey === "TIME_SUM")).toBe(true);
  });
  it("flags SOURCE_CITATION_EXISTS for unknown sourceId", () => {
    const r = runDeterministicQualityV2(planV2(), []); // src-1 not known
    expect(r.issues.some(i => i.ruleKey === "SOURCE_CITATION_EXISTS")).toBe(true);
  });
  it("flags ACTIVITY_FIELDS when an organization step is empty", () => {
    const p = planV2(); p.activities[0]!.organization.report = [];
    const r = runDeterministicQualityV2(p, ["src-1"]);
    expect(r.issues.some(i => i.ruleKey === "ACTIVITY_FIELDS")).toBe(true);
  });

  // The hollow "bản dự phòng" shape that scored 100/100 in production for months.
  it("scores the text-only fallback shell far below passing", () => {
    const p = planV2();
    p.objectives.knowledge = ["Nêu được nội dung trọng tâm của bài học theo SGK đã chọn."];
    for (const activity of p.activities) {
      activity.objective = ["Nêu được nội dung trọng tâm của bài học theo SGK đã chọn."];
      activity.content = ["Khai thác nội dung trọng tâm trong SGK đã chọn (T1)."];
    }
    const r = runDeterministicQualityV2(p, ["src-1"]);
    expect(r.issues.some(i => i.ruleKey === "OBJECTIVE_SPECIFICITY")).toBe(true);
    expect(r.issues.some(i => i.ruleKey === "CONTENT_SUBSTANCE")).toBe(true);
    expect(r.score).toBeLessThan(50);
  });
  it("flags CONTENT_SUBSTANCE when two activities repeat the same content", () => {
    const p = planV2();
    p.activities[1]!.content = [...p.activities[0]!.content];
    const r = runDeterministicQualityV2(p, ["src-1"]);
    expect(r.issues.some(i => i.ruleKey === "CONTENT_SUBSTANCE")).toBe(true);
  });
  it("flags OBJECTIVE_SPECIFICITY when the knowledge objective is too thin", () => {
    const p = planV2(); p.objectives.knowledge = ["Nêu được x."];
    const r = runDeterministicQualityV2(p, ["src-1"]);
    expect(r.issues.some(i => i.ruleKey === "OBJECTIVE_SPECIFICITY")).toBe(true);
  });
  it("warns WORKED_EXAMPLE when no teaching phase carries an example with its answer", () => {
    const p = planV2();
    p.activities[1]!.content = ["Giáo viên nêu vấn đề và học sinh thảo luận nhóm đôi về cách đếm thêm trong phạm vi 10."];
    p.activities[1]!.product = ["Học sinh trình bày ý kiến của nhóm mình trước lớp một cách rõ ràng."];
    p.activities[1]!.organization.conclude = ["Giáo viên chốt lại ý kiến của các nhóm."];
    const r = runDeterministicQualityV2(p, ["src-1"]);
    expect(r.issues.some(i => i.ruleKey === "WORKED_EXAMPLE" && i.severity === "warning")).toBe(true);
  });
  it("flags NO_INTERNAL_JARGON when a system field name leaks into the prose", () => {
    const p = planV2();
    p.assumptions = ["Do groundingRefPolicy.formulaRefs rỗng nên không dùng công thức."];
    const r = runDeterministicQualityV2(p, ["src-1"]);
    expect(r.issues.some(i => i.ruleKey === "NO_INTERNAL_JARGON")).toBe(true);
  });
});
