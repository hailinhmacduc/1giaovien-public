const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const LESSON_REWRITE_QUEUE = "lesson.rewrite";
const OWNERSHIP_TTL_MS = 10 * 60 * 1_000;

interface CleanupFilter extends PromiseLike<{ error: { message: string } | null }> {
  eq(column: string, value: string): CleanupFilter;
}

interface CleanupSelectFilter {
  eq(column: string, value: string): CleanupSelectFilter;
  maybeSingle(): Promise<{ data: Record<string, unknown> | null; error: { message: string } | null }>;
  then<TResult>(
    onfulfilled: (value: { data: Array<Record<string, unknown>> | null; error: { message: string } | null }) => TResult | PromiseLike<TResult>,
  ): PromiseLike<TResult>;
}

interface CleanupAdmin {
  from(table: string): {
    delete(): CleanupFilter;
    select(columns: string): CleanupSelectFilter;
  };
}

interface CleanupQueue {
  resume(): Promise<void>;
  pause(): Promise<void>;
  obliterate(options: { force: boolean }): Promise<void>;
  getJobCounts(): Promise<Record<string, number>>;
  toKey(type: string): string;
  close(): Promise<void>;
}

interface CleanupRedis {
  status: string;
  get(key: string): Promise<string | null>;
  eval(script: string, keyCount: 1, key: string, expectedValue: string): Promise<unknown>;
  scan(cursor: string, matchToken: "MATCH", pattern: string, countToken: "COUNT", count: number): Promise<[string, string[]]>;
  quit(): Promise<unknown>;
  disconnect(reconnect?: boolean): void;
}

interface OwnershipRedis {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlToken: "PX", ttlMs: number, condition: "NX"): Promise<"OK" | null>;
}

export type LessonRewriteE2eQueueOwnership = {
  e2eRunId: string;
  ownerToken: string;
  ownershipKey: string;
};

export function lessonRewriteE2eQueuePrefix(e2eRunId: string): string {
  if (!UUID.test(e2eRunId)) throw new Error("Lesson rewrite E2E requires E2E_RUN_ID to be a UUID");
  return `lesson-rewrite-e2e-${e2eRunId.toLowerCase()}`;
}

function ownershipKey(queuePrefix: string): string {
  return `${queuePrefix}:__owner__`;
}

export async function acquireLessonRewriteE2eQueueOwnership(options: {
  e2eRunId: string;
  ownerToken: string;
  queuePrefix: string;
  redis: OwnershipRedis;
}): Promise<LessonRewriteE2eQueueOwnership> {
  if (!UUID.test(options.ownerToken)) throw new Error("Lesson rewrite E2E queue owner token must be a UUID");
  const expectedPrefix = lessonRewriteE2eQueuePrefix(options.e2eRunId);
  if (options.queuePrefix !== expectedPrefix) {
    throw new Error(`Lesson rewrite E2E requires BULLMQ_PREFIX=${expectedPrefix}`);
  }
  const key = ownershipKey(expectedPrefix);
  const acquired = await options.redis.set(key, options.ownerToken, "PX", OWNERSHIP_TTL_MS, "NX");
  if (acquired !== "OK") throw new Error("Lesson rewrite E2E queue namespace is already owned by another run");
  const verifiedOwner = await options.redis.get(key);
  if (verifiedOwner !== options.ownerToken) throw new Error("Lesson rewrite E2E queue ownership could not be verified after acquisition");
  return { e2eRunId: options.e2eRunId, ownerToken: options.ownerToken, ownershipKey: key };
}

