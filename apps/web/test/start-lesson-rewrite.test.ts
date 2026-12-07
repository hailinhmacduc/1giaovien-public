import { describe, expect, it, vi } from "vitest";
import {
  InvalidLessonRewriteRequestError,
  lessonRewriteRequestHash,
  normalizeRewriteInstruction,
  startLessonRewrite,
} from "../lib/lessons/start-lesson-rewrite.js";

const ids = {
  organization: "11111111-1111-4111-8111-111111111111",
  user: "22222222-2222-4222-8222-222222222222",
  lesson: "33333333-3333-4333-8333-333333333333",
  version: "44444444-4444-4444-8444-444444444444",
  run: "55555555-5555-4555-8555-555555555555",
  action: "66666666-6666-4666-8666-666666666666",
};

function params(overrides: Partial<Parameters<typeof startLessonRewrite>[2]> = {}) {
  return {
    organizationId: ids.organization,
    userId: ids.user,
    lessonPlanId: ids.lesson,
    baseVersionId: ids.version,
    expectedRevision: 7,
    instruction: "  Làm phần khởi động ngắn hơn.  ",
    idempotencyKey: ids.action,
    ...overrides,
  };
}

function rpcDb(result: unknown) {
  const rpc = vi.fn(async (name: string, values: Record<string, unknown>) => {
    if (name === "create_lesson_rewrite_run" || name === "reserve_lesson_rewrite_run") return { data: result, error: null };
    if (name === "fail_lesson_ai_run_and_refund") return { data: { ok: true }, error: null };
    throw new Error(`unexpected RPC ${name}`);
  });
  return { rpc };
}

