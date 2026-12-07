import { config } from "dotenv";
config({ path: new URL("../../../.env", import.meta.url).pathname });

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { createFakeGateway, InvalidModelOutputError, type AIGateway, type TaskAlias } from "@soanday/ai-contracts";
import type { GroundingPackV1 } from "@soanday/domain";
import { closeGenerationQueues } from "../src/queues.js";
import { runGeneration } from "../src/jobs/generate-lesson.js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const admin = createClient(url, service, { auth: { autoRefreshToken: false, persistSession: false } });
const SUBJECT_ID = "11111111-1111-1111-1111-111111111111";
const seededOrganizationIds: string[] = [];
const seededUserIds: string[] = [];

const scope = {
  gradeId: 12,
  subjectId: SUBJECT_ID,
  editionId: "22222222-2222-4222-8222-222222222222",
  textbookLessonId: "33333333-3333-4333-8333-333333333333",
} as const;

const groundingPack: GroundingPackV1 = {
  schemaVersion: "grounding-pack-v1",
  scope,
  textbookLabel: "Toán 12 – Bài tích phân",
  lessonTitle: "Tích phân xác định",
  pageStart: 34,
  pageEnd: 52,
  evidence: [{
    ref: "T1",
    kind: "text",
    sourceId: "44444444-4444-4444-8444-444444444444",
    chunkId: "55555555-5555-4555-8555-555555555555",
    assetId: null,
    editionId: scope.editionId,
    pageStart: 34,
    pageEnd: 35,
    contentHash: "a".repeat(64),
    headingPath: ["Bài tích phân"],
    text: "Tích phân xác định và diện tích hình phẳng.",
    label: null,
    caption: null,
  }],
};

const groundingPackWithFormula: GroundingPackV1 = {
  ...groundingPack,
  evidence: [
    ...groundingPack.evidence,
    {
      ref: "T2",
      kind: "formula",
      sourceId: "66666666-6666-4666-8666-666666666666",
      chunkId: "77777777-7777-4777-8777-777777777777",
      assetId: null,
      editionId: scope.editionId,
      pageStart: 35,
      pageEnd: 35,
      contentHash: "b".repeat(64),
      headingPath: ["Bài tích phân"],
      text: "F(x) = ∫ f(x) dx",
      label: "Công thức nguyên hàm",
      caption: null,
    },
  ],
};

const groundingPackWithDiagram: GroundingPackV1 = {
  ...groundingPack,
  evidence: [
    ...groundingPack.evidence,
    {
      ref: "V1",
      kind: "diagram",
      sourceId: "88888888-8888-4888-8888-888888888888",
      chunkId: null,
      assetId: "99999999-9999-4999-8999-999999999999",
      editionId: scope.editionId,
      pageStart: 36,
      pageEnd: 36,
      contentHash: "c".repeat(64),
      headingPath: ["Bài tích phân"],
      text: "",
      label: "Hình 4.1",
      caption: "Sơ đồ diện tích hình phẳng.",
    },
  ],
};

const groundingPackWithTable: GroundingPackV1 = {
  ...groundingPack,
  evidence: [
    ...groundingPack.evidence,
    {
      ref: "V1",
      kind: "table",
      sourceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      chunkId: null,
      assetId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      editionId: scope.editionId,
      pageStart: 37,
      pageEnd: 37,
      contentHash: "d".repeat(64),
      headingPath: ["Bài tích phân"],
      text: "",
      label: "Bảng 4.1",
      caption: "Bảng giá trị diện tích.",
    },
  ],
};

const groundingPackWithCallout: GroundingPackV1 = {
  ...groundingPack,
  evidence: [
    ...groundingPack.evidence,
    {
      ...groundingPackWithDiagram.evidence[1]!,
      kind: "callout",
      label: "Ghi nhớ",
      caption: "Một lưu ý bằng chữ.",
    },
  ],
};

