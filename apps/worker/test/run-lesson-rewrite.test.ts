import { UnrecoverableError } from "bullmq";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  LESSON_PLAN_V2_SCHEMA,
  type AIGateway,
  type GenerationUsage,
  type LessonPlanV2,
} from "@soanday/ai-contracts";
import type { LessonRewriteJobV1 } from "@soanday/domain";
import {
  handleLessonRewriteFailedEvent,
  runLessonRewrite,
} from "../src/jobs/run-lesson-rewrite.js";

const RUN_ID = "11111111-1111-4111-8111-111111111111";
const LESSON_ID = "22222222-2222-4222-8222-222222222222";
const ORG_ID = "33333333-3333-4333-8333-333333333333";
const USER_ID = "44444444-4444-4444-8444-444444444444";
const VERSION_ID = "55555555-5555-4555-8555-555555555555";
const NEW_VERSION_ID = "66666666-6666-4666-8666-666666666666";

const job: LessonRewriteJobV1 = {
  version: 1,
  jobId: RUN_ID,
  runId: RUN_ID,
  lessonPlanId: LESSON_ID,
  organizationId: ORG_ID,
  userId: USER_ID,
};

const current: LessonPlanV2 = {
  schemaVersion: "lesson-plan-v2",
  metadata: {
    title: "Phương trình đường thẳng",
    grade: 12,
    subject: "Toán",
    durationMinutes: 45,
    periods: 1,
    educationLevel: "upper_secondary",
    textbookLabel: "Kết nối tri thức",
  },
  objectives: {
    knowledge: ["Nêu được khái niệm vectơ chỉ phương."],
    competencies: {
      general: [{ name: "Tự học", text: "Chủ động hoàn thành nhiệm vụ." }],
      specific: [{ name: "Tư duy toán học", text: "Giải thích được cách làm." }],
    },
    qualities: [{ name: "Chăm chỉ", text: "Kiên trì thực hiện nhiệm vụ." }],
  },
  materials: { teacher: ["SGK"], students: ["Vở ghi"] },
  activities: [{
    id: "activity-1",
    title: "Khởi động",
    phase: "khoi_dong",
    durationMinutes: 45,
    objective: ["Kết nối kiến thức nền."],
    content: ["Nhắc lại khái niệm đường thẳng."],
    product: ["Câu trả lời ngắn."],
    organization: {
      transfer: ["GV nêu câu hỏi."],
      perform: ["HS suy nghĩ."],
      report: ["HS trả lời."],
      conclude: ["GV nhận xét."],
    },
    sourceRefs: ["T1"],
  }],
  citations: [{
    ref: "T1",
    sourceId: "77777777-7777-4777-8777-777777777777",
    chunkId: "88888888-8888-4888-8888-888888888888",
    pageStart: 10,
    pageEnd: 10,
  }],
  assumptions: ["Học sinh đã học vectơ."],
};

const sourceSnapshot = {
  grounding: {
    schemaVersion: "grounding-pack-v1",
    evidence: [{ ref: "T1", kind: "text" }],
  },
};

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function validCandidate(): LessonPlanV2 {
  const candidate = clone(current);
  candidate.objectives.knowledge = ["Diễn đạt rõ khái niệm vectơ chỉ phương."];
  candidate.activities[0]!.content = ["Kết nối kiến thức đường thẳng đã biết."];
  return candidate;
}

type ClaimResult = Record<string, unknown>;

