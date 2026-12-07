import { Queue, type JobsOptions } from "bullmq";
import type IORedis from "ioredis";
import {
  QUEUE,
  createRedisConnection,
  type LessonRewriteJobV1,
} from "@soanday/domain";

/**
 * Worker-side BullMQ producers. The generate worker (this app) is a *consumer*
 * of `lesson.generate` but a *producer* to `lesson.quality`: once a version is
 * persisted it enqueues the quality check (consumed by Task 12).
 *
 * Same lazy-connection pattern as `apps/web/lib/queue.ts` so the worker keeps
 * a single shared Redis connection across jobs.
 */

let connection: IORedis | undefined;
function getConnection(): IORedis {
  if (!connection) connection = createRedisConnection();
  return connection;
}

const queues = new Map<string, Queue>();
function getQueue(name: string): Queue {
  let queue = queues.get(name);
  if (!queue) {
    queue = new Queue(name, { connection: getConnection(), prefix: process.env.BULLMQ_PREFIX });
    queues.set(name, queue);
  }
  return queue;
}

/**
 * Enqueues a quality check for a freshly persisted version. Uses a stable
 * BullMQ `jobId` (= the version id) so re-running a generation can never
 * enqueue a duplicate quality job for the same version.
 */
export async function enqueueQualityCheck(versionId: string): Promise<void> {
  await getQueue(QUEUE.quality).add(QUEUE.quality, { versionId }, { jobId: versionId });
}

export const LESSON_REWRITE_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: "exponential", delay: 5_000 },
  removeOnComplete: { age: 86_400, count: 10_000 },
  removeOnFail: { age: 604_800, count: 10_000 },
} satisfies JobsOptions;

/** Adds only the strict identity payload under its stable run id. */
export async function enqueueLessonRewriteIdentity(
  queue: Pick<Queue, "add">,
  payload: LessonRewriteJobV1,
): Promise<void> {
  await queue.add(QUEUE.lessonRewrite, payload, {
    ...LESSON_REWRITE_JOB_OPTIONS,
    jobId: payload.runId,
  });
}

/**
 * Closes every cached Queue plus the shared Redis connection. Call from a test
 * `afterAll` (or process shutdown) so BullMQ/ioredis don't keep the event loop
 * alive.
 */
export async function closeGenerationQueues(): Promise<void> {
  await Promise.all([...queues.values()].map((q) => q.close()));
  queues.clear();
  if (connection) {
    await connection.quit();
    connection = undefined;
  }
}
