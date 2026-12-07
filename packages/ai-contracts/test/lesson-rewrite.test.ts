import { describe, expect, it } from "vitest";
import {
  LESSON_PLAN_V1_SCHEMA,
  LESSON_PLAN_V2_SCHEMA,
  buildLessonRewriteInput,
  createFakeGateway,
  lessonRewriteSchemaFor,
  materializeLessonRewrite,
  type LessonPlanV1,
  type LessonPlanV2,
} from "../src/index.js";

const v1: LessonPlanV1 = {
  schemaVersion: "lesson-plan-v1",
  metadata: { title: "Phép cộng", grade: 2, subject: "Toán", durationMinutes: 35, educationLevel: "primary", textbookLabel: "Kết nối tri thức" },
  objectives: [{ id: "objective-1", category: "knowledge_skill", text: "Thực hiện được phép cộng.", sourceRefs: ["outcome-1"] }],
  preparation: { teacher: ["Bộ thẻ số"], students: ["Bảng con"] },
  activities: [
    {
      id: "activity-1", title: "Khởi động", durationMinutes: 5, objectiveIds: ["objective-1"],
      teacherActions: ["Nêu tình huống gần gũi."], studentActions: ["Trao đổi theo cặp."], expectedProducts: ["Câu trả lời ngắn."],
      assessment: { method: ["Quan sát"], evidence: ["Câu trả lời"] }, resources: ["Bộ thẻ số"],
      differentiation: { support: ["Gợi ý bằng vật thật"], extension: ["Đặt bài toán mới"] }, sourceRefs: ["outcome-1"], locked: false,
    },
    {
      id: "activity-2", title: "Luyện tập", durationMinutes: 30, objectiveIds: ["objective-1"],
      teacherActions: ["Giao bài tập."], studentActions: ["Hoàn thành bài tập."], expectedProducts: ["Bảng con đúng."],
      assessment: { method: ["Hỏi đáp"], evidence: ["Kết quả"] }, resources: ["Bảng con"], sourceRefs: ["outcome-1"], locked: true,
    },
  ],
  assessment: { duringLesson: ["Quan sát"], afterLesson: ["Phiếu thoát"] },
  citations: [{ ref: "outcome-1", sourceId: "source-v1", chunkId: "chunk-v1", pageStart: 8, pageEnd: 8 }],
  assumptions: ["Học sinh đã biết đếm."],
};

const v2: LessonPlanV2 = {
  schemaVersion: "lesson-plan-v2",
  metadata: { title: "Phương trình đường thẳng", grade: 12, subject: "Toán", durationMinutes: 45, periods: 1, educationLevel: "upper_secondary", textbookLabel: "Kết nối tri thức" },
  objectives: {
    knowledge: ["Nêu được khái niệm vectơ chỉ phương."],
    competencies: { general: [{ name: "Tự học", text: "Chủ động hoàn thành nhiệm vụ." }], specific: [{ name: "Tư duy toán học", text: "Giải thích được cách làm." }] },
    qualities: [{ name: "Chăm chỉ", text: "Kiên trì thực hiện nhiệm vụ." }],
  },
  materials: { teacher: ["SGK, máy chiếu"], students: ["SGK, vở ghi"] },
  activities: [
    {
      id: "activity-1", title: "Khởi động", phase: "khoi_dong", durationMinutes: 5,
      objective: ["Kết nối kiến thức nền."], content: ["Nhắc lại khái niệm đường thẳng."], product: ["Câu trả lời ngắn."],
      organization: { transfer: ["GV nêu câu hỏi."], perform: ["HS suy nghĩ."], report: ["HS trả lời."], conclude: ["GV nhận xét."] },
      sourceRefs: ["T1"],
    },
    {
      id: "activity-2", title: "Hình thành kiến thức", phase: "hinh_thanh", durationMinutes: 40,
      objective: ["Mô tả được vectơ chỉ phương."], content: ["Tìm hiểu vectơ chỉ phương của đường thẳng."], product: ["Bản mô tả bằng lời."],
      organization: { transfer: ["GV giao nhiệm vụ đọc nội dung."], perform: ["HS thảo luận nhóm."], report: ["Đại diện nhóm trình bày."], conclude: ["GV chuẩn hóa kiến thức."] },
      sourceRefs: ["T1"],
    },
  ],
  citations: [{ ref: "T1", sourceId: "11111111-1111-4111-8111-111111111111", chunkId: "22222222-2222-4222-8222-222222222222", pageStart: 10, pageEnd: 10 }],
  assumptions: ["Học sinh đã học vectơ."],
};

