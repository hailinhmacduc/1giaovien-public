import { createHash } from "node:crypto";

import pg from "pg";
import { afterAll, afterEach, describe, expect, it } from "vitest";

import {
  enqueueTextbookAiPreparationRuns,
  getTextbookAiPreparationReadiness,
  reconcileTextbookAiPreparationJobs,
} from "@soanday/db";
import { TEXTBOOK_AI_PREPARATION_VERSION } from "@soanday/domain";

import { runPrepareTextbookAi } from "../src/jobs/prepare-textbook-ai.js";

const fixtures: Array<{ seriesId: string; textbookId: string; editionId: string; fileId: string; runId: string }> = [];
const reviewerIds: string[] = [];
const approvedRunIds = new Set<string>();

function connectionString() {
  const value = process.env.DATABASE_URL;
  if (!value) throw new Error("DATABASE_URL is required for preparation integration tests");
  return value;
}

async function createFixture(
  suffix: string,
  pageTexts = [
    "f(x) = x² + 1. Quan sát đồ thị bên dưới.",
    "f(x) = x² + 1. Quan sát đồ thị bên dưới.",
  ],
) {
  const client = new pg.Client({ connectionString: connectionString() });
  await client.connect();
  try {
    const seriesId = crypto.randomUUID();
    const textbookId = crypto.randomUUID();
    const editionId = crypto.randomUUID();
    const fileId = crypto.randomUUID();
    const runId = crypto.randomUUID();
    fixtures.push({ seriesId, textbookId, editionId, fileId, runId });
    const fileHash = createHash("sha256").update(`source:${suffix}`).digest("hex");
    await client.query("insert into textbook_series (id, slug, name_vi) values ($1,$2,'Bộ AI-ready')", [seriesId, `ai-ready-${suffix}`]);
    await client.query(`insert into textbooks
      (id, series_id, education_level_code, grade_id, subject_id, title, normalized_title)
      values ($1,$2,'upper_secondary',12,'11111111-1111-1111-1111-111111111111','Toán 12 kiểm thử',$3)`, [textbookId, seriesId, `toan-12-${suffix}`]);
    await client.query("insert into textbook_editions (id, textbook_id, edition_label, rights_status, content_status) values ($1,$2,'Bản AI-ready','licensed','processing')", [editionId, textbookId]);
    await client.query(`insert into textbook_files
      (id, edition_id, storage_path, original_filename, mime_type, size_bytes, sha256, page_count,
       extraction_status, extraction_version, reservation_key, reservation_expires_at, upload_state, uploaded_at)
       values ($1,$2,$3,'toan12.pdf','application/pdf',10,$4,$5,'ready','textbook-ingest-v1',$6,
       clock_timestamp() + interval '1 day','uploaded',clock_timestamp())`,
    [fileId, editionId, `${editionId}/${fileId}/toan12.pdf`, fileHash, pageTexts.length, `prepare:${suffix}`]);
    await client.query(`insert into textbook_ingestion_runs (id, file_id, pipeline_version, status, stage, job_id)
      values ($1,$2,'textbook-ingest-v1','review','structure_review',$3)`, [runId, fileId, `prepare:${suffix}`]);
    await client.query("update textbook_files set current_ingestion_run_id = $2 where id = $1", [fileId, runId]);
    for (const [index, rawText] of pageTexts.entries()) {
      const pageNumber = index + 1;
      await client.query(`insert into textbook_pages
        (edition_id, file_id, ingestion_run_id, pdf_page_number, raw_text, normalized_text, layout,
         ocr_used, ocr_confidence, content_hash)
        values ($1,$2,$3,$4,$5,$5,$6::jsonb,true,0.62,$7)`,
      [editionId, fileId, runId, pageNumber, rawText,
        JSON.stringify({
          coordinateSpace: { width: 100, height: 100 },
          blocks: [{ text: rawText, x: 1, y: 1, width: 10, height: 10 }],
        }),
        createHash("sha256").update(`${suffix}:${pageNumber}`).digest("hex")]);
    }
    return { client, editionId, fileId, runId };
  } catch (error) {
    await client.end();
    throw error;
  }
}

async function approveFixtureForAssetReview(fixture: Awaited<ReturnType<typeof createFixture>>) {
  const reviewerId = crypto.randomUUID();
  reviewerIds.push(reviewerId);
  const page = (await fixture.client.query<{ id: string; contentHash: string; rawText: string }>(
    `select id, content_hash as "contentHash", raw_text as "rawText" from textbook_pages
      where ingestion_run_id = $1 order by pdf_page_number limit 1`,
    [fixture.runId],
  )).rows[0]!;
  const structureHash = createHash("sha256").update(`structure:${fixture.runId}`).digest("hex");
  const sourceHash = createHash("sha256").update(`approved-source:${fixture.runId}`).digest("hex");
  await fixture.client.query("insert into auth.users (id) values ($1)", [reviewerId]);
  await fixture.client.query(
    "insert into platform_user_roles (user_id, role) values ($1, 'content_reviewer')",
    [reviewerId],
  );
  await fixture.client.query(
    `update textbook_ingestion_runs
        set structure_revision = 1, structure_hash = $2
      where id = $1`,
    [fixture.runId, structureHash],
  );
  await fixture.client.query(
    "update textbook_editions set content_status = 'processing', active_ingestion_run_id = $2 where id = $1",
    [fixture.editionId, fixture.runId],
  );
  await fixture.client.query(
    `insert into textbook_units
       (edition_id, ingestion_run_id, unit_type, title, page_start, page_end, path, depth,
        sort_order, review_status, provenance, content_hash)
     values ($1,$2,'lesson','Bài duyệt tài sản',1,1,'/asset-review',0,0,'reviewed',$3::jsonb,$4)`,
    [fixture.editionId, fixture.runId, JSON.stringify({
      ingestionRunId: fixture.runId,
      fileId: fixture.fileId,
      pageId: page.id,
      pageNumber: 1,
      pageContentHash: page.contentHash,
      blockIndex: 0,
      sourceText: page.rawText,
      bbox: { x: 1, y: 1, width: 10, height: 10 },
      headingKind: "lesson_marker",
      reviewed: true,
      reviewedByUserId: reviewerId,
    }), createHash("sha256").update(`unit:${fixture.runId}`).digest("hex")],
  );
  await fixture.client.query(
    `update textbook_ingestion_runs
        set approved_structure_revision = 1, approved_structure_hash = $2,
            approved_source_hash = $3, approved_by_user_id = $4, approved_at = clock_timestamp()
      where id = $1`,
    [fixture.runId, structureHash, sourceHash, reviewerId],
  );
  await fixture.client.query("update textbook_editions set content_status = 'review' where id = $1", [fixture.editionId]);
  approvedRunIds.add(fixture.runId);
  return { reviewerId, page };
}

afterEach(async () => {
  for (const fixture of fixtures.splice(0)) {
    const client = new pg.Client({ connectionString: connectionString() });
    await client.connect();
    try {
      const preparationRuns = await client.query<{ id: string }>(
        "select id from textbook_ai_preparation_runs where ingestion_run_id = $1",
        [fixture.runId],
      );
      const preparationRunIds = preparationRuns.rows.map((row) => row.id);
      await client.query("begin");
      if (approvedRunIds.delete(fixture.runId)) {
        await client.query("set local session_replication_role = 'replica'");
      }
      await client.query("delete from textbook_ai_prepared_chunks where preparation_run_id = any($1::uuid[])", [preparationRunIds]);
      await client.query("delete from textbook_ai_preparation_jobs where preparation_run_id = any($1::uuid[])", [preparationRunIds]);
      await client.query("delete from textbook_ai_preparation_runs where ingestion_run_id = $1", [fixture.runId]);
      await client.query(
        "delete from textbook_page_asset_reviews where page_id in (select id from textbook_pages where ingestion_run_id = $1)",
        [fixture.runId],
      );
      await client.query(
        "delete from textbook_assets where page_id in (select id from textbook_pages where ingestion_run_id = $1)",
        [fixture.runId],
      );
      await client.query("delete from textbook_units where ingestion_run_id = $1", [fixture.runId]);
      await client.query("delete from textbook_pages where ingestion_run_id = $1", [fixture.runId]);
      await client.query("delete from textbook_ingestion_runs where id = $1", [fixture.runId]);
      await client.query("delete from textbook_files where id = $1", [fixture.fileId]);
      await client.query("delete from textbook_editions where id = $1", [fixture.editionId]);
      await client.query("delete from textbooks where id = $1", [fixture.textbookId]);
      await client.query("delete from textbook_series where id = $1", [fixture.seriesId]);
      await client.query("commit");
      const remnants = await client.query<{ count: number }>(
        `select (
          (select count(*) from textbook_series where id = $1)
          + (select count(*) from textbooks where id = $2)
          + (select count(*) from textbook_editions where id = $3)
          + (select count(*) from textbook_files where id = $4)
          + (select count(*) from textbook_ingestion_runs where id = $5)
          + (select count(*) from textbook_ai_preparation_runs where id = any($6::uuid[]))
          + (select count(*) from textbook_ai_prepared_chunks where preparation_run_id = any($6::uuid[]))
          + (select count(*) from textbook_ai_preparation_jobs where preparation_run_id = any($6::uuid[]))
        )::int as count`,
        [fixture.seriesId, fixture.textbookId, fixture.editionId, fixture.fileId, fixture.runId, preparationRunIds],
      );
      expect(remnants.rows[0]?.count).toBe(0);
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    } finally {
      await client.end();
    }
  }
  for (const reviewerId of reviewerIds.splice(0)) {
    const client = new pg.Client({ connectionString: connectionString() });
    await client.connect();
    try {
      await client.query("delete from platform_user_roles where user_id = $1", [reviewerId]);
      await client.query("delete from auth.users where id = $1", [reviewerId]);
    } finally {
      await client.end();
    }
  }
});

