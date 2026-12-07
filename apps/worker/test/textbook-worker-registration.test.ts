import { config } from "dotenv";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Queue, QueueEvents, UnrecoverableError, Worker } from "bullmq";
import type IORedis from "ioredis";

import { QUEUE, createRedisConnection } from "@soanday/domain";
import {
  closeTextbookWorkerProcessResources,
  closeWorkerResources,
  createWorkers,
  toWorkerCertificationError,
  workerFailureContext,
} from "../src/index.js";
import { dispatchTextbookOutboxJob } from "../src/textbook-outbox-reconciler.js";

config({ path: new URL("../../../.env", import.meta.url).pathname });

let connection: IORedis | undefined;
let workers: Worker[] = [];
let queueConnection: IORedis | undefined;
let ingestQueue: Queue<unknown> | undefined;
let chunkQueue: Queue<unknown> | undefined;
let ingestEvents: QueueEvents | undefined;
let chunkEvents: QueueEvents | undefined;
let ownsDb15 = false;
let testPrefix = "";
const durableSeriesIds: string[] = [];
const durableActorIds: string[] = [];

async function createMalformedDurableHandoff(kind: "ingest" | "chunk", jobId: string) {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const actorId = crypto.randomUUID();
    durableActorIds.push(actorId);
    const seriesId = crypto.randomUUID();
    const bookId = crypto.randomUUID();
    const editionId = crypto.randomUUID();
    const fileId = crypto.randomUUID();
    const runId = crypto.randomUUID();
    durableSeriesIds.push(seriesId);
    await client.query("insert into auth.users (id) values ($1)", [actorId]);
    await client.query("insert into platform_user_roles (user_id, role) values ($1, 'content_admin')", [actorId]);
    await client.query("insert into textbook_series (id, slug, name_vi) values ($1, $2, 'Worker malformed')", [seriesId, `worker-malformed-${seriesId}`]);
    await client.query(`insert into textbooks
      (id, series_id, education_level_code, grade_id, subject_id, title, normalized_title)
      values ($1, $2, 'primary', 1, '11111111-1111-1111-1111-111111111111', 'Worker', $3)`,
    [bookId, seriesId, `worker-${seriesId}`]);
    await client.query("insert into textbook_editions (id, textbook_id, edition_label, rights_status) values ($1, $2, 'Worker', 'licensed')", [editionId, bookId]);
    await client.query(`insert into textbook_files
      (id, edition_id, storage_path, original_filename, mime_type, size_bytes, sha256,
       extraction_version, reservation_key, reservation_actor_user_id, reservation_expires_at)
      values ($1, $2, $3, 'worker.pdf', 'application/pdf', 10, $4,
       'textbook-ingest-v1', $5, $6, clock_timestamp() + interval '1 day')`,
    [fileId, editionId, `${editionId}/${fileId}/worker.pdf`, fileId.replaceAll("-", "").repeat(2), `worker:${fileId}`, actorId]);
    await client.query(`insert into textbook_ingestion_runs
      (id, file_id, pipeline_version, status, stage, job_id)
      values ($1, $2, 'textbook-ingest-v1', 'queued', 'queued', $3)`, [runId, fileId, `run:${runId}`]);
    if (kind === "chunk") {
      await client.query("set session_replication_role = replica");
      await client.query("update textbook_ingestion_runs set status = 'review', stage = 'structure_review' where id = $1", [runId]);
      await client.query("set session_replication_role = origin");
      await client.query("insert into textbook_chunk_builds (ingestion_run_id, chunking_version, status) values ($1, 'textbook-chunk-v2', 'queued')", [runId]);
    }
    const payload = kind === "ingest"
      ? { fileId, ingestionRunId: runId, pipelineVersion: "textbook-ingest-v1" }
      : { editionId, ingestionRunId: runId, chunkingVersion: "textbook-chunk-v2", structureRevision: 1,
        structureHash: "b".repeat(64), sourceHash: "c".repeat(64) };
    await client.query(`insert into textbook_job_outbox
      (ingestion_run_id, job_kind, job_id, payload, work_key, status, dispatched_at)
      values ($1, $2, $3, $4::jsonb, $5, 'dispatched', clock_timestamp())`,
    [runId, kind, jobId, JSON.stringify(payload), kind === "ingest" ? "textbook-ingest-v1" : "textbook-chunk-v2"]);
    return { runId };
  } finally {
    await client.end();
  }
}

