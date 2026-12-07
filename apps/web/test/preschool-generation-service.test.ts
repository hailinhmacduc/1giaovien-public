import { describe, expect, it, vi } from "vitest";
import { requestPreschoolGeneration } from "../lib/preschool/generation.js";

const userId = "11111111-1111-4111-8111-111111111111";
const runId = "22222222-2222-4222-8222-222222222222";
const planId = runId;
const input = {
  topic: "Lá cây",
  ageGroup: "4-5" as const,
  kind: "activity" as const,
  domain: "cognitive" as const,
  durationMinutes: 25,
  objectives: "Quan sát lá.",
  materials: "Lá lớn.",
  notes: "",
  programFramework: "current-vietnam-preschool" as const,
  className: "",
  expectedOutcomes: "",
  childContext: "",
  organization: "",
  safetyAndInclusion: "",
  localRequirements: "",
};
const queuedRow = {
  id: runId,
  plan_id: planId,
  user_id: userId,
  input,
  status: "queued",
  result: null,
  error: null,
  source: "fake",
  expires_at: "2099-09-13T14:00:00.000Z",
};
const draft = {
  title: "Lá cây",
  ageGroup: "4-5",
  kind: "activity",
  scheduledDate: null,
  scheduledTime: null,
  content: {
    schemaVersion: "preschool-plan-v1",
    theme: "Lá cây",
    domain: "cognitive",
    durationMinutes: 25,
    objectives: "Quan sát lá.",
    preparation: "Lá lớn.",
    steps: [{ title: "Quan sát", description: "Trẻ quan sát." }],
    observations: "Ghi nhận hứng thú.",
  },
};

function query(data: unknown) {
  const chain = {
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    maybeSingle: vi.fn(async () => ({ data, error: null })),
  };
  return chain;
}

describe("preschool generation service", () => {
  it("returns the same terminal result without entitlement or enqueue", async () => {
    const entitlement = vi.fn();
    const add = vi.fn();
    const getJob = vi.fn();
    const result = await requestPreschoolGeneration(
      { userDb: {} as never, userId, runId, input },
      {
        serviceDb: { from: vi.fn(() => query({ ...queuedRow, status: "completed", result: draft })) } as never,
        assertEntitlement: entitlement,
        queue: { getJob, add } as never,
        now: () => new Date("2026-09-13T13:00:00.000Z"),
      },
    );
    expect(result).toMatchObject({ id: runId, status: "completed", result: { title: "Lá cây" } });
    expect(entitlement).not.toHaveBeenCalled();
    expect(getJob).not.toHaveBeenCalled();
    expect(add).not.toHaveBeenCalled();
  });

  it("rejects changed input before entitlement and quota reservation", async () => {
    const entitlement = vi.fn();
    await expect(requestPreschoolGeneration(
      { userDb: {} as never, userId, runId, input: { ...input, topic: "Khác" } },
      {
        serviceDb: { from: vi.fn(() => query(queuedRow)) } as never,
        assertEntitlement: entitlement,
        queue: { getJob: vi.fn(), add: vi.fn() } as never,
        now: () => new Date("2026-09-13T13:00:00.000Z"),
      },
    )).rejects.toMatchObject({ code: "preschool_generation_conflict" });
    expect(entitlement).not.toHaveBeenCalled();
  });

  it("reserves then enqueues an identity-only stable job", async () => {
    const rpc = vi.fn(async (name: string) => name === "preschool_generation_reserve"
      ? { data: queuedRow, error: null }
      : { data: null, error: null });
    const add = vi.fn(async () => ({}));
    const entitlement = vi.fn(async () => ({ subscription: { id: "33333333-3333-4333-8333-333333333333" } }));
    await requestPreschoolGeneration(
      { userDb: {} as never, userId, runId, input },
      {
        serviceDb: { from: vi.fn(() => query(null)), rpc } as never,
        assertEntitlement: entitlement,
        queue: { getJob: vi.fn(), add } as never,
        now: () => new Date("2026-09-13T13:00:00.000Z"),
      },
    );
    expect(rpc).toHaveBeenCalledWith("preschool_generation_reserve", expect.objectContaining({ p_run_id: runId, p_user_id: userId, p_input: input }));
    expect(add).toHaveBeenCalledWith("preschool.generate", { runId }, {
      jobId: runId,
      attempts: 3,
      backoff: { type: "exponential", delay: 5000 },
      removeOnComplete: { age: 86_400, count: 10_000 },
      removeOnFail: { age: 604_800, count: 10_000 },
    });
  });

  it("returns the durable plan identity created with the generation run", async () => {
    const rpc = vi.fn(async (name: string) => name === "preschool_generation_reserve"
      ? { data: queuedRow, error: null }
      : { data: null, error: null });
    const result = await requestPreschoolGeneration(
      { userDb: {} as never, userId, runId, input },
      {
        serviceDb: { from: vi.fn(() => query(null)), rpc } as never,
        assertEntitlement: vi.fn(async () => ({ subscription: { id: "33333333-3333-4333-8333-333333333333" } })),
        queue: { getJob: vi.fn(async () => null), add: vi.fn(async () => ({})) } as never,
        now: () => new Date("2026-09-13T13:00:00.000Z"),
      },
    );
    expect(result.planId).toBe(planId);
  });

  it("settles/refunds a reserved run when enqueue fails", async () => {
    const rpc = vi.fn(async (name: string) => name === "preschool_generation_reserve"
      ? { data: queuedRow, error: null }
      : { data: { ...queuedRow, status: "failed", error: "enqueue_failed" }, error: null });
    const result = await requestPreschoolGeneration(
      { userDb: {} as never, userId, runId, input },
      {
        serviceDb: { from: vi.fn(() => query(null)), rpc } as never,
        assertEntitlement: vi.fn(async () => ({ subscription: { id: "33333333-3333-4333-8333-333333333333" } })),
        queue: { getJob: vi.fn(), add: vi.fn(async () => { throw new Error("redis down"); }) } as never,
        now: () => new Date("2026-09-13T13:00:00.000Z"),
      },
    );
    expect(rpc).toHaveBeenLastCalledWith("preschool_generation_settle", {
      p_run_id: runId,
      p_status: "failed",
      p_result: null,
      p_error: "enqueue_failed",
    });
    expect(result).toMatchObject({ status: "failed", error: "enqueue_failed" });
  });
});
