import { describe, expect, it, vi } from "vitest";
import { createFakeGateway, type AIGateway, type TaskAlias } from "@soanday/ai-contracts";
import { runAuthoringInteractiveAi } from "../src/jobs/run-authoring-interactive-ai.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORGANIZATION_ID = "22222222-2222-4222-8222-222222222222";
const WORKSHEET_ID = "33333333-3333-4333-8333-333333333333";
const SOURCE_REVISION_ID = "44444444-4444-4444-8444-444444444444";
const TARGET_REVISION_ID = "55555555-5555-4555-8555-555555555555";
const JOB_ID = "ai-authoring-66666666-6666-4666-8666-666666666666";

const settings = {
  sourceType: "LESSON_PLAN",
  lessonPlanVersionId: "77777777-7777-4777-8777-777777777777",
  worksheetType: "PRACTICE",
  targetMinutes: 15,
  questionRange: { min: 1, max: 4 },
  difficulty: "STANDARD",
  variantMode: "SINGLE",
  includeTeacherAnswer: true,
};

const sourceSnapshot = {
  sourceType: "LESSON_PLAN",
  source: {
    sourceType: "LESSON_PLAN",
    lessonPlanVersionId: settings.lessonPlanVersionId,
    title: "Phân số",
    grade: 4,
    subject: "Toán",
    durationMinutes: 45,
    objectives: ["LO-1"],
    activities: [{ id: "a1", title: "Khám phá", content: ["Phân số"], product: ["Câu trả lời"] }],
  },
  outcomeIds: ["LO-1"],
};

const document = {
  version: "1.0",
  metadata: { title: "Phân số", subject: "Toán", grade: 4, worksheet_type: "PRACTICE", target_minutes: 15, variant: null },
  sections: [{ id: "s1", title: "Luyện tập", purpose: "Củng cố", questions: [{ id: "q1", type: "short_answer", prompt: "Tính phân số", answer: "1/2", explanation: "Giải thích", difficulty: "APPLY", estimated_seconds: 30, learning_outcome_ids: ["LO-1"], points: 1, source_refs: [] }, { id: "q2", type: "short_answer", prompt: "So sánh phân số", answer: "=", explanation: "Giải thích", difficulty: "APPLY", estimated_seconds: 30, learning_outcome_ids: ["LO-1"], points: 1, source_refs: [] }] }],
  layout: { paper: "A4", target_pages: 1, student_name_field: true, class_field: true, show_vietnamese_ornament: true },
};

type Row = Record<string, unknown>;

/**
 * Postgres stores jsonb object keys sorted by key length then bytewise, so a
 * row read back never preserves the insertion order the worker sent.
 */
function jsonbKeyOrder(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(jsonbKeyOrder);
  if (!value || typeof value !== "object") return value;
  const entries = Object.keys(value as Row)
    .sort((left, right) => (left.length - right.length) || (left < right ? -1 : left > right ? 1 : 0))
    .map((key) => [key, jsonbKeyOrder((value as Row)[key])] as const);
  return Object.fromEntries(entries);
}

function mockDb(
  initial: { worksheet?: Row; revision?: Row } = {},
  options: { worksheetUpdateFailures?: number; reorderJsonbKeys?: boolean } = {},
) {
  const rows = {
    worksheets: initial.worksheet ? [structuredClone(initial.worksheet)] : [] as Row[],
    worksheet_revisions: initial.revision ? [structuredClone(initial.revision)] : [] as Row[],
  };
  const writes: Array<{ operation: string; table: string; value: Row }> = [];
  const usageRows: Row[] = [];
  let worksheetUpdateFailures = options.worksheetUpdateFailures ?? 0;
  const db = {
    rows,
    writes,
    usageRows,
    from(table: string) {
      if (table === "organization_members") {
        const chain: any = {};
        chain.select = () => chain;
        chain.eq = () => chain;
        chain.maybeSingle = async () => ({ data: { organization_id: ORGANIZATION_ID }, error: null });
        return chain;
      }
      if (table === "ai_usage_events") {
        return { insert: async (value: Row) => { usageRows.push(value); return { error: null }; } };
      }
      if (table !== "worksheets" && table !== "worksheet_revisions") throw new Error(`Unexpected table ${table}`);
      const state = { filters: [] as Array<[string, unknown]>, insert: undefined as Row | undefined, update: undefined as Row | undefined };
      const chain: any = {};
      chain.select = () => chain;
      chain.eq = (key: string, value: unknown) => { state.filters.push([key, value]); return chain; };
      chain.is = (key: string, value: unknown) => { state.filters.push([key, value]); return chain; };
      chain.insert = (value: Row) => { state.insert = value; return chain; };
      chain.update = (value: Row) => { state.update = value; return chain; };
      const matching = () => rows[table].find((row) => state.filters.every(([key, value]) => (
        value === null ? row[key] == null : row[key] === value
      ))) ?? null;
      const settle = () => {
        if (state.insert) {
          if (rows[table].some((row) => row.id === state.insert!.id)) return { data: null, error: { code: "23505" } };
          rows[table].push(options.reorderJsonbKeys
            ? jsonbKeyOrder(structuredClone(state.insert)) as Row
            : structuredClone(state.insert));
          writes.push({ operation: "insert", table, value: structuredClone(state.insert) });
          return { data: state.insert, error: null };
        }
        if (state.update) {
          if (table === "worksheets" && worksheetUpdateFailures > 0) {
            worksheetUpdateFailures -= 1;
            return { data: null, error: { code: "XX000", message: "transient_update_failure" } };
          }
          const row = matching();
          if (!row) return { data: null, error: null };
          Object.assign(row, state.update);
          writes.push({ operation: "update", table, value: structuredClone(state.update) });
          return { data: row, error: null };
        }
        return { data: matching(), error: null };
      };
      chain.maybeSingle = async () => settle();
      chain.single = async () => settle();
      return chain;
    },
  };
  return db;
}