function assertIsolatedRedis(
  redisUrl: string,
  queuePrefix: string,
  ownership: LessonRewriteE2eQueueOwnership,
  queue: CleanupQueue,
): void {
  let parsed: URL;
  try {
    parsed = new URL(redisUrl);
  } catch {
    throw new Error("Lesson rewrite E2E cleanup requires a valid local Redis URL");
  }
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(parsed.hostname.toLowerCase()) || parsed.pathname !== "/15") {
    throw new Error("Lesson rewrite E2E cleanup refuses Redis outside local database 15");
  }
  if (!UUID.test(ownership.ownerToken)) {
    throw new Error("Lesson rewrite E2E cleanup requires a UUID queue owner token");
  }
  const expectedQueuePrefix = lessonRewriteE2eQueuePrefix(ownership.e2eRunId);
  const expectedOwnershipKey = ownershipKey(expectedQueuePrefix);
  if (queuePrefix !== expectedQueuePrefix || ownership.ownershipKey !== expectedOwnershipKey) {
    throw new Error("Lesson rewrite E2E cleanup queue prefix does not match its exact run ownership");
  }
  const expectedQueueKey = `${expectedQueuePrefix}:${LESSON_REWRITE_QUEUE}:*`;
  if (queue.toKey("*") !== expectedQueueKey) {
    throw new Error("Lesson rewrite E2E cleanup queue key does not match the isolated prefix");
  }
}

function errorFrom(step: string, value: unknown): Error {
  const message = value instanceof Error ? value.message : String(value);
  return new Error(`Lesson rewrite E2E cleanup: ${step}: ${message}`);
}

async function collectFailure(failures: Error[], step: string, action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (error) {
    failures.push(errorFrom(step, error));
  }
}

async function collectGateFailure(failures: Error[], step: string, action: () => Promise<void>): Promise<boolean> {
  try {
    await action();
    return true;
  } catch (error) {
    failures.push(errorFrom(step, error));
    return false;
  }
}

async function assertNoQueueKeys(queue: CleanupQueue, redis: CleanupRedis): Promise<void> {
  const pattern = queue.toKey("*");
  let cursor = "0";
  const remaining: string[] = [];
  let iterations = 0;
  do {
    const result = await redis.scan(cursor, "MATCH", pattern, "COUNT", 100);
    cursor = result[0];
    remaining.push(...result[1]);
    iterations += 1;
    if (iterations > 1_000) throw new Error("queue key verification exceeded 1000 scans");
  } while (cursor !== "0");
  if (remaining.length > 0) throw new Error(`queue keys still exist (${remaining.length})`);
}

