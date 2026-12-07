import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createServerSupabase: vi.fn(),
  createServiceSupabase: vi.fn(),
  assertEntitlement: vi.fn(),
  enqueueInteractiveAi: vi.fn(),
  writes: [] as Array<{ table: string; value: unknown }>,
  user: { id: "33333333-3333-4333-8333-333333333333" } as { id: string } | null,
  version: {
    id: "11111111-1111-4111-8111-111111111111",
    lesson_plan_id: "44444444-4444-4444-8444-444444444444",
    content: {
      schemaVersion: "lesson-plan-v1",
      metadata: { title: "Phân số", grade: 4, subject: "Toán", durationMinutes: 45 },
      objectives: [{ id: "LO-1", category: "knowledge_skill", text: "Nhận biết phân số", sourceRefs: [] }],
      preparation: { teacher: ["SGK"], students: ["Vở"] },
      activities: [{ id: "a1", title: "Khám phá", durationMinutes: 10, objectiveIds: ["LO-1"], teacherActions: ["Nêu câu hỏi"], studentActions: ["Quan sát"], expectedProducts: ["Câu trả lời"], assessment: { method: [], evidence: [] }, resources: ["Hình ảnh"], sourceRefs: [], locked: false }],
      assessment: { duringLesson: [], afterLesson: [] }, citations: [], assumptions: [],
    },
  },
  lesson: { id: "44444444-4444-4444-8444-444444444444", organization_id: "55555555-5555-4555-8555-555555555555", title: "Phân số" },
  worksheet: { id: "66666666-6666-4666-8666-666666666666", current_revision_id: "77777777-7777-4777-8777-777777777777", settings: { includeTeacherAnswer: true }, status: "EDITING", title: "Phân số", organization_id: "55555555-5555-4555-8555-555555555555" },
  revision: { id: "77777777-7777-4777-8777-777777777777", revision_no: 1, document: { version: "1.0", metadata: { title: "Phân số", subject: "Toán", grade: 4, worksheet_type: "PRACTICE", target_minutes: 15, variant: null }, sections: [{ id: "s1", title: "Luyện tập", purpose: "Củng cố", questions: [{ id: "q1", type: "short_answer", prompt: "Tính", answer: "1/2", explanation: "Chia tử cho mẫu", difficulty: "APPLY", estimated_seconds: 30, learning_outcome_ids: ["LO-1"], points: 1, source_refs: [] }] }], layout: { paper: "A4", target_pages: 1, student_name_field: true, class_field: true, show_vietnamese_ornament: true } }, blueprint: null },
  insertedWorksheet: { id: "88888888-8888-4888-8888-888888888888" },
  insertedRevision: { id: "99999999-9999-4999-8999-999999999999", revision_no: 1 },
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: mocks.createServiceSupabase }));
vi.mock("../lib/billing/service.js", () => ({ assertEntitlement: mocks.assertEntitlement }));
vi.mock("../lib/ai/interactive-jobs.js", () => ({ enqueueInteractiveAi: mocks.enqueueInteractiveAi }));

function builder(table: string, result: { maybeSingle?: unknown; single?: unknown }) {
  const chain: any = {};
  chain.select = vi.fn(() => chain);
  chain.eq = vi.fn(() => chain);
  chain.order = vi.fn(() => chain);
  chain.insert = vi.fn((value: unknown) => { mocks.writes.push({ table, value }); return chain; });
  chain.update = vi.fn((value: unknown) => { mocks.writes.push({ table, value }); return chain; });
  chain.maybeSingle = vi.fn(async () => ({ data: result.maybeSingle ?? null, error: null }));
  chain.single = vi.fn(async () => ({ data: result.single ?? null, error: null }));
  return chain;
}

function sessionDb() {
  return {
    auth: { getUser: vi.fn(async () => ({ data: { user: mocks.user }, error: null })) },
    from: vi.fn((table: string) => {
      if (table === "lesson_plan_versions") return builder(table, { maybeSingle: mocks.version });
      if (table === "lesson_plans") return builder(table, { maybeSingle: mocks.lesson });
      if (table === "worksheet_revisions") return builder(table, { maybeSingle: mocks.revision, single: mocks.insertedRevision });
      if (table === "worksheets") return builder(table, { maybeSingle: mocks.worksheet, single: mocks.insertedWorksheet });
      throw new Error(`unexpected table ${table}`);
    }),
  };
}