function planJob() {
  return {
    version: 1,
    kind: "worksheet_plan",
    jobId: JOB_ID,
    userId: USER_ID,
    organizationId: ORGANIZATION_ID,
    context: { worksheetId: WORKSHEET_ID, revisionId: SOURCE_REVISION_ID, settings, sourceSnapshot },
  };
}

function rewriteJob(mode: "suggest" | "direct" = "suggest") {
  return {
    version: 1,
    kind: "worksheet_rewrite",
    jobId: JOB_ID,
    userId: USER_ID,
    organizationId: ORGANIZATION_ID,
    context: { worksheetId: WORKSHEET_ID, sourceRevisionId: SOURCE_REVISION_ID, targetRevisionId: TARGET_REVISION_ID, revisionNo: 2, questionId: "q1", instruction: "Viết rõ hơn", mode, sourceSnapshot, document },
  };
}

function existingWorksheet(currentRevisionId = SOURCE_REVISION_ID) {
  return {
    worksheet: { id: WORKSHEET_ID, organization_id: ORGANIZATION_ID, created_by_user_id: USER_ID, current_revision_id: currentRevisionId, status: "EDITING" },
    revision: { id: SOURCE_REVISION_ID, worksheet_id: WORKSHEET_ID, revision_no: 2, document },
  };
}

function rewrittenDocument() {
  const value = structuredClone(document);
  value.sections[0]!.questions[0]!.prompt = "Tính phân số (diễn đạt theo cách khác)";
  return value;
}

function persistedRewriteRow() {
  return {
    id: TARGET_REVISION_ID,
    worksheet_id: WORKSHEET_ID,
    revision_no: 3,
    parent_revision_id: SOURCE_REVISION_ID,
    origin: "AI",
    created_by_user_id: USER_ID,
    document: rewrittenDocument(),
  };
}

