import { config } from "dotenv";

config({ path: new URL("../../../.env", import.meta.url).pathname });

import pg from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  enqueueTextbookJob,
  reconcileTextbookJobs,
  terminalizeTextbookOutboxJob,
  type TextbookOutboxJob,
} from "../src/textbook-job-outbox.js";

const connectionString = process.env.DATABASE_URL!;
const insertedJobIds: string[] = [];
const insertedSeriesIds: string[] = [];

async function createIngestionRun(client: pg.PoolClient): Promise<string> {
  const suffix = crypto.randomUUID();
  const fileId = crypto.randomUUID();
  const fileSha = suffix.replaceAll("-", "").repeat(2);
  const actor = await client.query<{ user_id: string }>(
    "select user_id from private.platform_root_admin where singleton",
  );
  const actorId = actor.rows[0]?.user_id;
  if (!actorId) throw new Error("primary_admin_fixture_missing");
  const result = await client.query<{ run_id: string; series_id: string }>(`
    with series as (
      insert into textbook_series (slug, name_vi)
      values ($1, 'Outbox test') returning id
    ), book as (
      insert into textbooks (series_id, education_level_code, grade_id, subject_id, title, normalized_title)
      select id, 'primary', 1, '11111111-1111-1111-1111-111111111111', 'Outbox', $2 from series
      returning id
    ), edition as (
      insert into textbook_editions (textbook_id, edition_label, rights_status)
      select id, 'Outbox', 'licensed' from book returning id
    ), file as (
      insert into textbook_files
         (id, edition_id, storage_path, original_filename, mime_type, size_bytes, sha256, extraction_version,
         reservation_key, reservation_actor_user_id, reservation_expires_at)
      select $8::uuid, id, id::text || '/' || $8::uuid::text || '/outbox.pdf', $3,
             'application/pdf', 10, $4, 'textbook-ingest-v1', $5, $7, now() + interval '1 day'
      from edition returning id
    ), run as (
      insert into textbook_ingestion_runs (file_id, pipeline_version, status, stage, job_id)
      select id, 'textbook-ingest-v1', 'queued', 'queued', $6 from file returning id
    )
    select run.id as run_id, series.id as series_id from run cross join series
  `, [`outbox-${suffix}`, `outbox-${suffix}`, `outbox.pdf`, fileSha, `outbox:${suffix}`, `outbox-run:${suffix}`, actorId, fileId]);
  insertedSeriesIds.push(result.rows[0]!.series_id);
  return result.rows[0]!.run_id;
}

