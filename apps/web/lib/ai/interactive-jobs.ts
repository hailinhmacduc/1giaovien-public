import {
  parseAuthoringInteractiveAiJob,
  parseFastInteractiveAiJob,
  type InteractiveAiJob,
} from "@soanday/domain";
import { getQueue, QUEUE } from "../queue.js";

export interface EnqueuedInteractiveAiJob {
  jobId: string;
  statusUrl: string;
}

/**
 * Adds one already server-prepared interactive job. The stable, prefixed ID
 * lets the polling endpoint select one queue without probing another queue.
 */
export async function enqueueInteractiveAi(
  payload: InteractiveAiJob,
): Promise<EnqueuedInteractiveAiJob> {
  const job = payload.kind === "homeroom_draft"
    ? parseFastInteractiveAiJob(payload)
    : parseAuthoringInteractiveAiJob(payload);
  const queue = job.kind === "homeroom_draft"
    ? getQueue(QUEUE.interactiveFast)
    : getQueue(QUEUE.interactiveAuthoring);

  await queue.add(job.kind, job, {
    jobId: job.jobId,
    attempts: 3,
    backoff: { type: "exponential", delay: 5_000 },
    removeOnComplete: { age: 900, count: 5_000 },
    removeOnFail: { age: 3_600, count: 5_000 },
  });

  return { jobId: job.jobId, statusUrl: `/api/ai-jobs/${job.jobId}` };
}