export async function cleanupLessonRewriteE2eResources(options: {
  admin: CleanupAdmin;
  lessonPlanId: string;
  organizationId: string;
  ownership: LessonRewriteE2eQueueOwnership;
  queue: CleanupQueue;
  queueWasPaused: boolean;
  queuePrefix: string;
  redis: CleanupRedis;
  redisUrl: string;
}): Promise<void> {
  if (!UUID.test(options.lessonPlanId) || !UUID.test(options.organizationId)) {
    throw new Error("Lesson rewrite E2E cleanup refuses malformed lesson or organization ids");
  }
  assertIsolatedRedis(options.redisUrl, options.queuePrefix, options.ownership, options.queue);

  const failures: Error[] = [];
  let ownsQueue = false;
  await collectFailure(failures, "verify exact queue ownership", async () => {
    const currentOwner = await options.redis.get(options.ownership.ownershipKey);
    if (currentOwner !== options.ownership.ownerToken) {
      throw new Error("queue ownership belongs to another run");
    }
    ownsQueue = true;
  });

  const queueFailureStart = failures.length;
  if (ownsQueue) {
    if (options.queueWasPaused) {
      await collectFailure(failures, "resume paused queue", async () => options.queue.resume());
    }
    await collectFailure(failures, "pause isolated queue for cleanup", async () => options.queue.pause());
    await collectFailure(failures, "obliterate isolated queue", async () => options.queue.obliterate({ force: true }));
    await collectFailure(failures, "verify isolated queue counts", async () => {
      const counts = await options.queue.getJobCounts();
      const remaining = Object.values(counts).reduce((sum, value) => sum + (Number.isFinite(value) ? value : 0), 0);
      if (remaining !== 0) throw new Error(`queue still has ${remaining} job${remaining === 1 ? "" : "s"}`);
    });
    await collectFailure(failures, "verify isolated queue keys", async () => assertNoQueueKeys(options.queue, options.redis));
  }
  await collectFailure(failures, "close isolated queue", async () => options.queue.close());
  if (ownsQueue && failures.length === queueFailureStart) {
    await collectFailure(failures, "release exact queue ownership", async () => {
      const released = await options.redis.eval(
        "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
        1,
        options.ownership.ownershipKey,
        options.ownership.ownerToken,
      );
      if (released !== 1) throw new Error("queue ownership changed before release");
    });
  }
  await collectFailure(failures, "close isolated Redis connection", async () => {
    if (options.redis.status !== "end") await options.redis.quit();
  });
  if (options.redis.status !== "end") {
    // `quit` failures must not leave a test connection alive. The failure is
    // retained above; disconnect is only the local resource fallback.
    try {
      options.redis.disconnect(false);
    } catch (error) {
      failures.push(errorFrom("disconnect isolated Redis fallback", error));
    }
  }

  let generationRunIds: string[] = [];
  let lessonChildrenDeleted = await collectGateFailure(failures, "resolve exact lesson generation runs", async () => {
    const result = await options.admin
      .from("generation_runs")
      .select("id")
      .eq("lesson_plan_id", options.lessonPlanId)
      .eq("organization_id", options.organizationId);
    if (result.error) throw new Error(result.error.message);
    generationRunIds = (result.data ?? []).map((row) => String(row.id));
    if (generationRunIds.some((id) => !UUID.test(id))) throw new Error("generation run query returned a malformed id");
  });

  if (lessonChildrenDeleted) {
    for (const generationRunId of generationRunIds) {
      const deleted = await collectGateFailure(failures, `delete exact generation run ${generationRunId}`, async () => {
        const result = await options.admin
          .from("generation_runs")
          .delete()
          .eq("id", generationRunId)
          .eq("lesson_plan_id", options.lessonPlanId)
          .eq("organization_id", options.organizationId);
        if (result.error) throw new Error(result.error.message);
      });
      const requestGone = await collectGateFailure(failures, `verify rewrite request deletion ${generationRunId}`, async () => {
        const result = await options.admin
          .from("lesson_rewrite_requests")
          .select("generation_run_id")
          .eq("generation_run_id", generationRunId)
          .maybeSingle();
        if (result.error) throw new Error(result.error.message);
        if (result.data) throw new Error("rewrite request still exists");
      });
      const runGone = await collectGateFailure(failures, `verify generation run deletion ${generationRunId}`, async () => {
        const result = await options.admin
          .from("generation_runs")
          .select("id")
          .eq("id", generationRunId)
          .eq("lesson_plan_id", options.lessonPlanId)
          .eq("organization_id", options.organizationId)
          .maybeSingle();
        if (result.error) throw new Error(result.error.message);
        if (result.data) throw new Error("generation run still exists");
      });
      lessonChildrenDeleted = lessonChildrenDeleted && deleted && requestGone && runGone;
    }
  }

  if (lessonChildrenDeleted) {
    await collectFailure(failures, "delete exact lesson", async () => {
      const result = await options.admin
        .from("lesson_plans")
        .delete()
        .eq("id", options.lessonPlanId)
        .eq("organization_id", options.organizationId);
      if (result.error) throw new Error(result.error.message);
    });
    await collectFailure(failures, "verify exact lesson deletion", async () => {
      const result = await options.admin
        .from("lesson_plans")
        .select("id")
        .eq("id", options.lessonPlanId)
        .eq("organization_id", options.organizationId)
        .maybeSingle();
      if (result.error) throw new Error(result.error.message);
      if (result.data) throw new Error("lesson still exists");
    });
  }

  if (failures.length > 0) throw new AggregateError(failures, "Lesson rewrite E2E cleanup failed");
}
