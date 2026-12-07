import { Queue } from "bullmq";
import type IORedis from "ioredis";

import {
  reconcileTextbookAiPreparationJobs,
  type TextbookAiPreparationJob,
} from "@soanday/db";
import { QUEUE } from "@soanday/domain";

import { toBullJobId } from "./textbook-outbox-reconciler.js";

export interface TextbookAiPreparationReconciler {
  runOnce(): Promise<void>;
  close(): Promise<void>;
}

/** Reconciles only AI-preparation jobs; it cannot alter the ingest/chunk outbox. */
export function startTextbookAiPreparationReconciler(
  connection: IORedis,
  connectionString: string,
  options: { prefix?: string; intervalMs?: number } = {},
): TextbookAiPreparationReconciler {
  const producerConnection = connection.duplicate();
  const queue = new Queue(QUEUE.textbookPrepare, { connection: producerConnection, prefix: options.prefix });
  const intervalMs = options.intervalMs ?? 5_000;
  let closed = false;
  let current: Promise<void> | undefined;

  const runOnce = async (): Promise<void> => {
    if (closed) return;
    if (current) return current;
    current = reconcileTextbookAiPreparationJobs({
      connectionString,
      dispatch: (job) => dispatchPreparationJob(job, queue),
    }).then(() => undefined).finally(() => { current = undefined; });
    return current;
  };

  const timer = setInterval(() => {
    void runOnce().catch((error: unknown) => console.error("textbook_ai_preparation_reconcile_failed", error));
  }, intervalMs);
  timer.unref();
  void runOnce().catch((error: unknown) => console.error("textbook_ai_preparation_reconcile_failed", error));

  return {
    runOnce,
    async close() {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      await current?.catch(() => undefined);
      await queue.close();
      await producerConnection.quit().catch(() => producerConnection.disconnect(false));
    },
  };
}

async function dispatchPreparationJob(job: TextbookAiPreparationJob, queue: Queue): Promise<void> {
  const bullJobId = toBullJobId(job.jobId);
  const existing = await queue.getJob(bullJobId);
  if (existing) {
    if (JSON.stringify(existing.data) !== JSON.stringify(job.payload)) {
      throw new Error("textbook ai preparation payload conflict");
    }
    if (await existing.getState() === "failed") await existing.retry("failed");
    return;
  }
  await queue.add(QUEUE.textbookPrepare, job.payload, {
    jobId: bullJobId,
    attempts: 3,
    backoff: { type: "exponential", delay: 1_000 },
    removeOnComplete: { age: 86_400, count: 1_000 },
    removeOnFail: { age: 604_800, count: 5_000 },
  });
}
