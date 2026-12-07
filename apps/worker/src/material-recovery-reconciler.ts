import { Queue } from "bullmq";
import type IORedis from "ioredis";
import pg from "pg";

import { QUEUE } from "@soanday/domain";
import { createServiceSupabase } from "./supabase.js";

const DEFAULT_INTERVAL_MS = 5_000;
const DEFAULT_REDISPATCH_DELAY_MS = 30_000;
const ENQUEUE_STAGING_ERRORS = ["enqueue_pending", "retry_enqueue_pending"] as const;
const MATERIAL_RECOVERY_ERRORS = [...ENQUEUE_STAGING_ERRORS, "cleanup_pending"] as const;
const ENQUEUE_STAGING_STALE_MS = 30_000;

export interface MaterialRecoveryJob {
  documentId: string;
  jobId: string;
  sourceStatus: "pending" | "processing";
  processingAttempt: number;
  recoveryGeneration: number;
  kind: "extract" | "cleanup";
  storagePath?: string;
}

export interface MaterialRecoveryReconciler {
  runOnce(): Promise<number>;
  close(): Promise<void>;
}

export async function reconcileMaterialRecoveries({
  connectionString,
  enqueue,
  cleanup = defaultCleanup,
  redispatchDelayMs = DEFAULT_REDISPATCH_DELAY_MS,
}: {
  connectionString: string;
  enqueue(job: MaterialRecoveryJob): Promise<void>;
  cleanup?(job: Pick<MaterialRecoveryJob, "documentId" | "storagePath">): Promise<void>;
  redispatchDelayMs?: number;
}): Promise<number> {
  const jobs = await claimDueRecoveries(connectionString, redispatchDelayMs);
  const results = await Promise.allSettled(jobs.map((job) => job.kind === "cleanup"
    ? cleanup({ documentId: job.documentId, storagePath: job.storagePath })
    : enqueue(job)));
  const errors = results
    .filter((result): result is PromiseRejectedResult => result.status === "rejected")
    .map((result) => result.reason);
  if (errors.length) throw new AggregateError(errors, "material recovery dispatch failed");
  return jobs.length;
}

export function startMaterialRecoveryReconciler(
  connection: IORedis,
  connectionString: string,
  options: { prefix?: string; intervalMs?: number; redispatchDelayMs?: number } = {},
): MaterialRecoveryReconciler {
  const producerConnection = connection.duplicate();
  const queue = new Queue(QUEUE.materialsExtract, { connection: producerConnection, prefix: options.prefix });
  const intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
  let closed = false;
  let current: Promise<number> | undefined;

  const enqueue = async (recovery: MaterialRecoveryJob): Promise<void> => {
    const existing = await queue.getJob(recovery.jobId);
    if (existing) {
      if (existing.data?.documentId !== recovery.documentId) throw new Error("material recovery payload conflict");
      if (await existing.getState() === "failed") await existing.retry("failed");
      return;
    }
    await queue.add(QUEUE.materialsExtract, { documentId: recovery.documentId }, {
      jobId: recovery.jobId,
      attempts: 3,
      backoff: { type: "exponential", delay: 1_000 },
      removeOnComplete: { age: 86_400, count: 1_000 },
      removeOnFail: { age: 604_800, count: 5_000 },
    });
  };

  const runOnce = async (): Promise<number> => {
    if (closed) return 0;
    if (current) return current;
    current = reconcileMaterialRecoveries({
      connectionString,
      enqueue,
      redispatchDelayMs: options.redispatchDelayMs,
    }).finally(() => { current = undefined; });
    return current;
  };

  const timer = setInterval(() => {
    void runOnce().catch((error: unknown) => console.error("material_recovery_reconcile_failed", error));
  }, intervalMs);
  timer.unref();
  void runOnce().catch((error: unknown) => console.error("material_recovery_reconcile_failed", error));

  return {
    runOnce,
    async close() {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      await current?.catch(() => undefined);
      await queue.close().catch(() => undefined);
      await producerConnection.quit().catch(() => producerConnection.disconnect(false));
    },
  };
}

