import pg, { type PoolClient } from "pg";

export type TextbookJobKind = "ingest" | "chunk";

export interface TextbookOutboxJob {
  id: string;
  ingestionRunId: string;
  jobKind: TextbookJobKind;
  jobId: string;
  payload: Record<string, unknown>;
  dispatchAttempts: number;
  lockToken: string;
}

export interface EnqueueTextbookJobInput {
  aggregateId: string;
  jobKind: TextbookJobKind;
  jobId: string;
  payload: Record<string, unknown>;
}

type QueryClient = Pick<PoolClient, "query">;

const DISPATCH_LEASE_MS = 30_000;
const DISPATCH_VISIBILITY_MS = 120_000;
const MAX_DISPATCH_ATTEMPTS = 5;

export const TEXTBOOK_PERMANENT_FAILURE_CODES = [
  "attempts_exhausted",
  "dispatch_attempts_exhausted",
  "checksum_mismatch",
  "invalid_pdf",
  "resource_limit_exceeded",
  "reviewed_lessons_missing",
  "reviewed_lesson_text_missing",
  "textbook_chunk_scope_not_found",
  "textbook_edition_not_review",
  "textbook_run_not_active",
  "textbook_approved_snapshot_mismatch",
  "textbook_chunk_identity_conflict",
  "unsupported_chunking_version",
  "invalid_textbook_ingest_job",
  "invalid_textbook_chunk_job",
] as const;

const permanentTextbookFailureCodes = new Set<string>(TEXTBOOK_PERMANENT_FAILURE_CODES);

export function isTextbookPermanentFailureCode(code: string): boolean {
  return permanentTextbookFailureCodes.has(code);
}

export function textbookJobPayloadMatches(left: unknown, right: unknown): boolean {
  return stableJson(left) === stableJson(right);
}

