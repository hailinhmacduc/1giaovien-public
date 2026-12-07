import { Queue } from "bullmq";
import type IORedis from "ioredis";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  QUEUE,
  parseLessonRewriteJob,
  type LessonRewriteJobV1,
} from "@soanday/domain";
import { enqueueLessonRewriteIdentity } from "./queues.js";
import { failLessonAiRunAndRefund } from "./billing.js";
import { createServiceSupabase } from "./supabase.js";

const DEFAULT_INTERVAL_MS = 30_000;
const DEFAULT_LIMIT = 100;

interface LessonRewriteDispatchQueue {
  add: Queue["add"];
  getJob: Queue["getJob"];
  close?: Queue["close"];
}

interface QueuedRewriteRow {
  id: string;
  lesson_plan_id: string;
  organization_id: string;
  user_id: string;
  lesson_rewrite_requests: Array<{ generation_run_id: string }> | { generation_run_id: string };
}

export interface LessonRewriteDispatcher {
  runOnce(): Promise<number>;
  close(): Promise<void>;
}

export interface LessonRewriteDispatcherOptions {
  connection?: IORedis;
  db?: SupabaseClient;
  queue?: LessonRewriteDispatchQueue;
  prefix?: string;
  intervalMs?: number;
  limit?: number;
}

/** Loads no teacher instruction, lesson content, source snapshot, or error detail. */
export async function dispatchQueuedLessonRewrites(options: {
  db: SupabaseClient;
  queue: LessonRewriteDispatchQueue;
  limit: number;
}): Promise<number> {
  const result = await options.db
    .from("generation_runs")
    .select("id,lesson_plan_id,organization_id,user_id,lesson_rewrite_requests!inner(generation_run_id)")
    .eq("status", "queued")
    .eq("run_type", "block_patch")
    .order("created_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(options.limit);
  if (result.error) throw new Error("lesson_rewrite_dispatch_query_failed");

  let dispatched = 0;
  for (const rawRow of result.data ?? []) {
    const payload = rowToPayload(rawRow as unknown as QueuedRewriteRow);
    const existing = await options.queue.getJob(payload.runId);
    if (existing) {
      if (!samePayload(existing.data, payload)) {
        await failLessonAiRunAndRefund(
          options.db,
          payload.runId,
          "invalid_lesson_rewrite_job",
        ).catch(() => undefined);
        continue;
      }
      if (await existing.getState() === "failed") await existing.retry("failed");
      continue;
    }
    await enqueueLessonRewriteIdentity(options.queue as Pick<Queue, "add">, payload);
    dispatched += 1;
  }
  return dispatched;
}

export function startLessonRewriteDispatcher(
  options: LessonRewriteDispatcherOptions,
): LessonRewriteDispatcher {
  const intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
  const limit = options.limit ?? DEFAULT_LIMIT;
  if (!Number.isInteger(intervalMs) || intervalMs < 100 || intervalMs > 3_600_000) {
    throw new Error("lesson_rewrite_dispatch_interval_invalid");
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error("lesson_rewrite_dispatch_limit_invalid");
  }

  const db = options.db ?? createServiceSupabase();
  const producerConnection = options.queue ? undefined : options.connection?.duplicate();
  if (!options.queue && !producerConnection) throw new Error("lesson_rewrite_dispatch_connection_required");
  const queue = options.queue ?? new Queue(QUEUE.lessonRewrite, {
    connection: producerConnection!,
    prefix: options.prefix,
  });
  let closed = false;
  let current: Promise<number> | undefined;

  const runOnce = (): Promise<number> => {
    if (closed) return Promise.resolve(0);
    if (current) return current;
    current = dispatchQueuedLessonRewrites({ db, queue, limit }).finally(() => {
      current = undefined;
    });
    return current;
  };

  const timer = setInterval(() => {
    void runOnce().catch(() => console.error("lesson_rewrite_dispatch_failed"));
  }, intervalMs);
  timer.unref();
  void runOnce().catch(() => console.error("lesson_rewrite_dispatch_failed"));

  return {
    runOnce,
    async close() {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      const failures: unknown[] = [];
      if (current) await current.catch((error: unknown) => { failures.push(error); });
      if (!options.queue) {
        await queue.close?.().catch((error: unknown) => { failures.push(error); });
        await producerConnection!.quit().catch((error: unknown) => {
          failures.push(error);
          producerConnection!.disconnect(false);
        });
      }
      if (failures.length > 0) throw new AggregateError(failures, "lesson rewrite dispatcher shutdown failed");
    },
  };
}

function rowToPayload(row: QueuedRewriteRow): LessonRewriteJobV1 {
  const requests = Array.isArray(row.lesson_rewrite_requests)
    ? row.lesson_rewrite_requests
    : [row.lesson_rewrite_requests];
  if (requests.length !== 1 || requests[0]?.generation_run_id !== row.id) {
    throw new Error("lesson_rewrite_dispatch_identity_invalid");
  }
  return parseLessonRewriteJob({
    version: 1,
    jobId: row.id,
    runId: row.id,
    lessonPlanId: row.lesson_plan_id,
    organizationId: row.organization_id,
    userId: row.user_id,
  });
}

function samePayload(candidate: unknown, expected: LessonRewriteJobV1): boolean {
  try {
    const parsed = parseLessonRewriteJob(candidate);
    return parsed.jobId === expected.jobId
      && parsed.runId === expected.runId
      && parsed.lessonPlanId === expected.lessonPlanId
      && parsed.organizationId === expected.organizationId
      && parsed.userId === expected.userId;
  } catch {
    return false;
  }
}
