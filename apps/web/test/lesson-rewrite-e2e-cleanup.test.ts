import { describe, expect, it, vi } from "vitest";

import {
  acquireLessonRewriteE2eQueueOwnership,
  cleanupLessonRewriteE2eResources,
  lessonRewriteE2eQueuePrefix,
} from "../e2e/lesson-rewrite-fixture.js";

const LESSON_ID = "11111111-1111-4111-8111-111111111111";
const ORGANIZATION_ID = "22222222-2222-4222-8222-222222222222";
const E2E_RUN_ID = "33333333-3333-4333-8333-333333333333";
const OWNER_TOKEN = "44444444-4444-4444-8444-444444444444";
const OTHER_OWNER_TOKEN = "55555555-5555-4555-8555-555555555555";
const OTHER_LESSON_ID = "66666666-6666-4666-8666-666666666666";
const TARGET_RUN_ID = "77777777-7777-4777-8777-777777777777";
const OTHER_RUN_ID = "88888888-8888-4888-8888-888888888888";
const QUEUE_PREFIX = `lesson-rewrite-e2e-${E2E_RUN_ID}`;
const OWNERSHIP_KEY = `${QUEUE_PREFIX}:__owner__`;
const OWNERSHIP = { e2eRunId: E2E_RUN_ID, ownerToken: OWNER_TOKEN, ownershipKey: OWNERSHIP_KEY };
type SelectValue = { data: Array<Record<string, unknown>> | null; error: { message: string } | null };

function exactLessonAdmin(options: { deleteError?: string; retainLesson?: boolean } = {}) {
  let lessonExists = true;
  const deleteFilters: Array<[string, string]> = [];
  return {
    get lessonExists() { return lessonExists; },
    deleteFilters,
    from: vi.fn((table: string) => {
      if (table === "generation_runs") {
        return {
          delete: () => {
            throw new Error("unexpected generation run delete");
          },
          select: () => {
            const query = {
              eq: () => query,
              maybeSingle: async () => ({ data: null, error: null }),
              then: <T>(resolve: (value: SelectValue) => T | PromiseLike<T>) => Promise.resolve<SelectValue>({ data: [], error: null }).then(resolve),
            };
            return query;
          },
        };
      }
      if (table !== "lesson_plans") throw new Error(`unexpected table ${table}`);
      return {
        delete: () => {
          const query = {
            eq: (column: string, value: string) => {
              deleteFilters.push([column, value]);
              return query;
            },
            then: <T>(resolve: (value: { error: { message: string } | null }) => T | PromiseLike<T>) => {
              if (!options.deleteError && !options.retainLesson) lessonExists = false;
              return Promise.resolve({ error: options.deleteError ? { message: options.deleteError } : null }).then(resolve);
            },
          };
          return query;
        },
        select: () => {
          const query = {
            eq: () => query,
            maybeSingle: async () => ({ data: lessonExists ? { id: LESSON_ID } : null, error: null }),
            then: <T>(resolve: (value: SelectValue) => T | PromiseLike<T>) => Promise.resolve<SelectValue>({ data: lessonExists ? [{ id: LESSON_ID }] : [], error: null }).then(resolve),
          };
          return query;
        },
      };
    }),
  };
}