export async function terminalizeTextbookOutboxJob(
  connectionString: string,
  jobId: string,
  errorCode: "invalid_textbook_ingest_job" | "invalid_textbook_chunk_job",
): Promise<boolean> {
  const hostname = new URL(connectionString).hostname;
  const local = hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1";
  const client = new pg.Client({ connectionString, ssl: local ? undefined : { rejectUnauthorized: false } });
  await client.connect();
  try {
    await client.query("begin");
    const durable = await client.query<{
      id: string; ingestionRunId: string; jobKind: TextbookJobKind; workKey: string;
      status: string; lastErrorCode: string | null;
    }>(
      `select job.id, job.ingestion_run_id as "ingestionRunId", job.job_kind as "jobKind",
              job.work_key as "workKey", job.status, job.last_error_code as "lastErrorCode"
         from textbook_job_outbox job join textbook_ingestion_runs run on run.id = job.ingestion_run_id
        where job.job_id = $1 for update of job, run`,
      [jobId],
    );
    const row = durable.rows[0];
    const expectedKind = errorCode === "invalid_textbook_ingest_job" ? "ingest" : "chunk";
    if (!row || row.jobKind !== expectedKind || row.status === "cancelled") {
      await client.query("rollback");
      return false;
    }
    if (row.status === "failed" && row.lastErrorCode === errorCode) {
      await client.query("commit");
      return true;
    }
    if (row.jobKind === "ingest") {
      await client.query(
        `update textbook_ingestion_runs
            set status = 'failed', stage = 'failed', error_code = $2,
                completed_at = clock_timestamp(), lease_token = null,
                lease_expires_at = null, heartbeat_at = null
          where id = $1 and status in ('queued','processing','failed')`,
        [row.ingestionRunId, errorCode],
      );
    } else {
      await client.query(
        `update textbook_ingestion_runs
            set status = 'failed', stage = 'chunk_failed', error_code = $2,
                completed_at = clock_timestamp(), lease_token = null,
                lease_expires_at = null, heartbeat_at = null
          where id = $1 and status in ('review','processing','failed')`,
        [row.ingestionRunId, errorCode],
      );
      await client.query(
        `update textbook_chunk_builds
            set status = 'failed', error_code = $3, lease_token = null,
                lease_expires_at = null, heartbeat_at = null
          where ingestion_run_id = $1 and chunking_version = $2
            and status not in ('completed','cancelled')`,
        [row.ingestionRunId, row.workKey, errorCode],
      );
    }
    const result = await client.query(
      `update textbook_job_outbox
          set status = 'failed', last_error_code = $2, lock_token = null, locked_until = null
        where id = $1 and status <> 'cancelled'`,
      [row.id, errorCode],
    );
    if (result.rowCount !== 1) throw new Error("textbook outbox terminalization fence lost");
    await client.query("commit");
    return true;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function enqueueTextbookJob(
  client: QueryClient,
  input: EnqueueTextbookJobInput,
): Promise<void> {
  const result = await client.query(
    `insert into textbook_job_outbox
       (ingestion_run_id, job_kind, job_id, payload, work_key)
     values ($1, $2, $3, $4::jsonb, $6)
     on conflict (job_id) do update
       set status = case
             when exists (
               select 1 from textbook_ingestion_runs run
                where run.id = excluded.ingestion_run_id
                  and ((excluded.job_kind = 'ingest' and run.status = 'failed' and run.stage = 'failed'
                        and coalesce(run.error_code, '') <> all($5::text[]) and run.ingest_attempt_count < 3)
                    or (excluded.job_kind = 'chunk' and run.status = 'failed' and run.stage = 'chunk_failed'
                        and coalesce(run.error_code, '') <> all($5::text[]) and run.chunk_attempt_count < 3))
             )
             then 'pending'
             else textbook_job_outbox.status
           end,
           next_attempt_at = case
             when exists (
               select 1 from textbook_ingestion_runs run
                where run.id = excluded.ingestion_run_id
                  and ((excluded.job_kind = 'ingest' and run.status = 'failed' and run.stage = 'failed'
                        and coalesce(run.error_code, '') <> all($5::text[]) and run.ingest_attempt_count < 3)
                    or (excluded.job_kind = 'chunk' and run.status = 'failed' and run.stage = 'chunk_failed'
                        and coalesce(run.error_code, '') <> all($5::text[]) and run.chunk_attempt_count < 3))
             )
             then clock_timestamp()
             else textbook_job_outbox.next_attempt_at
           end,
           last_error_code = case
             when exists (
               select 1 from textbook_ingestion_runs run
                where run.id = excluded.ingestion_run_id
                  and ((excluded.job_kind = 'ingest' and run.status = 'failed' and run.stage = 'failed'
                        and coalesce(run.error_code, '') <> all($5::text[]) and run.ingest_attempt_count < 3)
                    or (excluded.job_kind = 'chunk' and run.status = 'failed' and run.stage = 'chunk_failed'
                        and coalesce(run.error_code, '') <> all($5::text[]) and run.chunk_attempt_count < 3))
             )
             then null
             else textbook_job_outbox.last_error_code
           end
     where textbook_job_outbox.ingestion_run_id = excluded.ingestion_run_id
       and textbook_job_outbox.job_kind = excluded.job_kind
       and textbook_job_outbox.payload = excluded.payload
       and (
         exists (
           select 1 from textbook_ingestion_runs run
            where run.id = excluded.ingestion_run_id
              and ((excluded.job_kind = 'ingest' and run.status = 'failed' and run.stage = 'failed'
                    and coalesce(run.error_code, '') <> all($5::text[]) and run.ingest_attempt_count < 3)
                or (excluded.job_kind = 'chunk' and run.status = 'failed' and run.stage = 'chunk_failed'
                    and coalesce(run.error_code, '') <> all($5::text[]) and run.chunk_attempt_count < 3))
         )
         or (textbook_job_outbox.status not in ('failed', 'cancelled') and not exists (
           select 1 from textbook_ingestion_runs run
            where run.id = excluded.ingestion_run_id and run.status = 'failed'
         ))
       )`,
    [input.aggregateId, input.jobKind, input.jobId, JSON.stringify(input.payload), TEXTBOOK_PERMANENT_FAILURE_CODES,
      String(input.jobKind === "ingest" ? input.payload.pipelineVersion : input.payload.chunkingVersion)],
  );
  if (result.rowCount !== 1) throw new Error("textbook outbox identity conflict");
}

export interface ReconcileTextbookJobsOptions {
  connectionString: string;
  dispatch: (job: TextbookOutboxJob) => Promise<void>;
  limit?: number;
}

export async function reconcileTextbookJobs({
  connectionString,
  dispatch,
  limit = 25,
}: ReconcileTextbookJobsOptions): Promise<{ claimed: number; dispatched: number; failed: number }> {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("invalid textbook outbox reconcile limit");
  const hostname = new URL(connectionString).hostname;
  const local = hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1";
  const pool = new pg.Pool({
    connectionString,
    ssl: local ? undefined : { rejectUnauthorized: false },
    max: 2,
    allowExitOnIdle: true,
  });
  // Supavisor recycles idle pooled connections (surfaced to pg as `{:shutdown,
  // :db_termination}`); pg then emits an 'error' on the pool. Without a handler
  // Node treats it as unhandled and crashes the whole worker process — taking
  // every other job (slides, lessons, …) down with it. Swallow + log instead.
  pool.on("error", (error) => {
    console.error("[textbook-outbox] idle pool client error:", error instanceof Error ? error.message : error);
  });
  try {
    const claimed = await claimDueJobs(pool, limit);
    const jobs = claimed.jobs;
    let dispatched = 0;
    let failed = claimed.terminalized;
    for (const job of jobs) {
      try {
        await dispatch(job);
        const result = await pool.query(
          `update textbook_job_outbox
              set status = 'dispatched', dispatched_at = clock_timestamp(), lock_token = null, locked_until = null,
                  next_attempt_at = clock_timestamp() + ($3::int * interval '1 millisecond'), last_error_code = null
            where id = $1 and lock_token = $2 and status = 'dispatching'`,
          [job.id, job.lockToken, DISPATCH_VISIBILITY_MS],
        );
        if (result.rowCount !== 1) throw new Error("textbook outbox dispatch lease lost");
        dispatched += 1;
      } catch (error) {
        const delayMs = Math.min(60_000, 1_000 * 2 ** Math.max(0, job.dispatchAttempts - 1));
        if (job.dispatchAttempts >= MAX_DISPATCH_ATTEMPTS) {
          await terminalizeDispatchBudget(pool, job);
        } else {
          await pool.query(
            `update textbook_job_outbox
                set status = 'pending',
                    next_attempt_at = clock_timestamp() + ($3::int * interval '1 millisecond'),
                    lock_token = null, locked_until = null, last_error_code = $4
              where id = $1 and lock_token = $2 and status = 'dispatching'`,
            [job.id, job.lockToken, delayMs, normalizeDispatchError(error)],
          );
        }
        failed += 1;
      }
    }
    return { claimed: jobs.length, dispatched, failed };
  } finally {
    await pool.end();
  }
}

async function claimDueJobs(
  pool: pg.Pool,
  limit: number,
): Promise<{ jobs: TextbookOutboxJob[]; terminalized: number }> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const exhausted = await client.query<{
      id: string;
      ingestionRunId: string;
      jobKind: TextbookJobKind;
      workKey: string;
      runStatus: string;
    }>(
      `select outbox.id, outbox.ingestion_run_id as "ingestionRunId",
              outbox.job_kind as "jobKind", outbox.work_key as "workKey",
              run.status as "runStatus"
         from textbook_job_outbox outbox
         join textbook_ingestion_runs run on run.id = outbox.ingestion_run_id
        where (
            (outbox.status = 'dispatched' and outbox.next_attempt_at <= clock_timestamp())
            or (outbox.status = 'dispatching' and outbox.locked_until < clock_timestamp())
          )
          and outbox.dispatch_attempts >= $2
          and (
            (outbox.job_kind = 'ingest' and (
              run.status = 'queued'
              or (run.status = 'processing' and run.stage in ('download', 'extract', 'ocr', 'persist')
                and run.lease_expires_at < clock_timestamp())
              or (run.status = 'failed' and run.stage = 'failed'
                and coalesce(run.error_code, '') <> all($3::text[]) and run.ingest_attempt_count < 3)
            ))
            or (outbox.job_kind = 'chunk' and (
              (run.status = 'review' and run.stage = 'structure_review' and run.approved_at is not null)
              or (run.status = 'processing' and run.stage = 'chunking'
                and run.lease_expires_at < clock_timestamp())
              or (run.status = 'failed' and run.stage = 'chunk_failed'
                and coalesce(run.error_code, '') <> all($3::text[]) and run.chunk_attempt_count < 3)
              or (run.status = 'completed' and exists (
                select 1 from textbook_chunk_builds build
                 where build.ingestion_run_id = run.id and build.chunking_version = outbox.work_key
                   and (
                     build.status = 'queued'
                     or (build.status = 'processing' and build.lease_expires_at < clock_timestamp())
                     or (build.status = 'failed' and coalesce(build.error_code, '') <> all($3::text[])
                       and build.attempt_count < 3)
                   )
              ))
            ))
          )
        order by outbox.next_attempt_at, outbox.created_at, outbox.id
        for update of outbox, run skip locked
        limit $1`,
      [limit, MAX_DISPATCH_ATTEMPTS, TEXTBOOK_PERMANENT_FAILURE_CODES],
    );
    for (const row of exhausted.rows) {
      const stage = row.jobKind === "chunk" ? "chunk_failed" : "failed";
      if (!(row.jobKind === "chunk" && row.runStatus === "completed")) {
        const run = await client.query(
          `update textbook_ingestion_runs
              set status = 'failed', stage = $2, error_code = 'dispatch_attempts_exhausted',
                  completed_at = clock_timestamp(), lease_token = null,
                  lease_expires_at = null, heartbeat_at = null
            where id = $1 and status <> 'cancelled'`,
          [row.ingestionRunId, stage],
        );
        if (run.rowCount !== 1) throw new Error("textbook outbox dispatch aggregate fence lost");
      }
      if (row.jobKind === "chunk") {
        const build = await client.query(
          `update textbook_chunk_builds
              set status = 'failed', error_code = 'dispatch_attempts_exhausted',
                  lease_token = null, lease_expires_at = null, heartbeat_at = null
            where ingestion_run_id = $1 and chunking_version = $2
              and status not in ('completed','cancelled')`,
          [row.ingestionRunId, row.workKey],
        );
        if (build.rowCount !== 1) throw new Error("textbook outbox dispatch build fence lost");
      }
      const outbox = await client.query(
        `update textbook_job_outbox
            set status = 'failed', last_error_code = 'dispatch_attempts_exhausted',
                lock_token = null, locked_until = null
          where id = $1 and status in ('dispatched','dispatching') and dispatch_attempts >= $2`,
        [row.id, MAX_DISPATCH_ATTEMPTS],
      );
      if (outbox.rowCount !== 1) throw new Error("textbook outbox dispatch budget fence lost");
    }

    const exhaustedCount = exhausted.rows.length;
    const remainingLimit = limit - exhaustedCount;
    const lockToken = crypto.randomUUID();
    const result = await client.query<{
      id: string;
      ingestionRunId: string;
      jobKind: TextbookJobKind;
      jobId: string;
      payload: Record<string, unknown>;
      dispatchAttempts: number;
    }>(
      `with due as (
         select outbox.id
           from textbook_job_outbox outbox
           join textbook_ingestion_runs run on run.id = outbox.ingestion_run_id
          where outbox.dispatch_attempts < $5 and (
              (outbox.status = 'pending' and outbox.next_attempt_at <= clock_timestamp())
              or (outbox.status = 'dispatching' and outbox.locked_until < clock_timestamp())
              or (
                outbox.status = 'dispatched' and outbox.next_attempt_at <= clock_timestamp()
                and (
                  (outbox.job_kind = 'ingest' and (
                    run.status = 'queued'
                    or (run.status = 'processing' and run.stage in ('download', 'extract', 'ocr', 'persist') and run.lease_expires_at < clock_timestamp())
                    or (run.status = 'failed' and run.stage = 'failed'
                      and coalesce(run.error_code, '') <> all($4::text[]) and run.ingest_attempt_count < 3)
                  ))
                  or (outbox.job_kind = 'chunk' and (
                    (run.status = 'review' and run.stage = 'structure_review' and run.approved_at is not null)
                    or (run.status = 'processing' and run.stage = 'chunking' and run.lease_expires_at < clock_timestamp())
                    or (run.status = 'failed' and run.stage = 'chunk_failed'
                      and coalesce(run.error_code, '') <> all($4::text[]) and run.chunk_attempt_count < 3)
                    or (run.status = 'completed' and exists (
                      select 1 from textbook_chunk_builds build
                       where build.ingestion_run_id = run.id and build.chunking_version = outbox.work_key
                         and (
                           build.status = 'queued'
                           or (build.status = 'processing' and build.lease_expires_at < clock_timestamp())
                           or (build.status = 'failed' and coalesce(build.error_code, '') <> all($4::text[])
                             and build.attempt_count < 3)
                         )
                    ))
                  ))
                )
              )
            )
          order by outbox.next_attempt_at, outbox.created_at, outbox.id
          for update skip locked
          limit $1
       )
       update textbook_job_outbox outbox
          set status = 'dispatching', dispatch_attempts = outbox.dispatch_attempts + 1,
              lock_token = $2, locked_until = clock_timestamp() + ($3::int * interval '1 millisecond')
         from due
        where outbox.id = due.id
       returning outbox.id, outbox.ingestion_run_id as "ingestionRunId",
                 outbox.job_kind as "jobKind", outbox.job_id as "jobId",
                 outbox.payload, outbox.dispatch_attempts as "dispatchAttempts"`,
      [remainingLimit, lockToken, DISPATCH_LEASE_MS, TEXTBOOK_PERMANENT_FAILURE_CODES, MAX_DISPATCH_ATTEMPTS],
    );
    await client.query("commit");
    return {
      jobs: result.rows.map((row) => ({ ...row, lockToken })),
      terminalized: exhaustedCount,
    };
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function terminalizeDispatchBudget(pool: pg.Pool, job: TextbookOutboxJob): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const durable = await client.query<{ ingestionRunId: string; jobKind: TextbookJobKind; workKey: string }>(
      `select ingestion_run_id as "ingestionRunId", job_kind as "jobKind", work_key as "workKey"
         from textbook_job_outbox
        where id = $1 and lock_token = $2 and status = 'dispatching'
        for update`,
      [job.id, job.lockToken],
    );
    const row = durable.rows[0];
    if (!row) throw new Error("textbook outbox dispatch lease lost");
    const stage = row.jobKind === "chunk" ? "chunk_failed" : "failed";
    await client.query(
      `update textbook_ingestion_runs
          set status = 'failed', stage = $2, error_code = 'dispatch_attempts_exhausted',
              completed_at = clock_timestamp(), lease_token = null,
              lease_expires_at = null, heartbeat_at = null
        where id = $1 and status <> 'cancelled'`,
      [row.ingestionRunId, stage],
    );
    if (row.jobKind === "chunk") {
      await client.query(
        `update textbook_chunk_builds
            set status = 'failed', error_code = 'dispatch_attempts_exhausted',
                lease_token = null, lease_expires_at = null, heartbeat_at = null
          where ingestion_run_id = $1 and chunking_version = $2
            and status not in ('completed','cancelled')`,
        [row.ingestionRunId, row.workKey],
      );
    }
    const updated = await client.query(
      `update textbook_job_outbox
          set status = 'failed', last_error_code = 'dispatch_attempts_exhausted',
              lock_token = null, locked_until = null
        where id = $1 and lock_token = $2 and status = 'dispatching'`,
      [job.id, job.lockToken],
    );
    if (updated.rowCount !== 1) throw new Error("textbook outbox dispatch lease lost");
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

function normalizeDispatchError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.trim().slice(0, 160) || "dispatch_failed";
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