async function claimDueRecoveries(connectionString: string, redispatchDelayMs: number): Promise<MaterialRecoveryJob[]> {
  const isLocal = /localhost|127\.0\.0\.1/.test(connectionString);
  const client = new pg.Client({ connectionString, ssl: isLocal ? undefined : { rejectUnauthorized: false } });
  await client.connect();
  try {
    await client.query("begin");
    const due = await client.query<{
      id: string;
      status: "pending" | "processing" | "failed";
      error_code: string | null;
      storage_path: string;
      processing_attempt_count: number;
      processing_recovery_generation: number;
    }>(
      `select id, status, storage_path, processing_attempt_count, processing_recovery_generation
              , error_code
         from source_documents
        where (
          (status in ('pending', 'processing') and processing_recovery_at <= clock_timestamp())
          or (
            status = 'failed'
            and error_code = any($1::text[])
            and (
              (processing_recovery_at is not null and processing_recovery_at <= clock_timestamp())
              or (
                processing_recovery_at is null
                and coalesce(upload_attempt_started_at, updated_at)
                    <= clock_timestamp() - ($2::text || ' milliseconds')::interval
              )
            )
          )
        )
        order by processing_recovery_at, id
        for update skip locked
        limit 100`,
      [MATERIAL_RECOVERY_ERRORS, ENQUEUE_STAGING_STALE_MS],
    );
    const jobs: MaterialRecoveryJob[] = [];
    for (const row of due.rows) {
      const generation = row.processing_recovery_generation + 1;
      const isEnqueueStaging = row.status === "failed" && ENQUEUE_STAGING_ERRORS.includes(row.error_code as typeof ENQUEUE_STAGING_ERRORS[number]);
      const isCleanup = row.status === "failed" && row.error_code === "cleanup_pending";
      const updated = isEnqueueStaging
        ? await client.query(
          `update source_documents
              set status = 'pending', error_code = null,
                  upload_attempt_token = null, upload_attempt_started_at = null,
                  processing_started_at = null, processing_lease_token = null,
                  processing_lease_expires_at = null,
                  processing_recovery_generation = $2,
                  processing_recovery_at = clock_timestamp() + ($3::text || ' milliseconds')::interval
            where id = $1 and status = 'failed' and error_code = $4`,
          [row.id, generation, redispatchDelayMs, row.error_code],
        )
        : await client.query(
          `update source_documents
              set processing_recovery_generation = $2,
                  processing_recovery_at = clock_timestamp() + ($3::text || ' milliseconds')::interval
            where id = $1 and status = $4`,
          [row.id, generation, redispatchDelayMs, row.status],
        );
      if (updated.rowCount !== 1) continue;
      jobs.push({
        documentId: row.id,
        sourceStatus: isEnqueueStaging || isCleanup ? "pending" : row.status as "pending" | "processing",
        processingAttempt: row.processing_attempt_count,
        recoveryGeneration: generation,
        kind: isCleanup ? "cleanup" : "extract",
        storagePath: isCleanup ? row.storage_path : undefined,
        jobId: isEnqueueStaging
          ? `material-recovery-${row.id}-enqueue-${generation}`
          : `material-recovery-${row.id}-${row.status}-${row.processing_attempt_count}-${generation}`,
      });
    }
    await client.query("commit");
    return jobs;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

async function defaultCleanup({ documentId, storagePath }: Pick<MaterialRecoveryJob, "documentId" | "storagePath">): Promise<void> {
  if (!storagePath) throw new Error("material_cleanup_path_missing");
  const service = createServiceSupabase();
  const removed = await service.storage.from("materials").remove([storagePath]);
  if (removed.error && !/not found|does not exist/i.test(removed.error.message)) throw removed.error;
  const deleted = await service
    .from("source_documents")
    .delete()
    .eq("id", documentId)
    .eq("status", "failed")
    .eq("error_code", "cleanup_pending");
  if (deleted.error) throw deleted.error;
}