const systemNormalizedGroundingPack: GroundingPackV1 = {
  schemaVersion: "grounding-pack-v1",
  scope: { ...scope },
  textbookLabel: "Toán 12 – Nguồn chuẩn hoá máy",
  lessonTitle: groundingPack.lessonTitle,
  pageStart: groundingPack.pageStart,
  pageEnd: groundingPack.pageEnd,
  evidence: [{
    ...groundingPack.evidence[0]!,
    sourceId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    chunkId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    contentHash: "e".repeat(64),
    text: "Nội dung chuẩn hoá theo cùng hợp đồng GroundingPackV1.",
  }],
};

const groundingPackWithPolicyEvidence: GroundingPackV1 = {
  ...groundingPack,
  evidence: [
    ...groundingPack.evidence,
    groundingPackWithFormula.evidence[1]!,
    groundingPackWithDiagram.evidence[1]!,
    { ...groundingPackWithTable.evidence[1]!, ref: "V2" },
    {
      ...groundingPackWithCallout.evidence[1]!,
      ref: "V3",
      sourceId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      assetId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
      contentHash: "f".repeat(64),
    },
  ],
};

const __dirname = dirname(fileURLToPath(import.meta.url));
const unknownCitationDraft = JSON.parse(readFileSync(
  join(__dirname, "../../../packages/ai-contracts/fixtures/toan-lop12-v2.json"),
  "utf8",
)).plan;
unknownCitationDraft.citations = [{ ref: "T9" }];
for (const activity of unknownCitationDraft.activities) activity.sourceRefs = ["T9"];

function draftWithEvidence(args: {
  citations: string[];
  activityRefs?: Record<string, string[]>;
  activityContent?: Record<string, string[]>;
  formulaActivityId?: string;
  visualActivityId?: string;
}) {
  const draft = JSON.parse(JSON.stringify(unknownCitationDraft));
  draft.citations = args.citations.map((ref) => ({ ref }));
  for (const activity of draft.activities) {
    activity.content = ["Nêu nội dung trọng tâm của bài học."];
    activity.product = ["Bản trình bày ngắn của học sinh."];
    activity.organization = {
      transfer: ["GV giao nhiệm vụ học tập."],
      perform: ["HS đọc nguồn và trao đổi."],
      report: ["HS trình bày kết quả."],
      conclude: ["GV chuẩn hoá nội dung."],
    };
    activity.sourceRefs = args.activityRefs?.[activity.id] ?? ["T1"];
    activity.content = args.activityContent?.[activity.id] ?? activity.content;
    if (activity.id === args.formulaActivityId) {
      activity.content = ["Viết công thức nguyên hàm từ nguồn SGK."];
    }
    if (activity.id === args.visualActivityId) {
      activity.content = ["Phân tích sơ đồ diện tích hình phẳng trong SGK."];
    }
  }
  return draft;
}

function gatewayReturningDraft(
  draft: unknown,
  repaired: unknown = draft,
  writerInputs: unknown[] = [],
): AIGateway {
  const fake = createFakeGateway();
  return {
    generateStructured: async <T>(alias: TaskAlias, input: unknown, schema: object): Promise<T> => {
      if (alias === "planner") return fake.generateStructured<T>(alias, input, schema);
      if (alias === "writer") {
        writerInputs.push(input);
        return (writerInputs.length === 1 ? structuredClone(draft) : structuredClone(repaired)) as T;
      }
      throw new Error(`unexpected_alias:${alias}`);
    },
  };
}