import { POST } from "../app/api/worksheets/route.js";
import { GET as GET_WORKSHEET } from "../app/api/worksheets/[id]/route.js";
import { BillingError } from "../lib/billing/errors.js";

const settings = {
  sourceType: "LESSON_PLAN",
  lessonPlanVersionId: mocks.version.id,
  worksheetType: "PRACTICE",
  targetMinutes: 15,
  questionRange: { min: 4, max: 8 },
  difficulty: "STANDARD",
  variantMode: "SINGLE",
  includeTeacherAnswer: true,
};

beforeEach(() => {
  mocks.user = { id: "33333333-3333-4333-8333-333333333333" };
  mocks.createServerSupabase.mockReset();
  mocks.createServiceSupabase.mockReset();
  mocks.createServiceSupabase.mockReturnValue({});
  mocks.enqueueInteractiveAi.mockReset();
  mocks.enqueueInteractiveAi.mockResolvedValue({
    jobId: "ai-authoring-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    statusUrl: "/api/ai-jobs/ai-authoring-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  });
  mocks.writes.length = 0;
  mocks.assertEntitlement.mockReset();
  mocks.assertEntitlement.mockResolvedValue({});
  mocks.createServerSupabase.mockResolvedValue(sessionDb());
});

describe("Phiếu học tập planning API", () => {
  it("returns 401 before parsing for an unauthenticated request", async () => {
    mocks.user = null;
    const response = await POST(new Request("http://localhost/api/worksheets", { method: "POST", body: "{}" }));
    expect(response.status).toBe(401);
  });

  it("returns payment-required before parsing for an account without a package", async () => {
    mocks.assertEntitlement.mockRejectedValue(new BillingError("SUBSCRIPTION_REQUIRED", "Tài khoản cần có gói đang hoạt động."));
    const response = await POST(new Request("http://localhost/api/worksheets", { method: "POST", body: JSON.stringify(settings) }));
    expect(response.status).toBe(402);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "SUBSCRIPTION_REQUIRED" } });
  });

  it("rejects legacy technical settings instead of silently mapping them", async () => {
    const response = await POST(new Request("http://localhost/api/worksheets", {
      method: "POST", body: JSON.stringify({ versionId: mocks.version.id, taskCount: 12 }),
    }));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: "invalid_input" });
  });

  it("queues a frozen plan without creating worksheet rows before model completion", async () => {
    const response = await POST(new Request("http://localhost/api/worksheets", {
      method: "POST", body: JSON.stringify(settings),
    }));
    expect(response.status).toBe(202);
    const body = await response.json();
    expect(body).toEqual({
      jobId: "ai-authoring-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      statusUrl: "/api/ai-jobs/ai-authoring-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    });
    expect(mocks.writes.filter((write) => write.table === "worksheets" || write.table === "worksheet_revisions")).toEqual([]);
    expect(mocks.enqueueInteractiveAi).toHaveBeenCalledWith(expect.objectContaining({
      version: 1,
      kind: "worksheet_plan",
      userId: mocks.user!.id,
      organizationId: mocks.lesson.organization_id,
      jobId: expect.stringMatching(/^ai-authoring-/u),
      context: expect.objectContaining({
        worksheetId: expect.any(String),
        revisionId: expect.any(String),
        settings,
        sourceSnapshot: expect.objectContaining({ sourceType: "LESSON_PLAN", outcomeIds: ["LO-1"] }),
      }),
    }));
  });

  it("never returns teacher answers through the student view", async () => {
    const response = await GET_WORKSHEET(new Request("http://localhost/api/worksheets/66666666-6666-4666-8666-666666666666?view=student"), { params: Promise.resolve({ id: mocks.worksheet.id }) });
    expect(response.status).toBe(200);
    const json = JSON.stringify(await response.json());
    expect(json).not.toContain("1/2");
    expect(json).not.toContain("explanation");
  });
});