function harness(options: {
  claim?: ClaimResult;
  gatewayResults?: Array<unknown | Error>;
  gatewayUsages?: GenerationUsage[];
  commitAck?: "success" | "error" | "unknown";
  qualityError?: Error;
} = {}) {
  const state = {
    status: "queued",
    versionId: null as string | null,
    refunds: 0,
    commits: [] as Array<Record<string, unknown>>,
    stages: [] as string[],
    usageEvents: [] as Array<Record<string, unknown>>,
  };
  const claim = options.claim ?? {
    ok: true,
    duplicate: false,
    runId: RUN_ID,
    lessonPlanId: LESSON_ID,
    organizationId: ORG_ID,
    userId: USER_ID,
    baseVersionId: VERSION_ID,
    expectedRevision: 7,
    requestHash: "a".repeat(64),
    instruction: "Viết hoạt động rõ hơn",
    workingContent: current,
    workingSchemaVersion: "lesson-plan-v2",
    sourceSnapshot,
  };
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
    if (name === "claim_lesson_rewrite_request") {
      if (state.versionId) {
        return { data: { ok: true, duplicate: true, versionId: state.versionId }, error: null };
      }
      if (claim.reason === "REVISION_CONFLICT" || claim.reason === "MEMBERSHIP_REQUIRED") {
        state.status = "failed";
        state.refunds = 1;
      }
      return { data: claim, error: null };
    }
    if (name === "commit_lesson_rewrite") {
      state.status = "completed";
      state.versionId = NEW_VERSION_ID;
      state.commits.push(args);
      if (options.commitAck === "error") {
        return { data: null, error: new Error("commit response lost") };
      }
      if (options.commitAck === "unknown") {
        return { data: { unexpected: true }, error: null };
      }
      return { data: { ok: true, duplicate: false, versionId: NEW_VERSION_ID, revision: 8 }, error: null };
    }
    if (name === "fail_lesson_ai_run_and_refund") {
      if (state.status !== "completed" && state.status !== "failed") {
        state.status = "failed";
        state.refunds += 1;
      }
      return {
        data: state.status === "completed"
          ? { ok: false, reason: "RUN_COMPLETED" }
          : { ok: true, refunded: state.refunds === 1 },
        error: null,
      };
    }
    throw new Error(`unexpected rpc ${name}`);
  });
  const insert = vi.fn(async (event: Record<string, unknown>) => {
    state.usageEvents.push(clone(event));
    return { error: null };
  });
  const db = {
    rpc,
    from: vi.fn((table: string) => {
      if (table === "ai_usage_events") return { insert };
      const chain = {
        update: vi.fn((value: { stage?: string }) => {
          if (value.stage) state.stages.push(value.stage);
          return chain;
        }),
        eq: vi.fn(async () => ({ error: null })),
      };
      return chain;
    }),
  };
  const results = [...(options.gatewayResults ?? [validCandidate()])];
  const usages = [...(options.gatewayUsages ?? [])];
  const gatewayWithUsage = {
    lastUsage: null as GenerationUsage | null,
    generateStructured: vi.fn(async () => {
      gatewayWithUsage.lastUsage = usages.shift() ?? null;
      const next = results.shift();
      if (next instanceof Error) throw next;
      return next;
    }),
  };
  const gateway = gatewayWithUsage as AIGateway & { lastUsage: GenerationUsage | null };
  const enqueueQuality = vi.fn(async () => {
    if (options.qualityError) throw options.qualityError;
  });
  return { state, db, gateway, enqueueQuality, rpc };
}