const groundedTextSnapshot = {
  grounding: {
    schemaVersion: "grounding-pack-v1",
    evidence: [{
      ref: "T1", kind: "text", sourceId: "11111111-1111-4111-8111-111111111111", chunkId: "22222222-2222-4222-8222-222222222222", assetId: null,
      editionId: "33333333-3333-4333-8333-333333333333", pageStart: 10, pageEnd: 10, contentHash: "a".repeat(64),
    }],
  },
};

function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }

function expectInvalidOutput(candidate: unknown, current: LessonPlanV1 | LessonPlanV2, error: string) {
  expect(materializeLessonRewrite({ current, candidate, sourceSnapshot: groundedTextSnapshot })).toEqual({ ok: false, code: "invalid_ai_output", errors: [error] });
}

describe("lesson rewrite prompt contract", () => {
  it("uses the current canonical lesson as the only content source", () => {
    expect(buildLessonRewriteInput({ instruction: "Viết hoạt động rõ hơn", current: v2 })).toEqual({
      task: "rewrite_lesson_content",
      instruction: "Viết hoạt động rõ hơn",
      immutablePolicy: [
        "keep_schema_metadata_citations_and_provenance_exact",
        "keep_activity_identity_order_phase_duration_and_source_refs_exact",
        "do_not_add_subject_facts_formulas_visuals_or_numbers_not_present_in_current_plan",
        "return_json_only_matching_the_supplied_schema",
      ],
      currentLesson: v2,
    });
  });

  it("returns the exact real schema matching the current plan", () => {
    expect(lessonRewriteSchemaFor(v1)).toBe(LESSON_PLAN_V1_SCHEMA);
    expect(lessonRewriteSchemaFor(v2)).toBe(LESSON_PLAN_V2_SCHEMA);
  });
});