function redisDb15Url(): string {
  const url = new URL(process.env.REDIS_URL ?? "redis://127.0.0.1:6379");
  if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost" && url.hostname !== "::1") {
    throw new Error("worker registration tests require local Redis");
  }
  url.pathname = "/15";
  return url.toString();
}

beforeEach(async () => {
  testPrefix = `textbook-plan-a-test:${crypto.randomUUID()}`;
  const guard = createRedisConnection(redisDb15Url());
  try {
    expect(guard.options.db).toBe(15);
    const existing = await guard.keys(`${testPrefix}:*`);
    expect(existing).toEqual([]);
    ownsDb15 = true;
  } finally {
    await guard.quit();
  }
});

afterEach(async () => {
  await Promise.all([ingestEvents?.close(), chunkEvents?.close()]);
  ingestEvents = undefined;
  chunkEvents = undefined;
  await Promise.all([ingestQueue?.close(), chunkQueue?.close()]);
  ingestQueue = undefined;
  chunkQueue = undefined;
  await Promise.all(workers.map((worker) => worker.close()));
  workers = [];
  await connection?.quit();
  connection = undefined;
  await queueConnection?.quit();
  queueConnection = undefined;
  if (ownsDb15) {
    const cleanup = createRedisConnection(redisDb15Url());
    try {
      expect(cleanup.options.db).toBe(15);
      const keys = await cleanup.keys(`${testPrefix}:*`);
      if (keys.length > 0) await cleanup.del(...keys);
      expect(await cleanup.keys(`${testPrefix}:*`)).toEqual([]);
    } finally {
      await cleanup.quit();
      ownsDb15 = false;
    }
  }
  if (durableSeriesIds.length > 0) {
    const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    try {
      const ids = durableSeriesIds.splice(0);
      await client.query("set session_replication_role = replica");
      await client.query(`delete from textbook_storage_objects where edition_id in (select edition.id from textbook_editions edition join textbooks book on book.id = edition.textbook_id where book.series_id = any($1::uuid[]))`, [ids]);
      await client.query(`delete from textbook_chunk_builds where ingestion_run_id in (select run.id from textbook_ingestion_runs run join textbook_files file on file.id = run.file_id join textbook_editions edition on edition.id = file.edition_id join textbooks book on book.id = edition.textbook_id where book.series_id = any($1::uuid[]))`, [ids]);
      await client.query(`delete from textbook_job_outbox where ingestion_run_id in (select run.id from textbook_ingestion_runs run join textbook_files file on file.id = run.file_id join textbook_editions edition on edition.id = file.edition_id join textbooks book on book.id = edition.textbook_id where book.series_id = any($1::uuid[]))`, [ids]);
      await client.query(`delete from textbook_ingestion_runs where file_id in (select file.id from textbook_files file join textbook_editions edition on edition.id = file.edition_id join textbooks book on book.id = edition.textbook_id where book.series_id = any($1::uuid[]))`, [ids]);
      await client.query(`delete from textbook_files where edition_id in (select edition.id from textbook_editions edition join textbooks book on book.id = edition.textbook_id where book.series_id = any($1::uuid[]))`, [ids]);
      await client.query("delete from textbook_editions where textbook_id in (select id from textbooks where series_id = any($1::uuid[]))", [ids]);
      await client.query("delete from textbooks where series_id = any($1::uuid[])", [ids]);
      await client.query("delete from textbook_series where id = any($1::uuid[])", [ids]);
      await client.query("set session_replication_role = origin");
      const actorIds = durableActorIds.splice(0);
      await client.query("delete from platform_user_roles where user_id = any($1::uuid[])", [actorIds]);
      await client.query("delete from auth.users where id = any($1::uuid[])", [actorIds]);
    } finally {
      await client.end();
    }
  }
});

