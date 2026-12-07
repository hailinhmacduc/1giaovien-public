import { Queue } from "bullmq";
import type IORedis from "ioredis";

import {
  reconcileSystemCertificationJobs,
  type SystemCertificationDispatchJob,
} from "@soanday/db";
import {
  QUEUE,
  parseCertifyTextbookLessonJob,
  type CertifyTextbookLessonJob,
} from "@soanday/domain";

export interface TextbookCertificationReconciler {
  runOnce(): Promise<void>;
  close(): Promise<void>;
}

export function toCertificationBullJobId(jobId: string): string {
  return jobId.replaceAll(":", "__");
}

export function certificationPayloadMatches(
  candidate: unknown,
  expected: CertifyTextbookLessonJob,
): boolean {
  try {
    const parsed = parseCertifyTextbookLessonJob(candidate);
    return parsed.certificationJobId === expected.certificationJobId
      && parsed.editionId === expected.editionId
      && parsed.lessonId === expected.lessonId
      && parsed.certificationVersion === expected.certificationVersion;
  } catch {
    return false;
  }
}

export async function dispatchSystemCertificationJob(
  job: SystemCertificationDispatchJob,
  queue: Queue,
): Promise<void> {
  const payload = parseCertifyTextbookLessonJob(job.payload);
  const bullJobId = toCertificationBullJobId(job.jobId);
  const existing = await queue.getJob(bullJobId);
  if (existing) {
    if (!certificationPayloadMatches(existing.data, payload)) {
      throw new Error("textbook_system_certification_payload_conflict");
    }
    const state = await existing.getState();
    if (state === "failed") await existing.retry("failed");
    else if (state === "completed") {
      await existing.remove();
      await addCertificationJob(queue, bullJobId, payload);
    }
    return;
  }
  await addCertificationJob(queue, bullJobId, payload);
}

async function addCertificationJob(
  queue: Queue,
  bullJobId: string,
  payload: CertifyTextbookLessonJob,
): Promise<void> {
  await queue.add(QUEUE.textbookCertify, payload, {
    jobId: bullJobId,
    attempts: 3,
    backoff: { type: "exponential", delay: 1_000 },
    removeOnComplete: { age: 86_400, count: 1_000 },
    removeOnFail: { age: 604_800, count: 5_000 },
  });
}

export function startTextbookCertificationReconciler(
  connection: IORedis,
  connectionString: string,
  options: { prefix?: string; intervalMs?: number; limit?: number } = {},
): TextbookCertificationReconciler {
  const intervalMs = options.intervalMs ?? 5_000;
  const limit = options.limit ?? 25;
  if (!Number.isInteger(intervalMs) || intervalMs < 100 || intervalMs > 3_600_000) {
    throw new Error("textbook_system_certification_reconcile_interval_invalid");
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error("textbook_system_certification_reconcile_limit_invalid");
  }
  const producerConnection = connection.duplicate();
  const queue = new Queue(QUEUE.textbookCertify, {
    connection: producerConnection,
    prefix: options.prefix,
  });
  let closed = false;
  let current: Promise<void> | undefined;

  const runOnce = async (): Promise<void> => {
    if (closed) return;
    if (current) return current;
    current = reconcileSystemCertificationJobs({
      connectionString,
      limit,
      dispatch: (job) => dispatchSystemCertificationJob(job, queue),
    }).then(() => undefined).finally(() => {
      current = undefined;
    });
    return current;
  };

  const timer = setInterval(() => {
    void runOnce().catch((error: unknown) => {
      console.error("textbook_system_certification_reconcile_failed", safeErrorCode(error));
    });
  }, intervalMs);
  timer.unref();
  void runOnce().catch((error: unknown) => {
    console.error("textbook_system_certification_reconcile_failed", safeErrorCode(error));
  });

  return {
    runOnce,
    async close() {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      const failures: unknown[] = [];
      if (current) await current.catch((error: unknown) => { failures.push(error); });
      await queue.close().catch((error: unknown) => { failures.push(error); });
      await producerConnection.quit().catch((error: unknown) => {
        failures.push(error);
        producerConnection.disconnect(false);
      });
      if (failures.length > 0) {
        throw new AggregateError(failures, "textbook certification reconciler shutdown failed");
      }
    },
  };
}

function safeErrorCode(error: unknown): string {
  const value = error instanceof Error ? error.message : String(error ?? "reconcile_failed");
  return value.replaceAll(/[^a-zA-Z0-9_-]/gu, "_").slice(0, 100) || "reconcile_failed";
}