async function seedDraft() {
  const email = `grounded-generation-${Date.now()}-${crypto.randomUUID().slice(0, 8)}@t.test`;
  const user = await admin.auth.admin.createUser({ email, password: "Passw0rd!", email_confirm: true });
  if (user.error) throw user.error;
  seededUserIds.push(user.data.user.id);
  const org = await admin.from("organizations").insert({ name: `Org ${email}` }).select("id").single();
  if (org.error) throw org.error;
  seededOrganizationIds.push(org.data.id);
  const member = await admin.from("organization_members").insert({
    organization_id: org.data.id,
    user_id: user.data.user.id,
    role: "owner",
  });
  if (member.error) throw member.error;
  const lesson = await admin.from("lesson_plans").insert({
    organization_id: org.data.id,
    owner_user_id: user.data.user.id,
    title: "Tích phân xác định",
    grade_id: 12,
    subject_id: SUBJECT_ID,
    education_level_code: "upper_secondary",
    duration_minutes: 40,
    status: "generating",
    input_config: { textbookScope: scope, outcomes: [] },
  }).select("id").single();
  if (lesson.error) throw lesson.error;
  const run = await admin.from("generation_runs").insert({
    organization_id: org.data.id,
    lesson_plan_id: lesson.data.id,
    user_id: user.data.user.id,
    run_type: "lesson_generate",
    status: "queued",
    stage: "queued",
    idempotency_key: `grounded-generation-${crypto.randomUUID()}`,
  }).select("id, idempotency_key").single();
  if (run.error) throw run.error;
  return {
    job: {
      jobId: run.data.id,
      organizationId: org.data.id,
      userId: user.data.user.id,
      lessonPlanId: lesson.data.id,
      idempotencyKey: run.data.idempotency_key,
    },
    lessonId: lesson.data.id,
  };
}

async function versionCount(lessonId: string): Promise<number> {
  const result = await admin.from("lesson_plan_versions").select("id", { count: "exact", head: true }).eq("lesson_plan_id", lessonId);
  if (result.error) throw result.error;
  return result.count ?? 0;
}