async function transaction<T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const pool = new pg.Pool({ connectionString, max: 2 });
  const client = await pool.connect();
  try {
    await client.query("begin");
    const result = await work(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

afterEach(async () => {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await client.query("set session_replication_role = replica");
    if (insertedJobIds.length > 0) {
      await client.query("delete from textbook_job_outbox where job_id = any($1::text[])", [insertedJobIds.splice(0)]);
    }
    if (insertedSeriesIds.length > 0) {
      const seriesIds = insertedSeriesIds.splice(0);
      await client.query(`delete from textbook_chunk_builds where ingestion_run_id in (
          select run.id from textbook_ingestion_runs run
          join textbook_files file on file.id = run.file_id
          join textbook_editions edition on edition.id = file.edition_id
          join textbooks book on book.id = edition.textbook_id where book.series_id = any($1::uuid[])
        )`, [seriesIds]);
      await client.query(`
        delete from textbook_ingestion_runs where file_id in (
          select file.id from textbook_files file
          join textbook_editions edition on edition.id = file.edition_id
          join textbooks book on book.id = edition.textbook_id where book.series_id = any($1::uuid[])
        )
      `, [seriesIds]);
      await client.query(`delete from textbook_files where edition_id in (
          select edition.id from textbook_editions edition
          join textbooks book on book.id = edition.textbook_id where book.series_id = any($1::uuid[])
        )`, [seriesIds]);
      await client.query("delete from textbook_editions where textbook_id in (select id from textbooks where series_id = any($1::uuid[]))", [seriesIds]);
      await client.query("delete from textbooks where series_id = any($1::uuid[])", [seriesIds]);
      await client.query("delete from textbook_series where id = any($1::uuid[])", [seriesIds]);
    }
  } finally {
    await client.end();
  }
});

describe("textbook transactional outbox", () => {
  it("terminalizes the durable handoff when the real worker rejects a malformed payload", async () => {
    const fileId = crypto.randomUUID();
    const jobId = `ingest:${fileId}:textbook-ingest-v1`;
    insertedJobIds.push(jobId);
    let ingestionRunId = "";
    await transaction(async (client) => {
      ingestionRunId = await createIngestionRun(client);
      await enqueueTextbookJob(client, {
        aggregateId: ingestionRunId,
        jobId,
        jobKind: "ingest",
        payload: { fileId, ingestionRunId, pipelineVersion: "textbook-ingest-v1" },
      });
    });

    await expect(terminalizeTextbookOutboxJob(
      connectionString,
      jobId,
      "invalid_textbook_ingest_job",
    )).resolves.toBe(true);
    const client = new pg.Client({ connectionString });
    await client.connect();
    try {
      const stored = await client.query(
        `select job.status, job.last_error_code, run.status as run_status,
                run.stage as run_stage, run.error_code as run_error_code
           from textbook_job_outbox job
           join textbook_ingestion_runs run on run.id = job.ingestion_run_id
          where job.job_id = $1`,
        [jobId],
      );
      expect(stored.rows).toEqual([{
        status: "failed",
        last_error_code: "invalid_textbook_ingest_job",
        run_status: "failed",
        run_stage: "failed",
        run_error_code: "invalid_textbook_ingest_job",
      }]);
    } finally {
      await client.end();
    }
  });

  it("terminalizes a malformed chunk outbox, run, and exact version build atomically", async () => {
    let ingestionRunId = "";
    const jobId = `chunk:${crypto.randomUUID()}:textbook-chunk-v2`;
    insertedJobIds.push(jobId);
    await transaction(async (client) => {
      ingestionRunId = await createIngestionRun(client);
      await client.query("set local session_replication_role = replica");
      await client.query(
        `update textbook_ingestion_runs set status = 'review', stage = 'structure_review' where id = $1`,
        [ingestionRunId],
      );
      await client.query(
        `insert into textbook_chunk_builds (ingestion_run_id, chunking_version, status)
         values ($1, 'textbook-chunk-v2', 'queued')`,
        [ingestionRunId],
      );
      await enqueueTextbookJob(client, {
        aggregateId: ingestionRunId,
        jobId,
        jobKind: "chunk",
        payload: { editionId: crypto.randomUUID(), ingestionRunId, chunkingVersion: "textbook-chunk-v2",
          structureRevision: 1, structureHash: "a".repeat(64), sourceHash: "b".repeat(64) },
      });
    });
    await expect(terminalizeTextbookOutboxJob(
      connectionString,
      jobId,
      "invalid_textbook_chunk_job",
    )).resolves.toBe(true);
    const client = new pg.Client({ connectionString });
    await client.connect();
    try {
      const stored = await client.query(
        `select job.status, job.last_error_code, run.status as run_status,
                run.stage as run_stage, run.error_code as run_error_code,
                build.status as build_status, build.error_code as build_error_code
           from textbook_job_outbox job
           join textbook_ingestion_runs run on run.id = job.ingestion_run_id
           join textbook_chunk_builds build on build.ingestion_run_id = run.id
                and build.chunking_version = job.work_key
          where job.job_id = $1`,
        [jobId],
      );
      expect(stored.rows).toEqual([{
        status: "failed",
        last_error_code: "invalid_textbook_chunk_job",
        run_status: "failed",
        run_stage: "chunk_failed",
        run_error_code: "invalid_textbook_chunk_job",
        build_status: "failed",
        build_error_code: "invalid_textbook_chunk_job",
      }]);
    } finally {
      await client.end();
    }
  });

  it("fails closed when a stable job id is reused with a different payload", async () => {
    const jobId = `ingest:${crypto.randomUUID()}:textbook-ingest-v1`;
    insertedJobIds.push(jobId);
    let ingestionRunId = "";
    await transaction(async (client) => {
      ingestionRunId = await createIngestionRun(client);
      await enqueueTextbookJob(client, {
        aggregateId: ingestionRunId,
        jobId,
        jobKind: "ingest",
        payload: { fileId: crypto.randomUUID(), ingestionRunId, pipelineVersion: "textbook-ingest-v1" },
      });
    });
    await expect(transaction(async (client) => enqueueTextbookJob(client, {
      aggregateId: ingestionRunId,
      jobId,
      jobKind: "ingest",
      payload: { fileId: crypto.randomUUID(), ingestionRunId, pipelineVersion: "textbook-ingest-v1" },
    }))).rejects.toThrow("textbook outbox identity conflict");
  });

  it("never revives a terminal phase but permits an explicitly retryable failed phase", async () => {
    const fileId = crypto.randomUUID();
    const jobId = `ingest:${fileId}:textbook-ingest-v1`;
    insertedJobIds.push(jobId);
    let ingestionRunId = "";
    const payload = { fileId, ingestionRunId: "", pipelineVersion: "textbook-ingest-v1" };
    await transaction(async (client) => {
      ingestionRunId = await createIngestionRun(client);
      payload.ingestionRunId = ingestionRunId;
      await enqueueTextbookJob(client, { aggregateId: ingestionRunId, jobId, jobKind: "ingest", payload });
      await client.query("set local session_replication_role = replica");
      await client.query(
        `update textbook_ingestion_runs
            set status = 'failed', stage = 'failed', error_code = 'attempts_exhausted',
                attempt_count = 3, ingest_attempt_count = 3, completed_at = now()
          where id = $1`,
        [ingestionRunId],
      );
      await client.query(
        `update textbook_job_outbox set status = 'failed', last_error_code = 'attempts_exhausted'
          where job_id = $1`,
        [jobId],
      );
    });

    await expect(transaction((client) => enqueueTextbookJob(client, {
      aggregateId: ingestionRunId,
      jobId,
      jobKind: "ingest",
      payload,
    }))).rejects.toThrow("textbook outbox identity conflict");

    const client = new pg.Client({ connectionString });
    await client.connect();
    try {
      const terminal = await client.query(
        `select status, last_error_code from textbook_job_outbox where job_id = $1`,
        [jobId],
      );
      expect(terminal.rows).toEqual([{ status: "failed", last_error_code: "attempts_exhausted" }]);
    } finally {
      await client.end();
    }

    const retryFileId = crypto.randomUUID();
    const retryJobId = `ingest:${retryFileId}:textbook-ingest-v1`;
    insertedJobIds.push(retryJobId);
    let retryRunId = "";
    const retryPayload = { fileId: retryFileId, ingestionRunId: "", pipelineVersion: "textbook-ingest-v1" };
    await transaction(async (client) => {
      retryRunId = await createIngestionRun(client);
      retryPayload.ingestionRunId = retryRunId;
      await enqueueTextbookJob(client, { aggregateId: retryRunId, jobId: retryJobId, jobKind: "ingest", payload: retryPayload });
      await client.query(
        `update textbook_ingestion_runs
            set status = 'failed', stage = 'failed', error_code = 'download_failed', completed_at = now()
          where id = $1`,
        [retryRunId],
      );
      await client.query(
        `update textbook_job_outbox set status = 'failed', last_error_code = 'download_failed'
          where job_id = $1`,
        [retryJobId],
      );
    });
    await expect(transaction((client) => enqueueTextbookJob(client, {
      aggregateId: retryRunId,
      jobId: retryJobId,
      jobKind: "ingest",
      payload: retryPayload,
    }))).resolves.toBeUndefined();
    const revived = new pg.Client({ connectionString });
    await revived.connect();
    try {
      const stored = await revived.query(
        `select status, last_error_code from textbook_job_outbox where job_id = $1`,
        [retryJobId],
      );
      expect(stored.rows).toEqual([{ status: "pending", last_error_code: null }]);
    } finally {
      await revived.end();
    }
  });

  it("dispatches a transactionally committed job and records its durable state", async () => {
    const fileId = crypto.randomUUID();
    let ingestionRunId = "";
    const jobId = `ingest:${fileId}:textbook-ingest-v1`;
    insertedJobIds.push(jobId);
    await transaction(async (client) => {
      ingestionRunId = await createIngestionRun(client);
      await enqueueTextbookJob(client, {
        aggregateId: ingestionRunId,
        jobId,
        jobKind: "ingest",
        payload: { fileId, ingestionRunId, pipelineVersion: "textbook-ingest-v1" },
      });
    });

    const dispatched: TextbookOutboxJob[] = [];
    await expect(reconcileTextbookJobs({
      connectionString,
      dispatch: async (job) => { dispatched.push(job); },
    })).resolves.toMatchObject({ claimed: 1, dispatched: 1, failed: 0 });
    expect(dispatched).toEqual([expect.objectContaining({ jobId, jobKind: "ingest" })]);

    const client = new pg.Client({ connectionString });
    await client.connect();
    try {
      const stored = await client.query(
        "select status, dispatch_attempts, dispatched_at, lock_token from textbook_job_outbox where job_id = $1",
        [jobId],
      );
      expect(stored.rows).toEqual([expect.objectContaining({
        status: "dispatched",
        dispatch_attempts: 1,
        dispatched_at: expect.any(Date),
        lock_token: null,
      })]);
    } finally {
      await client.end();
    }

    await transaction((connection) => connection.query(
      `update textbook_job_outbox set next_attempt_at = clock_timestamp() - interval '1 second'
        where job_id = $1`,
      [jobId],
    ));
    await expect(reconcileTextbookJobs({
      connectionString,
      dispatch: async (job) => { dispatched.push(job); },
    })).resolves.toMatchObject({ claimed: 1, dispatched: 1, failed: 0 });
    expect(dispatched).toHaveLength(2);
  });

  it("reconciles only the job kind whose durable stage is claimable", async () => {
    let ingestionRunId = "";
    const jobId = `chunk:${crypto.randomUUID()}:textbook-chunk-v2`;
    insertedJobIds.push(jobId);
    await transaction(async (client) => {
      ingestionRunId = await createIngestionRun(client);
      await enqueueTextbookJob(client, {
        aggregateId: ingestionRunId,
        jobId,
        jobKind: "chunk",
        payload: { editionId: crypto.randomUUID(), ingestionRunId, chunkingVersion: "textbook-chunk-v2",
          structureRevision: 1, structureHash: "a".repeat(64), sourceHash: "b".repeat(64) },
      });
    });
    await reconcileTextbookJobs({ connectionString, dispatch: async () => undefined });

    const client = new pg.Client({ connectionString });
    await client.connect();
    await client.query(
      `update textbook_ingestion_runs
          set status = 'processing', stage = 'download', started_at = now(),
              lease_token = gen_random_uuid(), lease_expires_at = now() - interval '1 second', heartbeat_at = now(),
              attempt_count = attempt_count + 1, ingest_attempt_count = ingest_attempt_count + 1
        where id = $1`,
      [ingestionRunId],
    );
    await client.end();
    await expect(reconcileTextbookJobs({
      connectionString,
      dispatch: async () => { throw new Error("chunk must not be revived during ingest"); },
    })).resolves.toMatchObject({ claimed: 0, dispatched: 0, failed: 0 });
  });

  it("reclaims an expired dispatcher lease after process death", async () => {
    let ingestionRunId = "";
    await transaction(async (client) => {
      ingestionRunId = await createIngestionRun(client);
      const actualJobId = `chunk:${ingestionRunId}:textbook-chunk-v2`;
      insertedJobIds.push(actualJobId);
      await enqueueTextbookJob(client, {
        aggregateId: ingestionRunId,
        jobId: actualJobId,
        jobKind: "chunk",
        payload: { editionId: crypto.randomUUID(), ingestionRunId, chunkingVersion: "textbook-chunk-v2",
          structureRevision: 1, structureHash: "a".repeat(64), sourceHash: "b".repeat(64) },
      });
    });
    const actualJobId = insertedJobIds.at(-1)!;
    const client = new pg.Client({ connectionString });
    await client.connect();
    await client.query(
      `update textbook_job_outbox
          set status = 'dispatching', dispatch_attempts = dispatch_attempts + 1,
              lock_token = gen_random_uuid(), locked_until = now() - interval '1 second'
        where job_id = $1`,
      [actualJobId],
    );
    await client.end();

    let calls = 0;
    await expect(reconcileTextbookJobs({
      connectionString,
      dispatch: async () => { calls += 1; },
    })).resolves.toMatchObject({ claimed: 1, dispatched: 1 });
    expect(calls).toBe(1);
  });

  it("uses the database clock despite process clock skew", async () => {
    let ingestionRunId = "";
    const jobId = `ingest:${crypto.randomUUID()}:textbook-ingest-v1`;
    insertedJobIds.push(jobId);
    await transaction(async (client) => {
      ingestionRunId = await createIngestionRun(client);
      await enqueueTextbookJob(client, {
        aggregateId: ingestionRunId,
        jobId,
        jobKind: "ingest",
        payload: { fileId: crypto.randomUUID(), ingestionRunId, pipelineVersion: "textbook-ingest-v1" },
      });
      await client.query(
        `update textbook_job_outbox set next_attempt_at = clock_timestamp() + interval '1 hour'
          where job_id = $1`,
        [jobId],
      );
    });
    const dbClock = await transaction(async (client) => (
      await client.query<{ now: Date }>("select clock_timestamp() as now")
    ).rows[0]!.now);
    vi.setSystemTime(new Date(dbClock.getTime() + 2 * 60 * 60 * 1000));
    try {
      await expect(reconcileTextbookJobs({ connectionString, dispatch: async () => undefined }))
        .resolves.toEqual({ claimed: 0, dispatched: 0, failed: 0 });
      await transaction((client) => client.query(
        `update textbook_job_outbox set next_attempt_at = clock_timestamp() - interval '1 second'
          where job_id = $1`,
        [jobId],
      ));
      vi.setSystemTime(new Date(dbClock.getTime() - 2 * 60 * 60 * 1000));
      await expect(reconcileTextbookJobs({ connectionString, dispatch: async () => undefined }))
        .resolves.toEqual({ claimed: 1, dispatched: 1, failed: 0 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("terminalizes dispatch after the finite database-enforced budget", async () => {
    let ingestionRunId = "";
    const jobId = `ingest:${crypto.randomUUID()}:textbook-ingest-v1`;
    insertedJobIds.push(jobId);
    await transaction(async (client) => {
      ingestionRunId = await createIngestionRun(client);
      await enqueueTextbookJob(client, {
        aggregateId: ingestionRunId,
        jobId,
        jobKind: "ingest",
        payload: { fileId: crypto.randomUUID(), ingestionRunId, pipelineVersion: "textbook-ingest-v1" },
      });
    });

    let calls = 0;
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      await transaction((client) => client.query(
        `update textbook_job_outbox set next_attempt_at = clock_timestamp() - interval '1 second'
          where job_id = $1`,
        [jobId],
      ));
      const result = await reconcileTextbookJobs({
        connectionString,
        dispatch: async () => { calls += 1; throw new Error("redis unavailable"); },
      });
      expect(result).toMatchObject({ claimed: 1, dispatched: 0, failed: 1 });
    }
    expect(calls).toBe(5);
    const client = new pg.Client({ connectionString });
    await client.connect();
    try {
      const stored = await client.query(
        `select job.status, job.dispatch_attempts, job.last_error_code,
                run.status as run_status, run.stage as run_stage, run.error_code as run_error_code
           from textbook_job_outbox job join textbook_ingestion_runs run on run.id = job.ingestion_run_id
          where job.job_id = $1`,
        [jobId],
      );
      expect(stored.rows).toEqual([{
        status: "failed",
        dispatch_attempts: 5,
        last_error_code: "dispatch_attempts_exhausted",
        run_status: "failed",
        run_stage: "failed",
        run_error_code: "dispatch_attempts_exhausted",
      }]);
    } finally {
      await client.end();
    }
    await expect(reconcileTextbookJobs({ connectionString, dispatch: async () => { calls += 1; } }))
      .resolves.toEqual({ claimed: 0, dispatched: 0, failed: 0 });
    expect(calls).toBe(5);
  });

  it.each(["ingest", "chunk"] as const)(
    "terminalizes %s after five successful but unclaimed visibility windows",
    async (jobKind) => {
      let ingestionRunId = "";
      const workKey = jobKind === "ingest" ? "textbook-ingest-v1" : "textbook-chunk-v2";
      const jobId = `${jobKind}:${crypto.randomUUID()}:${workKey}`;
      insertedJobIds.push(jobId);
      await transaction(async (client) => {
        ingestionRunId = await createIngestionRun(client);
        if (jobKind === "chunk") {
          await client.query(
            `insert into textbook_chunk_builds (ingestion_run_id, chunking_version, status)
             values ($1, $2, 'queued')`,
            [ingestionRunId, workKey],
          );
        }
        await enqueueTextbookJob(client, {
          aggregateId: ingestionRunId,
          jobId,
          jobKind,
          payload: jobKind === "ingest"
            ? { fileId: crypto.randomUUID(), ingestionRunId, pipelineVersion: workKey }
            : { editionId: crypto.randomUUID(), ingestionRunId, chunkingVersion: workKey,
              structureRevision: 1, structureHash: "a".repeat(64), sourceHash: "b".repeat(64) },
        });
        if (jobKind === "chunk") {
          await client.query("set local session_replication_role = replica");
          await client.query(
            `update textbook_ingestion_runs
                set status = 'completed', stage = 'completed', error_code = null,
                    completed_at = clock_timestamp(), lease_token = null,
                    lease_expires_at = null, heartbeat_at = null,
                    structure_revision = 1, structure_hash = $2,
                    approved_structure_revision = 1, approved_structure_hash = $2,
                    approved_source_hash = $3, approved_at = clock_timestamp(),
                    approved_by_user_id = (
                      select file.reservation_actor_user_id from textbook_files file
                       where file.id = textbook_ingestion_runs.file_id
                    )
              where id = $1`,
            [ingestionRunId, "a".repeat(64), "b".repeat(64)],
          );
        }
      });

      let calls = 0;
      for (let attempt = 1; attempt <= 5; attempt += 1) {
        await transaction((client) => client.query(
          `update textbook_job_outbox set next_attempt_at = clock_timestamp() - interval '1 second'
            where job_id = $1`,
          [jobId],
        ));
        await expect(reconcileTextbookJobs({
          connectionString,
          dispatch: async () => { calls += 1; },
        })).resolves.toEqual({ claimed: 1, dispatched: 1, failed: 0 });
      }

      await transaction((client) => client.query(
        `update textbook_job_outbox set next_attempt_at = clock_timestamp() - interval '1 second'
          where job_id = $1`,
        [jobId],
      ));
      await expect(reconcileTextbookJobs({
        connectionString,
        dispatch: async () => { calls += 1; },
      })).resolves.toEqual({ claimed: 0, dispatched: 0, failed: 1 });
      expect(calls).toBe(5);

      const stored = await transaction((client) => client.query(
        `select job.status, job.dispatch_attempts, job.last_error_code,
                run.status as run_status, run.stage as run_stage, run.error_code as run_error_code,
                build.status as build_status, build.error_code as build_error_code
           from textbook_job_outbox job
           join textbook_ingestion_runs run on run.id = job.ingestion_run_id
           left join textbook_chunk_builds build on build.ingestion_run_id = run.id
                and build.chunking_version = job.work_key
          where job.job_id = $1`,
        [jobId],
      ));
      expect(stored.rows).toEqual([{
        status: "failed",
        dispatch_attempts: 5,
        last_error_code: "dispatch_attempts_exhausted",
        run_status: jobKind === "ingest" ? "failed" : "completed",
        run_stage: jobKind === "ingest" ? "failed" : "completed",
        run_error_code: jobKind === "ingest" ? "dispatch_attempts_exhausted" : null,
        build_status: jobKind === "ingest" ? null : "failed",
        build_error_code: jobKind === "ingest" ? null : "dispatch_attempts_exhausted",
      }]);
    },
  );

  it.each(["ingest", "chunk"] as const)(
    "terminalizes an expired %s dispatcher lease at attempt five without callback six",
    async (jobKind) => {
      let ingestionRunId = "";
      const workKey = jobKind === "ingest" ? "textbook-ingest-v1" : "textbook-chunk-v2";
      const jobId = `${jobKind}:${crypto.randomUUID()}:${workKey}`;
      insertedJobIds.push(jobId);
      await transaction(async (client) => {
        ingestionRunId = await createIngestionRun(client);
        if (jobKind === "chunk") {
          await client.query(
            `insert into textbook_chunk_builds (ingestion_run_id, chunking_version, status)
             values ($1, $2, 'queued')`,
            [ingestionRunId, workKey],
          );
        }
        await enqueueTextbookJob(client, {
          aggregateId: ingestionRunId,
          jobId,
          jobKind,
          payload: jobKind === "ingest"
            ? { fileId: crypto.randomUUID(), ingestionRunId, pipelineVersion: workKey }
            : { editionId: crypto.randomUUID(), ingestionRunId, chunkingVersion: workKey,
              structureRevision: 1, structureHash: "a".repeat(64), sourceHash: "b".repeat(64) },
        });
        await client.query("set local session_replication_role = replica");
        if (jobKind === "chunk") {
          await client.query(
            `update textbook_ingestion_runs
                set status = 'completed', stage = 'completed', error_code = null,
                    completed_at = clock_timestamp(), lease_token = null,
                    lease_expires_at = null, heartbeat_at = null,
                    structure_revision = 1, structure_hash = $2,
                    approved_structure_revision = 1, approved_structure_hash = $2,
                    approved_source_hash = $3, approved_at = clock_timestamp(),
                    approved_by_user_id = (
                      select file.reservation_actor_user_id from textbook_files file
                       where file.id = textbook_ingestion_runs.file_id
                    )
              where id = $1`,
            [ingestionRunId, "a".repeat(64), "b".repeat(64)],
          );
        }
        await client.query(
          `update textbook_job_outbox
              set status = 'dispatching', dispatch_attempts = 5,
                  lock_token = gen_random_uuid(), locked_until = clock_timestamp() - interval '1 second'
            where job_id = $1`,
          [jobId],
        );
      });

      let calls = 0;
      await expect(reconcileTextbookJobs({
        connectionString,
        dispatch: async () => { calls += 1; },
      })).resolves.toEqual({ claimed: 0, dispatched: 0, failed: 1 });
      expect(calls).toBe(0);
      const stored = await transaction((client) => client.query(
        `select job.status, job.dispatch_attempts, job.last_error_code,
                run.status as run_status, run.stage as run_stage, run.error_code as run_error_code,
                build.status as build_status, build.error_code as build_error_code
           from textbook_job_outbox job
           join textbook_ingestion_runs run on run.id = job.ingestion_run_id
           left join textbook_chunk_builds build on build.ingestion_run_id = run.id
                and build.chunking_version = job.work_key
          where job.job_id = $1`,
        [jobId],
      ));
      expect(stored.rows).toEqual([{
        status: "failed",
        dispatch_attempts: 5,
        last_error_code: "dispatch_attempts_exhausted",
        run_status: jobKind === "ingest" ? "failed" : "completed",
        run_stage: jobKind === "ingest" ? "failed" : "completed",
        run_error_code: jobKind === "ingest" ? "dispatch_attempts_exhausted" : null,
        build_status: jobKind === "ingest" ? null : "failed",
        build_error_code: jobKind === "ingest" ? null : "dispatch_attempts_exhausted",
      }]);
    },
  );

  it("makes the full permanent run and outbox tuples immutable", async () => {
    const fileId = crypto.randomUUID();
    const jobId = `ingest:${fileId}:textbook-ingest-v1`;
    insertedJobIds.push(jobId);
    let ingestionRunId = "";
    await transaction(async (client) => {
      ingestionRunId = await createIngestionRun(client);
      await enqueueTextbookJob(client, {
        aggregateId: ingestionRunId,
        jobId,
        jobKind: "ingest",
        payload: { fileId, ingestionRunId, pipelineVersion: "textbook-ingest-v1" },
      });
      await client.query("set local session_replication_role = replica");
      await client.query(
        `update textbook_ingestion_runs
            set status = 'failed', stage = 'failed', error_code = 'attempts_exhausted',
                completed_at = clock_timestamp(), attempt_count = 3, ingest_attempt_count = 3
          where id = $1`,
        [ingestionRunId],
      );
      await client.query(
        `update textbook_job_outbox
            set status = 'failed', last_error_code = 'attempts_exhausted', dispatch_attempts = 3
          where job_id = $1`,
        [jobId],
      );
    });
    await expect(transaction((client) => client.query(
      `update textbook_ingestion_runs set error_code = 'download_failed' where id = $1`,
      [ingestionRunId],
    ))).rejects.toThrow(/textbook_permanent_run_failure_immutable/i);
    await expect(transaction((client) => client.query(
      `update textbook_ingestion_runs set metrics = '{"drift":true}'::jsonb where id = $1`,
      [ingestionRunId],
    ))).rejects.toThrow(/textbook_permanent_run_failure_immutable/i);
    await expect(transaction((client) => client.query(
      `update textbook_job_outbox set dispatch_attempts = 4 where job_id = $1`,
      [jobId],
    ))).rejects.toThrow(/textbook_permanent_outbox_failure_immutable/i);
  });
});