describe("worker registration", () => {
  it("terminalizes only durable certification content failures and leaves infrastructure/fence loss retryable", () => {
    for (const code of ["trusted_text_missing", "lesson_range_missing", "machine_evidence_invalid", "job_payload_mismatch", "job_missing"]) {
      expect(toWorkerCertificationError(new Error(code))).toBeInstanceOf(UnrecoverableError);
    }
    for (const code of ["certification_transient_failure", "source_stale", "lease_lost", "dispatch_not_visible", "already_processing"]) {
      const error = toWorkerCertificationError(new Error(code));
      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(UnrecoverableError);
      expect(error.message).toBe(code);
    }
  });

  it("logs bounded causal database metadata without source payloads", () => {
    const databaseError = Object.assign(new Error("new row violates check constraint"), {
      code: "23514",
      constraint: "textbook_pages_raw_text_bytes_limit",
      routine: "ExecConstraints",
    });
    const normalized = Object.assign(new Error("persist_failed", { cause: databaseError }), { code: "persist_failed" });

    expect(workerFailureContext(normalized)).toEqual([
      { name: "Error", code: "persist_failed", message: "persist_failed" },
      {
        name: "Error",
        code: "23514",
        constraint: "textbook_pages_raw_text_bytes_limit",
        routine: "ExecConstraints",
        message: "new row violates check constraint",
      },
    ]);
  });

  it("attempts every worker close and always closes Redis when one drain fails", async () => {
    const calls: string[] = [];
    const fakeWorkers = [
      { close: async () => { calls.push("worker-1"); } },
      { close: async () => { calls.push("worker-2"); throw new Error("drain failed"); } },
      { close: async () => { calls.push("worker-3"); } },
    ];
    const fakeConnection = {
      quit: async () => { calls.push("redis"); return "OK"; },
      disconnect: () => { calls.push("redis-disconnect"); },
    };

    await expect(closeWorkerResources(
      fakeWorkers as unknown as Worker[],
      fakeConnection as unknown as IORedis,
      100,
    )).rejects.toThrow(/worker shutdown failed/iu);
    expect(calls).toEqual(expect.arrayContaining(["worker-1", "worker-2", "worker-3", "redis"]));
  });

  it("bounds outbox shutdown while still draining consumers and closing Redis", async () => {
    const calls: string[] = [];
    const never = new Promise<void>(() => undefined);
    const fakeOutbox = { close: async () => never };
    const fakeWorkers = [{ name: "textbook.ingest", close: async () => { calls.push("worker"); } }];
    const fakeConnection = {
      quit: async () => { calls.push("redis"); return "OK"; },
      disconnect: () => { calls.push("redis-disconnect"); },
    };

    await expect(closeTextbookWorkerProcessResources(
      fakeOutbox,
      fakeWorkers as unknown as Worker[],
      fakeConnection as unknown as IORedis,
      25,
    )).rejects.toThrow(/worker process shutdown failed/iu);
    expect(calls).toEqual(expect.arrayContaining(["worker", "redis"]));
  });

  it("registers dedicated textbook consumers without a material extractor and exactly one serial certification consumer", () => {
    connection = createRedisConnection(redisDb15Url());
    workers = createWorkers(connection, { prefix: testPrefix, profile: "textbook" });

    expect(workers.map((worker) => worker.name)).toEqual([
      QUEUE.textbookIngest,
      QUEUE.textbookChunk,
      QUEUE.textbookPrepare,
      QUEUE.textbookCertify,
    ]);
    const textbookWorkers = workers.filter((worker) => (
      worker.name === QUEUE.textbookIngest
      || worker.name === QUEUE.textbookChunk
      || worker.name === QUEUE.textbookPrepare
      || worker.name === QUEUE.textbookCertify
    ));
    expect(textbookWorkers).toHaveLength(4);
    expect(workers.filter((worker) => worker.name === QUEUE.textbookCertify)).toHaveLength(1);
    expect(textbookWorkers.map((worker) => worker.opts.concurrency)).toEqual([1, 1, 1, 1]);
    expect(textbookWorkers.map((worker) => worker.opts.lockDuration)).toEqual([120_000, 120_000, 120_000, 120_000]);
    expect(textbookWorkers.map((worker) => worker.opts.stalledInterval)).toEqual([30_000, 30_000, 30_000, 30_000]);
    expect(workers.map((worker) => worker.opts.prefix)).toEqual(Array(4).fill(testPrefix));
  });

  it("rejects a malformed certification payload at the real consumer boundary without Bull retries", async () => {
    connection = createRedisConnection(redisDb15Url());
    queueConnection = createRedisConnection(redisDb15Url());
    workers = createWorkers(connection, { prefix: testPrefix });
    const queue = new Queue<unknown>(QUEUE.textbookCertify, { connection: queueConnection, prefix: testPrefix });
    const events = new QueueEvents(QUEUE.textbookCertify, { connection: queueConnection, prefix: testPrefix });
    try {
      await Promise.all([...workers.map((worker) => worker.waitUntilReady()), events.waitUntilReady()]);
      const job = await queue.add(QUEUE.textbookCertify, {
        certificationJobId: crypto.randomUUID(),
        editionId: crypto.randomUUID(),
        lessonId: crypto.randomUUID(),
        certificationVersion: "sgk-system-cert-v0",
        unexpected: true,
      }, {
        jobId: `invalid-cert-${crypto.randomUUID()}`,
        attempts: 3,
        removeOnFail: false,
      });
      await expect(job.waitUntilFinished(events, 5_000))
        .rejects.toThrow("invalid_textbook_certification_job");
      const failed = await queue.getJob(job.id!);
      expect(await failed!.getState()).toBe("failed");
      expect(failed!.attemptsMade).toBe(1);
    } finally {
      await events.close();
      await queue.close();
    }
  });

  it("fails malformed ingest and chunk payloads at the real Worker boundary with stable codes", async () => {
    connection = createRedisConnection(redisDb15Url());
    queueConnection = createRedisConnection(redisDb15Url());
    workers = createWorkers(connection, { prefix: testPrefix });
    ingestQueue = new Queue<unknown>(QUEUE.textbookIngest, { connection: queueConnection, prefix: testPrefix });
    chunkQueue = new Queue<unknown>(QUEUE.textbookChunk, { connection: queueConnection, prefix: testPrefix });
    ingestEvents = new QueueEvents(QUEUE.textbookIngest, { connection: queueConnection, prefix: testPrefix });
    chunkEvents = new QueueEvents(QUEUE.textbookChunk, { connection: queueConnection, prefix: testPrefix });
    await Promise.all([
      ...workers.map((worker) => worker.waitUntilReady()),
      ingestEvents.waitUntilReady(),
      chunkEvents.waitUntilReady(),
    ]);

    const ingestJobId = `invalid-ingest-${crypto.randomUUID()}`;
    const chunkJobId = `invalid-chunk-${crypto.randomUUID()}`;
    const [durableIngest, durableChunk] = await Promise.all([
      createMalformedDurableHandoff("ingest", ingestJobId),
      createMalformedDurableHandoff("chunk", chunkJobId),
    ]);
    const ingestJob = await ingestQueue.add("invalid-contract", {
      fileId: crypto.randomUUID(),
      ingestionRunId: crypto.randomUUID(),
      pipelineVersion: "textbook-ingest-v0",
      unexpected: true,
    }, { jobId: ingestJobId, attempts: 1, removeOnComplete: false, removeOnFail: false });
    const chunkJob = await chunkQueue.add("invalid-contract", null, {
      jobId: chunkJobId,
      attempts: 1,
      removeOnComplete: false,
      removeOnFail: false,
    });

    await expect(ingestJob.waitUntilFinished(ingestEvents, 10_000)).rejects.toThrow("invalid_textbook_ingest_job");
    await expect(chunkJob.waitUntilFinished(chunkEvents, 10_000)).rejects.toThrow("invalid_textbook_chunk_job");
    expect(await ingestJob.getState()).toBe("failed");
    expect(await chunkJob.getState()).toBe("failed");
    const [failedIngest, failedChunk] = await Promise.all([
      ingestQueue.getJob(ingestJob.id!),
      chunkQueue.getJob(chunkJob.id!),
    ]);
    expect(failedIngest?.failedReason).toBe("invalid_textbook_ingest_job");
    expect(failedChunk?.failedReason).toBe("invalid_textbook_chunk_job");
    expect(failedIngest?.attemptsMade).toBe(1);
    expect(failedChunk?.attemptsMade).toBe(1);
    const database = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await database.connect();
    try {
      const durable = await database.query(
        `select run.id, run.status, run.stage, run.error_code, job.status as job_status,
                job.last_error_code, build.status as build_status, build.error_code as build_error_code
           from textbook_ingestion_runs run join textbook_job_outbox job on job.ingestion_run_id = run.id
           left join textbook_chunk_builds build on build.ingestion_run_id = run.id
          where run.id = any($1::uuid[]) order by run.id`,
        [[durableIngest.runId, durableChunk.runId]],
      );
      expect(durable.rows).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: durableIngest.runId, status: "failed", stage: "failed",
          error_code: "invalid_textbook_ingest_job", job_status: "failed", last_error_code: "invalid_textbook_ingest_job" }),
        expect.objectContaining({ id: durableChunk.runId, status: "failed", stage: "chunk_failed",
          error_code: "invalid_textbook_chunk_job", job_status: "failed", last_error_code: "invalid_textbook_chunk_job",
          build_status: "failed", build_error_code: "invalid_textbook_chunk_job" }),
      ]));
    } finally {
      await database.end();
    }
    await Promise.all([ingestJob.remove(), chunkJob.remove()]);
  });

  it("revives a retained failed stable ID through the production outbox dispatcher", async () => {
    connection = createRedisConnection(redisDb15Url());
    queueConnection = createRedisConnection(redisDb15Url());
    let executions = 0;
    const retryWorker = new Worker(
      QUEUE.textbookIngest,
      async () => {
        executions += 1;
        if (executions === 1) throw new Error("transient worker failure");
        return { ok: true };
      },
      { connection, prefix: testPrefix },
    );
    workers = [retryWorker];
    ingestQueue = new Queue(QUEUE.textbookIngest, { connection: queueConnection, prefix: testPrefix });
    ingestEvents = new QueueEvents(QUEUE.textbookIngest, { connection: queueConnection, prefix: testPrefix });
    await Promise.all([retryWorker.waitUntilReady(), ingestEvents.waitUntilReady()]);

    const payload = {
      fileId: crypto.randomUUID(),
      ingestionRunId: crypto.randomUUID(),
      pipelineVersion: "textbook-ingest-v1",
    };
    const jobId = `failed-retry-${crypto.randomUUID()}`;
    const failed = await ingestQueue.add(QUEUE.textbookIngest, payload, {
      jobId,
      attempts: 1,
      removeOnComplete: false,
      removeOnFail: false,
    });
    await expect(failed.waitUntilFinished(ingestEvents, 10_000)).rejects.toThrow("transient worker failure");
    expect(await failed.getState()).toBe("failed");

    const duplicate = await ingestQueue.add(QUEUE.textbookIngest, payload, { jobId });
    expect(duplicate.id).toBe(failed.id);
    expect(await duplicate.getState()).toBe("failed");

    await dispatchTextbookOutboxJob({
      id: crypto.randomUUID(),
      ingestionRunId: payload.ingestionRunId,
      jobKind: "ingest",
      jobId,
      payload,
      dispatchAttempts: 2,
      lockToken: crypto.randomUUID(),
    }, () => ingestQueue!);
    await expect(failed.waitUntilFinished(ingestEvents, 10_000)).resolves.toEqual({ ok: true });
    expect(executions).toBe(2);
    await failed.remove();
  });
});