function relationalLessonAdmin(options: { generationRunDeleteError?: string } = {}) {
  const tables: Record<string, Array<Record<string, string>>> = {
    lesson_plans: [
      { id: LESSON_ID, organization_id: ORGANIZATION_ID },
      { id: OTHER_LESSON_ID, organization_id: ORGANIZATION_ID },
    ],
    generation_runs: [
      { id: TARGET_RUN_ID, lesson_plan_id: LESSON_ID, organization_id: ORGANIZATION_ID },
      { id: OTHER_RUN_ID, lesson_plan_id: OTHER_LESSON_ID, organization_id: ORGANIZATION_ID },
    ],
    lesson_rewrite_requests: [
      { id: TARGET_RUN_ID, generation_run_id: TARGET_RUN_ID },
      { id: OTHER_RUN_ID, generation_run_id: OTHER_RUN_ID },
    ],
  };
  const deleteOperations: Array<{ table: string; filters: Array<[string, string]> }> = [];

  const matchingRows = (table: string, filters: Array<[string, string]>) => (tables[table] ?? [])
    .filter((row) => filters.every(([column, value]) => row[column] === value));

  return {
    deleteOperations,
    ids(table: string) { return (tables[table] ?? []).map(({ id }) => id!); },
    from: vi.fn((table: string) => ({
      delete: () => {
        const filters: Array<[string, string]> = [];
        const query = {
          eq: (column: string, value: string) => {
            filters.push([column, value]);
            return query;
          },
          then: <T>(resolve: (value: { error: { message: string } | null }) => T | PromiseLike<T>) => {
            deleteOperations.push({ table, filters: [...filters] });
            if (table === "generation_runs" && options.generationRunDeleteError) {
              return Promise.resolve({ error: { message: options.generationRunDeleteError } }).then(resolve);
            }
            const matched = matchingRows(table, filters);
            if (table === "lesson_plans") {
              const blocked = matched.some((lesson) => tables.generation_runs!.some((run) => (
                run.lesson_plan_id === lesson.id
                && tables.lesson_rewrite_requests!.some((request) => request.generation_run_id === run.id)
              )));
              if (blocked) {
                return Promise.resolve({ error: { message: "lesson_plan_versions is still referenced by lesson_rewrite_requests_base_version_id_fkey" } }).then(resolve);
              }
            }
            const matchedIds = new Set(matched.map(({ id }) => id));
            tables[table] = (tables[table] ?? []).filter(({ id }) => !matchedIds.has(id));
            if (table === "generation_runs") {
              tables.lesson_rewrite_requests = tables.lesson_rewrite_requests!.filter(({ generation_run_id }) => !matchedIds.has(generation_run_id));
            }
            return Promise.resolve({ error: null }).then(resolve);
          },
        };
        return query;
      },
      select: (_columns: string) => {
        const filters: Array<[string, string]> = [];
        const query = {
          eq: (column: string, value: string) => {
            filters.push([column, value]);
            return query;
          },
          maybeSingle: async () => ({ data: matchingRows(table, filters)[0] ?? null, error: null }),
          then: <T>(resolve: (value: SelectValue) => T | PromiseLike<T>) => Promise
            .resolve<SelectValue>({ data: matchingRows(table, filters), error: null })
            .then(resolve),
        };
        return query;
      },
    })),
  };
}

function healthyQueueResources() {
  const queue = {
    resume: vi.fn(async () => undefined),
    pause: vi.fn(async () => undefined),
    obliterate: vi.fn(async () => undefined),
    getJobCounts: vi.fn(async () => ({ waiting: 0, active: 0, failed: 0 } as Record<string, number>)),
    toKey: vi.fn((kind: string) => `${QUEUE_PREFIX}:lesson.rewrite:${kind}`),
    close: vi.fn(async () => undefined),
  };
  const redis = {
    status: "ready",
    get: vi.fn(async () => OWNER_TOKEN),
    eval: vi.fn(async () => 1),
    scan: vi.fn(async () => ["0", []] as [string, string[]]),
    quit: vi.fn(async () => { redis.status = "end"; }),
    disconnect: vi.fn(),
  };
  return { queue, redis };
}