describe("startLessonRewrite", () => {
  it("queues one identity-only durable job after the DB creates the rewrite run", async () => {
    const requestHash = lessonRewriteRequestHash({
      lessonPlanId: ids.lesson,
      baseVersionId: ids.version,
      expectedRevision: 7,
      instruction: "Làm phần khởi động ngắn hơn.",
    });
    const db = rpcDb({ ok: true, duplicate: false, runId: ids.run, jobId: ids.run, status: "queued", requestHash });
    const add = vi.fn(async () => undefined);

    await expect(startLessonRewrite(db as never, { add, getJob: vi.fn() } as never, params()))
      .resolves.toEqual({ jobId: ids.run, duplicate: false });

    expect(db.rpc).toHaveBeenCalledWith("create_lesson_rewrite_run", {
      p_organization_id: ids.organization,
      p_user_id: ids.user,
      p_lesson_plan_id: ids.lesson,
      p_idempotency_key: `rewrite:${ids.lesson}:${ids.action}`,
      p_base_version_id: ids.version,
      p_expected_revision: 7,
      p_request_hash: requestHash,
      p_instruction: "Làm phần khởi động ngắn hơn.",
    });
    expect(add).toHaveBeenCalledWith("lesson.rewrite", {
      version: 1,
      jobId: ids.run,
      runId: ids.run,
      lessonPlanId: ids.lesson,
      organizationId: ids.organization,
      userId: ids.user,
    }, {
      jobId: ids.run,
      attempts: 3,
      backoff: { type: "exponential", delay: 5_000 },
      removeOnComplete: { age: 86_400, count: 10_000 },
      removeOnFail: { age: 604_800, count: 10_000 },
    });
  });

  it("uses the atomic quota-and-run RPC for a new billed action", async () => {
    const requestHash = lessonRewriteRequestHash({ lessonPlanId: ids.lesson, baseVersionId: ids.version, expectedRevision: 7, instruction: "Làm phần khởi động ngắn hơn." });
    const db = rpcDb({ ok: true, duplicate: false, runId: ids.run, jobId: ids.run, status: "queued", requestHash });
    const add = vi.fn(async () => undefined);

    await expect(startLessonRewrite(db as never, { add, getJob: vi.fn() } as never, params({ subscriptionId: "77777777-7777-4777-8777-777777777777" })))
      .resolves.toEqual({ jobId: ids.run, duplicate: false });

    expect(db.rpc).toHaveBeenCalledWith("reserve_lesson_rewrite_run", expect.objectContaining({
      p_subscription_id: "77777777-7777-4777-8777-777777777777",
      p_idempotency_key: `rewrite:${ids.lesson}:${ids.action}`,
      p_request_hash: requestHash,
    }));
  });

  it("reconciles a committed run when the atomic RPC response is lost", async () => {
    const requestHash = lessonRewriteRequestHash({ lessonPlanId: ids.lesson, baseVersionId: ids.version, expectedRevision: 7, instruction: "Làm phần khởi động ngắn hơn." });
    const transportError = { code: "NETWORK_ERROR", message: "response lost" };
    const rpc = vi.fn(async (name: string) => {
      if (name === "reserve_lesson_rewrite_run") return { data: null, error: transportError };
      if (name === "get_lesson_rewrite_replay") return {
        data: {
          ok: true,
          found: true,
          runId: ids.run,
          status: "queued",
          baseVersionId: ids.version,
          expectedRevision: 7,
          requestHash,
        },
        error: null,
      };
      throw new Error(`unexpected RPC ${name}`);
    });
    const add = vi.fn(async () => undefined);

    await expect(startLessonRewrite({ rpc } as never, { add, getJob: vi.fn(async () => undefined) } as never, params({ subscriptionId: "77777777-7777-4777-8777-777777777777" })))
      .resolves.toEqual({ jobId: ids.run, duplicate: true });
    expect(add).toHaveBeenCalledOnce();
  });

  it("surfaces the atomic RPC error when reconciliation confirms no run", async () => {
    const transportError = { code: "NETWORK_ERROR", message: "transaction unavailable" };
    const rpc = vi.fn(async (name: string) => {
      if (name === "reserve_lesson_rewrite_run") return { data: null, error: transportError };
      if (name === "get_lesson_rewrite_replay") return { data: { ok: true, found: false }, error: null };
      throw new Error(`unexpected RPC ${name}`);
    });
    const add = vi.fn();

    await expect(startLessonRewrite({ rpc } as never, { add, getJob: vi.fn() } as never, params({ subscriptionId: "77777777-7777-4777-8777-777777777777" })))
      .rejects.toBe(transportError);
    expect(add).not.toHaveBeenCalled();
  });

  it("does not requeue an existing terminal action", async () => {
    const requestHash = lessonRewriteRequestHash({ lessonPlanId: ids.lesson, baseVersionId: ids.version, expectedRevision: 7, instruction: "Làm phần khởi động ngắn hơn." });
    const db = rpcDb({ ok: true, duplicate: true, runId: ids.run, jobId: ids.run, status: "completed", requestHash });
    const add = vi.fn();

    await expect(startLessonRewrite(db as never, { add, getJob: vi.fn() } as never, params()))
      .resolves.toEqual({ jobId: ids.run, duplicate: true });
    expect(add).not.toHaveBeenCalled();
  });

  it("returns an already-present duplicate job without repairing the queue", async () => {
    const requestHash = lessonRewriteRequestHash({ lessonPlanId: ids.lesson, baseVersionId: ids.version, expectedRevision: 7, instruction: "Làm phần khởi động ngắn hơn." });
    const db = rpcDb({ ok: true, duplicate: true, runId: ids.run, jobId: ids.run, status: "queued", requestHash });
    const add = vi.fn();
    const getJob = vi.fn(async () => ({ id: ids.run }));

    await expect(startLessonRewrite(db as never, { add, getJob } as never, params()))
      .resolves.toEqual({ jobId: ids.run, duplicate: true });
    expect(getJob).toHaveBeenCalledWith(ids.run);
    expect(add).not.toHaveBeenCalled();
  });

  it("rejects a same idempotency key whose persisted request hash differs", async () => {
    const db = rpcDb({ ok: true, duplicate: true, runId: ids.run, jobId: ids.run, status: "queued", requestHash: "a".repeat(64) });
    const add = vi.fn();

    await expect(startLessonRewrite(db as never, { add, getJob: vi.fn() } as never, params()))
      .rejects.toMatchObject({ code: "idempotency_conflict" });
    expect(add).not.toHaveBeenCalled();
  });

  it("fails the run and refunds its linked quota when durable enqueue fails", async () => {
    const requestHash = lessonRewriteRequestHash({ lessonPlanId: ids.lesson, baseVersionId: ids.version, expectedRevision: 7, instruction: "Làm phần khởi động ngắn hơn." });
    const db = rpcDb({ ok: true, duplicate: false, runId: ids.run, jobId: ids.run, status: "queued", requestHash });
    const add = vi.fn(async () => { throw new Error("redis unavailable"); });

    await expect(startLessonRewrite(db as never, { add, getJob: vi.fn(async () => undefined) } as never, params()))
      .rejects.toThrow("redis unavailable");
    expect(db.rpc).toHaveBeenCalledWith("fail_lesson_ai_run_and_refund", {
      p_generation_run_id: ids.run,
      p_error_code: "provider_unavailable",
    });
  });

  it("does not terminalize a duplicate run when a repair enqueue fails and no job exists", async () => {
    const requestHash = lessonRewriteRequestHash({ lessonPlanId: ids.lesson, baseVersionId: ids.version, expectedRevision: 7, instruction: "Làm phần khởi động ngắn hơn." });
    const db = rpcDb({ ok: true, duplicate: true, runId: ids.run, jobId: ids.run, status: "queued", requestHash });
    const add = vi.fn(async () => { throw new Error("redis unavailable"); });

    await expect(startLessonRewrite(db as never, { add, getJob: vi.fn(async () => undefined) } as never, params()))
      .rejects.toThrow("redis unavailable");
    expect(db.rpc).not.toHaveBeenCalledWith("fail_lesson_ai_run_and_refund", expect.anything());
  });

  it("returns success when a duplicate repair add races with an existing stable job", async () => {
    const requestHash = lessonRewriteRequestHash({ lessonPlanId: ids.lesson, baseVersionId: ids.version, expectedRevision: 7, instruction: "Làm phần khởi động ngắn hơn." });
    const db = rpcDb({ ok: true, duplicate: true, runId: ids.run, jobId: ids.run, status: "queued", requestHash });
    const add = vi.fn(async () => { throw new Error("ambiguous redis timeout"); });
    const getJob = vi.fn()
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ id: ids.run });

    await expect(startLessonRewrite(db as never, { add, getJob } as never, params()))
      .resolves.toEqual({ jobId: ids.run, duplicate: true });
    expect(db.rpc).not.toHaveBeenCalledWith("fail_lesson_ai_run_and_refund", expect.anything());
  });
});

describe("rewrite request normalization", () => {
  it("trims a valid instruction and hashes its canonical action body", () => {
    expect(normalizeRewriteInstruction("  Rút gọn mục tiêu. ")).toBe("Rút gọn mục tiêu.");
    expect(lessonRewriteRequestHash({ lessonPlanId: ids.lesson, baseVersionId: ids.version, expectedRevision: 7, instruction: "Rút gọn mục tiêu." }))
      .toBe("dde40ec42cafa5209107e854f894dad52dc5466648702e2b92ba19cc8559dbf3");
  });

  it("rejects non-string and empty or oversized instructions before a rewrite action exists", () => {
    expect(() => normalizeRewriteInstruction(null)).toThrow(InvalidLessonRewriteRequestError);
    expect(() => normalizeRewriteInstruction(" \n ")).toThrow(InvalidLessonRewriteRequestError);
    expect(() => normalizeRewriteInstruction("a".repeat(2_001))).toThrow(InvalidLessonRewriteRequestError);
  });
});