describe("runLessonRewrite", () => {
  beforeEach(() => vi.restoreAllMocks());

  it.each([
    ["malformed", { nope: true }, { ok: false, reason: "RUN_NOT_FOUND" }],
    ["foreign", job, { ok: false, reason: "RUN_IDENTITY_MISMATCH" }],
    ["stale", job, { ok: false, reason: "REVISION_CONFLICT" }],
  ])("rejects %s work before any gateway call", async (_label, raw, claim) => {
    const h = harness({ claim });
    await expect(runLessonRewrite(raw, { attemptsMade: 0, maxAttempts: 3 }, {
      db: h.db as never,
      gateway: h.gateway,
      enqueueQuality: h.enqueueQuality,
    })).rejects.toThrow();
    expect(h.gateway.generateStructured).not.toHaveBeenCalled();
  });

  it("calls writer with the real v2 schema and commits the canonical version", async () => {
    const candidate = validCandidate();
    const h = harness({ gatewayResults: [candidate] });
    const result = await runLessonRewrite(job, { attemptsMade: 0, maxAttempts: 3 }, {
      db: h.db as never,
      gateway: h.gateway,
      enqueueQuality: h.enqueueQuality,
    });

    expect(result).toEqual({ versionId: NEW_VERSION_ID });
    expect(h.gateway.generateStructured).toHaveBeenCalledWith(
      "writer",
      expect.objectContaining({ task: "rewrite_lesson_content", currentLesson: current }),
      LESSON_PLAN_V2_SCHEMA,
    );
    expect(h.state).toMatchObject({ status: "completed", versionId: NEW_VERSION_ID, refunds: 0 });
    expect(h.state.stages).toEqual(["generating", "validating"]);
    expect(h.state.commits[0]).toMatchObject({
      p_generation_run_id: RUN_ID,
      p_lesson_plan_id: LESSON_ID,
      p_expected_revision: 7,
      p_content: candidate,
      p_schema_version: "lesson-plan-v2",
    });
    expect(h.enqueueQuality).toHaveBeenCalledWith(NEW_VERSION_ID);
  });

  it("uses exactly one repair call after invalid output and commits a valid repair", async () => {
    const invalid = clone(current);
    invalid.metadata.title = "Model changed provenance";
    const h = harness({ gatewayResults: [invalid, validCandidate()] });

    await expect(runLessonRewrite(job, { attemptsMade: 0, maxAttempts: 3 }, {
      db: h.db as never, gateway: h.gateway, enqueueQuality: h.enqueueQuality,
    })).resolves.toEqual({ versionId: NEW_VERSION_ID });

    expect(h.gateway.generateStructured).toHaveBeenCalledTimes(2);
    expect(h.gateway.generateStructured).toHaveBeenNthCalledWith(
      2,
      "writer",
      expect.objectContaining({ repair: expect.objectContaining({ errors: ["metadata_changed"] }) }),
      LESSON_PLAN_V2_SCHEMA,
    );
    expect(h.state.status).toBe("completed");
  });

  it("records immutable per-call usage only as successful after that candidate validates", async () => {
    const invalid = clone(current);
    invalid.metadata.title = "Model changed provenance";
    const h = harness({
      gatewayResults: [invalid, validCandidate()],
      gatewayUsages: [
        {
          latencyMs: 101,
          promptTokens: 11,
          completionTokens: 12,
          totalTokens: 23,
          finishReason: "stop",
          providerLabel: "9router",
          resolvedModel: "writer-primary",
        },
        {
          latencyMs: 202,
          promptTokens: 21,
          completionTokens: 22,
          totalTokens: 43,
          finishReason: "stop",
          providerLabel: "deepseek",
          resolvedModel: "writer-fallback",
        },
      ],
    });

    await expect(runLessonRewrite(job, { attemptsMade: 0, maxAttempts: 3 }, {
      db: h.db as never, gateway: h.gateway, enqueueQuality: h.enqueueQuality,
    })).resolves.toEqual({ versionId: NEW_VERSION_ID });

    expect(h.state.usageEvents).toEqual([
      expect.objectContaining({ provider: "9router", input_tokens: 11, output_tokens: 12, success: false }),
      expect.objectContaining({ provider: "deepseek", input_tokens: 21, output_tokens: 22, success: true }),
    ]);
  });

  it.each(["error", "unknown"] as const)(
    "reconciles a persisted commit after a lost %s acknowledgement on the final attempt",
    async (commitAck) => {
      const h = harness({ commitAck });

      await expect(runLessonRewrite(job, { attemptsMade: 2, maxAttempts: 3 }, {
        db: h.db as never,
        gateway: h.gateway,
        enqueueQuality: h.enqueueQuality,
      })).resolves.toEqual({ versionId: NEW_VERSION_ID });

      expect(h.state).toMatchObject({ status: "completed", versionId: NEW_VERSION_ID, refunds: 0 });
      expect(h.rpc.mock.calls.filter(([name]) => name === "claim_lesson_rewrite_request")).toHaveLength(2);
      expect(h.rpc.mock.calls.filter(([name]) => name === "fail_lesson_ai_run_and_refund")).toHaveLength(0);
      expect(h.enqueueQuality).toHaveBeenCalledOnce();
      expect(h.enqueueQuality).toHaveBeenCalledWith(NEW_VERSION_ID);
    },
  );

  it("terminalizes and refunds once when the repair is still invalid", async () => {
    const invalid = clone(current);
    invalid.metadata.title = "Model changed provenance";
    const h = harness({ gatewayResults: [invalid, invalid] });

    await expect(runLessonRewrite(job, { attemptsMade: 0, maxAttempts: 3 }, {
      db: h.db as never, gateway: h.gateway, enqueueQuality: h.enqueueQuality,
    })).rejects.toThrow("invalid_ai_output");

    expect(h.gateway.generateStructured).toHaveBeenCalledTimes(2);
    expect(h.state).toMatchObject({ status: "failed", versionId: null, refunds: 1 });
    expect(h.state.usageEvents.map((event) => event.success)).toEqual([false, false]);
    expect(h.rpc.mock.calls.filter(([name]) => name === "fail_lesson_ai_run_and_refund")).toHaveLength(1);
  });

  it("throws a stable retryable code without refunding a transient first attempt", async () => {
    const providerError = Object.assign(new Error("raw upstream endpoint detail"), { status: 503 });
    const h = harness({ gatewayResults: [providerError] });

    await expect(runLessonRewrite(job, { attemptsMade: 0, maxAttempts: 3 }, {
      db: h.db as never, gateway: h.gateway, enqueueQuality: h.enqueueQuality,
    })).rejects.toThrow("provider_unavailable");
    expect(h.state).toMatchObject({ status: "queued", refunds: 0 });
    expect(h.state.usageEvents).toEqual([expect.objectContaining({ success: false })]);
  });

  it.each([
    ["final attempt", Object.assign(new Error("upstream unavailable"), { status: 503 }), { attemptsMade: 2, maxAttempts: 3 }],
    ["unrecoverable error", new UnrecoverableError("provider rejected permanently"), { attemptsMade: 0, maxAttempts: 3 }],
  ])("terminalizes and refunds once on %s", async (_label, error, execution) => {
    const h = harness({ gatewayResults: [error] });
    await expect(runLessonRewrite(job, execution, {
      db: h.db as never, gateway: h.gateway, enqueueQuality: h.enqueueQuality,
    })).rejects.toThrow();
    expect(h.state).toMatchObject({ status: "failed", refunds: 1 });
    expect(h.rpc.mock.calls.filter(([name]) => name === "fail_lesson_ai_run_and_refund")).toHaveLength(1);
  });

  it("keeps the committed result when quality enqueue fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const h = harness({ qualityError: new Error("redis detail") });
    await expect(runLessonRewrite(job, { attemptsMade: 0, maxAttempts: 3 }, {
      db: h.db as never, gateway: h.gateway, enqueueQuality: h.enqueueQuality,
    })).resolves.toEqual({ versionId: NEW_VERSION_ID });
    expect(h.state).toMatchObject({ status: "completed", versionId: NEW_VERSION_ID, refunds: 0 });
  });

  it("returns a duplicate committed version without another model call", async () => {
    const h = harness({ claim: { ok: true, duplicate: true, versionId: NEW_VERSION_ID } });
    await expect(runLessonRewrite(job, { attemptsMade: 0, maxAttempts: 3 }, {
      db: h.db as never, gateway: h.gateway, enqueueQuality: h.enqueueQuality,
    })).resolves.toEqual({ versionId: NEW_VERSION_ID });
    expect(h.gateway.generateStructured).not.toHaveBeenCalled();
    expect(h.state.refunds).toBe(0);
  });
});