afterAll(async () => {
  const client = new pg.Client({ connectionString: connectionString() });
  await client.connect();
  try {
    const result = await client.query<{ runs: number; chunks: number; jobs: number }>(
      `select (select count(*)::int from textbook_ai_preparation_runs) as runs,
              (select count(*)::int from textbook_ai_prepared_chunks) as chunks,
              (select count(*)::int from textbook_ai_preparation_jobs) as jobs`,
    );
    expect(result.rows[0]).toEqual({ runs: 0, chunks: 0, jobs: 0 });
  } finally {
    await client.end();
  }
});

async function waitForPreparationBarrier(monitor: pg.Client, barrierKey: string): Promise<number> {
  const deadline = Date.now() + 2_000;
  while (Date.now() < deadline) {
    const waiting = await monitor.query<{ pid: number }>(
      `select lock.pid::int as pid
         from pg_locks lock
        where lock.locktype = 'advisory' and not lock.granted and lock.objsubid = 1
          and lock.classid::text::numeric * 4294967296::numeric + lock.objid::text::numeric
            = case when $1::numeric < 0 then $1::numeric + 18446744073709551616::numeric else $1::numeric end`,
      [barrierKey],
    );
    if (waiting.rows[0]) return waiting.rows[0].pid;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("preparation did not reach the post-chunk barrier");
}

async function waitForWriterBlockedByPreparation(
  monitor: pg.Client,
  writerPid: number,
  preparationPid: number,
): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (Date.now() < deadline) {
    const blocked = await monitor.query<{ blocked: boolean }>(
      "select $2::int = any(pg_blocking_pids($1::int)) as blocked",
      [writerPid, preparationPid],
    );
    if (blocked.rows[0]?.blocked) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("source writer did not wait on the preparation row lock");
}

async function proveWriterBeforeFinalizerDoesNotDeadlock(input: {
  fixture: Awaited<ReturnType<typeof createFixture>>;
  preparationRunId: string;
  writer: (client: pg.Client) => Promise<void>;
  writerError?: RegExp;
  preparationResult: "completed" | "source_changed";
}): Promise<void> {
  const suffix = crypto.randomUUID().replaceAll("-", "");
  const functionName = `test_pause_source_writer_${suffix}`;
  const triggerName = `a0_test_pause_source_writer_${suffix}`;
  const monitor = new pg.Client({ connectionString: connectionString() });
  const writer = new pg.Client({ connectionString: connectionString() });
  let barrierHeld = false;
  let writerWork: Promise<void> | undefined;
  let preparation: Promise<unknown> | undefined;
  await monitor.connect();
  await writer.connect();
  try {
    const barrierKey = (await monitor.query<{ key: string }>(
      "select hashtextextended('test-source-writer:' || $1::text, 0)::text as key",
      [input.preparationRunId],
    )).rows[0]!.key;
    await input.fixture.client.query(`create function public.${functionName}() returns trigger language plpgsql as $$
      begin perform pg_advisory_xact_lock('${barrierKey}'::bigint);
        return case when tg_op = 'DELETE' then old else new end;
      end $$`);
    await input.fixture.client.query(`create trigger ${triggerName}
      before update or delete on textbook_pages for each row
      when (old.ingestion_run_id = '${input.fixture.runId}'::uuid)
      execute function public.${functionName}()`);
    await input.fixture.client.query("select pg_advisory_lock($1::bigint)", [barrierKey]);
    barrierHeld = true;
    writerWork = (async () => {
      await writer.query("begin");
      await writer.query("set local statement_timeout = '4s'");
      try {
        await input.writer(writer);
        await writer.query("commit");
      } catch (error) {
        await writer.query("rollback").catch(() => undefined);
        throw error;
      }
    })();
    await waitForPreparationBarrier(monitor, barrierKey);

    preparation = runPrepareTextbookAi({
      preparationRunId: input.preparationRunId,
      preparationVersion: TEXTBOOK_AI_PREPARATION_VERSION,
    });
    await expect(preparation).resolves.toMatchObject({ preparationRunId: input.preparationRunId });
    await input.fixture.client.query("select pg_advisory_unlock($1::bigint)", [barrierKey]);
    barrierHeld = false;
    if (input.writerError) await expect(writerWork).rejects.toThrow(input.writerError);
    else await expect(writerWork).resolves.toBeUndefined();
    if (input.preparationResult === "source_changed" && !input.writerError) {
      const invalidated = (await input.fixture.client.query<{
        runRevision: number; fileRevision: number; count: number;
      }>(
        `select run.source_revision::int as "runRevision", file.ai_source_revision::int as "fileRevision",
                (select count(*)::int from textbook_ai_prepared_chunks where preparation_run_id = run.id) as count
           from textbook_ai_preparation_runs run join textbook_files file on file.id = run.file_id
          where run.id = $1`,
        [input.preparationRunId],
      )).rows[0]!;
      expect(invalidated.count, JSON.stringify(invalidated)).toBe(0);
    }
  } finally {
    if (barrierHeld) {
      const barrierKey = (await monitor.query<{ key: string }>(
        "select hashtextextended('test-source-writer:' || $1::text, 0)::text as key",
        [input.preparationRunId],
      )).rows[0]!.key;
      await input.fixture.client.query("select pg_advisory_unlock($1::bigint)", [barrierKey]).catch(() => undefined);
    }
    await Promise.allSettled([writerWork, preparation].filter((value): value is Promise<unknown> => value !== undefined));
    await input.fixture.client.query(`drop trigger if exists ${triggerName} on textbook_pages`);
    await input.fixture.client.query(`drop function if exists public.${functionName}()`);
    await writer.end();
    await monitor.end();
  }
}

async function proveConcurrentSourceWriterIsFenced(input: {
  fixture: Awaited<ReturnType<typeof createFixture>>;
  preparationRunId: string;
  writer: (client: pg.Client) => Promise<void>;
  unrelatedWriter?: (client: pg.Client) => Promise<void>;
  writerError?: RegExp;
}): Promise<void> {
  const suffix = crypto.randomUUID().replaceAll("-", "");
  const functionName = `test_pause_ai_prep_${suffix}`;
  const triggerName = `test_pause_ai_prep_${suffix}`;
  const monitor = new pg.Client({ connectionString: connectionString() });
  const writer = new pg.Client({ connectionString: connectionString() });
  const unrelatedWriter = input.unrelatedWriter
    ? new pg.Client({ connectionString: connectionString() })
    : undefined;
  let preparation: Promise<unknown> | undefined;
  let writerWork: Promise<void> | undefined;
  let barrierHeld = false;
  await monitor.connect();
  await writer.connect();
  await unrelatedWriter?.connect();
  try {
    const barrierKey = (await monitor.query<{ key: string }>(
      "select hashtextextended('test-ai-preparation-barrier:' || $1::text, 0)::text as key",
      [input.preparationRunId],
    )).rows[0]!.key;
    await input.fixture.client.query(`create function public.${functionName}() returns trigger language plpgsql as $$
      begin perform pg_advisory_xact_lock('${barrierKey}'::bigint); return new; end $$`);
    await input.fixture.client.query(`create trigger ${triggerName}
      after insert on textbook_ai_prepared_chunks for each row
      when (new.preparation_run_id = '${input.preparationRunId}'::uuid)
      execute function public.${functionName}()`);
    await input.fixture.client.query("select pg_advisory_lock($1::bigint)", [barrierKey]);
    barrierHeld = true;

    preparation = runPrepareTextbookAi({
      preparationRunId: input.preparationRunId,
      preparationVersion: TEXTBOOK_AI_PREPARATION_VERSION,
    });
    const preparationPid = await waitForPreparationBarrier(monitor, barrierKey);
    expect(preparationPid).toBeGreaterThan(0);

    if (input.unrelatedWriter && unrelatedWriter) {
      await unrelatedWriter.query("begin");
      await unrelatedWriter.query("set local statement_timeout = '750ms'");
      await input.unrelatedWriter(unrelatedWriter);
      await unrelatedWriter.query("commit");
    }

    const writerPid = (await writer.query<{ pid: number }>("select pg_backend_pid()::int as pid")).rows[0]!.pid;
    writerWork = (async () => {
      await writer.query("begin");
      try {
        await input.writer(writer);
        await writer.query("commit");
      } catch (error) {
        await writer.query("rollback").catch(() => undefined);
        throw error;
      }
    })();

    await waitForWriterBlockedByPreparation(monitor, writerPid, preparationPid);

    await input.fixture.client.query("select pg_advisory_unlock($1::bigint)", [barrierKey]);
    barrierHeld = false;
    await expect(preparation).resolves.toMatchObject({ preparationRunId: input.preparationRunId, chunkCount: 1 });
    if (input.writerError) await expect(writerWork).rejects.toThrow(input.writerError);
    else {
      await expect(writerWork).resolves.toBeUndefined();
      expect((await input.fixture.client.query(
        "select count(*)::int as count from textbook_ai_prepared_chunks where preparation_run_id = $1",
        [input.preparationRunId],
      )).rows[0]?.count).toBe(0);
    }
  } finally {
    if (barrierHeld) {
      const barrierKey = (await monitor.query<{ key: string }>(
        "select hashtextextended('test-ai-preparation-barrier:' || $1::text, 0)::text as key",
        [input.preparationRunId],
      )).rows[0]!.key;
      await input.fixture.client.query("select pg_advisory_unlock($1::bigint)", [barrierKey]).catch(() => undefined);
    }
    await Promise.allSettled([preparation, writerWork].filter((value): value is Promise<unknown> => value !== undefined));
    await input.fixture.client.query(`drop trigger if exists ${triggerName} on textbook_ai_prepared_chunks`);
    await input.fixture.client.query(`drop function if exists public.${functionName}()`);
    await writer.end();
    await unrelatedWriter?.end();
    await monitor.end();
  }
}

describe("runPrepareTextbookAi", () => {
  it("creates source-bound staged chunks, marks formula/OCR uncertainty, and never writes trusted chunks", async () => {
    const fixture = await createFixture(`${Date.now()}-${crypto.randomUUID()}`);
    try {
      await fixture.client.query("begin");
      const queued = await enqueueTextbookAiPreparationRuns(fixture.client, { editionIds: [fixture.editionId] });
      await fixture.client.query("commit");
      expect(queued).toMatchObject({ created: 1, resumed: 0, skipped: [] });
      const preparationRunId = queued.runs[0]!.preparationRunId;

      await expect(runPrepareTextbookAi({ preparationRunId, preparationVersion: TEXTBOOK_AI_PREPARATION_VERSION }))
        .resolves.toMatchObject({ preparationRunId, chunkCount: 2, cleanChunkCount: 0, reviewChunkCount: 2 });

      const staged = await fixture.client.query<{
        status: string; retrievalEligible: boolean; duplicateOf: number | null; reasons: string[]; sourceHash: string;
      }>(`select quality_status as status, retrieval_eligible as "retrievalEligible",
                 duplicate_of_chunk_index as "duplicateOf", quality_reasons as reasons,
                 source_page_content_hash as "sourceHash"
            from textbook_ai_prepared_chunks where preparation_run_id = $1 order by chunk_index`, [preparationRunId]);
      expect(staged.rows).toEqual([
        expect.objectContaining({ status: "needs_review", retrievalEligible: true, duplicateOf: null,
          reasons: ["formula_source_unreviewed", "low_ocr_confidence"] }),
        expect.objectContaining({ status: "needs_review", retrievalEligible: false, duplicateOf: 0,
          reasons: ["duplicate_text", "formula_source_unreviewed", "low_ocr_confidence"] }),
      ]);
      expect(staged.rows.every((row) => /^[a-f0-9]{64}$/u.test(row.sourceHash))).toBe(true);
      expect((await fixture.client.query("select count(*)::int as count from textbook_chunks where ingestion_run_id = $1", [fixture.runId])).rows[0]!.count).toBe(0);
      expect((await fixture.client.query("select status from textbook_ai_preparation_runs where id = $1", [preparationRunId])).rows[0]!.status).toBe("completed");
      const readiness = await getTextbookAiPreparationReadiness(fixture.client, { editionIds: [fixture.editionId] });
      expect(readiness[0]).toMatchObject({
        reviewDebtPages: 0,
        reviewDebtReasons: {},
        metrics: {
          review_debt: {
            quality_status: "needs_review",
            retrieval_eligible: false,
            page_count: 0,
          },
        },
      });

      const serviceFixture = await createFixture(`${Date.now()}-${crypto.randomUUID()}`, [
        "Nguồn riêng cho ma trận ghi của service role.",
      ]);
      await serviceFixture.client.query("begin");
      const serviceQueued = await enqueueTextbookAiPreparationRuns(serviceFixture.client, {
        editionIds: [serviceFixture.editionId],
      });
      await serviceFixture.client.query("commit");
      const probeRunId = serviceQueued.runs[0]!.preparationRunId;
      const probePage = (await serviceFixture.client.query<{
        id: string; contentHash: string; rawText: string;
      }>(
        `select id, content_hash as "contentHash", raw_text as "rawText"
           from textbook_pages where ingestion_run_id = $1`,
        [serviceFixture.runId],
      )).rows[0]!;

      const serviceRole = new pg.Client({ connectionString: connectionString() });
      await serviceRole.connect();
      try {
        await serviceRole.query("begin");
        await serviceRole.query("set local role service_role");
        const probeJob = await serviceRole.query<{ id: string }>(
          "select id from textbook_ai_preparation_jobs where preparation_run_id = $1",
          [probeRunId],
        );
        expect(probeJob.rowCount).toBe(1);
        expect((await serviceRole.query<{ allowed: boolean }>(
          "select has_table_privilege('service_role','public.textbook_ai_prepared_chunks','insert,update,delete') as allowed",
        )).rows[0]).toEqual({ allowed: true });
        const processing = await serviceRole.query<{ leaseToken: string; revision: string }>(
          `update textbook_ai_preparation_runs
              set status = 'processing', attempt_count = 1, lease_token = gen_random_uuid(),
                  lease_expires_at = clock_timestamp() + interval '1 minute'
            where id = $1 returning lease_token as "leaseToken", source_revision::text as revision`,
          [probeRunId],
        );
        const chunkRows = [{
          chunk_index: 0, source_page_id: probePage.id, source_page_content_hash: probePage.contentHash,
          pdf_page_number: 1, source_block_index: null, source_char_start: 0,
          source_char_end: probePage.rawText.length, source_text: probePage.rawText,
          content: probePage.rawText, normalized_content: probePage.rawText,
          content_hash: createHash("sha256").update(probePage.rawText).digest("hex"),
          token_count: 8, quality_status: "clean", quality_reasons: [], retrieval_eligible: true,
          duplicate_of_chunk_index: null,
        }];
        expect((await serviceRole.query(
          `insert into textbook_ai_prepared_chunks
             (preparation_run_id, chunk_index, source_page_id, source_page_content_hash,
              pdf_page_number, source_char_start, source_char_end, source_text, content,
              normalized_content, content_hash, token_count, quality_status, quality_reasons,
              retrieval_eligible)
           values ($1,0,$2,$3,1,0,$4,$5,$5,$5,$6,8,'clean','{}',true)`,
          [probeRunId, probePage.id, probePage.contentHash, probePage.rawText.length,
            probePage.rawText, createHash("sha256").update(probePage.rawText).digest("hex")],
        )).rowCount).toBe(1);
        expect((await serviceRole.query(
          `update textbook_ai_preparation_jobs
              set status = 'dispatching', dispatch_attempts = 1, lock_token = gen_random_uuid(),
                  locked_until = clock_timestamp() + interval '1 minute'
            where id = $1`,
          [probeJob.rows[0]!.id],
        )).rowCount).toBe(1);
        await serviceRole.query("savepoint service_chunk_update");
        await expect(serviceRole.query(
          "update textbook_ai_prepared_chunks set content = content where preparation_run_id = $1",
          [probeRunId],
        )).rejects.toMatchObject({ message: "textbook_ai_prepared_chunk_immutable" });
        await serviceRole.query("rollback to savepoint service_chunk_update");
        expect((await serviceRole.query(
          "delete from textbook_ai_prepared_chunks where preparation_run_id = $1",
          [probeRunId],
        )).rowCount).toBe(1);
        expect((await serviceRole.query(
          "select private.insert_textbook_ai_prepared_chunks($1,$2,$3::bigint,$4,$5::jsonb) as count",
          [probeRunId, serviceFixture.fileId, processing.rows[0]!.revision,
            processing.rows[0]!.leaseToken, JSON.stringify(chunkRows)],
        )).rows[0]).toEqual({ count: 1 });
        await serviceRole.query(
          "select private.clear_textbook_ai_prepared_chunks($1,$2,$3::bigint,$4)",
          [probeRunId, serviceFixture.fileId, processing.rows[0]!.revision, processing.rows[0]!.leaseToken],
        );
        expect((await serviceRole.query(
          "delete from textbook_ai_preparation_jobs where id = $1",
          [probeJob.rows[0]!.id],
        )).rowCount).toBe(1);
        expect((await serviceRole.query(
          "delete from textbook_ai_preparation_runs where id = $1",
          [probeRunId],
        )).rowCount).toBe(1);
        const serviceRun = await serviceRole.query<{ id: string }>(
          `insert into textbook_ai_preparation_runs
             (edition_id, file_id, ingestion_run_id, normalization_version,
              source_fingerprint, source_revision)
           values ($1,$2,$3,$4,
             private.textbook_ai_preparation_revision_fingerprint($2,$3,$5::bigint),$5::bigint)
           returning id`,
          [serviceFixture.editionId, serviceFixture.fileId, serviceFixture.runId,
            TEXTBOOK_AI_PREPARATION_VERSION, processing.rows[0]!.revision],
        );
        const serviceRunId = serviceRun.rows[0]!.id;
        const serviceJob = await serviceRole.query<{ id: string }>(
          `insert into textbook_ai_preparation_jobs
             (preparation_run_id, job_id, payload)
           values ($1,$2,$3::jsonb) returning id`,
          [serviceRunId, `prepare:${serviceRunId}:${TEXTBOOK_AI_PREPARATION_VERSION}`,
            JSON.stringify({ preparationRunId: serviceRunId, preparationVersion: TEXTBOOK_AI_PREPARATION_VERSION })],
        );
        expect((await serviceRole.query(
          "update textbook_ai_preparation_runs set attempt_count = attempt_count + 1 where id = $1",
          [serviceRunId],
        )).rowCount).toBe(1);
        expect((await serviceRole.query(
          "update textbook_ai_preparation_jobs set dispatch_attempts = dispatch_attempts + 1 where id = $1",
          [serviceJob.rows[0]!.id],
        )).rowCount).toBe(1);
        expect((await serviceRole.query(
          "delete from textbook_ai_preparation_jobs where id = $1",
          [serviceJob.rows[0]!.id],
        )).rowCount).toBe(1);
        expect((await serviceRole.query(
          "delete from textbook_ai_preparation_runs where id = $1",
          [serviceRunId],
        )).rowCount).toBe(1);
      } finally {
        await serviceRole.query("rollback").catch(() => undefined);
        await serviceRole.end();
      }

      await expect(runPrepareTextbookAi({ preparationRunId, preparationVersion: TEXTBOOK_AI_PREPARATION_VERSION }))
        .resolves.toMatchObject({ preparationRunId, chunkCount: 2 });
      expect((await fixture.client.query("select count(*)::int as count from textbook_ai_prepared_chunks where preparation_run_id = $1", [preparationRunId])).rows[0]!.count).toBe(2);
    } finally {
      await fixture.client.end();
    }
  });

  it("keeps staged corpus private and rejects a preparation run with a forged source fingerprint", async () => {
    const fixture = await createFixture(`${Date.now()}-${crypto.randomUUID()}`);
    try {
      const security = await fixture.client.query<{
        rls: boolean;
        authenticatedCanRead: boolean;
        serviceRoleCanOperate: boolean;
        serviceRoleCanFingerprint: boolean;
      }>(
        `select relation.relrowsecurity as rls,
                has_table_privilege('authenticated', 'public.textbook_ai_prepared_chunks', 'select') as "authenticatedCanRead",
                has_table_privilege('service_role', 'public.textbook_ai_prepared_chunks', 'insert') as "serviceRoleCanOperate",
                has_function_privilege(
                  'service_role',
                  'private.textbook_ai_preparation_source_fingerprint(uuid,uuid)',
                  'execute'
                ) as "serviceRoleCanFingerprint"
           from pg_class relation
           join pg_namespace namespace on namespace.oid = relation.relnamespace
          where namespace.nspname = 'public' and relation.relname = 'textbook_ai_prepared_chunks'`,
      );
      expect(security.rows[0]).toEqual({
        rls: true,
        authenticatedCanRead: false,
        serviceRoleCanOperate: true,
        serviceRoleCanFingerprint: true,
      });
      await expect(fixture.client.query(
        `insert into textbook_ai_preparation_runs
          (edition_id, file_id, ingestion_run_id, normalization_version, source_fingerprint)
         values ($1,$2,$3,'sgk-ai-prep-v1',$4)`,
        [fixture.editionId, fixture.fileId, fixture.runId, "f".repeat(64)],
      )).rejects.toMatchObject({ message: "textbook_ai_preparation_source_fingerprint_invalid" });
    } finally {
      await fixture.client.end();
    }
  });

  it("fails closed when a source page changes after enqueue and permits a fenced transient retry reset", async () => {
    const fixture = await createFixture(`${Date.now()}-${crypto.randomUUID()}`);
    try {
      await fixture.client.query("begin");
      const queued = await enqueueTextbookAiPreparationRuns(fixture.client, { editionIds: [fixture.editionId] });
      await fixture.client.query("commit");
      const preparationRunId = queued.runs[0]!.preparationRunId;
      await fixture.client.query(
        `update textbook_ai_preparation_jobs
            set status = 'dispatching', dispatch_attempts = 1, lock_token = gen_random_uuid(),
                locked_until = clock_timestamp() + interval '1 minute'
          where preparation_run_id = $1`,
        [preparationRunId],
      );
      await fixture.client.query(
        `update textbook_ai_preparation_jobs
            set status = 'dispatched', dispatched_at = clock_timestamp(),
                lock_token = null, locked_until = null
          where preparation_run_id = $1`,
        [preparationRunId],
      );
      await fixture.client.query(
        `update textbook_pages
            set content_hash = $2
          where file_id = $1 and pdf_page_number = 1`,
        [fixture.fileId, createHash("sha256").update(`changed:${preparationRunId}`).digest("hex")],
      );

      await expect(runPrepareTextbookAi({ preparationRunId, preparationVersion: TEXTBOOK_AI_PREPARATION_VERSION }))
        .rejects.toMatchObject({ message: "textbook_ai_preparation_source_changed" });
      expect((await fixture.client.query(
        `select status, error_code as "errorCode" from textbook_ai_preparation_runs where id = $1`, [preparationRunId],
      )).rows[0]).toEqual({ status: "failed", errorCode: "textbook_ai_preparation_source_changed" });
      expect((await fixture.client.query(
        "select status from textbook_ai_preparation_jobs where preparation_run_id = $1", [preparationRunId],
      )).rows[0]).toEqual({ status: "failed" });

      const retryFixture = await createFixture(`${Date.now()}-${crypto.randomUUID()}`);
      try {
        await retryFixture.client.query("begin");
        const retried = await enqueueTextbookAiPreparationRuns(retryFixture.client, { editionIds: [retryFixture.editionId] });
        await retryFixture.client.query("commit");
        const retryRunId = retried.runs[0]!.preparationRunId;
        await retryFixture.client.query(
          `update textbook_ai_preparation_runs
              set status = 'processing', attempt_count = 1, lease_token = gen_random_uuid(),
                  lease_expires_at = clock_timestamp() + interval '1 minute'
            where id = $1`,
          [retryRunId],
        );
        await retryFixture.client.query(
          `update textbook_ai_preparation_runs
              set status = 'queued', error_code = 'temporary_database_timeout',
                  lease_token = null, lease_expires_at = null
            where id = $1`,
          [retryRunId],
        );
        expect((await retryFixture.client.query(
          `select status, error_code as "errorCode", completed_at as "completedAt"
             from textbook_ai_preparation_runs where id = $1`, [retryRunId],
        )).rows[0]).toEqual({ status: "queued", errorCode: "temporary_database_timeout", completedAt: null });
      } finally {
        await retryFixture.client.end();
      }
    } finally {
      await fixture.client.end();
    }
  });

  it("fails closed when OCR or layout quality inputs change without a content-hash change", async () => {
    const fixture = await createFixture(`${Date.now()}-${crypto.randomUUID()}`, ["Nội dung OCR đủ dài để chuẩn bị."]);
    try {
      await fixture.client.query("begin");
      const queued = await enqueueTextbookAiPreparationRuns(fixture.client, { editionIds: [fixture.editionId] });
      await fixture.client.query("commit");
      const preparationRunId = queued.runs[0]!.preparationRunId;
      await fixture.client.query(
        `update textbook_pages
            set ocr_confidence = 0.99,
                layout = jsonb_set(layout, '{reviewDecision}', '{"decision":"accept_ocr"}'::jsonb, true)
          where ingestion_run_id = $1`,
        [fixture.runId],
      );

      await expect(runPrepareTextbookAi({ preparationRunId, preparationVersion: TEXTBOOK_AI_PREPARATION_VERSION }))
        .rejects.toMatchObject({ message: "textbook_ai_preparation_source_changed" });
      expect((await fixture.client.query(
        `select run.status as "runStatus", job.status as "jobStatus",
                (select count(*)::int from textbook_ai_prepared_chunks where preparation_run_id = run.id) as "chunkCount"
           from textbook_ai_preparation_runs run
           join textbook_ai_preparation_jobs job on job.preparation_run_id = run.id
          where run.id = $1`,
        [preparationRunId],
      )).rows[0]).toEqual({ runStatus: "failed", jobStatus: "failed", chunkCount: 0 });
    } finally {
      await fixture.client.end();
    }
  });

  it("returns transient failures to reconciler-claimable states and terminalizes the exhausted third attempt", async () => {
    const fixture = await createFixture(`${Date.now()}-${crypto.randomUUID()}`);
    const suffix = crypto.randomUUID().replaceAll("-", "");
    const functionName = `test_fail_ai_prep_${suffix}`;
    const triggerName = `test_fail_ai_prep_${suffix}`;
    try {
      await fixture.client.query("begin");
      const queued = await enqueueTextbookAiPreparationRuns(fixture.client, { editionIds: [fixture.editionId] });
      await fixture.client.query("commit");
      const preparationRunId = queued.runs[0]!.preparationRunId;
      await fixture.client.query(`create function public.${functionName}() returns trigger language plpgsql as $$
        begin raise exception 'transient preparation write failure'; end $$`);
      await fixture.client.query(`create trigger ${triggerName}
        before insert on textbook_ai_prepared_chunks for each row
        when (new.preparation_run_id = '${preparationRunId}'::uuid)
        execute function public.${functionName}()`);

      for (let attempt = 1; attempt <= 3; attempt += 1) {
        await fixture.client.query(
          "update textbook_ai_preparation_jobs set next_attempt_at = clock_timestamp() where preparation_run_id = $1",
          [preparationRunId],
        );
        await expect(reconcileTextbookAiPreparationJobs({
          connectionString: connectionString(),
          dispatch: async () => undefined,
          limit: 1,
        })).resolves.toEqual({ claimed: 1, dispatched: 1, failed: 0 });

        await expect(runPrepareTextbookAi({ preparationRunId, preparationVersion: TEXTBOOK_AI_PREPARATION_VERSION }))
          .rejects.toThrow(/transient preparation write failure/i);
        const state = await fixture.client.query<{
          runStatus: string;
          attemptCount: number;
          runError: string | null;
          metrics: Record<string, unknown>;
          jobStatus: string;
          dispatchAttempts: number;
          jobError: string | null;
        }>(`select run.status as "runStatus", run.attempt_count as "attemptCount",
                   run.error_code as "runError", run.metrics,
                   job.status as "jobStatus", job.dispatch_attempts as "dispatchAttempts",
                   job.last_error_code as "jobError"
              from textbook_ai_preparation_runs run
              join textbook_ai_preparation_jobs job on job.preparation_run_id = run.id
             where run.id = $1`, [preparationRunId]);

        if (attempt < 3) {
          expect(state.rows[0]).toMatchObject({
            runStatus: "queued",
            attemptCount: attempt,
            runError: "transient preparation write failure",
            jobStatus: "pending",
            dispatchAttempts: attempt,
            jobError: "transient preparation write failure",
          });
        } else {
          expect(state.rows[0]).toMatchObject({
            runStatus: "failed",
            attemptCount: 3,
            runError: "attempts_exhausted",
            metrics: { last_error: "transient preparation write failure" },
            jobStatus: "failed",
            dispatchAttempts: 3,
            jobError: "attempts_exhausted",
          });
        }
      }
    } finally {
      await fixture.client.query(`drop trigger if exists ${triggerName} on textbook_ai_prepared_chunks`);
      await fixture.client.query(`drop function if exists public.${functionName}()`);
      await fixture.client.end();
    }
  });

  it("rolls back prepared chunks when the exact source page set mutates inside finalization", async () => {
    const fixture = await createFixture(`${Date.now()}-${crypto.randomUUID()}`);
    const suffix = crypto.randomUUID().replaceAll("-", "");
    const functionName = `test_mutate_ai_source_${suffix}`;
    const triggerName = `test_mutate_ai_source_${suffix}`;
    try {
      await fixture.client.query("begin");
      const queued = await enqueueTextbookAiPreparationRuns(fixture.client, { editionIds: [fixture.editionId] });
      await fixture.client.query("commit");
      const preparationRunId = queued.runs[0]!.preparationRunId;
      await expect(reconcileTextbookAiPreparationJobs({
        connectionString: connectionString(),
        dispatch: async () => undefined,
        limit: 1,
      })).resolves.toEqual({ claimed: 1, dispatched: 1, failed: 0 });
      const phantomPageId = crypto.randomUUID();
      const phantomHash = createHash("sha256").update(`phantom:${preparationRunId}`).digest("hex");
      await fixture.client.query(`create function public.${functionName}() returns trigger language plpgsql as $$
        begin
          if not exists (select 1 from public.textbook_pages where id = '${phantomPageId}'::uuid) then
            insert into public.textbook_pages
              (id, edition_id, file_id, ingestion_run_id, pdf_page_number, raw_text, normalized_text,
               layout, ocr_used, content_hash)
            values
              ('${phantomPageId}'::uuid, '${fixture.editionId}'::uuid, '${fixture.fileId}'::uuid,
               '${fixture.runId}'::uuid, 3, 'Trang chen ngang', 'Trang chen ngang', '{}'::jsonb,
               false, '${phantomHash}');
          end if;
          return new;
        end $$`);
      await fixture.client.query(`create trigger ${triggerName}
        before insert on textbook_ai_prepared_chunks for each row
        when (new.preparation_run_id = '${preparationRunId}'::uuid)
        execute function public.${functionName}()`);

      await expect(runPrepareTextbookAi({ preparationRunId, preparationVersion: TEXTBOOK_AI_PREPARATION_VERSION }))
        .rejects.toThrow(/textbook_ai_preparation_source_changed/i);
      const result = await fixture.client.query<{
        runStatus: string;
        jobStatus: string;
        chunkCount: number;
        phantomCount: number;
      }>(`select run.status as "runStatus", job.status as "jobStatus",
                 (select count(*)::int from textbook_ai_prepared_chunks chunk
                   where chunk.preparation_run_id = run.id) as "chunkCount",
                 (select count(*)::int from textbook_pages page where page.id = $2) as "phantomCount"
            from textbook_ai_preparation_runs run
            join textbook_ai_preparation_jobs job on job.preparation_run_id = run.id
           where run.id = $1`, [preparationRunId, phantomPageId]);
      expect(result.rows[0]).toEqual({
        runStatus: "failed",
        jobStatus: "failed",
        chunkCount: 0,
        phantomCount: 0,
      });
    } finally {
      await fixture.client.query(`drop trigger if exists ${triggerName} on textbook_ai_prepared_chunks`);
      await fixture.client.query(`drop function if exists public.${functionName}()`);
      await fixture.client.end();
    }
  });

  it("regenerates a queued legacy-v1 fingerprint before the new worker dispatches it", async () => {
    const fixture = await createFixture(`${Date.now()}-${crypto.randomUUID()}`, ["Nội dung v1 cần được xử lý an toàn sau migration."]);
    try {
      const inserted = await fixture.client.query<{ id: string }>(
        `insert into textbook_ai_preparation_runs
           (edition_id, file_id, ingestion_run_id, normalization_version, source_fingerprint)
         values ($1,$2,$3,'sgk-ai-prep-v1',
           private.textbook_ai_preparation_legacy_source_fingerprint($2,$3))
         returning id`,
        [fixture.editionId, fixture.fileId, fixture.runId],
      );
      const preparationRunId = inserted.rows[0]!.id;
      await fixture.client.query(
        `insert into textbook_ai_preparation_jobs (preparation_run_id, job_id, payload)
         values ($1::uuid,$2,jsonb_build_object('preparationRunId',($1::uuid)::text,'preparationVersion','sgk-ai-prep-v1'))`,
        [preparationRunId, `prepare:${preparationRunId}:sgk-ai-prep-v1`],
      );

      await expect(runPrepareTextbookAi({ preparationRunId, preparationVersion: "sgk-ai-prep-v2" } as never))
        .rejects.toThrow(/unsupported_sgk_ai_preparation_version/i);
      expect((await fixture.client.query(
        "select status, attempt_count as attempts from textbook_ai_preparation_runs where id = $1",
        [preparationRunId],
      )).rows[0]).toEqual({ status: "queued", attempts: 0 });
      await expect(reconcileTextbookAiPreparationJobs({
        connectionString: connectionString(), dispatch: async () => undefined, limit: 1,
      })).resolves.toEqual({ claimed: 1, dispatched: 1, failed: 0 });
      expect((await fixture.client.query(
        `select run.status as "runStatus", job.status as "jobStatus"
           from textbook_ai_preparation_runs run join textbook_ai_preparation_jobs job
             on job.preparation_run_id = run.id where run.id = $1`,
        [preparationRunId],
      )).rows[0]).toEqual({ runStatus: "failed", jobStatus: "cancelled" });
      const regenerated = (await fixture.client.query<{ id: string }>(
        `select id from textbook_ai_preparation_runs
          where ingestion_run_id = $1 and source_revision is not null`, [fixture.runId],
      )).rows[0]!.id;
      await expect(runPrepareTextbookAi({ preparationRunId: regenerated, preparationVersion: "sgk-ai-prep-v1" }))
        .resolves.toMatchObject({ preparationRunId: regenerated, chunkCount: 1 });
    } finally {
      await fixture.client.end();
    }
  });

  it("lets a page DELETE starting before finalization finish without deadlock and invalidate committed chunks", async () => {
    const fixture = await createFixture(`${Date.now()}-${crypto.randomUUID()}`);
    try {
      await fixture.client.query("begin");
      const queued = await enqueueTextbookAiPreparationRuns(fixture.client, { editionIds: [fixture.editionId] });
      await fixture.client.query("commit");
      const preparationRunId = queued.runs[0]!.preparationRunId;
      const pageId = (await fixture.client.query<{ id: string }>(
        "select id from textbook_pages where ingestion_run_id = $1 order by pdf_page_number limit 1",
        [fixture.runId],
      )).rows[0]!.id;

      await proveWriterBeforeFinalizerDoesNotDeadlock({
        fixture,
        preparationRunId,
        writer: async (client) => {
          await client.query("delete from textbook_pages where id = $1", [pageId]);
        },
        preparationResult: "source_changed",
      });
      expect((await fixture.client.query(
        `select run.status, run.error_code as "errorCode",
                (select count(*)::int from textbook_ai_prepared_chunks where preparation_run_id = run.id) as chunks
           from textbook_ai_preparation_runs run where run.id = $1`,
        [preparationRunId],
      )).rows[0]).toEqual({ status: "completed", errorCode: null, chunks: 0 });
    } finally {
      await fixture.client.end();
    }
  });

  it("claims only the run while file-first invalidation waits without a lock cycle", async () => {
    const fixture = await createFixture(`${Date.now()}-${crypto.randomUUID()}`, ["Nguồn claim đủ dài."]);
    const monitor = new pg.Client({ connectionString: connectionString() });
    const writer = new pg.Client({ connectionString: connectionString() });
    const inspector = new pg.Client({ connectionString: connectionString() });
    const suffix = crypto.randomUUID().replaceAll("-", "");
    const functionName = `test_pause_claim_${suffix}`;
    const triggerName = `test_pause_claim_${suffix}`;
    let barrierHeld = false;
    let preparation: Promise<unknown> | undefined;
    let writerWork: Promise<unknown> | undefined;
    let inspectorWork: Promise<unknown> | undefined;
    await monitor.connect();
    await writer.connect();
    await inspector.connect();
    try {
      await fixture.client.query("begin");
      const queued = await enqueueTextbookAiPreparationRuns(fixture.client, { editionIds: [fixture.editionId] });
      await fixture.client.query("commit");
      const preparationRunId = queued.runs[0]!.preparationRunId;
      const barrierKey = (await monitor.query<{ key: string }>(
        "select hashtextextended('test-claim-barrier:' || $1::text,0)::text as key", [preparationRunId],
      )).rows[0]!.key;
      await fixture.client.query(`create function public.${functionName}() returns trigger language plpgsql as $$
        begin perform pg_advisory_xact_lock('${barrierKey}'::bigint); return new; end $$`);
      await fixture.client.query(`create trigger ${triggerName}
        after update on textbook_ai_preparation_runs for each row
        when (new.id = '${preparationRunId}'::uuid and new.status = 'processing')
        execute function public.${functionName}()`);
      await fixture.client.query("select pg_advisory_lock($1::bigint)", [barrierKey]);
      barrierHeld = true;
      preparation = runPrepareTextbookAi({
        preparationRunId, preparationVersion: TEXTBOOK_AI_PREPARATION_VERSION,
      }).catch((error: unknown) => error);
      const preparationPid = await waitForPreparationBarrier(monitor, barrierKey);
      const writerPid = (await writer.query<{ pid: number }>("select pg_backend_pid()::int as pid")).rows[0]!.pid;
      writerWork = (async () => {
        await writer.query("begin");
        await writer.query("set local statement_timeout = '4s'");
        await writer.query(
          "update textbook_pages set raw_text = raw_text || ' đổi' where ingestion_run_id = $1", [fixture.runId],
        );
        await writer.query("commit");
      })();
      await waitForWriterBlockedByPreparation(monitor, writerPid, preparationPid);

      const inspectorPid = (await inspector.query<{ pid: number }>("select pg_backend_pid()::int as pid")).rows[0]!.pid;
      inspectorWork = (async () => {
        await inspector.query("begin");
        await inspector.query("set local statement_timeout = '4s'");
        await inspector.query(
          "update textbook_files set original_filename = original_filename where id = $1", [fixture.fileId],
        );
        await inspector.query("commit");
      })();
      const deadline = Date.now() + 2_000;
      let blocker: number | undefined;
      while (Date.now() < deadline && blocker === undefined) {
        blocker = (await monitor.query<{ blockers: number[] }>(
          "select pg_blocking_pids($1::int)::int[] as blockers", [inspectorPid],
        )).rows[0]?.blockers[0];
        if (blocker === undefined) await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(blocker).toBe(writerPid);
      await fixture.client.query("select pg_advisory_unlock($1::bigint)", [barrierKey]);
      barrierHeld = false;
      await expect(writerWork).resolves.toBeUndefined();
      await expect(inspectorWork).resolves.toBeUndefined();
      await expect(preparation).resolves.toMatchObject({
        message: expect.stringMatching(/textbook_ai_preparation_(source_changed|lease_lost)/i),
      });
    } finally {
      if (barrierHeld) {
        const runId = (await fixture.client.query<{ id: string }>(
          "select id from textbook_ai_preparation_runs where ingestion_run_id = $1 limit 1", [fixture.runId],
        )).rows[0]?.id;
        if (runId) {
          const key = (await monitor.query<{ key: string }>(
            "select hashtextextended('test-claim-barrier:' || $1::text,0)::text as key", [runId],
          )).rows[0]!.key;
          await fixture.client.query("select pg_advisory_unlock($1::bigint)", [key]).catch(() => undefined);
        }
      }
      await Promise.allSettled([preparation, writerWork, inspectorWork].filter(
        (value): value is Promise<unknown> => value !== undefined,
      ));
      await fixture.client.query(`drop trigger if exists ${triggerName} on textbook_ai_preparation_runs`);
      await fixture.client.query(`drop function if exists public.${functionName}()`);
      await Promise.allSettled([writer.query("rollback"), inspector.query("rollback")]);
      await monitor.end();
      await writer.end();
      await inspector.end();
      await fixture.client.end();
    }
  });

  it("rejects page file identity drift after the writer row lock without deadlocking finalization", async () => {
    const fixture = await createFixture(`${Date.now()}-${crypto.randomUUID()}`);
    try {
      await fixture.client.query("begin");
      const queued = await enqueueTextbookAiPreparationRuns(fixture.client, { editionIds: [fixture.editionId] });
      await fixture.client.query("commit");
      const preparationRunId = queued.runs[0]!.preparationRunId;
      const pageId = (await fixture.client.query<{ id: string }>(
        "select id from textbook_pages where ingestion_run_id = $1 order by pdf_page_number limit 1",
        [fixture.runId],
      )).rows[0]!.id;

      await proveWriterBeforeFinalizerDoesNotDeadlock({
        fixture,
        preparationRunId,
        writer: async (client) => {
          await client.query("update textbook_pages set file_id = $2 where id = $1", [pageId, crypto.randomUUID()]);
        },
        writerError: /textbook_page_file_immutable/i,
        preparationResult: "completed",
      });
      expect((await fixture.client.query("select file_id as \"fileId\" from textbook_pages where id = $1", [pageId])).rows[0])
        .toEqual({ fileId: fixture.fileId });
    } finally {
      await fixture.client.end();
    }
  });

  it("fences a concurrent page insertion after the only chunk is inserted", async () => {
    const fixture = await createFixture(`${Date.now()}-${crypto.randomUUID()}`, ["Nội dung sạch đủ dài cho một đoạn duy nhất."]);
    const unrelated = await createFixture(`${Date.now()}-${crypto.randomUUID()}`, ["Nguồn độc lập không bị khóa theo bảng."]);
    try {
      await fixture.client.query("begin");
      const queued = await enqueueTextbookAiPreparationRuns(fixture.client, { editionIds: [fixture.editionId] });
      await fixture.client.query("commit");
      const preparationRunId = queued.runs[0]!.preparationRunId;
      const insertedPageId = crypto.randomUUID();
      const insertedPageHash = createHash("sha256").update(`concurrent-page:${preparationRunId}`).digest("hex");

      await proveConcurrentSourceWriterIsFenced({
        fixture,
        preparationRunId,
        writer: async (client) => {
          await client.query(`insert into textbook_pages
            (id, edition_id, file_id, ingestion_run_id, pdf_page_number, raw_text, normalized_text,
             layout, ocr_used, content_hash)
            values ($1,$2,$3,$4,2,'Trang thêm đồng thời','Trang thêm đồng thời',$5::jsonb,false,$6)`,
          [insertedPageId, fixture.editionId, fixture.fileId, fixture.runId,
            JSON.stringify({ coordinateSpace: { width: 100, height: 100 } }), insertedPageHash]);
        },
        unrelatedWriter: async (client) => {
          await client.query(
            "update textbook_pages set raw_text = raw_text || ' cập nhật' where ingestion_run_id = $1",
            [unrelated.runId],
          );
        },
      });

      expect((await fixture.client.query("select count(*)::int as count from textbook_pages where id = $1", [insertedPageId])).rows[0]?.count).toBe(1);
      await fixture.client.query("begin");
      const refreshed = await enqueueTextbookAiPreparationRuns(fixture.client, { editionIds: [fixture.editionId] });
      await fixture.client.query("commit");
      expect(refreshed.created).toBe(1);
    } finally {
      await fixture.client.end();
      await unrelated.client.end();
    }
  });

  it("fences concurrent asset review-state mutation after the only clean chunk is inserted", async () => {
    const fixture = await createFixture(`${Date.now()}-${crypto.randomUUID()}`, ["Nội dung chữ sạch không có công thức hay hình ảnh."]);
    try {
      const page = await fixture.client.query<{ id: string }>(
        "select id from textbook_pages where ingestion_run_id = $1",
        [fixture.runId],
      );
      await fixture.client.query(
        "update textbook_pages set ocr_used = false, ocr_confidence = null where ingestion_run_id = $1",
        [fixture.runId],
      );
      await fixture.client.query("begin");
      const queued = await enqueueTextbookAiPreparationRuns(fixture.client, { editionIds: [fixture.editionId] });
      await fixture.client.query("commit");
      const preparationRunId = queued.runs[0]!.preparationRunId;
      const assetId = crypto.randomUUID();

      await proveConcurrentSourceWriterIsFenced({
        fixture,
        preparationRunId,
        writer: async (client) => {
          await client.query(`insert into textbook_assets
            (id, page_id, asset_type, label, bbox, content_hash, review_status)
            values ($1,$2,'diagram','Hình thêm đồng thời',$3::jsonb,$4,'unreviewed')`,
          [assetId, page.rows[0]!.id, JSON.stringify({ x: 1, y: 1, width: 10, height: 10 }),
            createHash("sha256").update(`asset:${assetId}`).digest("hex")]);
        },
      });

      expect((await fixture.client.query("select count(*)::int as count from textbook_assets where id = $1", [assetId])).rows[0]?.count).toBe(1);
      await fixture.client.query("begin");
      const refreshed = await enqueueTextbookAiPreparationRuns(fixture.client, { editionIds: [fixture.editionId] });
      await fixture.client.query("commit");
      expect(refreshed.created).toBe(1);
    } finally {
      await fixture.client.end();
    }
  });

  it("fences an actual page-asset review write after an asset review_status transition", async () => {
    const fixture = await createFixture(`${Date.now()}-${crypto.randomUUID()}`, ["Nội dung duyệt hình ảnh đủ dài cho một đoạn."]);
    try {
      await fixture.client.query("update textbook_pages set ocr_used = false, ocr_confidence = null where ingestion_run_id = $1", [fixture.runId]);
      const approved = await approveFixtureForAssetReview(fixture);
      const assetId = crypto.randomUUID();
      await fixture.client.query(
        `insert into textbook_assets
           (id, page_id, asset_type, label, bbox, content_hash, review_status)
         values ($1,$2,'diagram','Sơ đồ đã kiểm tra',$3::jsonb,$4,'unreviewed')`,
        [assetId, approved.page.id, JSON.stringify({ x: 1, y: 1, width: 10, height: 10 }),
          createHash("sha256").update(`asset:${assetId}`).digest("hex")],
      );
      expect((await fixture.client.query(
        `update textbook_assets
            set review_status = 'reviewed', reviewed_by_user_id = $2
          where id = $1 returning review_status as "reviewStatus"`,
        [assetId, approved.reviewerId],
      )).rows[0]).toEqual({ reviewStatus: "reviewed" });

      await fixture.client.query("begin");
      const queued = await enqueueTextbookAiPreparationRuns(fixture.client, { editionIds: [fixture.editionId] });
      await fixture.client.query("commit");
      const preparationRunId = queued.runs[0]!.preparationRunId;

      await proveConcurrentSourceWriterIsFenced({
        fixture,
        preparationRunId,
        writer: async (client) => {
          await client.query(
            `insert into textbook_page_asset_reviews
               (page_id, reviewed_page_content_hash, reviewed_rendered_image_sha256,
                reviewed_asset_count, reviewed_by_user_id, reviewed_at, review_hash)
             values ($1,$2,null,1,$3,clock_timestamp(),$4)`,
            [approved.page.id, approved.page.contentHash, approved.reviewerId, "0".repeat(64)],
          );
        },
      });

      expect((await fixture.client.query(
        "select count(*)::int as count from textbook_page_asset_reviews where page_id = $1",
        [approved.page.id],
      )).rows[0]?.count).toBe(1);
      await fixture.client.query("begin");
      const refreshed = await enqueueTextbookAiPreparationRuns(fixture.client, { editionIds: [fixture.editionId] });
      await fixture.client.query("commit");
      expect(refreshed.created).toBe(1);
    } finally {
      await fixture.client.end();
    }
  });

  it("fences a concurrent immutable source-file checksum mutation after the only chunk is inserted", async () => {
    const fixture = await createFixture(`${Date.now()}-${crypto.randomUUID()}`, ["Nội dung sạch dùng để kiểm tra hàng rào checksum."]);
    try {
      await fixture.client.query("begin");
      const queued = await enqueueTextbookAiPreparationRuns(fixture.client, { editionIds: [fixture.editionId] });
      await fixture.client.query("commit");
      const preparationRunId = queued.runs[0]!.preparationRunId;
      const changedSha = createHash("sha256").update(`changed-file:${preparationRunId}`).digest("hex");

      await proveConcurrentSourceWriterIsFenced({
        fixture,
        preparationRunId,
        writer: async (client) => {
          await client.query("update textbook_files set sha256 = $2 where id = $1", [fixture.fileId, changedSha]);
        },
        writerError: /textbook_file_canonical_identity_immutable/i,
      });

      expect((await fixture.client.query("select sha256 from textbook_files where id = $1", [fixture.fileId])).rows[0]?.sha256)
        .not.toBe(changedSha);
    } finally {
      await fixture.client.end();
    }
  });

  it("catches A-to-B-to-A source drift with a monotonic revision and creates a fresh v1 run", async () => {
    const original = "Nội dung A đủ dài để tạo một đoạn chuẩn bị ổn định.";
    const fixture = await createFixture(`${Date.now()}-${crypto.randomUUID()}`, [original]);
    try {
      await fixture.client.query("update textbook_pages set ocr_used = false, ocr_confidence = null where ingestion_run_id = $1", [fixture.runId]);
      await fixture.client.query("begin");
      const queued = await enqueueTextbookAiPreparationRuns(fixture.client, { editionIds: [fixture.editionId] });
      await fixture.client.query("commit");
      const preparationRunId = queued.runs[0]!.preparationRunId;
      await runPrepareTextbookAi({ preparationRunId, preparationVersion: TEXTBOOK_AI_PREPARATION_VERSION });
      const before = (await fixture.client.query<{ revision: number; fingerprint: string }>(
        `select file.ai_source_revision::int as revision,
                private.textbook_ai_preparation_source_fingerprint(file.id,$2) as fingerprint
           from textbook_files file where file.id = $1`,
        [fixture.fileId, fixture.runId],
      )).rows[0]!;

      await fixture.client.query(
        "update textbook_pages set raw_text = $2, normalized_text = $2 where ingestion_run_id = $1",
        [fixture.runId, "Nội dung B đủ dài và khác nguồn ban đầu."],
      );
      await fixture.client.query(
        "update textbook_pages set raw_text = $2, normalized_text = $2 where ingestion_run_id = $1",
        [fixture.runId, original],
      );
      const after = (await fixture.client.query<{ revision: number; fingerprint: string }>(
        `select file.ai_source_revision::int as revision,
                private.textbook_ai_preparation_source_fingerprint(file.id,$2) as fingerprint
           from textbook_files file where file.id = $1`,
        [fixture.fileId, fixture.runId],
      )).rows[0]!;
      expect(after).toEqual({ revision: before.revision + 2, fingerprint: before.fingerprint });
      expect((await fixture.client.query(
        "select count(*)::int as count from textbook_ai_prepared_chunks where preparation_run_id = $1",
        [preparationRunId],
      )).rows[0]?.count).toBe(0);
      expect((await getTextbookAiPreparationReadiness(fixture.client, { editionIds: [fixture.editionId] }))[0])
        .toMatchObject({ runStatus: null, preparedChunks: 0 });

      await fixture.client.query("begin");
      const refreshed = await enqueueTextbookAiPreparationRuns(fixture.client, { editionIds: [fixture.editionId] });
      await fixture.client.query("commit");
      expect(refreshed).toMatchObject({ created: 1, resumed: 0 });
      expect(refreshed.runs[0]?.preparationRunId).not.toBe(preparationRunId);
    } finally {
      await fixture.client.end();
    }
  });

  it("serializes one multi-row cross-table writer without deadlock", async () => {
    const fixture = await createFixture(`${Date.now()}-${crypto.randomUUID()}`);
    try {
      const pageId = (await fixture.client.query<{ id: string }>(
        "select id from textbook_pages where ingestion_run_id = $1 order by pdf_page_number limit 1",
        [fixture.runId],
      )).rows[0]!.id;
      const before = Number((await fixture.client.query(
        "select ai_source_revision from textbook_files where id = $1",
        [fixture.fileId],
      )).rows[0]!.ai_source_revision);
      const assetId = crypto.randomUUID();
      await fixture.client.query("begin");
      await fixture.client.query("set local statement_timeout = '3s'");
      await fixture.client.query(
        "update textbook_pages set ocr_confidence = ocr_confidence where ingestion_run_id = $1",
        [fixture.runId],
      );
      await fixture.client.query(
        `insert into textbook_assets
           (id, page_id, asset_type, label, bbox, content_hash, review_status)
         values ($1,$2,'diagram','Giao dịch chéo',$3::jsonb,$4,'unreviewed')`,
        [assetId, pageId, JSON.stringify({ x: 1, y: 1, width: 10, height: 10 }),
          createHash("sha256").update(assetId).digest("hex")],
      );
      await fixture.client.query("delete from textbook_assets where id = $1", [assetId]);
      await fixture.client.query("commit");
      const after = Number((await fixture.client.query(
        "select ai_source_revision from textbook_files where id = $1",
        [fixture.fileId],
      )).rows[0]!.ai_source_revision);
      expect(after).toBe(before + 2);
    } finally {
      await fixture.client.query("rollback").catch(() => undefined);
      await fixture.client.end();
    }
  });

  it("keeps bigint source revisions exact beyond JavaScript safe integers", async () => {
    const fixture = await createFixture(`${Date.now()}-${crypto.randomUUID()}`, ["Nguồn bigint đủ dài để chuẩn bị."]);
    try {
      const hugeRevision = "9007199254740993";
      await fixture.client.query("set session_replication_role = 'replica'");
      await fixture.client.query(
        "update textbook_files set ai_source_revision = $2::bigint where id = $1",
        [fixture.fileId, hugeRevision],
      );
      await fixture.client.query("set session_replication_role = 'origin'");
      await fixture.client.query("begin");
      const queued = await enqueueTextbookAiPreparationRuns(fixture.client, { editionIds: [fixture.editionId] });
      await fixture.client.query("commit");
      const run = (await fixture.client.query<{ revision: string }>(
        "select source_revision::text as revision from textbook_ai_preparation_runs where id = $1",
        [queued.runs[0]!.preparationRunId],
      )).rows[0]!;
      expect(run.revision).toBe(hugeRevision);
      await expect(runPrepareTextbookAi({
        preparationRunId: queued.runs[0]!.preparationRunId,
        preparationVersion: TEXTBOOK_AI_PREPARATION_VERSION,
      })).resolves.toMatchObject({ chunkCount: 1 });
    } finally {
      await fixture.client.query("set session_replication_role = 'origin'").catch(() => undefined);
      await fixture.client.end();
    }
  });

  it("revises current-ingestion pointers and rejects page UUID or run identity moves", async () => {
    const fixture = await createFixture(`${Date.now()}-${crypto.randomUUID()}`, ["Nguồn identity đủ dài."]);
    try {
      await fixture.client.query("begin");
      const queued = await enqueueTextbookAiPreparationRuns(fixture.client, { editionIds: [fixture.editionId] });
      await fixture.client.query("commit");
      await runPrepareTextbookAi({
        preparationRunId: queued.runs[0]!.preparationRunId,
        preparationVersion: TEXTBOOK_AI_PREPARATION_VERSION,
      });
      const before = BigInt((await fixture.client.query(
        "select ai_source_revision::text as revision from textbook_files where id = $1", [fixture.fileId],
      )).rows[0]!.revision);
      await fixture.client.query("update textbook_files set current_ingestion_run_id = null where id = $1", [fixture.fileId]);
      await fixture.client.query("update textbook_files set current_ingestion_run_id = $2 where id = $1", [fixture.fileId, fixture.runId]);
      const after = BigInt((await fixture.client.query(
        "select ai_source_revision::text as revision from textbook_files where id = $1", [fixture.fileId],
      )).rows[0]!.revision);
      expect(after).toBe(before + 2n);
      expect((await fixture.client.query(
        "select count(*)::int as count from textbook_ai_prepared_chunks where preparation_run_id = $1",
        [queued.runs[0]!.preparationRunId],
      )).rows[0]?.count).toBe(0);
      const pageId = (await fixture.client.query<{ id: string }>(
        "select id from textbook_pages where ingestion_run_id = $1", [fixture.runId],
      )).rows[0]!.id;
      await expect(fixture.client.query("update textbook_pages set id = $2 where id = $1", [pageId, crypto.randomUUID()]))
        .rejects.toThrow(/textbook_page_id_immutable/i);
      await expect(fixture.client.query(
        "update textbook_pages set ingestion_run_id = $2 where id = $1", [pageId, crypto.randomUUID()],
      )).rejects.toThrow(/textbook_page_ingestion_run_immutable/i);
      const assetId = crypto.randomUUID();
      await fixture.client.query(
        `insert into textbook_assets
           (id, page_id, asset_type, label, bbox, content_hash, review_status)
         values ($1,$2,'diagram','Identity',$3::jsonb,$4,'unreviewed')`,
        [assetId, pageId, JSON.stringify({ x: 1, y: 1, width: 10, height: 10 }),
          createHash("sha256").update(assetId).digest("hex")],
      );
      await expect(fixture.client.query(
        "update textbook_assets set id = $2 where id = $1", [assetId, crypto.randomUUID()],
      )).rejects.toThrow(/textbook_asset_id_immutable/i);
    } finally {
      await fixture.client.end();
    }
  });

  it("orders bulk two-file revision bumps even when writers supply opposite file order", async () => {
    const first = await createFixture(`${Date.now()}-${crypto.randomUUID()}`);
    const second = await createFixture(`${Date.now()}-${crypto.randomUUID()}`);
    const left = new pg.Client({ connectionString: connectionString() });
    const right = new pg.Client({ connectionString: connectionString() });
    await left.connect();
    await right.connect();
    try {
      const firstPages = (await first.client.query<{ id: string }>(
        "select id from textbook_pages where ingestion_run_id = $1 order by pdf_page_number", [first.runId],
      )).rows;
      const secondPages = (await second.client.query<{ id: string }>(
        "select id from textbook_pages where ingestion_run_id = $1 order by pdf_page_number", [second.runId],
      )).rows;
      const work = async (client: pg.Client, ids: string[], suffix: string) => {
        await client.query("begin");
        await client.query("set local statement_timeout = '3s'");
        await client.query(
          "update textbook_pages set raw_text = raw_text || $2 where id = any($1::uuid[])",
          [ids, suffix],
        );
        await client.query("commit");
      };
      await Promise.all([
        work(left, [firstPages[0]!.id, secondPages[0]!.id], " L"),
        work(right, [secondPages[1]!.id, firstPages[1]!.id], " R"),
      ]);
      const revisions = await first.client.query<{ revision: string }>(
        "select ai_source_revision::text as revision from textbook_files where id = any($1::uuid[]) order by id",
        [[first.fileId, second.fileId]],
      );
      expect(revisions.rows).toHaveLength(2);
      expect(revisions.rows.every((row) => BigInt(row.revision) > 1n)).toBe(true);
    } finally {
      await Promise.allSettled([left.query("rollback"), right.query("rollback")]);
      await left.end();
      await right.end();
      await first.client.end();
      await second.client.end();
    }
  });

  it("keeps a very-short staged chunk as bounded debt and retrieval-ineligible", async () => {
    const fixture = await createFixture(`${Date.now()}-${crypto.randomUUID()}`, ["Ngắn"]);
    try {
      await fixture.client.query(
        "update textbook_pages set ocr_used = false, ocr_confidence = null where ingestion_run_id = $1",
        [fixture.runId],
      );
      await fixture.client.query("begin");
      const queued = await enqueueTextbookAiPreparationRuns(fixture.client, { editionIds: [fixture.editionId] });
      await fixture.client.query("commit");
      const preparationRunId = queued.runs[0]!.preparationRunId;

      await expect(runPrepareTextbookAi({ preparationRunId, preparationVersion: TEXTBOOK_AI_PREPARATION_VERSION }))
        .resolves.toMatchObject({ preparationRunId, chunkCount: 1, cleanChunkCount: 0, reviewChunkCount: 1 });
      expect((await fixture.client.query(
        `select retrieval_eligible as "retrievalEligible", duplicate_of_chunk_index as "duplicateOf",
                quality_reasons as reasons
           from textbook_ai_prepared_chunks where preparation_run_id = $1`,
        [preparationRunId],
      )).rows[0]).toEqual({ retrievalEligible: false, duplicateOf: null, reasons: ["very_short_text"] });
      expect((await getTextbookAiPreparationReadiness(fixture.client, { editionIds: [fixture.editionId] }))[0])
        .toMatchObject({ reviewDebtPages: 1, reviewDebtReasons: { very_short_text: 1 }, duplicateChunks: 0 });
    } finally {
      await fixture.client.end();
    }
  });
});