describe("authoring interactive AI worker", () => {
  it("persists a validated plan only after the model returns, using the exact prepared IDs", async () => {
    const db = mockDb();
    const events: string[] = [];
    const fake = createFakeGateway();
    const gateway: AIGateway = { generateStructured: async (...args: Parameters<AIGateway["generateStructured"]>) => { events.push("model"); return fake.generateStructured(...args); } };

    const result = await runAuthoringInteractiveAi(planJob(), { db: db as never, gateway });

    expect(events).toEqual(["model"]);
    expect(db.writes.slice(0, 2).map((write) => `${write.operation}:${write.table}`)).toEqual(["insert:worksheets", "insert:worksheet_revisions"]);
    expect(db.rows.worksheets[0]).toMatchObject({ id: WORKSHEET_ID, current_revision_id: SOURCE_REVISION_ID, status: "BLUEPRINT_READY" });
    expect(db.rows.worksheet_revisions[0]).toMatchObject({ id: SOURCE_REVISION_ID, worksheet_id: WORKSHEET_ID, revision_no: 1, origin: "AI" });
    expect(result).toMatchObject({ worksheetId: WORKSHEET_ID, revisionNo: 1, blueprint: { schemaVersion: "worksheet-blueprint-v1" } });
  });

  it("accepts its own persisted plan when Postgres returns jsonb columns with reordered keys", async () => {
    const db = mockDb({}, { reorderJsonbKeys: true });
    const gateway = createFakeGateway();

    const result = await runAuthoringInteractiveAi(planJob(), { db: db as never, gateway });

    expect(db.rows.worksheets[0]).toMatchObject({ id: WORKSHEET_ID, current_revision_id: SOURCE_REVISION_ID });
    expect(result).toMatchObject({ worksheetId: WORKSHEET_ID, revisionNo: 1 });
  });

  it("returns an idempotent completed plan without repeating the model or persistence", async () => {
    const db = mockDb();
    const gateway = createFakeGateway();
    const first = await runAuthoringInteractiveAi(planJob(), { db: db as never, gateway });
    const writesAfterFirst = db.writes.length;
    const secondGateway: AIGateway = { generateStructured: vi.fn() };

    await expect(runAuthoringInteractiveAi(planJob(), { db: db as never, gateway: secondGateway })).resolves.toEqual(first);
    expect(secondGateway.generateStructured).not.toHaveBeenCalled();
    expect(db.writes).toHaveLength(writesAfterFirst);
  });

  it("returns the one persisted canonical plan to concurrent duplicate deliveries with divergent model output", async () => {
    const db = mockDb();
    const fake = createFakeGateway();
    let arrived = 0;
    let release!: () => void;
    const bothGenerated = new Promise<void>((resolve) => { release = resolve; });
    const gateway = (purpose: string): AIGateway => ({
      async generateStructured<T>(alias: TaskAlias, input: unknown, schema: object): Promise<T> {
        const value = await fake.generateStructured<Record<string, unknown>>(alias, input, schema);
        const sections = value.sections as Array<Record<string, unknown>>;
        sections[0] = { ...sections[0], purpose };
        arrived += 1;
        if (arrived === 2) release();
        await bothGenerated;
        return value as T;
      },
    });

    const [first, second] = await Promise.all([
      runAuthoringInteractiveAi(planJob(), { db: db as never, gateway: gateway("Kết quả A") }),
      runAuthoringInteractiveAi(planJob(), { db: db as never, gateway: gateway("Kết quả B") }),
    ]);

    expect(first).toEqual(second);
    expect(first).toMatchObject({ blueprint: db.rows.worksheet_revisions[0]!.blueprint });
    expect(db.rows.worksheet_revisions).toHaveLength(1);
    expect(db.rows.worksheets[0]!.current_revision_id).toBe(SOURCE_REVISION_ID);
  });

  it("rejects an oversized plan result before creating worksheet rows", async () => {
    const db = mockDb();
    const fake = createFakeGateway();
    const gateway: AIGateway = {
      async generateStructured<T>(alias: TaskAlias, input: unknown, schema: object): Promise<T> {
        const value = await fake.generateStructured<Record<string, unknown>>(alias, input, schema);
        const sections = value.sections as Array<Record<string, unknown>>;
        sections[0] = { ...sections[0], purpose: "x".repeat(256 * 1024) };
        return value as T;
      },
    };

    await expect(runAuthoringInteractiveAi(planJob(), { db: db as never, gateway }))
      .rejects.toThrow("interactive_ai_error:invalid_ai_output");
    expect(db.writes.filter((write) => write.table === "worksheets" || write.table === "worksheet_revisions")).toEqual([]);
  });

  it("returns a rewrite suggestion without inserting or updating a worksheet revision", async () => {
    const db = mockDb(existingWorksheet());

    const result = await runAuthoringInteractiveAi(rewriteJob("suggest"), { db: db as never, gateway: createFakeGateway() });

    expect(result).toMatchObject({ revisionNo: 2, document: { version: "1.0" } });
    if (!("document" in result)) throw new Error("Expected a rewrite result");
    expect(db.writes.filter((write) => write.table === "worksheets" || write.table === "worksheet_revisions")).toEqual([]);
    expect(result.document.sections[0]!.questions[0]!.prompt).not.toBe("Tính phân số");
    expect(result.document.sections[0]!.questions[1]).toEqual(document.sections[0]!.questions[1]);
  });

  it.each([
    ["metadata", (value: typeof document) => { value.metadata.title = "Tiêu đề bị đổi"; }],
    ["layout", (value: typeof document) => { value.layout.class_field = false; }],
    ["section title", (value: typeof document) => { value.sections[0]!.title = "Phần bị đổi"; }],
    ["section purpose", (value: typeof document) => { value.sections[0]!.purpose = "Mục đích bị đổi"; }],
    ["target section membership", (value: typeof document) => {
      const [target, other] = value.sections[0]!.questions;
      value.sections = [
        { id: "s2", title: "Phần mới", purpose: "Mục đích mới", questions: [target!] },
        { id: "s1", title: "Luyện tập", purpose: "Củng cố", questions: [other!] },
      ];
    }],
  ])("rejects rewrite drift in %s before writes or success telemetry", async (_label, mutate) => {
    const db = mockDb(existingWorksheet());
    const fake = createFakeGateway();
    const gateway: AIGateway = {
      async generateStructured<T>(alias: TaskAlias, input: unknown, schema: object): Promise<T> {
        const value = await fake.generateStructured<typeof document>(alias, input, schema);
        mutate(value);
        return value as T;
      },
    };

    await expect(runAuthoringInteractiveAi(rewriteJob("direct"), { db: db as never, gateway }))
      .rejects.toThrow("interactive_ai_error:invalid_ai_output");
    expect(db.writes.filter((write) => write.table === "worksheets" || write.table === "worksheet_revisions")).toEqual([]);
    expect(db.usageRows.some((row) => row.success === true)).toBe(false);
  });

  it("reuses the exact persisted direct rewrite after a transient link failure", async () => {
    const db = mockDb(existingWorksheet(), { worksheetUpdateFailures: 1 });
    const fake = createFakeGateway();
    let modelCalls = 0;
    const gateway: AIGateway = {
      async generateStructured<T>(alias: TaskAlias, input: unknown, schema: object): Promise<T> {
        modelCalls += 1;
        const value = await fake.generateStructured<typeof document>(alias, input, schema);
        if (modelCalls > 1) value.sections[0]!.questions[0]!.prompt = "Kết quả khác ở lần gọi thứ hai";
        return value as T;
      },
    };

    await expect(runAuthoringInteractiveAi(rewriteJob("direct"), { db: db as never, gateway }))
      .rejects.toThrow("transient_update_failure");
    const persisted = db.rows.worksheet_revisions.find((row) => row.id === TARGET_REVISION_ID)?.document;
    expect(persisted).toBeTruthy();
    expect(db.rows.worksheets[0]!.current_revision_id).toBe(SOURCE_REVISION_ID);

    const result = await runAuthoringInteractiveAi(rewriteJob("direct"), { db: db as never, gateway });
    expect(modelCalls).toBe(1);
    expect(result).toMatchObject({ revisionNo: 3 });
    if (!("document" in result)) throw new Error("Expected a rewrite result");
    expect(result.document).toEqual(persisted);
    expect(db.rows.worksheets[0]!.current_revision_id).toBe(TARGET_REVISION_ID);
  });

  it.each([
    ["foreign lineage", (row: Row) => { row.parent_revision_id = "99999999-9999-4999-8999-999999999999"; }, "invalid_interactive_ai_job"],
    ["invalid schema", (row: Row) => { row.document = {}; }, "invalid_ai_output"],
    ["oversized result", (row: Row) => {
      const value = rewrittenDocument();
      value.sections[0]!.questions[0]!.prompt = "x".repeat(256 * 1024);
      row.document = value;
    }, "invalid_ai_output"],
  ])("rejects an existing target revision with %s before model or linking", async (_label, mutate, errorCode) => {
    const db = mockDb(existingWorksheet());
    const target = persistedRewriteRow();
    mutate(target);
    db.rows.worksheet_revisions.push(target);
    const gateway: AIGateway = { generateStructured: vi.fn() };

    await expect(runAuthoringInteractiveAi(rewriteJob("direct"), { db: db as never, gateway }))
      .rejects.toThrow(`interactive_ai_error:${errorCode}`);
    expect(gateway.generateStructured).not.toHaveBeenCalled();
    expect(db.writes.filter((write) => write.table === "worksheets")).toEqual([]);
  });

  it("persists a direct rewrite once and never overwrites a newer teacher revision", async () => {
    const db = mockDb(existingWorksheet());
    const result = await runAuthoringInteractiveAi(rewriteJob("direct"), { db: db as never, gateway: createFakeGateway() });
    expect(result).toMatchObject({ revisionNo: 3, document: { version: "1.0" } });
    expect(db.rows.worksheet_revisions).toContainEqual(expect.objectContaining({ id: TARGET_REVISION_ID, revision_no: 3, parent_revision_id: SOURCE_REVISION_ID, origin: "AI" }));
    expect(db.rows.worksheets[0]!.current_revision_id).toBe(TARGET_REVISION_ID);

    const staleDb = mockDb(existingWorksheet("99999999-9999-4999-8999-999999999999"));
    const gateway: AIGateway = { generateStructured: vi.fn() };
    await expect(runAuthoringInteractiveAi(rewriteJob("direct"), { db: staleDb as never, gateway })).rejects.toThrow("interactive_ai_error:revision_conflict");
    expect(gateway.generateStructured).not.toHaveBeenCalled();
    expect(staleDb.rows.worksheets[0]!.current_revision_id).toBe("99999999-9999-4999-8999-999999999999");
  });
});
