import "server-only";

import { reconcileTextbookJobs, textbookJobPayloadMatches, type TextbookOutboxJob } from "@soanday/db";
import { QUEUE } from "@soanday/domain";

import { getQueue } from "../queue.js";

/** Best-effort fast path; the worker-side periodic reconciler is authoritative. */
export async function reconcileTextbookOutbox(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required");
  await reconcileTextbookJobs({ connectionString, dispatch: dispatchTextbookOutboxJob });
}

// BullMQ forbids ":" in a custom job id (throws "Custom Id cannot contain :").
// The durable outbox job id contains colons, so map it to a safe, deterministic
// id before use; consumers claim work by payload (ingestionRunId), not this id.
function toBullJobId(jobId: string): string {
  return jobId.replace(/:/g, "__");
}

export async function dispatchTextbookOutboxJob(job: TextbookOutboxJob): Promise<void> {
  const queueName = job.jobKind === "ingest" ? QUEUE.textbookIngest : QUEUE.textbookChunk;
  const queue = getQueue(queueName);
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
