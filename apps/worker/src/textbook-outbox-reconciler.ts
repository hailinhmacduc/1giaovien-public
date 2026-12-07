import { Queue } from "bullmq";
import type IORedis from "ioredis";

import { reconcileTextbookJobs, textbookJobPayloadMatches, type TextbookOutboxJob } from "@soanday/db";
import { QUEUE } from "@soanday/domain";

export interface TextbookOutboxReconciler {
  runOnce(): Promise<void>;
  close(): Promise<void>;
}

/**
 * Runs independently of HTTP requests so a DB commit made while Redis is down
 * is dispatched after this worker starts (or Redis recovers).
 */
export function startTextbookOutboxReconciler(
  connection: IORedis,
  connectionString: string,
  options: { prefix?: string; intervalMs?: number } = {},
): TextbookOutboxReconciler {
  const producerConnection = connection.duplicate();
  const queues = new Map<string, Queue>();
  const intervalMs = options.intervalMs ?? 5_000;
  let closed = false;
  let current: Promise<void> | undefined;

  const queueFor = (name: string): Queue => {
    let queue = queues.get(name);
    if (!queue) {
      queue = new Queue(name, { connection: producerConnection, prefix: options.prefix });
      queues.set(name, queue);
    }
    return queue;
  };

  const dispatch = (job: TextbookOutboxJob) => dispatchTextbookOutboxJob(job, queueFor);

  const runOnce = async (): Promise<void> => {
    if (closed) return;
    if (current) return current;
    current = reconcileTextbookJobs({ connectionString, dispatch })
      .then(() => undefined)
      .finally(() => { current = undefined; });
    return current;
  };

  const timer = setInterval(() => {
    void runOnce().catch((error: unknown) => console.error("textbook_outbox_reconcile_failed", error));
  }, intervalMs);
  timer.unref();
  void runOnce().catch((error: unknown) => console.error("textbook_outbox_reconcile_failed", error));

  return {
    runOnce,
    async close() {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      await current?.catch(() => undefined);
      await Promise.allSettled([...queues.values()].map((queue) => queue.close()));
      queues.clear();
      await producerConnection.quit().catch(() => producerConnection.disconnect(false));
    },
  };
}

/**
 * BullMQ forbids ":" in a custom job id (it is BullMQ's internal Redis key
 * separator; a colon throws "Custom Id cannot contain :"). The durable outbox
 * job id is `ingest:<file>:<version>[:<nonce>]`, so map it to a safe id before
 * using it as the BullMQ job id. The mapping is deterministic, keeping the
 * getJob/add dedup consistent; the consumers claim work by payload
 * (ingestionRunId), not by parsing the BullMQ job id.
 */
export function toBullJobId(jobId: string): string {
  return jobId.replace(/:/g, "__");
}

export async function dispatchTextbookOutboxJob(
  job: TextbookOutboxJob,
  queueFor: (name: string) => Queue,
): Promise<void> {
  const queueName = job.jobKind === "ingest" ? QUEUE.textbookIngest : QUEUE.textbookChunk;
  const queue = queueFor(queueName);
  const bullJobId = toBullJobId(job.jobId);
  const existing = await queue.getJob(bullJobId);
  if (existing) {
    if (!textbookJobPayloadMatches(existing.data, job.payload)) {
      throw new Error("textbook outbox payload conflict");
    }
    const state = await existing.getState();
    if (state === "failed") await existing.retry("failed");
    return;
  }
  await queue.add(queueName, job.payload, {
    jobId: bullJobId,
    attempts: 3,
    backoff: { type: "exponential", delay: 1_000 },
    removeOnComplete: { age: 86_400, count: 1_000 },
    removeOnFail: { age: 604_800, count: 5_000 },
  });
}
