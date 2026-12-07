import { describe, expect, it } from "vitest";
import { createFakeGateway } from "@soanday/ai-contracts";
import { generateWorksheet } from "../src/jobs/generate-worksheet.js";

const sourceContent = {
  schemaVersion: "lesson-plan-v1",
  metadata: { title: "Phân số", grade: 4, subject: "Toán", durationMinutes: 45 },
  objectives: [{ id: "LO-1", category: "knowledge_skill", text: "Nhận biết phân số", sourceRefs: [] }],
  preparation: { teacher: ["SGK"], students: ["Vở"] },
  activities: [{ id: "a1", title: "Khám phá", durationMinutes: 10, objectiveIds: ["LO-1"], teacherActions: ["Nêu câu hỏi"], studentActions: ["Quan sát"], expectedProducts: ["Câu trả lời"], assessment: { method: [], evidence: [] }, resources: ["Hình ảnh"], sourceRefs: [], locked: false }],
  assessment: { duringLesson: [], afterLesson: [] }, citations: [], assumptions: [],
};

const worksheet = {
  id: "66666666-6666-4666-8666-666666666666",
  organization_id: "55555555-5555-4555-8555-555555555555",
  created_by_user_id: "33333333-3333-4333-8333-333333333333",
  lesson_plan_version_id: "11111111-1111-4111-8111-111111111111",
  title: "Phân số",
  worksheet_type: "PRACTICE",
  settings: { sourceType: "LESSON_PLAN", lessonPlanVersionId: "11111111-1111-4111-8111-111111111111", worksheetType: "PRACTICE", targetMinutes: 15, questionRange: { min: 1, max: 4 }, difficulty: "STANDARD", variantMode: "SINGLE", includeTeacherAnswer: true },
  status: "BLUEPRINT_READY",
  current_revision_id: "77777777-7777-4777-8777-777777777777",
  updated_at: "2026-08-25T00:00:00.000Z",
};
const blueprint = {
  schemaVersion: "worksheet-blueprint-v1",
  sourceLessonPlanVersionId: worksheet.lesson_plan_version_id,
  worksheetType: "PRACTICE",
  sections: [{ id: "s1", title: "Luyện tập", purpose: "Củng cố", questionCount: 1, difficultyMix: { REMEMBER: 1, UNDERSTAND: 0, APPLY: 0, ADVANCED: 0 }, estimatedMinutes: 15, learningOutcomeIds: ["LO-1"] }],
  totalQuestionCount: 1,
  estimatedMinutes: 15,
  learningOutcomeIds: ["LO-1"],
  difficultyBalance: { REMEMBER: 1, UNDERSTAND: 0, APPLY: 0, ADVANCED: 0 },
};

function mockDb() {
  let worksheetReads = 0;
  const inserts: Array<Record<string, unknown>> = [];
  const updates: Array<Record<string, unknown>> = [];
  const db = {
    inserts,
    updates,
    from(table: string) {
      const chain: any = {};
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.in = () => chain;
      chain.insert = (value: Record<string, unknown>) => { inserts.push(value); return chain; };
      chain.update = (value: Record<string, unknown>) => { updates.push(value); return chain; };
      chain.single = async () => ({ data: table === "worksheets" ? worksheet : table === "worksheet_revisions" ? { id: "99999999-9999-4999-8999-999999999999", revision_no: 2 } : null, error: null });
      chain.maybeSingle = async () => {
        if (table === "worksheets") {
          worksheetReads += 1;
          return { data: worksheetReads === 1 ? worksheet : { updated_at: "2026-08-25T00:00:01.000Z" }, error: null };
        }
        if (table === "worksheet_revisions") return { data: { ...blueprint, id: worksheet.current_revision_id, revision_no: 1, blueprint, document: null }, error: null };
        if (table === "lesson_plan_versions") return { data: { content: sourceContent, lesson_plan_id: "44444444-4444-4444-8444-444444444444" }, error: null };
        if (table === "lesson_plans") return { data: { organization_id: worksheet.organization_id, title: worksheet.title }, error: null };
        return { data: null, error: null };
      };
      return chain;
    },
  };
  return db;
}

describe("worksheet generation worker", () => {
  it("preserves the approved blueprint and persists a validated document revision", async () => {
    const db = mockDb();
    await generateWorksheet({ worksheetId: worksheet.id }, { db: db as any, gateway: createFakeGateway() });
    expect(db.inserts).toHaveLength(1);
    expect(db.inserts[0]).toMatchObject({ worksheet_id: worksheet.id, revision_no: 2, origin: "AI" });
    expect((db.inserts[0]!.document as any).version).toBe("1.0");
    expect(db.updates).toContainEqual({ status: "GENERATING", last_error_code: null });
    expect(db.updates).toContainEqual({ status: "EDITING", current_revision_id: "99999999-9999-4999-8999-999999999999", last_error_code: null });
  });

  it("keeps the approved blueprint when document generation fails", async () => {
    const db = mockDb();
    const gateway = { generateStructured: async () => { throw new Error("provider_down"); } };
    await expect(generateWorksheet({ worksheetId: worksheet.id }, { db: db as any, gateway: gateway as any })).rejects.toThrow("provider_down");
    expect(db.inserts).toHaveLength(0);
    expect(db.updates).toContainEqual({ status: "FAILED", last_error_code: "worksheet_generation_failed" });
  });
});