describe("materializeLessonRewrite", () => {
  it("accepts v1 pedagogical text changes and returns canonical JSON content", () => {
    const candidate = clone(v1);
    candidate.objectives[0]!.text = "Thực hiện chính xác phép cộng trong tình huống thực tế.";
    candidate.activities[0]!.teacherActions = ["Tổ chức trò chơi với thẻ số."];
    const result = materializeLessonRewrite({ current: v1, candidate, sourceSnapshot: {} });
    expect(result).toEqual({ ok: true, value: candidate });
    expect(JSON.stringify(result)).not.toContain("<html");
  });

  it("accepts v2 pedagogical text changes while retaining exact invariant literals", () => {
    const candidate = clone(v2);
    candidate.objectives.knowledge = ["Diễn đạt được khái niệm vectơ chỉ phương bằng lời của mình."];
    candidate.activities[0]!.content = ["Kết nối bài học với kiến thức đường thẳng đã biết."];
    const result = materializeLessonRewrite({ current: v2, candidate, sourceSnapshot: groundedTextSnapshot });
    expect(result).toEqual({ ok: true, value: candidate });
    if (!result.ok || result.value.schemaVersion !== "lesson-plan-v2") throw new Error("expected v2");
    expect(result.value.metadata).toEqual(v2.metadata);
    expect(result.value.citations).toEqual(v2.citations);
    expect(result.value.activities.map(({ id, phase, durationMinutes, sourceRefs }) => ({ id, phase, durationMinutes, sourceRefs })))
      .toEqual(v2.activities.map(({ id, phase, durationMinutes, sourceRefs }) => ({ id, phase, durationMinutes, sourceRefs })));
  });

  it("rejects schema-invalid model output with a stable safe error", () => {
    expectInvalidOutput({ schemaVersion: "lesson-plan-v2" }, v2, "candidate_schema_invalid");
  });

  it("rejects a schema version mutation", () => {
    const candidate = clone(v2) as unknown as Record<string, unknown>;
    candidate.schemaVersion = "lesson-plan-v1";
    expectInvalidOutput(candidate, v2, "candidate_schema_invalid");
  });

  it("rejects metadata mutation", () => {
    const candidate = clone(v2); candidate.metadata.title = "Tên do mô hình tự đổi";
    expectInvalidOutput(candidate, v2, "metadata_changed");
  });

  it("rejects citation identity and page mutation", () => {
    const candidate = clone(v2); candidate.citations[0]!.pageStart = 11;
    expectInvalidOutput(candidate, v2, "citations_changed");
  });

  it.each([
    ["activity id", (candidate: LessonPlanV2) => { candidate.activities[0]!.id = "replacement"; }],
    ["activity order", (candidate: LessonPlanV2) => { candidate.activities.reverse(); }],
    ["activity phase", (candidate: LessonPlanV2) => { candidate.activities[0]!.phase = "van_dung"; }],
    ["activity duration", (candidate: LessonPlanV2) => { candidate.activities[0]!.durationMinutes = 6; }],
    ["activity source refs", (candidate: LessonPlanV2) => { candidate.activities[0]!.sourceRefs = []; }],
  ])("rejects changed v2 %s", (_label, mutate) => {
    const candidate = clone(v2); mutate(candidate);
    expectInvalidOutput(candidate, v2, "activity_structure_changed");
  });

  it("rejects an inserted activity instead of accepting model-created structure", () => {
    const candidate = clone(v2);
    candidate.activities.push({
      ...clone(candidate.activities[0]!),
      id: "model-created-activity",
      title: "Hoạt động do mô hình tự thêm",
    });

    expectInvalidOutput(candidate, v2, "activity_structure_changed");
  });

  it("rejects a removed activity instead of silently shortening the lesson", () => {
    const candidate = clone(v2);
    candidate.activities.pop();

    expectInvalidOutput(candidate, v2, "activity_structure_changed");
  });

  it.each([
    ["objective id", (candidate: LessonPlanV1) => { candidate.objectives[0]!.id = "replacement"; }],
    ["objective category", (candidate: LessonPlanV1) => { candidate.objectives[0]!.category = "competency"; }],
    ["objective source refs", (candidate: LessonPlanV1) => { candidate.objectives[0]!.sourceRefs = []; }],
  ])("rejects changed v1 %s", (_label, mutate) => {
    const candidate = clone(v1); mutate(candidate);
    expectInvalidOutput(candidate, v1, "objective_provenance_changed");
  });

  it("rejects changed v1 activity objective links instead of trusting candidate provenance", () => {
    const candidate = clone(v1); candidate.activities[0]!.objectiveIds = [];
    expectInvalidOutput(candidate, v1, "activity_structure_changed");
  });

  it("rejects a newly introduced formula claim without formula-capable frozen evidence", () => {
    const candidate = clone(v2); candidate.activities[1]!.content = ["Sử dụng công thức $x = 2$ để giải nhiệm vụ."];
    expect(materializeLessonRewrite({ current: v2, candidate, sourceSnapshot: groundedTextSnapshot })).toEqual({ ok: false, code: "invalid_sgk_citation", errors: ["grounded_formula_evidence_required"] });
  });

  it("rejects a newly introduced visual claim without visual-capable frozen evidence", () => {
    const candidate = clone(v2); candidate.activities[1]!.organization.transfer = ["Quan sát hình bên rồi thảo luận."];
    expect(materializeLessonRewrite({ current: v2, candidate, sourceSnapshot: groundedTextSnapshot })).toEqual({ ok: false, code: "invalid_sgk_citation", errors: ["grounded_visual_evidence_required"] });
  });

  it("rejects a newly introduced numeric claim when the activity has no frozen cited evidence", () => {
    const current = clone(v2); current.activities[0]!.sourceRefs = []; current.citations = [];
    const candidate = clone(current); candidate.activities[0]!.product = ["Hoàn thành 3 câu trả lời."];
    expect(materializeLessonRewrite({ current, candidate, sourceSnapshot: groundedTextSnapshot })).toEqual({ ok: false, code: "invalid_sgk_citation", errors: ["grounded_numeric_evidence_required"] });
  });

  it("accepts a new formula claim when the same immutable ref has formula capability", () => {
    const candidate = clone(v2); candidate.activities[1]!.content = ["Sử dụng công thức $x = 2$ để giải nhiệm vụ."];
    const sourceSnapshot = clone(groundedTextSnapshot); sourceSnapshot.grounding.evidence[0]!.kind = "formula";
    expect(materializeLessonRewrite({ current: v2, candidate, sourceSnapshot })).toEqual({ ok: true, value: candidate });
  });

  it("cannot borrow formula evidence cited by a different activity", () => {
    const current = clone(v2);
    current.activities[0]!.sourceRefs = [];
    current.activities[1]!.sourceRefs = ["T2"];
    current.citations = [{
      ref: "T2",
      sourceId: "11111111-1111-4111-8111-111111111111",
      chunkId: "22222222-2222-4222-8222-222222222222",
      pageStart: 10,
      pageEnd: 10,
    }];
    const candidate = clone(current);
    candidate.activities[0]!.content = ["Sử dụng công thức $x = 2$ để giải nhiệm vụ."];
    const sourceSnapshot = {
      grounding: {
        schemaVersion: "grounding-pack-v1",
        evidence: [{ ref: "T2", kind: "formula" }],
      },
    };

    expect(materializeLessonRewrite({ current, candidate, sourceSnapshot })).toEqual({
      ok: false,
      code: "invalid_sgk_citation",
      errors: ["grounded_formula_evidence_required"],
    });
  });

  it("does not reclassify an unchanged grounded claim as newly introduced", () => {
    const current = clone(v2); current.activities[1]!.content = ["Sử dụng công thức $x = 2$ để giải nhiệm vụ."];
    const candidate = clone(current); candidate.activities[1]!.organization.report = ["HS trình bày bằng lời rõ ràng hơn."];
    expect(materializeLessonRewrite({ current, candidate, sourceSnapshot: groundedTextSnapshot })).toEqual({ ok: true, value: candidate });
  });

  it("accepts a rewording that keeps every number the activity already had", () => {
    const current = clone(v2);
    current.activities[0]!.sourceRefs = []; current.citations = [];
    current.activities[0]!.content = ["Chia lớp thành 4 nhóm, mỗi nhóm đếm tiếp 5 số."];
    const candidate = clone(current);
    candidate.activities[0]!.content = ["Chia lớp thành 4 nhóm nhỏ; mỗi nhóm đếm tiếp 5 số."];

    expect(materializeLessonRewrite({ current, candidate, sourceSnapshot: groundedTextSnapshot })).toEqual({ ok: true, value: candidate });
  });

  it("accepts a rewording that keeps the same formula the activity already stated", () => {
    const current = clone(v2); current.activities[1]!.content = ["Ôn lại công thức $a + b = c$ trước khi luyện tập."];
    const candidate = clone(current); candidate.activities[1]!.content = ["Nhắc lại công thức $a + b = c$ rồi bắt đầu luyện tập."];

    expect(materializeLessonRewrite({ current, candidate, sourceSnapshot: groundedTextSnapshot })).toEqual({ ok: true, value: candidate });
  });

  it("accepts a rewording that keeps the same figure reference", () => {
    const current = clone(v2); current.activities[1]!.content = ["Quan sát hình bên rồi thảo luận."];
    const candidate = clone(current); candidate.activities[1]!.content = ["Cùng quan sát hình bên và thảo luận nhóm."];

    expect(materializeLessonRewrite({ current, candidate, sourceSnapshot: groundedTextSnapshot })).toEqual({ ok: true, value: candidate });
  });

  it("still rejects a number the activity never had, even next to numbers it did", () => {
    const current = clone(v2);
    current.activities[0]!.sourceRefs = []; current.citations = [];
    current.activities[0]!.content = ["Chia lớp thành 4 nhóm, mỗi nhóm đếm tiếp 5 số."];
    const candidate = clone(current);
    candidate.activities[0]!.product = ["Bảng nhóm ghi đủ 96 kết quả."];

    expect(materializeLessonRewrite({ current, candidate, sourceSnapshot: groundedTextSnapshot })).toEqual({
      ok: false,
      code: "invalid_sgk_citation",
      errors: ["grounded_numeric_evidence_required"],
    });
  });

  it("rejects a changed formula claim even when the current activity already contains a formula", () => {
    const current = clone(v2); current.activities[1]!.content = ["Sử dụng công thức $x = 2$ để giải nhiệm vụ."];
    const candidate = clone(current); candidate.activities[1]!.content = ["Sử dụng công thức $y = 9$ để giải nhiệm vụ."];
    expect(materializeLessonRewrite({ current, candidate, sourceSnapshot: groundedTextSnapshot })).toEqual({
      ok: false,
      code: "invalid_sgk_citation",
      errors: ["grounded_formula_evidence_required"],
    });
  });

  it("fails closed with a stable grounded error when frozen evidence is malformed", () => {
    const candidate = clone(v2); candidate.activities[1]!.content = ["Sử dụng công thức $x = 2$ để giải nhiệm vụ."];
    const sourceSnapshot = clone(groundedTextSnapshot) as { grounding: { evidence: Array<Record<string, unknown>> } };
    sourceSnapshot.grounding.evidence[0]!.kind = "provider-secret-value";
    expect(materializeLessonRewrite({ current: v2, candidate, sourceSnapshot })).toEqual({ ok: false, code: "invalid_sgk_citation", errors: ["grounded_snapshot_invalid"] });
  });

  it("lets the network-free fake writer produce a valid deterministic rewrite", async () => {
    const output = await createFakeGateway().generateStructured<unknown>("writer", {
      task: "rewrite_lesson_content",
      instruction: "Viết phần khởi động rõ hơn.",
      currentLesson: v2,
    }, LESSON_PLAN_V2_SCHEMA);

    const result = materializeLessonRewrite({ current: v2, candidate: output, sourceSnapshot: groundedTextSnapshot });
    expect(result.ok).toBe(true);
    if (!result.ok || result.value.schemaVersion !== "lesson-plan-v2") throw new Error("expected a valid fake v2 rewrite");
    expect(result.value.activities[0]!.content).toEqual(["Nhắc lại khái niệm đường thẳng. (AI đã chỉnh sửa)"]);
    expect(result.value.activities.map(({ id, phase, durationMinutes, sourceRefs }) => ({ id, phase, durationMinutes, sourceRefs })))
      .toEqual(v2.activities.map(({ id, phase, durationMinutes, sourceRefs }) => ({ id, phase, durationMinutes, sourceRefs })));
  });
});