describe("lesson rewrite Bull terminal settlement", () => {
  it("uses the trusted Bull job id to settle a malformed payload terminally", async () => {
    const h = harness();
    let processingError: unknown;
    try {
      await runLessonRewrite({ malformed: true }, { attemptsMade: 0, maxAttempts: 3 }, {
        db: h.db as never,
        gateway: h.gateway,
        enqueueQuality: h.enqueueQuality,
      });
    } catch (error) {
      processingError = error;
    }

    await handleLessonRewriteFailedEvent(
      { id: RUN_ID, attemptsMade: 1, opts: { attempts: 3 } },
      processingError,
      { db: h.db as never },
    );
    expect(h.state).toMatchObject({ status: "failed", refunds: 1 });
  });

  it("settles only a final, unrecoverable, or exhausted-stall failure", async () => {
    const h = harness();
    await handleLessonRewriteFailedEvent(
      { id: RUN_ID, attemptsMade: 1, opts: { attempts: 3 } },
      new Error("provider unavailable"),
      { db: h.db as never },
    );
    expect(h.state.refunds).toBe(0);

    await handleLessonRewriteFailedEvent(
      { id: RUN_ID, attemptsMade: 1, opts: { attempts: 3 } },
      new Error("job stalled more than allowable limit"),
      { db: h.db as never },
    );
    expect(h.state.refunds).toBe(1);
  });

  it("cannot refund a run whose version already committed", async () => {
    const h = harness();
    h.state.status = "completed";
    h.state.versionId = NEW_VERSION_ID;
    await handleLessonRewriteFailedEvent(
      { id: RUN_ID, attemptsMade: 3, opts: { attempts: 3 } },
      new Error("late failure"),
      { db: h.db as never },
    );
    expect(h.state).toMatchObject({ status: "completed", refunds: 0, versionId: NEW_VERSION_ID });
  });

  it("reconciles a valid failed job to its persisted version and enqueues quality", async () => {
    const h = harness();
    h.state.status = "completed";
    h.state.versionId = NEW_VERSION_ID;

    await handleLessonRewriteFailedEvent(
      { id: RUN_ID, data: job, attemptsMade: 3, opts: { attempts: 3 } },
      new Error("commit acknowledgement lost"),
      { db: h.db as never, enqueueQuality: h.enqueueQuality },
    );

    expect(h.rpc.mock.calls.filter(([name]) => name === "fail_lesson_ai_run_and_refund")).toHaveLength(0);
    expect(h.enqueueQuality).toHaveBeenCalledOnce();
    expect(h.enqueueQuality).toHaveBeenCalledWith(NEW_VERSION_ID);
    expect(h.state).toMatchObject({ status: "completed", refunds: 0, versionId: NEW_VERSION_ID });
  });
});