describe("lesson rewrite browser fixture cleanup", () => {
  it.each([
    { redisUrl: "redis://127.0.0.1:6379/0", queuePrefix: QUEUE_PREFIX, reason: "database 15" },
    { redisUrl: "redis://127.0.0.1:6379/15", queuePrefix: "bull", reason: "isolated lesson-rewrite-e2e" },
    { redisUrl: "redis://127.0.0.1:6379/15", queuePrefix: "lesson-rewrite-e2e-test", reason: "static prefix" },
  ])("refuses a non-isolated Redis target before touching queue or lesson: $reason", async ({ redisUrl, queuePrefix }) => {
    const queue = {
      resume: vi.fn(),
      pause: vi.fn(),
      obliterate: vi.fn(),
      getJobCounts: vi.fn(),
      toKey: vi.fn((kind: string) => `${queuePrefix}:lesson.rewrite:${kind}`),
      close: vi.fn(),
    };
    const redis = {
      status: "ready",
      get: vi.fn(async () => OWNER_TOKEN),
      eval: vi.fn(async () => 1),
      scan: vi.fn(),
      quit: vi.fn(),
      disconnect: vi.fn(),
    };
    const admin = exactLessonAdmin();

    await expect(cleanupLessonRewriteE2eResources({
      admin,
      lessonPlanId: LESSON_ID,
      organizationId: ORGANIZATION_ID,
      ownership: OWNERSHIP,
      queue,
      queueWasPaused: false,
      queuePrefix,
      redis,
      redisUrl,
    })).rejects.toThrow();

    expect(queue.pause).not.toHaveBeenCalled();
    expect(queue.obliterate).not.toHaveBeenCalled();
    expect(redis.scan).not.toHaveBeenCalled();
    expect(admin.deleteFilters).toEqual([]);
    expect(admin.lessonExists).toBe(true);
  });

  it("derives one exact queue prefix from the shared Playwright run UUID", () => {
    expect(lessonRewriteE2eQueuePrefix(E2E_RUN_ID)).toBe(QUEUE_PREFIX);
    expect(() => lessonRewriteE2eQueuePrefix("reused-static-run")).toThrow(/UUID/u);
  });

  it("allows only one concurrent owner to claim a run namespace", async () => {
    let storedOwner: string | null = null;
    const redis = {
      set: vi.fn(async (_key: string, value: string) => {
        if (storedOwner) return null;
        storedOwner = value;
        return "OK";
      }),
      get: vi.fn(async () => storedOwner),
    };

    await expect(acquireLessonRewriteE2eQueueOwnership({
      e2eRunId: E2E_RUN_ID,
      ownerToken: OWNER_TOKEN,
      queuePrefix: QUEUE_PREFIX,
      redis,
    })).resolves.toEqual(OWNERSHIP);
    await expect(acquireLessonRewriteE2eQueueOwnership({
      e2eRunId: E2E_RUN_ID,
      ownerToken: OTHER_OWNER_TOKEN,
      queuePrefix: QUEUE_PREFIX,
      redis,
    })).rejects.toThrow(/already owned/u);
    expect(redis.set).toHaveBeenNthCalledWith(1, OWNERSHIP_KEY, OWNER_TOKEN, "PX", 600_000, "NX");
    expect(redis.set).toHaveBeenNthCalledWith(2, OWNERSHIP_KEY, OTHER_OWNER_TOKEN, "PX", 600_000, "NX");
    expect(storedOwner).toBe(OWNER_TOKEN);
  });

  it("rejects an ownership mismatch before queue mutation but still closes resources and deletes the exact lesson", async () => {
    const queue = {
      resume: vi.fn(),
      pause: vi.fn(),
      obliterate: vi.fn(),
      getJobCounts: vi.fn(),
      toKey: vi.fn((kind: string) => `${QUEUE_PREFIX}:lesson.rewrite:${kind}`),
      close: vi.fn(async () => undefined),
    };
    const redis = {
      status: "ready",
      get: vi.fn(async () => OTHER_OWNER_TOKEN),
      eval: vi.fn(),
      scan: vi.fn(),
      quit: vi.fn(async () => undefined),
      disconnect: vi.fn(),
    };
    const admin = exactLessonAdmin();

    await expect(cleanupLessonRewriteE2eResources({
      admin,
      lessonPlanId: LESSON_ID,
      organizationId: ORGANIZATION_ID,
      ownership: OWNERSHIP,
      queue,
      queueWasPaused: false,
      queuePrefix: QUEUE_PREFIX,
      redis,
      redisUrl: "redis://127.0.0.1:6379/15",
    })).rejects.toMatchObject({
      errors: expect.arrayContaining([
        expect.objectContaining({ message: expect.stringMatching(/ownership/u) }),
      ]),
    });

    expect(queue.pause).not.toHaveBeenCalled();
    expect(queue.obliterate).not.toHaveBeenCalled();
    expect(redis.scan).not.toHaveBeenCalled();
    expect(redis.eval).not.toHaveBeenCalled();
    expect(queue.close).toHaveBeenCalledTimes(1);
    expect(redis.quit).toHaveBeenCalledTimes(1);
    expect(redis.disconnect).toHaveBeenCalledTimes(1);
    expect(admin.lessonExists).toBe(false);
  });

  it("resumes, obliterates and verifies only its isolated queue before deleting the exact lesson", async () => {
    let paused = true;
    let closed = false;
    let redisClosed = false;
    let keys = [`${QUEUE_PREFIX}:lesson.rewrite:wait`];
    let counts: Record<string, number> = { waiting: 1, active: 0, failed: 1 };
    const queue = {
      resume: vi.fn(async () => { paused = false; }),
      pause: vi.fn(async () => { paused = true; }),
      obliterate: vi.fn(async ({ force }: { force: boolean }) => {
        if (!paused || !force) throw new Error("queue must be force-paused");
        keys = [];
        counts = { waiting: 0, active: 0, failed: 0 };
      }),
      getJobCounts: vi.fn(async () => counts),
      toKey: vi.fn((kind: string) => `${QUEUE_PREFIX}:lesson.rewrite:${kind}`),
      close: vi.fn(async () => { closed = true; }),
    };
    const redis = {
      status: "ready",
      get: vi.fn(async () => OWNER_TOKEN),
      eval: vi.fn(async () => 1),
      scan: vi.fn(async () => ["0", keys] as [string, string[]]),
      quit: vi.fn(async () => { redisClosed = true; redis.status = "end"; }),
      disconnect: vi.fn(),
    };
    const admin = exactLessonAdmin();

    await cleanupLessonRewriteE2eResources({
      admin,
      lessonPlanId: LESSON_ID,
      organizationId: ORGANIZATION_ID,
      ownership: OWNERSHIP,
      queue,
      queueWasPaused: true,
      queuePrefix: QUEUE_PREFIX,
      redis,
      redisUrl: "redis://127.0.0.1:6379/15",
    });

    expect(queue.resume).toHaveBeenCalledTimes(1);
    expect(queue.obliterate).toHaveBeenCalledWith({ force: true });
    expect(counts).toEqual({ waiting: 0, active: 0, failed: 0 });
    expect(keys).toEqual([]);
    expect(redis.eval).toHaveBeenCalledWith(expect.any(String), 1, OWNERSHIP_KEY, OWNER_TOKEN);
    expect(closed).toBe(true);
    expect(redisClosed).toBe(true);
    expect(admin.lessonExists).toBe(false);
    expect(admin.deleteFilters).toEqual([["id", LESSON_ID], ["organization_id", ORGANIZATION_ID]]);
  });

  it("deletes only exact lesson runs before the lesson and retains unrelated run scope", async () => {
    const admin = relationalLessonAdmin();
    const { queue, redis } = healthyQueueResources();

    await cleanupLessonRewriteE2eResources({
      admin,
      lessonPlanId: LESSON_ID,
      organizationId: ORGANIZATION_ID,
      ownership: OWNERSHIP,
      queue,
      queueWasPaused: false,
      queuePrefix: QUEUE_PREFIX,
      redis,
      redisUrl: "redis://127.0.0.1:6379/15",
    });

    expect(admin.ids("lesson_rewrite_requests")).toEqual([OTHER_RUN_ID]);
    expect(admin.ids("generation_runs")).toEqual([OTHER_RUN_ID]);
    expect(admin.ids("lesson_plans")).toEqual([OTHER_LESSON_ID]);
    expect(admin.deleteOperations).toEqual([
      { table: "generation_runs", filters: [["id", TARGET_RUN_ID], ["lesson_plan_id", LESSON_ID], ["organization_id", ORGANIZATION_ID]] },
      { table: "lesson_plans", filters: [["id", LESSON_ID], ["organization_id", ORGANIZATION_ID]] },
    ]);
  });

  it("retains the exact lesson when its dependent run cannot be deleted", async () => {
    const admin = relationalLessonAdmin({ generationRunDeleteError: "run delete failed" });
    const { queue, redis } = healthyQueueResources();

    await expect(cleanupLessonRewriteE2eResources({
      admin,
      lessonPlanId: LESSON_ID,
      organizationId: ORGANIZATION_ID,
      ownership: OWNERSHIP,
      queue,
      queueWasPaused: false,
      queuePrefix: QUEUE_PREFIX,
      redis,
      redisUrl: "redis://127.0.0.1:6379/15",
    })).rejects.toMatchObject({
      errors: expect.arrayContaining([
        expect.objectContaining({ message: expect.stringContaining("run delete failed") }),
      ]),
    });

    expect(admin.ids("lesson_plans")).toEqual([LESSON_ID, OTHER_LESSON_ID]);
    expect(admin.ids("generation_runs")).toEqual([TARGET_RUN_ID, OTHER_RUN_ID]);
    expect(admin.ids("lesson_rewrite_requests")).toEqual([TARGET_RUN_ID, OTHER_RUN_ID]);
    expect(admin.deleteOperations).toEqual([
      { table: "generation_runs", filters: [["id", TARGET_RUN_ID], ["lesson_plan_id", LESSON_ID], ["organization_id", ORGANIZATION_ID]] },
    ]);
  });

  it("continues every independent cleanup step and aggregates failures", async () => {
    const attempted: string[] = [];
    const queue = {
      resume: vi.fn(async () => { attempted.push("resume"); throw new Error("resume failed"); }),
      pause: vi.fn(async () => { attempted.push("pause"); }),
      obliterate: vi.fn(async () => { attempted.push("obliterate"); throw new Error("obliterate failed"); }),
      getJobCounts: vi.fn(async () => { attempted.push("counts"); return { waiting: 1 }; }),
      toKey: vi.fn(() => `${QUEUE_PREFIX}:lesson.rewrite:*`),
      close: vi.fn(async () => { attempted.push("queue-close"); throw new Error("queue close failed"); }),
    };
    const redis = {
      status: "ready",
      get: vi.fn(async () => { attempted.push("ownership-get"); return OWNER_TOKEN; }),
      eval: vi.fn(async () => { attempted.push("ownership-release"); return 1; }),
      scan: vi.fn(async () => { attempted.push("scan"); return ["0", [`${QUEUE_PREFIX}:lesson.rewrite:wait`]] as [string, string[]]; }),
      quit: vi.fn(async () => { attempted.push("redis-quit"); throw new Error("redis quit failed"); }),
      disconnect: vi.fn(() => { attempted.push("redis-disconnect"); }),
    };
    const admin = exactLessonAdmin({ deleteError: "lesson delete failed", retainLesson: true });

    await expect(cleanupLessonRewriteE2eResources({
      admin,
      lessonPlanId: LESSON_ID,
      organizationId: ORGANIZATION_ID,
      ownership: OWNERSHIP,
      queue,
      queueWasPaused: true,
      queuePrefix: QUEUE_PREFIX,
      redis,
      redisUrl: "redis://127.0.0.1:6379/15",
    })).rejects.toMatchObject({
      errors: expect.arrayContaining([
        expect.objectContaining({ message: expect.stringContaining("resume failed") }),
        expect.objectContaining({ message: expect.stringContaining("obliterate failed") }),
        expect.objectContaining({ message: expect.stringContaining("queue still has 1 job") }),
        expect.objectContaining({ message: expect.stringContaining("queue keys still exist") }),
        expect.objectContaining({ message: expect.stringContaining("queue close failed") }),
        expect.objectContaining({ message: expect.stringContaining("redis quit failed") }),
        expect.objectContaining({ message: expect.stringContaining("lesson delete failed") }),
        expect.objectContaining({ message: expect.stringContaining("lesson still exists") }),
      ]),
    });

    expect(attempted).toEqual([
      "ownership-get", "resume", "pause", "obliterate", "counts", "scan",
      "queue-close", "redis-quit", "redis-disconnect",
    ]);
    expect(redis.eval).not.toHaveBeenCalled();
    expect(admin.lessonExists).toBe(true);
  });
});
