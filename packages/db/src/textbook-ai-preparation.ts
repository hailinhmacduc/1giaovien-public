import crypto from "node:crypto";
import pg, { type PoolClient } from "pg";

export const TEXTBOOK_AI_PREPARATION_VERSION = "sgk-ai-prep-v1" as const;
export type TextbookAiPreparationCompatibleVersion = typeof TEXTBOOK_AI_PREPARATION_VERSION;
const MAX_DISPATCH_ATTEMPTS = 5;
const DISPATCH_LEASE_MS = 30_000;
const REDIS_VISIBILITY_MS = 120_000;

export interface TextbookAiPreparationJob {
  id: string;
  preparationRunId: string;
  jobId: string;
  payload: { preparationRunId: string; preparationVersion: TextbookAiPreparationCompatibleVersion };
  dispatchAttempts: number;
  lockToken: string;
}

export interface EnqueueTextbookAiPreparationResult {
  created: number;
  resumed: number;
  existing: number;
  skipped: Array<{ editionId: string; reason: string }>;
  runs: Array<{ editionId: string; preparationRunId: string; status: string }>;
}

export async function terminalizeTextbookAiPreparationJob(
  connectionString: string,
  jobId: string,
  errorCode: "invalid_textbook_prepare_job",
): Promise<boolean> {
  const client = createClient(connectionString);
  await client.connect();
  try {
    await client.query("begin");
    const durable = await client.query<{ id: string; preparationRunId: string; status: string }>(
      `select job.id, job.preparation_run_id as "preparationRunId", job.status
         from textbook_ai_preparation_jobs job
        where job.job_id = $1
        for update`,
      [jobId],
    );
    const row = durable.rows[0];
    if (!row || row.status === "cancelled") {
      await client.query("rollback");
      return false;
    }
    await client.query(
      `update textbook_ai_preparation_runs
          set status = 'failed', error_code = $2, lease_token = null, lease_expires_at = null
        where id = $1 and status in ('queued','processing')`,
      [row.preparationRunId, errorCode],
    );
    const terminalized = await client.query(
      `update textbook_ai_preparation_jobs
          set status = 'failed', last_error_code = $2, lock_token = null, locked_until = null
        where id = $1 and status <> 'cancelled'`,
      [row.id, errorCode],
    );
    await client.query("commit");
    return terminalized.rowCount === 1;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

type QueryClient = Pick<PoolClient, "query">;

/**
 * Creates at most one versioned preparation run per current usable ingestion
 * run. This deliberately does not mutate rights, review, chunk, or
 * publication state.
 */
export async function enqueueTextbookAiPreparationRuns(
  client: QueryClient,
  input: { editionIds?: string[] } = {},
): Promise<EnqueueTextbookAiPreparationResult> {
  const candidates = await client.query<{
    editionId: string;
    fileId: string;
    ingestionRunId: string;
    sourceFingerprint: string;
    sourceRevision: string;
  }>(
    `select edition.id as "editionId", file.id as "fileId", run.id as "ingestionRunId",
            private.textbook_ai_preparation_revision_fingerprint(
              file.id, run.id, file.ai_source_revision
            ) as "sourceFingerprint",
            file.ai_source_revision::text as "sourceRevision"
       from textbook_editions edition
       join textbook_files file on file.edition_id = edition.id
       join textbook_ingestion_runs run on run.id = file.current_ingestion_run_id and run.file_id = file.id
      where file.extraction_status = 'ready'
        and run.status in ('processing','review','completed')
        and exists (select 1 from textbook_pages page where page.file_id = file.id and page.ingestion_run_id = run.id)
        and ($1::uuid[] is null or edition.id = any($1::uuid[]))
      order by edition.created_at, edition.id`,
    [input.editionIds && input.editionIds.length > 0 ? input.editionIds : null],
  );
  const result: EnqueueTextbookAiPreparationResult = { created: 0, resumed: 0, existing: 0, skipped: [], runs: [] };
  const requested = new Set(input.editionIds ?? []);
  const seen = new Set<string>();

  for (const candidate of candidates.rows) {
    seen.add(candidate.editionId);
    const inserted = await client.query<{ id: string; status: string }>(
      `insert into textbook_ai_preparation_runs
         (edition_id, file_id, ingestion_run_id, normalization_version, source_fingerprint, source_revision)
       values ($1,$2,$3,$4,$5,$6)
       on conflict (ingestion_run_id, normalization_version, source_revision)
         where source_revision is not null do nothing
       returning id, status`,
      [candidate.editionId, candidate.fileId, candidate.ingestionRunId, TEXTBOOK_AI_PREPARATION_VERSION,
        candidate.sourceFingerprint, candidate.sourceRevision],
    );
    let row: { id: string; status: string; attemptCount: number; errorCode: string | null } | undefined = inserted.rows[0]
      ? { ...inserted.rows[0], attemptCount: 0, errorCode: null }
      : undefined;
    if (row) result.created += 1;
    else {
      const existing = await client.query<{ id: string; status: string; attemptCount: number; errorCode: string | null }>(
        `select id, status, attempt_count as "attemptCount", error_code as "errorCode"
           from textbook_ai_preparation_runs
          where ingestion_run_id = $1 and normalization_version = $2 and source_revision = $3
          for update`,
        [candidate.ingestionRunId, TEXTBOOK_AI_PREPARATION_VERSION, candidate.sourceRevision],
      );
      row = existing.rows[0];
      if (!row) throw new Error("textbook_ai_preparation_run_conflict");
      if (row.status === "failed" && row.attemptCount < 3 && row.errorCode !== "attempts_exhausted"
        && row.errorCode !== "dispatch_attempts_exhausted") {
        const resumed = await client.query<{ id: string; status: string }>(
          `update textbook_ai_preparation_runs
              set status = 'queued', error_code = null, completed_at = null,
                  metrics = coalesce(metrics, '{}'::jsonb) - 'last_error'
            where id = $1 and status = 'failed'
            returning id, status`,
          [row.id],
        );
        row = resumed.rows[0]
          ? { ...resumed.rows[0], attemptCount: row.attemptCount, errorCode: null }
          : row;
        result.resumed += 1;
      } else result.existing += 1;
    }
    await ensurePreparationJob(client, row.id, row.status);
    result.runs.push({ editionId: candidate.editionId, preparationRunId: row.id, status: row.status });
  }
  for (const editionId of requested) {
    if (!seen.has(editionId)) result.skipped.push({ editionId, reason: "no_current_ready_ingestion_run" });
  }
  return result;
}

async function ensurePreparationJob(client: QueryClient, preparationRunId: string, runStatus: string): Promise<void> {
  const payload = { preparationRunId, preparationVersion: TEXTBOOK_AI_PREPARATION_VERSION };
  const existing = await client.query<{ id: string; status: string }>(
    `select id, status from textbook_ai_preparation_jobs where preparation_run_id = $1 for update`,
    [preparationRunId],
  );
  const row = existing.rows[0];
  if (!row) {
    await client.query(
      `insert into textbook_ai_preparation_jobs (preparation_run_id, job_id, payload)
       values ($1,$2,$3::jsonb)`,
      [preparationRunId, `prepare:${preparationRunId}:${TEXTBOOK_AI_PREPARATION_VERSION}`, JSON.stringify(payload)],
    );
  } else if (row.status === "failed" && runStatus === "queued") {
    await client.query(
      `update textbook_ai_preparation_jobs
          set status = 'pending', next_attempt_at = clock_timestamp(), last_error_code = null,
              lock_token = null, locked_until = null
        where id = $1 and status = 'failed'`,
      [row.id],
    );
  }
}

export async function reconcileTextbookAiPreparationJobs(input: {
  connectionString: string;
  dispatch: (job: TextbookAiPreparationJob) => Promise<void>;
  limit?: number;
}): Promise<{ claimed: number; dispatched: number; failed: number }> {
  const limit = input.limit ?? 25;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("invalid textbook ai preparation reconcile limit");
  const pool = createPool(input.connectionString);
  try {
    await regenerateLegacyTextbookAiPreparationRuns(pool);
    const jobs = await claimDuePreparationJobs(pool, limit);
    let dispatched = 0;
    let failed = 0;
    for (const job of jobs) {
      try {
        await input.dispatch(job);
        const updated = await pool.query(
          `update textbook_ai_preparation_jobs
              set status = 'dispatched', dispatched_at = clock_timestamp(),
                  next_attempt_at = clock_timestamp() + ($3::int * interval '1 millisecond'),
                  lock_token = null, locked_until = null, last_error_code = null
            where id = $1 and lock_token = $2 and status = 'dispatching'`,
          [job.id, job.lockToken, REDIS_VISIBILITY_MS],
        );
        if (updated.rowCount !== 1) throw new Error("textbook_ai_preparation_dispatch_lease_lost");
        dispatched += 1;
      } catch (error) {
        const exhausted = job.dispatchAttempts >= MAX_DISPATCH_ATTEMPTS;
        const delayMs = Math.min(60_000, 1_000 * 2 ** Math.max(0, job.dispatchAttempts - 1));
        await pool.query(
          `update textbook_ai_preparation_jobs job
              set status = case when $3 then 'failed' else 'pending' end,
                  next_attempt_at = case when $3 then job.next_attempt_at
                    else clock_timestamp() + ($4::int * interval '1 millisecond') end,
                  lock_token = null, locked_until = null, last_error_code = $5
            where job.id = $1 and job.lock_token = $2 and job.status = 'dispatching'`,
          [job.id, job.lockToken, exhausted, delayMs, normalizeError(error)],
        );
        if (exhausted) {
          await pool.query(
            `update textbook_ai_preparation_runs run
                set status = 'failed', error_code = 'dispatch_attempts_exhausted',
                    lease_token = null, lease_expires_at = null
              from textbook_ai_preparation_jobs job
             where job.id = $1 and run.id = job.preparation_run_id
               and run.status in ('queued','processing')`,
            [job.id],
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

async function regenerateLegacyTextbookAiPreparationRuns(pool: pg.Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const files = await client.query<{ fileId: string }>(
      `select file.id as "fileId"
         from textbook_files file
        where exists (
          select 1 from textbook_ai_preparation_runs run
           where run.file_id = file.id and run.source_revision is null
             and (
               run.status in ('queued','processing')
               or (
                 run.status = 'completed'
                 and run.normalization_version = $1
                 and not exists (
                   select 1 from textbook_ai_preparation_runs replacement
                    where replacement.ingestion_run_id = run.ingestion_run_id
                      and replacement.normalization_version = run.normalization_version
                      and replacement.source_revision = file.ai_source_revision
                 )
               )
             )
        )
        order by file.id
        for update of file`,
      [TEXTBOOK_AI_PREPARATION_VERSION],
    );
    for (const { fileId } of files.rows) {
      const legacyRuns = await client.query<{
        id: string; editionId: string; ingestionRunId: string; normalizationVersion: string;
      }>(
        `select run.id, run.edition_id as "editionId", run.ingestion_run_id as "ingestionRunId",
                run.normalization_version as "normalizationVersion"
           from textbook_ai_preparation_runs run
           join textbook_files file on file.id = run.file_id
          where run.file_id = $1 and run.source_revision is null
            and (
              run.status in ('queued','processing')
              or (
                run.status = 'completed'
                and run.normalization_version = $2
                and not exists (
                  select 1 from textbook_ai_preparation_runs replacement
                   where replacement.ingestion_run_id = run.ingestion_run_id
                     and replacement.normalization_version = run.normalization_version
                     and replacement.source_revision = file.ai_source_revision
                )
              )
            )
          order by run.created_at, run.id for update of run`,
        [fileId, TEXTBOOK_AI_PREPARATION_VERSION],
      );
      for (const legacy of legacyRuns.rows) {
        await client.query(
          `update textbook_ai_preparation_jobs
              set status = 'cancelled', last_error_code = 'preparation_revision_required',
                  lock_token = null, locked_until = null
            where preparation_run_id = $1 and status in ('pending','dispatching','dispatched')`,
          [legacy.id],
        );
        await client.query(
          `update textbook_ai_preparation_runs
              set status = 'failed', error_code = 'preparation_revision_required',
                  lease_token = null, lease_expires_at = null
            where id = $1 and status in ('queued','processing')`,
          [legacy.id],
        );
        if (legacy.normalizationVersion !== TEXTBOOK_AI_PREPARATION_VERSION) continue;
        const replacement = await client.query<{ id: string; status: string }>(
          `insert into textbook_ai_preparation_runs
             (edition_id, file_id, ingestion_run_id, normalization_version,
              source_fingerprint, source_revision)
           select $2, file.id, $3, $4,
                  private.textbook_ai_preparation_revision_fingerprint(
                    file.id, $3, file.ai_source_revision
                  ), file.ai_source_revision
             from textbook_files file
            where file.id = $1 and file.current_ingestion_run_id = $3
              and file.extraction_status = 'ready'
              and exists (
                select 1 from textbook_pages page
                 where page.file_id = file.id and page.ingestion_run_id = $3
              )
           on conflict (ingestion_run_id, normalization_version, source_revision)
             where source_revision is not null do nothing
           returning id, status`,
          [fileId, legacy.editionId, legacy.ingestionRunId, TEXTBOOK_AI_PREPARATION_VERSION],
        );
        const current = replacement.rows[0] ?? (await client.query<{ id: string; status: string }>(
          `select id, status from textbook_ai_preparation_runs
            where ingestion_run_id = $1 and normalization_version = $2
              and source_revision = (
                select ai_source_revision from textbook_files where id = $3
              )`,
          [legacy.ingestionRunId, TEXTBOOK_AI_PREPARATION_VERSION, fileId],
        )).rows[0];
        if (current) await ensurePreparationJob(client, current.id, current.status);
      }
    }
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function claimDuePreparationJobs(pool: pg.Pool, limit: number): Promise<TextbookAiPreparationJob[]> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const lockToken = crypto.randomUUID();
    const claimed = await client.query<{
      id: string;
      preparationRunId: string;
      jobId: string;
      payload: TextbookAiPreparationJob["payload"];
      dispatchAttempts: number;
    }>(
      `with due as (
         select job.id
           from textbook_ai_preparation_jobs job
           join textbook_ai_preparation_runs run on run.id = job.preparation_run_id
          where job.dispatch_attempts < $4
            and (
              (job.status = 'pending' and job.next_attempt_at <= clock_timestamp())
              or (job.status = 'dispatching' and job.locked_until < clock_timestamp())
              or (job.status = 'dispatched' and job.next_attempt_at <= clock_timestamp()
                  and (run.status = 'queued' or (run.status = 'processing' and run.lease_expires_at < clock_timestamp())))
            )
            and run.status in ('queued','processing')
          order by job.next_attempt_at, job.created_at, job.id
          for update of job, run skip locked
          limit $1
       )
       update textbook_ai_preparation_jobs job
          set status = 'dispatching', dispatch_attempts = job.dispatch_attempts + 1,
              lock_token = $2, locked_until = clock_timestamp() + ($3::int * interval '1 millisecond')
         from due
        where job.id = due.id
       returning job.id, job.preparation_run_id as "preparationRunId", job.job_id as "jobId",
                 job.payload, job.dispatch_attempts as "dispatchAttempts"`,
      [limit, lockToken, DISPATCH_LEASE_MS, MAX_DISPATCH_ATTEMPTS],
    );
    await client.query("commit");
    return claimed.rows.map((row) => ({ ...row, lockToken }));
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function getTextbookAiPreparationReadiness(
  client: QueryClient,
  input: { editionIds?: string[] } = {},
) {
  const result = await client.query<{
    editionId: string;
    title: string;
    volume: string | null;
    runStatus: string | null;
    normalizationVersion: string | null;
    preparedChunks: number;
    cleanChunks: number;
    reviewChunks: number;
    duplicateChunks: number;
    reviewDebtPages: number;
    reviewDebtReasons: Record<string, number>;
    metrics: Record<string, unknown> | null;
  }>(
    `select edition.id as "editionId", textbook.title, textbook.volume,
            prep.status as "runStatus", prep.normalization_version as "normalizationVersion",
            coalesce(count(chunk.id), 0)::int as "preparedChunks",
            coalesce(count(chunk.id) filter (where chunk.quality_status = 'clean'), 0)::int as "cleanChunks",
            coalesce(count(chunk.id) filter (where chunk.quality_status = 'needs_review'), 0)::int as "reviewChunks",
            coalesce(count(chunk.id) filter (where chunk.duplicate_of_chunk_index is not null), 0)::int as "duplicateChunks",
            coalesce((prep.metrics -> 'review_debt' ->> 'page_count')::int, 0) as "reviewDebtPages",
            coalesce(prep.metrics -> 'review_debt' -> 'reasons', '{}'::jsonb) as "reviewDebtReasons",
            prep.metrics
       from textbook_editions edition
       join textbooks textbook on textbook.id = edition.textbook_id
       left join lateral (
         select run.* from textbook_ai_preparation_runs run
          join textbook_files source_file on source_file.id = run.file_id
          where run.edition_id = edition.id and run.normalization_version = $1
            and run.source_revision = source_file.ai_source_revision
          order by run.created_at desc limit 1
       ) prep on true
       left join textbook_ai_prepared_chunks chunk on chunk.preparation_run_id = prep.id
      where ($2::uuid[] is null or edition.id = any($2::uuid[]))
      group by edition.id, textbook.title, textbook.volume, prep.id,
               prep.status, prep.normalization_version, prep.metrics
      order by textbook.title, textbook.volume nulls first, edition.id`,
    [TEXTBOOK_AI_PREPARATION_VERSION, input.editionIds && input.editionIds.length > 0 ? input.editionIds : null],
  );
  return result.rows;
}

function createPool(connectionString: string): pg.Pool {
  const hostname = new URL(connectionString).hostname;
  const isLocal = hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1";
  return new pg.Pool({ connectionString, ssl: isLocal ? undefined : { rejectUnauthorized: false }, max: 2, allowExitOnIdle: true });
}

function createClient(connectionString: string): pg.Client {
  const hostname = new URL(connectionString).hostname;
  const isLocal = hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1";
  return new pg.Client({ connectionString, ssl: isLocal ? undefined : { rejectUnauthorized: false } });
}

function normalizeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.trim().slice(0, 160) || "dispatch_failed";
}
