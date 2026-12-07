import { FlowProducer, Queue } from "bullmq";
import type IORedis from "ioredis";
import { QUEUE, createRedisConnection } from "@soanday/domain";

/**
 * Enqueue-only BullMQ Queue instances for the web app. Job *consumption*
 * happens in `apps/worker` (Task 11+) — this module only ever calls
 * `.add()`. Re-exports `QUEUE` from `@soanday/domain` so callers have a
 * single import for both the name constants and the queue factories.
 */
export { QUEUE };

let connection: IORedis | undefined;
function getConnection(): IORedis {
  if (!connection) connection = createRedisConnection();
  return connection;
}

const queues = new Map<string, Queue>();

/** Lazily creates (and caches) an enqueue-only BullMQ Queue for the given queue name. */
export function getQueue(name: string): Queue {
  let queue = queues.get(name);
  if (!queue) {
    queue = new Queue(name, { connection: getConnection(), prefix: process.env.BULLMQ_PREFIX });
    queues.set(name, queue);
  }
  return queue;
}

let flowProducer: FlowProducer | undefined;
/** Enqueue-only producer for parent/child job flows (a parent runs after its children). */
export function getFlowProducer(): FlowProducer {
  if (!flowProducer) flowProducer = new FlowProducer({ connection: getConnection(), prefix: process.env.BULLMQ_PREFIX });
  return flowProducer;
}

/** The `lesson.generate` queue used by `POST /api/lesson-plans/[id]/generate`. */
export function generateQueue(): Queue {
  return getQueue(QUEUE.generate);
}

/** The durable, bounded lesson-plan AI rewrite queue. */
export function lessonRewriteQueue(): Queue {
  return getQueue(QUEUE.lessonRewrite);
}

/** The asynchronous, source-bound AI outcome suggestion queue. */
export function suggestionQueue(): Queue {
  return getQueue(QUEUE.suggest);
}

/** The `lesson.quality` queue used by `POST /api/lesson-plans/[id]/quality-check`. */
export function qualityQueue(): Queue {
  return getQueue(QUEUE.quality);
}

/** The `artifact.render` queue used by `POST /api/lesson-plans/[id]/exports`. */
export function renderQueue(): Queue {
  return getQueue(QUEUE.render);
}

/** The short, teacher-facing homeroom AI queue. */
export function interactiveFastQueue(): Queue {
  return getQueue(QUEUE.interactiveFast);
}

/** The isolated worksheet planning and rewrite queue. */
export function interactiveAuthoringQueue(): Queue {
  return getQueue(QUEUE.interactiveAuthoring);
}

/**
 * Closes every cached Queue plus the shared Redis connection. Call from a
 * test `afterAll` (or process shutdown) so BullMQ/ioredis don't keep the
 * event loop alive.
 */
export async function closeQueues(): Promise<void> {
  await Promise.all([...queues.values()].map((q) => q.close()));
  queues.clear();
  if (connection) {
    await connection.quit();
    connection = undefined;
  }
}