describe("strict grounded lesson generation", () => {
  afterAll(async () => {
    await closeGenerationQueues();
    if (seededOrganizationIds.length > 0) {
      const cleanup = await admin.from("organizations").delete().in("id", seededOrganizationIds);
      if (cleanup.error) throw cleanup.error;
    }
    for (const userId of seededUserIds) {
      const cleanup = await admin.auth.admin.deleteUser(userId);
      if (cleanup.error) throw cleanup.error;
    }
  });

  it("does not call planner or writer without published evidence", async () => {
    const seed = await seedDraft();
    const calls: string[] = [];
    const gateway: AIGateway = {
      generateStructured: async (alias) => {
        calls.push(alias);
        throw new Error("gateway_must_not_be_called");
      },
    };

    await expect(runGeneration(seed.job, {
      gateway,
      retrieveGroundingPack: async () => {
        throw Object.assign(new Error("edition_not_published"), { code: "edition_not_published" });
      },
    })).rejects.toMatchObject({ code: "needs_sgk_source" });
    expect(calls).toEqual([]);
    expect(await versionCount(seed.lessonId)).toBe(0);
  });

  it("does not call planner or writer when the draft title conflicts with the selected SGK lesson", async () => {
    const seed = await seedDraft();
    const calls: string[] = [];
    const gateway: AIGateway = {
      generateStructured: async (alias) => {
        calls.push(alias);
        throw new Error("gateway_must_not_be_called");
      },
    };

    await expect(runGeneration(seed.job, {
      gateway,
      retrieveGroundingPack: async () => ({
        ...groundingPack,
        lessonTitle: "Phương sai và độ lệch chuẩn",
      }),
    })).rejects.toMatchObject({ code: "needs_sgk_source" });

    expect(calls).toEqual([]);
    expect(await versionCount(seed.lessonId)).toBe(0);
  });

  it("rejects writer token T9 and persists no version", async () => {
    const seed = await seedDraft();
    const fake = createFakeGateway();
    const refundedRunIds: string[] = [];
    const gateway: AIGateway = {
      generateStructured: async (alias, input, schema) => {
        if (alias === "planner") return fake.generateStructured(alias, input, schema);
        if (alias === "writer") return JSON.parse(JSON.stringify(unknownCitationDraft));
        throw new Error(`unexpected_alias:${alias}`);
      },
    };

    await expect(runGeneration(seed.job, {
      gateway,
      retrieveGroundingPack: async () => groundingPack,
      refundFailedQuota: async (runId) => {
        refundedRunIds.push(runId);
      },
    })).rejects.toMatchObject({ code: "invalid_sgk_citation" });
    expect(await versionCount(seed.lessonId)).toBe(0);
    expect(refundedRunIds).toEqual([seed.job.jobId]);
  });

  it("repairs a malformed first writer response instead of failing the generation", async () => {
    const seed = await seedDraft();
    const fake = createFakeGateway();
    const repairedDraft = draftWithEvidence({ citations: ["T1"] });
    let writerCalls = 0;
    const gateway: AIGateway = {
      generateStructured: async (alias, input, schema) => {
        if (alias === "planner") return fake.generateStructured(alias, input, schema);
        if (alias === "writer") {
          writerCalls += 1;
          if (writerCalls === 1) {
            throw new InvalidModelOutputError("writer output was truncated");
          }
          return repairedDraft;
        }
        throw new Error(`unexpected_alias:${alias}`);
      },
    };

    await expect(runGeneration(seed.job, {
      gateway,
      retrieveGroundingPack: async () => groundingPack,
      enqueueQuality: async () => undefined,
    })).resolves.toBeUndefined();
    expect(writerCalls).toBe(2);
    expect(await versionCount(seed.lessonId)).toBe(1);
  });

  it("gives the repair call explicit per-activity formula evidence rules", async () => {
    const seed = await seedDraft();
    const fake = createFakeGateway();
    const invalidDraft = JSON.parse(JSON.stringify(unknownCitationDraft));
    invalidDraft.citations = [{ ref: "T1" }, { ref: "T2" }];
    for (const activity of invalidDraft.activities) activity.sourceRefs = ["T1"];
    const repairedDraft = JSON.parse(JSON.stringify(invalidDraft));
    for (const activity of repairedDraft.activities) {
      if (activity.id !== "act-1") activity.sourceRefs = ["T1", "T2"];
    }
    const writerInputs: unknown[] = [];
    const gateway: AIGateway = {
      generateStructured: async (alias, input, schema) => {
        if (alias === "planner") return fake.generateStructured(alias, input, schema);
        if (alias === "writer") {
          writerInputs.push(input);
          return writerInputs.length === 1 ? invalidDraft : repairedDraft;
        }
        throw new Error(`unexpected_alias:${alias}`);
      },
    };

    await expect(runGeneration(seed.job, {
      gateway,
      retrieveGroundingPack: async () => groundingPackWithFormula,
      enqueueQuality: async () => undefined,
    })).resolves.toBeUndefined();
    expect(writerInputs).toHaveLength(2);
    expect(JSON.stringify(writerInputs[0])).toContain("kind=formula");
    expect(writerInputs[0]).toMatchObject({
      groundingRefPolicy: { formulaRefs: ["T2"], visualRefs: [] },
    });
    expect(writerInputs[1]).toMatchObject({
      repair: {
        errors: ["grounded_formula_evidence_required"],
        groundingRules: expect.arrayContaining([
          "formula_sourceRefs_must_include_formula_evidence_in_each_claiming_activity",
          "remove_unsupported_claims_when_no_matching_evidence_exists",
        ]),
        activityRequirements: expect.arrayContaining([
          expect.objectContaining({
            activityId: "act-2",
            currentSourceRefs: ["T1"],
            requiresFormulaRefFrom: ["T2"],
          }),
        ]),
      },
    });
    expect(await versionCount(seed.lessonId)).toBe(1);
  });

  it.each([
    ["human-normalized", groundingPack],
    ["system-normalized", systemNormalizedGroundingPack],
  ] as const)("accepts a generic lesson from an independently constructed %s GroundingPackV1 fixture", async (_source, pack) => {
    const seed = await seedDraft();
    const draft = draftWithEvidence({ citations: ["T1"] });

    await expect(runGeneration(seed.job, {
      gateway: gatewayReturningDraft(draft),
      retrieveGroundingPack: async () => pack,
      enqueueQuality: async () => undefined,
    })).resolves.toBeUndefined();

    expect(await versionCount(seed.lessonId)).toBe(1);
  });

  it("accepts a formula claim when the same activity cites formula-kind evidence", async () => {
    const seed = await seedDraft();
    const draft = draftWithEvidence({
      citations: ["T1", "T2"],
      activityRefs: { "act-2": ["T2"] },
      formulaActivityId: "act-2",
    });

    await expect(runGeneration(seed.job, {
      gateway: gatewayReturningDraft(draft),
      retrieveGroundingPack: async () => groundingPackWithFormula,
      enqueueQuality: async () => undefined,
    })).resolves.toBeUndefined();

    expect(await versionCount(seed.lessonId)).toBe(1);
  });

  it("accepts a visual claim when the same activity cites diagram evidence", async () => {
    const seed = await seedDraft();
    const draft = draftWithEvidence({
      citations: ["T1", "V1"],
      activityRefs: { "act-2": ["V1"] },
      visualActivityId: "act-2",
    });

    await expect(runGeneration(seed.job, {
      gateway: gatewayReturningDraft(draft),
      retrieveGroundingPack: async () => groundingPackWithDiagram,
      enqueueQuality: async () => undefined,
    })).resolves.toBeUndefined();

    expect(await versionCount(seed.lessonId)).toBe(1);
  });

  it("accepts a table claim when the same activity cites table evidence", async () => {
    const seed = await seedDraft();
    const draft = draftWithEvidence({
      citations: ["T1", "V1"],
      activityRefs: { "act-2": ["V1"] },
      activityContent: { "act-2": ["Đọc bảng sau và nhận xét số liệu."] },
    });

    await expect(runGeneration(seed.job, {
      gateway: gatewayReturningDraft(draft),
      retrieveGroundingPack: async () => groundingPackWithTable,
      enqueueQuality: async () => undefined,
    })).resolves.toBeUndefined();

    expect(await versionCount(seed.lessonId)).toBe(1);
  });

  it("keeps writer instructions, ref policy and validator on the same exact evidence kinds", async () => {
    const seed = await seedDraft();
    const draft = draftWithEvidence({ citations: ["T1"] });
    const writerInputs: unknown[] = [];

    await expect(runGeneration(seed.job, {
      gateway: gatewayReturningDraft(draft, draft, writerInputs),
      retrieveGroundingPack: async () => groundingPackWithPolicyEvidence,
      enqueueQuality: async () => undefined,
    })).resolves.toBeUndefined();

    expect(writerInputs).toHaveLength(1);
    expect(writerInputs[0]).toMatchObject({
      groundingRefPolicy: {
        formulaKinds: ["formula"],
        formulaRefs: ["T2"],
        visualKinds: ["image", "table", "diagram"],
        visualRefs: ["V1", "V2"],
      },
    });
    const input = writerInputs[0] as {
      groundingInstruction: string;
      groundingRefPolicy: { formulaKinds: string[]; visualKinds: string[] };
    };
    expect(input.groundingInstruction).toContain(
      `kind=${input.groundingRefPolicy.formulaKinds.join("/")}`,
    );
    expect(input.groundingInstruction).toContain(
      `kind=${input.groundingRefPolicy.visualKinds.join("/")}.`,
    );
    expect(input.groundingInstruction).not.toContain("callout");
  });

  it("rejects a formula claim when the activity cites only generic text", async () => {
    const seed = await seedDraft();
    const draft = draftWithEvidence({ citations: ["T1"], formulaActivityId: "act-2" });

    await expect(runGeneration(seed.job, {
      gateway: gatewayReturningDraft(draft),
      retrieveGroundingPack: async () => groundingPack,
      enqueueQuality: async () => undefined,
    })).rejects.toMatchObject({ code: "invalid_sgk_citation" });

    expect(await versionCount(seed.lessonId)).toBe(0);
  });

  it("rejects cross-kind visual licensing by a formula ref", async () => {
    const seed = await seedDraft();
    const draft = draftWithEvidence({
      citations: ["T1", "T2"],
      activityRefs: { "act-2": ["T2"] },
      visualActivityId: "act-2",
    });

    await expect(runGeneration(seed.job, {
      gateway: gatewayReturningDraft(draft),
      retrieveGroundingPack: async () => groundingPackWithFormula,
    })).rejects.toMatchObject({ code: "invalid_sgk_citation" });

    expect(await versionCount(seed.lessonId)).toBe(0);
  });

  it("does not let a callout license a visual claim", async () => {
    const seed = await seedDraft();
    const draft = draftWithEvidence({
      citations: ["T1", "V1"],
      activityRefs: { "act-2": ["V1"] },
      visualActivityId: "act-2",
    });

    await expect(runGeneration(seed.job, {
      gateway: gatewayReturningDraft(draft),
      retrieveGroundingPack: async () => groundingPackWithCallout,
      enqueueQuality: async () => undefined,
    })).rejects.toMatchObject({ code: "invalid_sgk_citation" });

    expect(await versionCount(seed.lessonId)).toBe(0);
  });

  it("rejects cross-activity laundering of a formula ref", async () => {
    const seed = await seedDraft();
    const draft = draftWithEvidence({
      citations: ["T1", "T2"],
      activityRefs: { "act-2": ["T1"], "act-3": ["T2"] },
      formulaActivityId: "act-2",
    });

    await expect(runGeneration(seed.job, {
      gateway: gatewayReturningDraft(draft),
      retrieveGroundingPack: async () => groundingPackWithFormula,
    })).rejects.toMatchObject({ code: "invalid_sgk_citation" });

    expect(await versionCount(seed.lessonId)).toBe(0);
  });

  it("accepts one repair that removes an unsupported claim without retrieving or changing the pack", async () => {
    const seed = await seedDraft();
    const invalid = draftWithEvidence({ citations: ["T1"], formulaActivityId: "act-2" });
    const repaired = draftWithEvidence({ citations: ["T1"] });
    const writerInputs: unknown[] = [];
    let retrievals = 0;
    const originalEvidence = structuredClone(groundingPack.evidence);

    await expect(runGeneration(seed.job, {
      gateway: gatewayReturningDraft(invalid, repaired, writerInputs),
      retrieveGroundingPack: async () => {
        retrievals += 1;
        return groundingPack;
      },
      enqueueQuality: async () => undefined,
    })).resolves.toBeUndefined();

    expect(retrievals).toBe(1);
    expect(writerInputs).toHaveLength(2);
    expect((writerInputs[0] as { textbookEvidence: unknown }).textbookEvidence)
      .toEqual((writerInputs[1] as { textbookEvidence: unknown }).textbookEvidence);
    expect(groundingPack.evidence).toEqual(originalEvidence);
    expect(await versionCount(seed.lessonId)).toBe(1);
  });

  it("gives the repair model an explicit remove-claim path when formula evidence is unavailable", async () => {
    const seed = await seedDraft();
    const invalid = draftWithEvidence({ citations: ["T1"], formulaActivityId: "act-2" });
    const repaired = draftWithEvidence({ citations: ["T1"] });
    const writerInputs: unknown[] = [];
    const fake = createFakeGateway();
    const gateway: AIGateway = {
      generateStructured: async <T>(alias: TaskAlias, input: unknown, schema: object): Promise<T> => {
        if (alias === "planner") return fake.generateStructured<T>(alias, input, schema);
        if (alias !== "writer") throw new Error(`unexpected_alias:${alias}`);
        writerInputs.push(input);
        if (writerInputs.length === 1) return structuredClone(invalid) as T;

        const repair = (input as {
          repair?: {
            evidenceCapabilities?: {
              formula?: { refs?: unknown; onMissing?: unknown };
            };
          };
        }).repair;
        if (repair?.evidenceCapabilities?.formula?.onMissing !== "remove_claims"
          || !Array.isArray(repair.evidenceCapabilities.formula.refs)
          || repair.evidenceCapabilities.formula.refs.length !== 0) {
          return structuredClone(invalid) as T;
        }
        return structuredClone(repaired) as T;
      },
    };

    await expect(runGeneration(seed.job, {
      gateway,
      retrieveGroundingPack: async () => groundingPack,
      enqueueQuality: async () => undefined,
    })).resolves.toBeUndefined();

    expect(writerInputs).toHaveLength(2);
    expect(writerInputs[1]).toMatchObject({
      repair: {
        evidenceCapabilities: {
          formula: { refs: [], onMissing: "remove_claims" },
        },
      },
    });
    expect(await versionCount(seed.lessonId)).toBe(1);
  });

  it("rejects the single repair when it retains newly detected equation syntax on a text ref", async () => {
    const seed = await seedDraft();
    const draft = draftWithEvidence({
      citations: ["T1"],
      activityContent: { "act-2": ["Chứng minh x^2 + y^2 = 1"] },
    });

    await expect(runGeneration(seed.job, {
      gateway: gatewayReturningDraft(draft),
      retrieveGroundingPack: async () => groundingPack,
      enqueueQuality: async () => undefined,
    })).rejects.toMatchObject({ code: "invalid_sgk_citation" });

    expect(await versionCount(seed.lessonId)).toBe(0);
  });

  it("accepts one same-pack repair that removes nested delimiter LaTeX syntax", async () => {
    const seed = await seedDraft();
    const invalid = draftWithEvidence({
      citations: ["T1"],
      activityContent: { "act-2": ["Tính \\(f(x)$y\\)"] },
    });
    const repaired = draftWithEvidence({ citations: ["T1"] });
    const writerInputs: unknown[] = [];
    let retrievals = 0;

    await expect(runGeneration(seed.job, {
      gateway: gatewayReturningDraft(invalid, repaired, writerInputs),
      retrieveGroundingPack: async () => {
        retrievals += 1;
        return groundingPack;
      },
      enqueueQuality: async () => undefined,
    })).resolves.toBeUndefined();

    expect(retrievals).toBe(1);
    expect(writerInputs).toHaveLength(2);
    expect((writerInputs[0] as { textbookEvidence: unknown }).textbookEvidence)
      .toEqual((writerInputs[1] as { textbookEvidence: unknown }).textbookEvidence);
    expect(await versionCount(seed.lessonId)).toBe(1);
  });

  it("accepts one same-pack repair that removes display-math syntax", async () => {
    const seed = await seedDraft();
    const invalid = draftWithEvidence({
      citations: ["T1"],
      activityContent: { "act-2": ["Tính $$f(x)\\(y$$"] },
    });
    const repaired = draftWithEvidence({ citations: ["T1"] });
    const writerInputs: unknown[] = [];
    let retrievals = 0;

    await expect(runGeneration(seed.job, {
      gateway: gatewayReturningDraft(invalid, repaired, writerInputs),
      retrieveGroundingPack: async () => {
        retrievals += 1;
        return groundingPack;
      },
      enqueueQuality: async () => undefined,
    })).resolves.toBeUndefined();

    expect(retrievals).toBe(1);
    expect(writerInputs).toHaveLength(2);
    expect((writerInputs[0] as { textbookEvidence: unknown }).textbookEvidence)
      .toEqual((writerInputs[1] as { textbookEvidence: unknown }).textbookEvidence);
    expect(await versionCount(seed.lessonId)).toBe(1);
  });

  it.each([
    "Tìm nội dung — phương trình mặt phẳng",
    "Tìm nội dung\u0085phương trình mặt phẳng",
  ])("keeps boundary-separated formula words generic on text evidence: %s", async (content) => {
    const seed = await seedDraft();
    const draft = draftWithEvidence({
      citations: ["T1"],
      activityContent: { "act-2": [content] },
    });
    const writerInputs: unknown[] = [];

    await expect(runGeneration(seed.job, {
      gateway: gatewayReturningDraft(draft, draft, writerInputs),
      retrieveGroundingPack: async () => groundingPack,
      enqueueQuality: async () => undefined,
    })).resolves.toBeUndefined();

    expect(writerInputs).toHaveLength(1);
    expect(await versionCount(seed.lessonId)).toBe(1);
  });

  it("accepts one same-pack repair that removes a bare relative visual reference", async () => {
    const seed = await seedDraft();
    const invalid = draftWithEvidence({
      citations: ["T1"],
      activityContent: { "act-2": ["hình bên"] },
    });
    const repaired = draftWithEvidence({ citations: ["T1"] });
    const writerInputs: unknown[] = [];

    await expect(runGeneration(seed.job, {
      gateway: gatewayReturningDraft(invalid, repaired, writerInputs),
      retrieveGroundingPack: async () => groundingPack,
      enqueueQuality: async () => undefined,
    })).resolves.toBeUndefined();

    expect(writerInputs).toHaveLength(2);
    expect(await versionCount(seed.lessonId)).toBe(1);
  });

  it("accepts one same-pack repair that removes an independently punctuated visual clause", async () => {
    const seed = await seedDraft();
    const invalid = draftWithEvidence({
      citations: ["T1"],
      activityContent: { "act-2": ["Mục tiêu — bảng sau"] },
    });
    const repaired = draftWithEvidence({ citations: ["T1"] });
    const writerInputs: unknown[] = [];

    await expect(runGeneration(seed.job, {
      gateway: gatewayReturningDraft(invalid, repaired, writerInputs),
      retrieveGroundingPack: async () => groundingPack,
      enqueueQuality: async () => undefined,
    })).resolves.toBeUndefined();

    expect(writerInputs).toHaveLength(2);
    expect(await versionCount(seed.lessonId)).toBe(1);
  });

  it("rejects the single repair when it retains a filler-bearing formula claim on text evidence", async () => {
    const seed = await seedDraft();
    const draft = draftWithEvidence({
      citations: ["T1"],
      activityContent: { "act-2": ["Tìm nghiệm của phương trình"] },
    });

    await expect(runGeneration(seed.job, {
      gateway: gatewayReturningDraft(draft),
      retrieveGroundingPack: async () => groundingPack,
      enqueueQuality: async () => undefined,
    })).rejects.toMatchObject({ code: "invalid_sgk_citation" });

    expect(await versionCount(seed.lessonId)).toBe(0);
  });

  it("accepts one same-pack repair that removes a filler-bearing visual claim", async () => {
    const seed = await seedDraft();
    const invalid = draftWithEvidence({
      citations: ["T1"],
      activityContent: { "act-2": ["Quan sát kỹ hình."] },
    });
    const repaired = draftWithEvidence({ citations: ["T1"] });
    const writerInputs: unknown[] = [];
    let retrievals = 0;

    await expect(runGeneration(seed.job, {
      gateway: gatewayReturningDraft(invalid, repaired, writerInputs),
      retrieveGroundingPack: async () => {
        retrievals += 1;
        return groundingPack;
      },
      enqueueQuality: async () => undefined,
    })).resolves.toBeUndefined();

    expect(retrievals).toBe(1);
    expect(writerInputs).toHaveLength(2);
    expect((writerInputs[0] as { textbookEvidence: unknown }).textbookEvidence)
      .toEqual((writerInputs[1] as { textbookEvidence: unknown }).textbookEvidence);
    expect(await versionCount(seed.lessonId)).toBe(1);
  });

  it("fails before planner or writer when retrieval returns a pack from another exact scope", async () => {
    const seed = await seedDraft();
    const calls: string[] = [];
    const gateway: AIGateway = {
      generateStructured: async (alias) => {
        calls.push(alias);
        throw new Error("gateway_must_not_be_called");
      },
    };

    await expect(runGeneration(seed.job, {
      gateway,
      retrieveGroundingPack: async () => ({
        ...groundingPack,
        scope: { ...scope, textbookLessonId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" },
      }),
    })).rejects.toMatchObject({ code: "needs_sgk_source" });

    expect(calls).toEqual([]);
    expect(await versionCount(seed.lessonId)).toBe(0);
  });

  it("fails before planner or writer when retrieval returns an invalid pack", async () => {
    const seed = await seedDraft();
    const calls: string[] = [];
    const gateway: AIGateway = {
      generateStructured: async (alias) => {
        calls.push(alias);
        throw new Error("gateway_must_not_be_called");
      },
    };

    await expect(runGeneration(seed.job, {
      gateway,
      retrieveGroundingPack: async () => ({
        ...groundingPack,
        evidence: [{ ...groundingPack.evidence[0]!, pageStart: 99, pageEnd: 99 }],
      }),
    })).rejects.toMatchObject({ code: "needs_sgk_source" });

    expect(calls).toEqual([]);
    expect(await versionCount(seed.lessonId)).toBe(0);
  });
});
