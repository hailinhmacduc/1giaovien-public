import { createHash, randomUUID } from "node:crypto";

import { config } from "dotenv";
import { Queue, QueueEvents, type Job } from "bullmq";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  enqueueSystemCertificationJobs,
  readSystemCertificationCorpusFingerprint,
  reconcileSystemCertificationJobs,
} from "@soanday/db";
import { QUEUE, SYSTEM_CERTIFICATION_VERSION, createRedisConnection } from "@soanday/domain";

import {
  loadClaimedSystemEvidence,
  runCertifyTextbookLesson,
} from "../src/jobs/certify-textbook-lesson.js";
import { closeWorkerResources, createWorkers } from "../src/index.js";
import {
  dispatchSystemCertificationJob,
  toCertificationBullJobId,
} from "../src/textbook-certification-reconciler.js";
import { runCorpusOperator } from "../scripts/certify-sgk-corpus.js";

config({ path: new URL("../../../.env", import.meta.url).pathname });

const connectionString = process.env.DATABASE_URL;
type Fixture = Awaited<ReturnType<typeof createFixture>>;

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function localRedisUrl(): string {
  const url = new URL(process.env.REDIS_URL ?? "redis://127.0.0.1:6379");
  if (!["127.0.0.1", "localhost", "::1"].includes(url.hostname)) {
    throw new Error("certification worker integration test requires loopback Redis");
  }
  url.pathname = "/13";
  return url.toString();
}

async function waitFor(condition: () => Promise<boolean>, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() >= deadline) throw new Error("certification integration barrier timed out");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

async function createFixture(client: pg.Client, trustedText = true, includeTextlessPage = false) {
  const suffix = randomUUID().replaceAll("-", "");
  const reviewerId = randomUUID();
  const subjectId = randomUUID();
  const seriesId = randomUUID();
  const textbookId = randomUUID();
  const editionId = randomUUID();
  const fileId = randomUUID();
  const ingestionRunId = randomUUID();
  const preparationRunId = randomUUID();
  const lessonId = randomUUID();
  const pageId = randomUUID();
  const sourceRevision = 1;
  const pageContentHash = sha256(`page:${suffix}`);
  const content = "Khảo sát hàm số bằng đạo hàm";

  await client.query("begin");
  try {
    await client.query("set local session_replication_role = replica");
    await client.query("insert into auth.users (id) values ($1)", [reviewerId]);
    await client.query("insert into education_levels (code, name_vi) values ('upper_secondary','THPT') on conflict do nothing");
    await client.query("insert into grades (id, education_level_code, name_vi) values (12,'upper_secondary','Lớp 12') on conflict do nothing");
    await client.query("insert into subjects (id,name_vi,slug) values ($1,'Toán',$2)", [subjectId, `cert-worker-${suffix}`]);
    await client.query("insert into textbook_series (id,slug,name_vi) values ($1,$2,'Bộ kiểm thử')", [seriesId, `cert-worker-${suffix}`]);
    await client.query(
      `insert into textbooks
         (id,series_id,education_level_code,grade_id,subject_id,title,normalized_title,volume)
       values ($1,$2,'upper_secondary',12,$3,'Toán 12',$4,'Tập 1')`,
      [textbookId, seriesId, subjectId, `toan-12-${suffix}`],
    );
    await client.query(
      `insert into textbook_editions
         (id,textbook_id,edition_label,rights_status,content_status,active_ingestion_run_id)
       values ($1,$2,'Worker fixture','licensed','review',$3)`,
      [editionId, textbookId, ingestionRunId],
    );
    await client.query(
      `insert into textbook_files
         (id,edition_id,storage_path,original_filename,mime_type,size_bytes,sha256,page_count,
          extraction_status,extraction_version,upload_state,uploaded_at,current_ingestion_run_id,
          reservation_key,reservation_expires_at,ai_source_revision)
       values ($1,$2,$3,'fixture.pdf','application/pdf',2048,$4,$8,'ready','textbook-ingest-v1',
         'uploaded',clock_timestamp(),$5,$6,clock_timestamp()+interval '1 day',$7)`,
      [fileId, editionId, `${editionId}/${fileId}/fixture.pdf`, sha256(`file:${suffix}`),
        ingestionRunId, `cert-worker:${suffix}`, sourceRevision, includeTextlessPage ? 2 : 1],
    );
    await client.query(
      `insert into textbook_ingestion_runs
         (id,file_id,pipeline_version,status,stage,job_id,structure_revision,structure_hash,
          approved_structure_revision,approved_structure_hash,approved_source_hash,
          approved_by_user_id,approved_at,completed_at)
       values ($1,$2,'textbook-ingest-v1','completed','completed',$3,1,$4,1,$4,$5,$6,
         clock_timestamp(),clock_timestamp())`,
      [ingestionRunId, fileId, `cert-worker:${suffix}`, sha256(`structure:${suffix}`),
        sha256(`source:${suffix}`), reviewerId],
    );
    await client.query(
      `insert into textbook_lessons
         (id,edition_id,chapter_title,lesson_code,lesson_title,page_start,page_end,sort_order,source)
       values ($1,$2,'Chương I','Bài 1','Ứng dụng đạo hàm',1,$3,0,'manual')`,
      [lessonId, editionId, includeTextlessPage ? 2 : 1],
    );
    await client.query(
      `insert into textbook_pages
         (id,edition_id,file_id,ingestion_run_id,pdf_page_number,raw_text,normalized_text,
          layout,ocr_used,ocr_confidence,content_hash)
       values ($1,$2,$3,$4,1,$6,$6,
         '{"coordinateSpace":{"width":100,"height":100},"blocks":[]}',false,1,$5)`,
      [pageId, editionId, fileId, ingestionRunId, pageContentHash, content],
    );
    if (includeTextlessPage) {
      await client.query(
        `insert into textbook_pages
           (id,edition_id,file_id,ingestion_run_id,pdf_page_number,raw_text,normalized_text,
            layout,ocr_used,ocr_confidence,content_hash)
         values ($1,$2,$3,$4,2,'Trang không có chunk tin cậy','Trang không có chunk tin cậy',
           '{"coordinateSpace":{"width":100,"height":100},"blocks":[]}',false,1,$5)`,
        [randomUUID(), editionId, fileId, ingestionRunId, sha256(`page:${suffix}:2`)],
      );
    }
    const sourceFingerprint = (await client.query<{ fingerprint: string }>(
      "select private.textbook_ai_preparation_revision_fingerprint($1,$2,$3) as fingerprint",
      [fileId, ingestionRunId, sourceRevision],
    )).rows[0]!.fingerprint;
    await client.query(
      `insert into textbook_ai_preparation_runs
         (id,edition_id,file_id,ingestion_run_id,normalization_version,source_fingerprint,
          source_revision,status,attempt_count,completed_at)
       values ($1,$2,$3,$4,'sgk-ai-prep-v1',$5,$6,'completed',1,clock_timestamp())`,
      [preparationRunId, editionId, fileId, ingestionRunId, sourceFingerprint, sourceRevision],
    );
    const chunkId = randomUUID();
    await client.query(
      `insert into textbook_ai_prepared_chunks
         (id,preparation_run_id,chunk_index,source_page_id,source_page_content_hash,
          pdf_page_number,source_char_start,source_char_end,source_text,content,
          normalized_content,content_hash,token_count,quality_status,quality_reasons,
          retrieval_eligible)
       values ($1,$2,0,$3,$4,1,0,$5,$6,$6,$6,$7,8,$8,$9::text[],$10)`,
      [chunkId, preparationRunId, pageId, pageContentHash, content.length, content,
        sha256(content), trustedText ? "clean" : "needs_review",
        trustedText ? [] : ["low_ocr_confidence"], true],
    );
    await client.query("set local session_replication_role = origin");
    await client.query("commit");
    return {
      reviewerId, subjectId, seriesId, textbookId, editionId, fileId,
      ingestionRunId, preparationRunId, lessonId, pageId, sourceFingerprint,
    };
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}

async function dispatchFixture(fixture: Fixture) {
  const enqueued = await enqueueSystemCertificationJobs(client, { editionIds: [fixture.editionId] });
  if (!enqueued.jobs.some((job) => job.editionId === fixture.editionId && job.lessonId === fixture.lessonId)) {
    throw new Error(`fixture_enqueue_missing:${JSON.stringify({
      candidateCount: enqueued.candidateCount,
      skipCounts: enqueued.skipCounts,
      skipped: enqueued.skipped,
    })}`);
  }
  expect(enqueued.jobs).toEqual(expect.arrayContaining([
    expect.objectContaining({ editionId: fixture.editionId, lessonId: fixture.lessonId }),
  ]));
  let payload: unknown;
  const result = await reconcileSystemCertificationJobs({
    connectionString: connectionString!,
    limit: 100,
    dispatch: async (job) => {
      if (job.payload.editionId === fixture.editionId && job.payload.lessonId === fixture.lessonId) {
        payload = job.payload;
      }
    },
  });
  expect(result.failed).toBe(0);
  expect(payload).toBeDefined();
  return payload as {
    certificationJobId: string;
    editionId: string;
    lessonId: string;
    certificationVersion: typeof SYSTEM_CERTIFICATION_VERSION;
  };
}

async function cleanupFixture(fixture: Fixture): Promise<void> {
  await client.query("begin");
  try {
    await client.query("set local session_replication_role = replica");
    await client.query("delete from textbook_system_certification_assets where certification_id in (select id from textbook_system_lesson_certifications where edition_id=$1)", [fixture.editionId]);
    await client.query("delete from textbook_system_certification_chunks where certification_id in (select id from textbook_system_lesson_certifications where edition_id=$1)", [fixture.editionId]);
    await client.query("delete from textbook_system_certification_pages where certification_id in (select id from textbook_system_lesson_certifications where edition_id=$1)", [fixture.editionId]);
    await client.query("delete from textbook_system_certification_jobs where certification_id in (select id from textbook_system_lesson_certifications where edition_id=$1)", [fixture.editionId]);
    await client.query("delete from textbook_system_lesson_certifications where edition_id=$1", [fixture.editionId]);
    await client.query("delete from textbook_system_source_classifications where edition_id=$1", [fixture.editionId]);
    await client.query("delete from textbook_ai_prepared_chunks where preparation_run_id=$1", [fixture.preparationRunId]);
    await client.query("delete from textbook_ai_preparation_runs where id=$1", [fixture.preparationRunId]);
    await client.query("delete from textbook_pages where edition_id=$1", [fixture.editionId]);
    await client.query("delete from textbook_lessons where edition_id=$1", [fixture.editionId]);
    await client.query("delete from textbook_ingestion_runs where id=$1", [fixture.ingestionRunId]);
    await client.query("delete from textbook_files where id=$1", [fixture.fileId]);
    await client.query("delete from textbook_editions where id=$1", [fixture.editionId]);
    await client.query("delete from textbooks where id=$1", [fixture.textbookId]);
    await client.query("delete from textbook_series where id=$1", [fixture.seriesId]);
    await client.query("delete from subjects where id=$1", [fixture.subjectId]);
    await client.query("delete from auth.users where id=$1", [fixture.reviewerId]);
    await client.query("set local session_replication_role = origin");
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}

async function insertCurrentLessonBookClassification(fixture: Fixture): Promise<void> {
  await client.query(
    `insert into textbook_system_source_classifications
       (edition_id,file_id,ingestion_run_id,source_fingerprint,source_kind,reason_code,
        classification_version,classification_hash)
     values ($1,$2,$3,$4,'lesson_book','lesson_catalog_present',$5,$6)`,
    [fixture.editionId, fixture.fileId, fixture.ingestionRunId, fixture.sourceFingerprint,
      SYSTEM_CERTIFICATION_VERSION, "0".repeat(64)],
  );
}

async function insertCurrentDraftHeader(fixture: Fixture): Promise<string> {
  return (await client.query<{ id: string }>(
    `insert into textbook_system_lesson_certifications
       (edition_id,lesson_id,file_id,ingestion_run_id,preparation_run_id,
        lesson_title,chapter_title,lesson_code,page_start,page_end,
        certification_version,source_fingerprint,capabilities)
     values ($1,$2,$3,$4,$5,'Ứng dụng đạo hàm','Chương I','Bài 1',1,1,$6,$7,array['text'])
     returning id`,
    [fixture.editionId, fixture.lessonId, fixture.fileId, fixture.ingestionRunId,
      fixture.preparationRunId, SYSTEM_CERTIFICATION_VERSION, fixture.sourceFingerprint],
  )).rows[0]!.id;
}

let client: pg.Client;
const fixtures: Fixture[] = [];

describe.skipIf(process.env.RUN_DB_INTEGRATION !== "1")("certify textbook lesson worker", () => {
  beforeAll(async () => {
    if (!connectionString) throw new Error("DATABASE_URL is required");
    const url = new URL(connectionString);
    if (!["127.0.0.1", "localhost", "::1"].includes(url.hostname)) {
      throw new Error("certification worker integration test requires loopback PostgreSQL");
    }
    client = new pg.Client({ connectionString });
    await client.connect();
  });

  afterAll(async () => {
    for (const fixture of fixtures.splice(0)) await cleanupFixture(fixture);
    await client.end();
  });

  it("certifies trusted text exactly once and never writes human review/publication tables", async () => {
    const fixture = await createFixture(client);
    fixtures.push(fixture);
    const payload = await dispatchFixture(fixture);
    const result = await runCertifyTextbookLesson(payload, { connectionString: connectionString! });
    expect(result.status).toBe("certified");
    const row = await client.query(
      `select header.status, header.capabilities, header.certification_hash,
              (select count(*)::int from textbook_lesson_scope_reviews where edition_id=$1) as scope_reviews,
              (select count(*)::int from textbook_lesson_publications where edition_id=$1) as publications
         from textbook_system_lesson_certifications header where header.lesson_id=$2`,
      [fixture.editionId, fixture.lessonId],
    );
    expect(row.rows[0]).toMatchObject({
      status: "certified", capabilities: ["text"], scope_reviews: 0, publications: 0,
    });
    expect(row.rows[0].certification_hash).toMatch(/^[a-f0-9]{64}$/u);
    await expect(runCertifyTextbookLesson(payload, { connectionString: connectionString! }))
      .resolves.toEqual({ status: "skipped", reasonCode: "already_completed" });
  });

  it("performs zero worker mutation when the later heartbeat session fails identity verification", async () => {
    const fixture = await createFixture(client);
    fixtures.push(fixture);
    const payload = await dispatchFixture(fixture);
    const before = await client.query(
      `select job.status as "jobStatus", job.attempt_count as "attemptCount",
              header.status as "headerStatus", header.certification_hash as "certificationHash"
         from textbook_system_certification_jobs job
         join textbook_system_lesson_certifications header on header.id=job.certification_id
        where job.id=$1`,
      [payload.certificationJobId],
    );
    let sessions = 0;

    await expect(runCertifyTextbookLesson(payload, {
      connectionString: connectionString!,
      verifySession: async () => {
        sessions += 1;
        if (sessions === 2) throw new Error("operator_remote_db_backend_host_mismatch");
      },
    })).rejects.toThrow("operator_remote_db_backend_host_mismatch");

    const after = await client.query(
      `select job.status as "jobStatus", job.attempt_count as "attemptCount",
              header.status as "headerStatus", header.certification_hash as "certificationHash"
         from textbook_system_certification_jobs job
         join textbook_system_lesson_certifications header on header.id=job.certification_id
        where job.id=$1`,
      [payload.certificationJobId],
    );
    expect(sessions).toBe(2);
    expect(after.rows).toEqual(before.rows);
  });

  it("certifies a complete lesson range when one source page has no accepted evidence capability", async () => {
    const fixture = await createFixture(client, true, true);
    fixtures.push(fixture);
    const payload = await dispatchFixture(fixture);
    await expect(runCertifyTextbookLesson(payload, { connectionString: connectionString! }))
      .resolves.toMatchObject({ status: "certified", capabilities: ["text"] });
    const pages = await client.query(
      `select page_number, mapped.capabilities
         from textbook_system_certification_pages mapped
         join textbook_system_lesson_certifications header on header.id=mapped.certification_id
        where header.lesson_id=$1 order by page_number`,
      [fixture.lessonId],
    );
    expect(pages.rows).toEqual([
      { page_number: 1, capabilities: ["text"] },
      { page_number: 2, capabilities: [] },
    ]);
  });

  it("recovers idempotently when the operation connection drops after certification commits", async () => {
    const fixture = await createFixture(client, true, true);
    fixtures.push(fixture);
    const payload = await dispatchFixture(fixture);
    await expect(runCertifyTextbookLesson(payload, {
      connectionString: connectionString!,
      afterComplete: async (operation) => {
        const backend = await operation.query<{ pid: number }>("select pg_backend_pid() as pid");
        const killer = new pg.Client({ connectionString: connectionString! });
        await killer.connect();
        try {
          const terminated = await killer.query<{ terminated: boolean }>(
            "select pg_terminate_backend($1) as terminated",
            [backend.rows[0]!.pid],
          );
          expect(terminated.rows[0]?.terminated).toBe(true);
        } finally {
          await killer.end();
        }
        await operation.query("select 1");
      },
    })).rejects.toThrow("certification_transient_failure");

    await expect(runCertifyTextbookLesson(payload, { connectionString: connectionString! }))
      .resolves.toEqual({ status: "skipped", reasonCode: "already_completed" });
    const readback = await client.query<{
      jobStatus: string;
      headerStatus: string;
      valid: boolean;
    }>(
      `select job.status as "jobStatus", header.status as "headerStatus",
              public.verify_textbook_system_grounding_package(header.id) as valid
         from textbook_system_certification_jobs job
         join textbook_system_lesson_certifications header on header.id=job.certification_id
        where header.lesson_id=$1`,
      [fixture.lessonId],
    );
    expect(readback.rows).toEqual([{
      jobStatus: "completed",
      headerStatus: "certified",
      valid: true,
    }]);
  });

  it("terminalizes a source with no trusted text using a stable content-free code", async () => {
    const fixture = await createFixture(client, false);
    fixtures.push(fixture);
    const payload = await dispatchFixture(fixture);
    await expect(runCertifyTextbookLesson(payload, { connectionString: connectionString! }))
      .rejects.toThrow("trusted_text_missing");
    const row = await client.query(
      `select header.status, header.error_code, job.status as job_status, job.error_code as job_error
         from textbook_system_lesson_certifications header
         join textbook_system_certification_jobs job on job.certification_id=header.id
        where header.lesson_id=$1`,
      [fixture.lessonId],
    );
    expect(row.rows[0]).toEqual({
      status: "failed", error_code: "trusted_text_missing",
      job_status: "failed", job_error: "trusted_text_missing",
    });
  });

  it("remediation detects catalog metadata that changed after certification", async () => {
    const fixture = await createFixture(client);
    fixtures.push(fixture);
    const payload = await dispatchFixture(fixture);
    await runCertifyTextbookLesson(payload, { connectionString: connectionString! });
    await client.query("begin");
    await client.query("set local session_replication_role = replica");
    await client.query(
      "update textbook_lessons set lesson_title='Ứng dụng đạo hàm cập nhật' where id=$1",
      [fixture.lessonId],
    );
    await client.query("commit");
    const result = await runCorpusOperator(client, {
      command: "remediate",
      mode: "dry-run",
      limit: 100,
    });
    expect(result.candidates).toEqual(expect.arrayContaining([
      expect.objectContaining({ lessonId: fixture.lessonId, reasonCode: "certification_pending" }),
    ]));
  });

  it("bounds durable enqueue by lessons rather than expanding an edition past the operator limit", async () => {
    const fixture = await createFixture(client);
    fixtures.push(fixture);
    for (const [sortOrder, lessonTitle] of [[1, "Khảo sát hàm số"], [2, "Giá trị lớn nhất"]] as const) {
      await client.query(
        `insert into textbook_lessons
           (id,edition_id,chapter_title,lesson_code,lesson_title,page_start,page_end,sort_order,source)
         values ($1,$2,'Chương I',$3,$4,1,1,$5,'manual')`,
        [randomUUID(), fixture.editionId, `Bài ${sortOrder + 1}`, lessonTitle, sortOrder],
      );
    }
    const lessonIds = new Set<string>();
    for (let index = 0; index < 3; index += 1) {
      const enqueued = await enqueueSystemCertificationJobs(client, { editionIds: [fixture.editionId], limit: 1 });
      expect(enqueued.jobs).toHaveLength(1);
      expect(enqueued.created).toBe(1);
      lessonIds.add(enqueued.jobs[0]!.lessonId);
    }
    expect(lessonIds).toHaveLength(3);
    const exhausted = await enqueueSystemCertificationJobs(client, { editionIds: [fixture.editionId], limit: 1 });
    expect(exhausted).toMatchObject({ created: 0, existing: 0, jobs: [] });
  });

  it("reports an empty requested edition once even when another duplicate-scoped edition is selected", async () => {
    const selected = await createFixture(client);
    const empty = await createFixture(client);
    fixtures.push(selected, empty);
    await client.query(
      "update textbook_editions set rights_status='restricted' where id=$1",
      [empty.editionId],
    );

    const batch = await enqueueSystemCertificationJobs(client, {
      editionIds: [selected.editionId, empty.editionId, empty.editionId],
      limit: 1,
    });

    expect(batch.jobs).toHaveLength(1);
    expect(batch.jobs[0]!.editionId).toBe(selected.editionId);
    expect(batch.skipCounts.no_current_certifiable_lessons).toBe(1);
    expect(batch.skipped).toEqual([
      { editionId: empty.editionId, reason: "no_current_certifiable_lessons" },
    ]);
  });

  it("canonicalizes upper/lower UUID spellings before counting an empty requested edition", async () => {
    const empty = await createFixture(client);
    fixtures.push(empty);
    await client.query(
      "update textbook_editions set rights_status='restricted' where id=$1",
      [empty.editionId],
    );

    const result = await enqueueSystemCertificationJobs(client, {
      editionIds: [empty.editionId.toUpperCase(), empty.editionId],
      limit: 2,
    });

    expect(result.skipCounts.no_current_certifiable_lessons).toBe(1);
    expect(result.skipped).toEqual([
      { editionId: empty.editionId, reason: "no_current_certifiable_lessons" },
    ]);
  });

  it("sorts canonical requested editions deterministically after mixed-order deduplication", async () => {
    const empty = [await createFixture(client), await createFixture(client)];
    fixtures.push(...empty);
    await client.query(
      "update textbook_editions set rights_status='restricted' where id=any($1::uuid[])",
      [empty.map((fixture) => fixture.editionId)],
    );
    const expected = empty.map((fixture) => fixture.editionId).sort();

    const result = await enqueueSystemCertificationJobs(client, {
      editionIds: [
        empty[1]!.editionId.toUpperCase(), empty[0]!.editionId,
        empty[1]!.editionId, empty[0]!.editionId.toUpperCase(),
      ],
      limit: 4,
    });

    expect(result.skipCounts.no_current_certifiable_lessons).toBe(2);
    expect(result.skipped).toEqual(expected.map((editionId) => ({
      editionId,
      reason: "no_current_certifiable_lessons",
    })));
  });

  it("rejects a malformed requested edition with a stable code before any mutation", async () => {
    const fixture = await createFixture(client);
    fixtures.push(fixture);

    await expect(enqueueSystemCertificationJobs(client, {
      editionIds: [fixture.editionId, "not-a-standard-uuid"],
      limit: 1,
    })).rejects.toThrow("textbook_system_certification_edition_ids_invalid");

    expect((await client.query(
      "select count(*)::int as count from textbook_system_source_classifications where edition_id=$1",
      [fixture.editionId],
    )).rows[0]!.count).toBe(0);
    expect((await client.query(
      "select count(*)::int as count from textbook_system_lesson_certifications where edition_id=$1",
      [fixture.editionId],
    )).rows[0]!.count).toBe(0);
    expect((await client.query(
      `select count(*)::int as count
         from textbook_system_certification_jobs job
         join textbook_system_lesson_certifications header on header.id=job.certification_id
        where header.edition_id=$1`,
      [fixture.editionId],
    )).rows[0]!.count).toBe(0);
  });

  it("keeps exact empty-edition counts when the shared skip-detail budget is already exhausted", async () => {
    const nonLesson = await createFixture(client);
    const empty = await createFixture(client);
    fixtures.push(nonLesson, empty);
    await client.query(
      `insert into textbook_system_source_classifications
         (edition_id,file_id,ingestion_run_id,source_fingerprint,source_kind,reason_code,
          classification_version,classification_hash)
       values ($1,$2,$3,$4,'non_lesson_source','non_lesson_source_verified',
         'sgk-system-cert-v1',$5)`,
      [nonLesson.editionId, nonLesson.fileId, nonLesson.ingestionRunId,
        nonLesson.sourceFingerprint, "0".repeat(64)],
    );
    await client.query(
      "update textbook_editions set rights_status='restricted' where id=$1",
      [empty.editionId],
    );

    const batch = await enqueueSystemCertificationJobs(client, {
      editionIds: [nonLesson.editionId, empty.editionId],
      limit: 1,
    });

    expect(batch.jobs).toEqual([]);
    expect(batch.skipCounts).toMatchObject({
      non_lesson_source: 1,
      no_current_certifiable_lessons: 1,
    });
    expect(batch.skipped).toHaveLength(1);
    expect(batch.skipped[0]).toMatchObject({
      editionId: nonLesson.editionId,
      reason: "non_lesson_source",
    });
  });

  it("does not call beyond-limit candidates or exact existing immutable work empty editions", async () => {
    const corpus = [await createFixture(client), await createFixture(client)];
    fixtures.push(...corpus);
    corpus.sort((left, right) => left.editionId.localeCompare(right.editionId));

    const first = await enqueueSystemCertificationJobs(client, {
      editionIds: [corpus[0]!.editionId, corpus[1]!.editionId, corpus[1]!.editionId],
      limit: 1,
    });
    expect(first.jobs).toHaveLength(1);
    expect(first.jobs[0]!.editionId).toBe(corpus[0]!.editionId);
    expect(first.skipCounts.no_current_certifiable_lessons ?? 0).toBe(0);
    expect(first.skipped).not.toContainEqual(expect.objectContaining({
      editionId: corpus[1]!.editionId,
      reason: "no_current_certifiable_lessons",
    }));
    expect(first.hasMoreCandidates).toBe(true);

    const second = await enqueueSystemCertificationJobs(client, {
      editionIds: [corpus[0]!.editionId, corpus[1]!.editionId],
      limit: 1,
    });
    expect(second.jobs).toHaveLength(1);
    expect(second.jobs[0]!.editionId).toBe(corpus[1]!.editionId);
    expect(second.skipCounts.no_current_certifiable_lessons ?? 0).toBe(0);
    expect(second.hasMoreCandidates).toBe(false);

    const withExistingWork = await enqueueSystemCertificationJobs(client, {
      editionIds: [corpus[0]!.editionId, corpus[1]!.editionId],
      limit: 1,
    });
    expect(withExistingWork.jobs).toEqual([]);
    expect(withExistingWork.skipCounts.no_current_certifiable_lessons ?? 0).toBe(0);
  });

  it("does not let immutable work on a stale source hide a requested edition with no current source", async () => {
    const fixture = await createFixture(client);
    fixtures.push(fixture);
    await enqueueSystemCertificationJobs(client, { editionIds: [fixture.editionId] });
    await client.query("begin");
    await client.query("set local session_replication_role = replica");
    await client.query(
      "update textbook_editions set active_ingestion_run_id=null where id=$1",
      [fixture.editionId],
    );
    await client.query("commit");

    const result = await enqueueSystemCertificationJobs(client, {
      editionIds: [fixture.editionId],
      limit: 1,
    });

    expect(result.jobs).toEqual([]);
    expect(result.skipCounts.no_current_certifiable_lessons).toBe(1);
    expect(result.skipped).toEqual([
      { editionId: fixture.editionId, reason: "no_current_certifiable_lessons" },
    ]);
  });

  it("advances repeated default batches and exposes a content-free continuation flag", async () => {
    const fixture = await createFixture(client);
    fixtures.push(fixture);
    const values: unknown[] = [];
    const parameters: unknown[] = [];
    for (let index = 1; index <= 100; index += 1) {
      const offset = parameters.length;
      values.push(`($${offset + 1},$${offset + 2},'Chương I',$${offset + 3},$${offset + 4},1,1,$${offset + 5},'manual')`);
      parameters.push(
        randomUUID(), fixture.editionId, `Bài ${index + 1}`, `Bài kiểm thử ${index + 1}`, index,
      );
    }
    await client.query(
      `insert into textbook_lessons
         (id,edition_id,chapter_title,lesson_code,lesson_title,page_start,page_end,sort_order,source)
       values ${values.join(",")}`,
      parameters,
    );

    const first = await enqueueSystemCertificationJobs(client, {
      editionIds: [fixture.editionId],
    });
    expect(first.jobs).toHaveLength(100);
    expect(first.hasMoreCandidates).toBe(true);

    const second = await enqueueSystemCertificationJobs(client, {
      editionIds: [fixture.editionId],
    });
    expect(second.jobs).toHaveLength(1);
    expect(second.hasMoreCandidates).toBe(false);

    const exhausted = await enqueueSystemCertificationJobs(client, {
      editionIds: [fixture.editionId],
    });
    expect(exhausted.jobs).toEqual([]);
    expect(exhausted.hasMoreCandidates).toBe(false);

    // This test intentionally creates more than the default reconciler batch.
    // Remove its isolated corpus now so later consumer tests cannot be hidden
    // behind this test's 101 pending jobs.
    await cleanupFixture(fixture);
    fixtures.splice(fixtures.indexOf(fixture), 1);
  });

  it("bounds classification writes and skip details while advancing past non-lesson sources", async () => {
    const corpus: Fixture[] = [];
    for (let index = 0; index < 5; index += 1) corpus.push(await createFixture(client));
    fixtures.push(...corpus);
    for (const fixture of corpus.slice(0, 2)) {
      await client.query(
        `insert into textbook_system_source_classifications
           (edition_id,file_id,ingestion_run_id,source_fingerprint,source_kind,reason_code,
            classification_version,classification_hash)
         values ($1,$2,$3,$4,'non_lesson_source','non_lesson_source_verified',
           'sgk-system-cert-v1',$5)`,
        [fixture.editionId, fixture.fileId, fixture.ingestionRunId,
          fixture.sourceFingerprint, "0".repeat(64)],
      );
    }
    const certifiableLessonIds = new Set(corpus.slice(2).map((fixture) => fixture.lessonId));
    const reached = new Set<string>();
    for (let batchNumber = 1; batchNumber <= 3; batchNumber += 1) {
      const before = Number((await client.query(
        `select count(*)::int as count
           from textbook_system_source_classifications
          where edition_id=any($1::uuid[]) and source_kind='lesson_book'`,
        [corpus.map((fixture) => fixture.editionId)],
      )).rows[0]!.count);
      const batch = await enqueueSystemCertificationJobs(client, {
        editionIds: corpus.map((fixture) => fixture.editionId),
        limit: 1,
      });
      const after = Number((await client.query(
        `select count(*)::int as count
           from textbook_system_source_classifications
          where edition_id=any($1::uuid[]) and source_kind='lesson_book'`,
        [corpus.map((fixture) => fixture.editionId)],
      )).rows[0]!.count);
      expect(batch.jobs).toHaveLength(1);
      expect(certifiableLessonIds).toContain(batch.jobs[0]!.lessonId);
      expect(after - before).toBe(1);
      expect(after).toBe(batchNumber);
      expect(batch.skipped.length).toBeLessThanOrEqual(1);
      expect(batch.skipCounts).toMatchObject({ non_lesson_source: 2 });
      reached.add(batch.jobs[0]!.lessonId);
      const durable = (await client.query(
        `select count(distinct header.id)::int as headers,count(distinct job.id)::int as jobs
           from textbook_system_lesson_certifications header
           left join textbook_system_certification_jobs job on job.certification_id=header.id
          where header.edition_id=any($1::uuid[])`,
        [corpus.map((fixture) => fixture.editionId)],
      )).rows[0]!;
      expect(durable).toEqual({ headers: batchNumber, jobs: batchNumber });
    }
    expect(reached).toEqual(certifiableLessonIds);
    const exhausted = await enqueueSystemCertificationJobs(client, {
      editionIds: corpus.map((fixture) => fixture.editionId),
      limit: 1,
    });
    expect(exhausted.jobs).toEqual([]);
    expect(exhausted.skipped.length).toBeLessThanOrEqual(1);
    expect(exhausted.skipCounts).toMatchObject({ non_lesson_source: 2 });
  });

  it("deduplicates classification writes for multiple selected lessons on one source", async () => {
    const corpus: Fixture[] = [];
    for (let index = 0; index < 3; index += 1) corpus.push(await createFixture(client));
    fixtures.push(...corpus);
    corpus.sort((left, right) => left.editionId.localeCompare(right.editionId));
    const shared = corpus[0]!;
    const secondLessonId = randomUUID();
    await client.query(
      `insert into textbook_lessons
         (id,edition_id,chapter_title,lesson_code,lesson_title,page_start,page_end,sort_order,source)
       values ($1,$2,'Chương I','Bài 2','Khảo sát hàm số',1,1,1,'manual')`,
      [secondLessonId, shared.editionId],
    );
    const batch = await enqueueSystemCertificationJobs(client, {
      editionIds: corpus.map((fixture) => fixture.editionId),
      limit: 2,
    });
    expect(new Set(batch.jobs.map((job) => job.lessonId))).toEqual(
      new Set([shared.lessonId, secondLessonId]),
    );
    const classifications = await client.query<{ editionId: string }>(
      `select edition_id as "editionId"
         from textbook_system_source_classifications
        where edition_id=any($1::uuid[]) and source_kind='lesson_book'
        order by edition_id`,
      [corpus.map((fixture) => fixture.editionId)],
    );
    expect(classifications.rows).toEqual([{ editionId: shared.editionId }]);
    const durable = (await client.query(
      `select count(distinct header.id)::int as headers,count(distinct job.id)::int as jobs
         from textbook_system_lesson_certifications header
         left join textbook_system_certification_jobs job on job.certification_id=header.id
        where header.edition_id=any($1::uuid[])`,
      [corpus.map((fixture) => fixture.editionId)],
    )).rows[0]!;
    expect(durable).toEqual({ headers: 2, jobs: 2 });
    expect(batch.skipped.length).toBeLessThanOrEqual(2);
  });

  it("advances bounded enqueue past an immutable same-source header whose catalog snapshot is stale", async () => {
    const fixture = await createFixture(client);
    fixtures.push(fixture);
    const first = await enqueueSystemCertificationJobs(client, { editionIds: [fixture.editionId], limit: 1 });
    expect(first.jobs[0]!.lessonId).toBe(fixture.lessonId);
    const laterLessonIds: string[] = [];
    await client.query("begin");
    await client.query("set local session_replication_role = replica");
    await client.query(
      "update textbook_lessons set lesson_title='Ứng dụng đạo hàm đã đổi' where id=$1",
      [fixture.lessonId],
    );
    for (const [sortOrder, title] of [[1, "Khảo sát hàm số"], [2, "Giá trị lớn nhất"]] as const) {
      const lessonId = randomUUID();
      laterLessonIds.push(lessonId);
      await client.query(
        `insert into textbook_lessons
           (id,edition_id,chapter_title,lesson_code,lesson_title,page_start,page_end,sort_order,source)
         values ($1,$2,'Chương I',$3,$4,1,1,$5,'manual')`,
        [lessonId, fixture.editionId, `Bài ${sortOrder + 1}`, title, sortOrder],
      );
    }
    await client.query("commit");

    const reached = new Set<string>();
    for (let index = 0; index < 2; index += 1) {
      const batch = await enqueueSystemCertificationJobs(client, { editionIds: [fixture.editionId], limit: 1 });
      expect(batch.jobs).toHaveLength(1);
      reached.add(batch.jobs[0]!.lessonId);
      expect(batch.skipped).toEqual(expect.arrayContaining([
        expect.objectContaining({
          editionId: fixture.editionId,
          lessonId: fixture.lessonId,
          reason: "immutable_source_catalog_mismatch",
        }),
      ]));
      expect(batch.skipped.length).toBeLessThanOrEqual(1);
      expect(batch.skipCounts).toMatchObject({ immutable_source_catalog_mismatch: 1 });
      expect(batch.skipCounts.no_current_certifiable_lessons ?? 0).toBe(0);
    }
    expect(reached).toEqual(new Set(laterLessonIds));
    const exhausted = await enqueueSystemCertificationJobs(client, { editionIds: [fixture.editionId], limit: 1 });
    expect(exhausted.jobs).toEqual([]);
    expect(exhausted.skipped).toEqual(expect.arrayContaining([
      expect.objectContaining({ lessonId: fixture.lessonId, reason: "immutable_source_catalog_mismatch" }),
    ]));
    expect(exhausted.skipped.length).toBeLessThanOrEqual(1);
    expect(exhausted.skipCounts).toMatchObject({ immutable_source_catalog_mismatch: 1 });
    expect(exhausted.skipCounts.no_current_certifiable_lessons ?? 0).toBe(0);
  });

  it("repairs an exact current draft header without a job exactly once", async () => {
    const fixture = await createFixture(client);
    fixtures.push(fixture);
    await insertCurrentLessonBookClassification(fixture);
    const headerId = await insertCurrentDraftHeader(fixture);

    const first = await enqueueSystemCertificationJobs(client, {
      editionIds: [fixture.editionId],
      limit: 1,
    });

    expect(first).toMatchObject({ created: 0, existing: 1 });
    expect(first.jobs).toHaveLength(1);
    expect(first.jobs[0]).toMatchObject({
      editionId: fixture.editionId,
      lessonId: fixture.lessonId,
      certificationId: headerId,
      status: "pending",
    });
    expect((await client.query(
      "select count(*)::int as count from textbook_system_lesson_certifications where edition_id=$1",
      [fixture.editionId],
    )).rows[0]!.count).toBe(1);
    expect((await client.query(
      "select count(*)::int as count from textbook_system_source_classifications where edition_id=$1",
      [fixture.editionId],
    )).rows[0]!.count).toBe(1);

    const repeated = await enqueueSystemCertificationJobs(client, {
      editionIds: [fixture.editionId],
      limit: 1,
    });
    expect(repeated).toMatchObject({ created: 0, existing: 0, jobs: [] });
    expect((await client.query(
      "select count(*)::int as count from textbook_system_certification_jobs where certification_id=$1",
      [headerId],
    )).rows[0]!.count).toBe(1);
  });

  it("does not create a job for an exact current terminal header without one", async () => {
    const fixture = await createFixture(client);
    fixtures.push(fixture);
    await insertCurrentLessonBookClassification(fixture);
    const headerId = await insertCurrentDraftHeader(fixture);
    await client.query(
      "update textbook_system_lesson_certifications set status='failed',error_code='fixture_terminal' where id=$1",
      [headerId],
    );

    const result = await enqueueSystemCertificationJobs(client, {
      editionIds: [fixture.editionId],
      limit: 1,
    });

    expect(result).toMatchObject({ created: 0, existing: 0, jobs: [] });
    expect(result.skipCounts.no_current_certifiable_lessons ?? 0).toBe(0);
    expect((await client.query(
      "select count(*)::int as count from textbook_system_certification_jobs where certification_id=$1",
      [headerId],
    )).rows[0]!.count).toBe(0);
  });

  it("skips a stale immutable header without a job before LIMIT instead of reusing it", async () => {
    const fixture = await createFixture(client);
    fixtures.push(fixture);
    const first = await enqueueSystemCertificationJobs(client, { editionIds: [fixture.editionId], limit: 1 });
    await client.query("begin");
    await client.query("set local session_replication_role = replica");
    await client.query("delete from textbook_system_certification_jobs where id=$1", [first.jobs[0]!.jobId]);
    await client.query(
      "update textbook_lessons set lesson_title='Ảnh chụp danh mục mới' where id=$1",
      [fixture.lessonId],
    );
    await client.query("commit");
    const result = await enqueueSystemCertificationJobs(client, {
      editionIds: [fixture.editionId],
      limit: 1,
    });
    expect(result.jobs).toEqual([]);
    expect(result.skipped).toEqual(expect.arrayContaining([
      expect.objectContaining({
        editionId: fixture.editionId,
        lessonId: fixture.lessonId,
        reason: "immutable_source_catalog_mismatch",
      }),
    ]));
    expect((await client.query(
      "select count(*)::int as count from textbook_system_certification_jobs job join textbook_system_lesson_certifications header on header.id=job.certification_id where header.edition_id=$1",
      [fixture.editionId],
    )).rows[0]!.count).toBe(0);
    expect((await client.query(
      "select count(*)::int as count from textbook_system_lesson_certifications where edition_id=$1",
      [fixture.editionId],
    )).rows[0]!.count).toBe(1);
  });

  it("preserves an explicit current non-lesson classification and creates no certification work", async () => {
    const fixture = await createFixture(client);
    fixtures.push(fixture);
    await client.query(
      `insert into textbook_system_source_classifications
         (edition_id,file_id,ingestion_run_id,source_fingerprint,source_kind,reason_code,
          classification_version,classification_hash)
       values ($1,$2,$3,$4,'non_lesson_source','non_lesson_source_verified',
         'sgk-system-cert-v1',$5)`,
      [fixture.editionId, fixture.fileId, fixture.ingestionRunId, fixture.sourceFingerprint, "0".repeat(64)],
    );
    const preview = await enqueueSystemCertificationJobs(client, {
      editionIds: [fixture.editionId],
      limit: 1,
      dryRun: true,
    });
    expect(preview.candidates).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ lessonId: fixture.lessonId }),
    ]));
    const result = await enqueueSystemCertificationJobs(client, { editionIds: [fixture.editionId], limit: 1 });
    expect(result).toMatchObject({ created: 0, existing: 0, jobs: [] });
    expect(result.skipped).toEqual(expect.arrayContaining([
      expect.objectContaining({ editionId: fixture.editionId, reason: "non_lesson_source" }),
    ]));
    expect((await client.query(
      "select count(*)::int as count from textbook_system_lesson_certifications where edition_id=$1",
      [fixture.editionId],
    )).rows[0]!.count).toBe(0);
    expect((await client.query(
      "select count(*)::int as count from textbook_system_certification_jobs job join textbook_system_lesson_certifications header on header.id=job.certification_id where header.edition_id=$1",
      [fixture.editionId],
    )).rows[0]!.count).toBe(0);
    expect((await client.query(
      "select source_kind from textbook_system_source_classifications where edition_id=$1",
      [fixture.editionId],
    )).rows).toEqual([{ source_kind: "non_lesson_source" }]);
  });

  it("fails closed when a concurrent explicit non-lesson classification wins selection-to-insert", async () => {
    const fixture = await createFixture(client);
    fixtures.push(fixture);
    const blocker = new pg.Client({ connectionString });
    await blocker.connect();
    const suffix = randomUUID().replaceAll("-", "");
    const functionName = `test_certification_classification_barrier_${suffix}`;
    const triggerName = `test_certification_classification_barrier_${suffix}`;
    const advisoryKey = 726_031_001;
    const enqueuePid = Number((await client.query("select pg_backend_pid() as pid")).rows[0]!.pid);
    await client.query(
      `create function private.${functionName}() returns trigger language plpgsql set search_path=''
       as $$begin perform pg_catalog.pg_advisory_xact_lock(${advisoryKey}); return new; end$$`,
    );
    await client.query(
      `create trigger ${triggerName} before insert on textbook_system_source_classifications
       for each row execute function private.${functionName}()`,
    );
    try {
      await blocker.query("begin");
      await blocker.query("select pg_advisory_xact_lock($1)", [advisoryKey]);
      const pending = enqueueSystemCertificationJobs(client, {
        editionIds: [fixture.editionId],
        limit: 1,
      });
      await waitFor(async () => (await blocker.query(
        `select exists (
           select 1 from pg_stat_activity
            where pid=$1 and wait_event_type='Lock' and wait_event='advisory'
         ) as waiting`,
        [enqueuePid],
      )).rows[0]!.waiting === true);
      await blocker.query(
        `insert into textbook_system_source_classifications
           (edition_id,file_id,ingestion_run_id,source_fingerprint,source_kind,reason_code,
            classification_version,classification_hash)
         values ($1,$2,$3,$4,'non_lesson_source','non_lesson_source_verified',
           'sgk-system-cert-v1',$5)`,
        [fixture.editionId, fixture.fileId, fixture.ingestionRunId,
          fixture.sourceFingerprint, "0".repeat(64)],
      );
      await blocker.query("commit");
      await expect(pending).rejects.toThrow(
        /textbook_system_(?:source_classification_conflict|certification_serialization_retry)/u,
      );
      expect((await client.query(
        "select source_kind from textbook_system_source_classifications where edition_id=$1",
        [fixture.editionId],
      )).rows).toEqual([{ source_kind: "non_lesson_source" }]);
      expect((await client.query(
        "select count(*)::int as count from textbook_system_lesson_certifications where edition_id=$1",
        [fixture.editionId],
      )).rows[0]!.count).toBe(0);
    } finally {
      await blocker.query("rollback").catch(() => undefined);
      await blocker.end();
      await client.query(`drop trigger if exists ${triggerName} on textbook_system_source_classifications`);
      await client.query(`drop function if exists private.${functionName}()`);
    }
  });

  it.each(["source", "catalog"] as const)("rejects a same-count %s snapshot swap inside enqueue", async (kind) => {
    const fixture = await createFixture(client);
    fixtures.push(fixture);
    const expectedAuditFingerprint = await readSystemCertificationCorpusFingerprint(client);
    await client.query("begin");
    await client.query("set local session_replication_role = replica");
    if (kind === "source") {
      await client.query(
        "update textbook_ai_preparation_runs set source_fingerprint=$2 where id=$1",
        [fixture.preparationRunId, "f".repeat(64)],
      );
    } else {
      await client.query(
        "update textbook_lessons set lesson_title='Ứng dụng đạo hàm nâng cao' where id=$1",
        [fixture.lessonId],
      );
    }
    await client.query("commit");
    await expect(enqueueSystemCertificationJobs(client, {
      editionIds: [fixture.editionId],
      limit: 1,
      expectedAuditFingerprint,
    })).rejects.toThrow("textbook_system_certification_audit_fingerprint_changed");
    expect((await client.query(
      "select count(*)::int as count from textbook_system_certification_jobs job join textbook_system_lesson_certifications header on header.id=job.certification_id where header.edition_id=$1",
      [fixture.editionId],
    )).rows[0]!.count).toBe(0);
  });

  it.each(["sort_order", "page_count"] as const)(
    "rejects a same-count %s candidate-control swap inside enqueue",
    async (kind) => {
      const fixture = await createFixture(client);
      fixtures.push(fixture);
      let secondLessonId: string | undefined;
      if (kind === "sort_order") {
        secondLessonId = randomUUID();
        await client.query(
          `insert into textbook_lessons
             (id,edition_id,chapter_title,lesson_code,lesson_title,page_start,page_end,sort_order,source)
           values ($1,$2,'Chương I','Bài 2','Khảo sát hàm số',1,1,1,'manual')`,
          [secondLessonId, fixture.editionId],
        );
      }
      const expectedAuditFingerprint = await readSystemCertificationCorpusFingerprint(client);
      await client.query("begin");
      await client.query("set local session_replication_role = replica");
      if (kind === "sort_order") {
        await client.query(
          `update textbook_lessons
              set sort_order=case when id=$1 then 1 when id=$2 then 0 else sort_order end
            where id=any($3::uuid[])`,
          [fixture.lessonId, secondLessonId, [fixture.lessonId, secondLessonId]],
        );
      } else {
        await client.query("update textbook_files set page_count=null where id=$1", [fixture.fileId]);
      }
      await client.query("commit");
      await expect(enqueueSystemCertificationJobs(client, {
        editionIds: [fixture.editionId],
        limit: 1,
        expectedAuditFingerprint,
      })).rejects.toThrow("textbook_system_certification_audit_fingerprint_changed");
    },
  );

  it("fails the fingerprint gate when the current preparation source changes during enqueue", async () => {
    const fixture = await createFixture(client);
    fixtures.push(fixture);
    const expectedAuditFingerprint = await readSystemCertificationCorpusFingerprint(client);
    const blocker = new pg.Client({ connectionString });
    await blocker.connect();
    try {
      await blocker.query("begin");
      await blocker.query("set local session_replication_role = replica");
      await blocker.query(
        "update textbook_ai_preparation_runs set source_fingerprint=$2 where id=$1",
        [fixture.preparationRunId, "e".repeat(64)],
      );
      let settled = false;
      const enqueue = enqueueSystemCertificationJobs(client, {
        editionIds: [fixture.editionId],
        limit: 1,
        expectedAuditFingerprint,
      }).finally(() => { settled = true; });
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(settled).toBe(false);
      const rejection = expect(enqueue).rejects.toThrow(
        "textbook_system_certification_audit_fingerprint_changed",
      );
      await blocker.query("commit");
      await rejection;
    } finally {
      await blocker.query("rollback").catch(() => undefined);
      await blocker.end();
    }
  });

  it("normalizes a concurrent enqueue serialization failure without an audit gate", async () => {
    const fixture = await createFixture(client);
    fixtures.push(fixture);
    const blocker = new pg.Client({ connectionString });
    await blocker.connect();
    try {
      await blocker.query("begin");
      await blocker.query("set local session_replication_role = replica");
      await blocker.query("update textbook_files set page_count=null where id=$1", [fixture.fileId]);
      const enqueue = enqueueSystemCertificationJobs(client, {
        editionIds: [fixture.editionId],
        limit: 1,
      });
      await new Promise((resolve) => setTimeout(resolve, 50));
      const rejection = expect(enqueue).rejects.toThrow(
        "textbook_system_certification_serialization_retry",
      );
      await blocker.query("commit");
      await rejection;
    } finally {
      await blocker.query("rollback").catch(() => undefined);
      await blocker.end();
    }
  });

  it("renews the five-minute processing lease while evidence loading is in progress", async () => {
    const fixture = await createFixture(client);
    fixtures.push(fixture);
    const payload = await dispatchFixture(fixture);
    let renewed = false;
    await runCertifyTextbookLesson(payload, {
      connectionString: connectionString!,
      heartbeatIntervalMs: 10,
      loadEvidence: async (database, source) => {
        const initial = await client.query<{ heartbeatAt: Date }>(
          `select heartbeat_at as "heartbeatAt" from textbook_system_certification_jobs where id=$1`,
          [source.jobId],
        );
        await new Promise((resolve) => setTimeout(resolve, 40));
        const current = await client.query<{ heartbeatAt: Date }>(
          `select heartbeat_at as "heartbeatAt" from textbook_system_certification_jobs where id=$1`,
          [source.jobId],
        );
        renewed = current.rows[0]!.heartbeatAt.getTime() > initial.rows[0]!.heartbeatAt.getTime();
        return loadClaimedSystemEvidence(database, source);
      },
    });
    expect(renewed).toBe(true);
  });

  it("retries a Bull delivery that beats the durable dispatched transition and certifies exactly once", async () => {
    const fixture = await createFixture(client);
    fixtures.push(fixture);
    await enqueueSystemCertificationJobs(client, { editionIds: [fixture.editionId] });
    const prefix = `cert-handoff:${randomUUID()}`;
    const producer = createRedisConnection(localRedisUrl());
    const eventConnection = createRedisConnection(localRedisUrl());
    const workerConnection = createRedisConnection(localRedisUrl());
    const queue = new Queue(QUEUE.textbookCertify, { connection: producer, prefix });
    const events = new QueueEvents(QUEUE.textbookCertify, { connection: eventConnection, prefix });
    const workers = createWorkers(workerConnection, { prefix });
    let bullJob: Job | undefined;
    try {
      await Promise.all([...workers.map((worker) => worker.waitUntilReady()), events.waitUntilReady()]);
      const reconciled = await reconcileSystemCertificationJobs({
        connectionString: connectionString!,
        limit: 100,
        dispatch: async (durable) => {
          if (durable.payload.editionId !== fixture.editionId) return;
          await dispatchSystemCertificationJob(durable, queue);
          bullJob = await queue.getJob(toCertificationBullJobId(durable.jobId)) ?? undefined;
          expect(bullJob).toBeDefined();
          await waitFor(async () => {
            bullJob = await queue.getJob(toCertificationBullJobId(durable.jobId)) ?? undefined;
            return (bullJob?.attemptsMade ?? 0) >= 1;
          });
          expect(await bullJob!.getState()).not.toBe("completed");
          const duringHandoff = await client.query(
            "select status, attempt_count from textbook_system_certification_jobs where id=$1",
            [durable.id],
          );
          expect(duringHandoff.rows[0]).toEqual({ status: "dispatching", attempt_count: 1 });
        },
      });
      expect(reconciled.failed).toBe(0);
      expect(reconciled.dispatched).toBeGreaterThanOrEqual(1);
      await expect(bullJob!.waitUntilFinished(events, 10_000)).resolves.toMatchObject({ status: "certified" });
      bullJob = await queue.getJob(bullJob!.id!) ?? undefined;
      expect(bullJob!.attemptsMade).toBe(2);
      const durable = await client.query(
        `select header.status as header_status, job.status as job_status, job.attempt_count,
                (select count(*)::int from textbook_system_certification_pages page
                  where page.certification_id=header.id) as page_mappings,
                (select count(*)::int from textbook_system_certification_chunks chunk
                  where chunk.certification_id=header.id) as chunk_mappings
           from textbook_system_lesson_certifications header
           join textbook_system_certification_jobs job on job.certification_id=header.id
          where header.lesson_id=$1`,
        [fixture.lessonId],
      );
      expect(durable.rows[0]).toEqual({
        header_status: "certified",
        job_status: "completed",
        attempt_count: 1,
        page_mappings: 1,
        chunk_mappings: 1,
      });
    } finally {
      await Promise.allSettled([events.close(), queue.close()]);
      await closeWorkerResources(workers, workerConnection).catch(() => undefined);
      await Promise.allSettled([producer.quit(), eventConnection.quit()]);
      const cleanup = createRedisConnection(localRedisUrl());
      try {
        const keys = await cleanup.keys(`${prefix}:*`);
        if (keys.length > 0) await cleanup.unlink(...keys);
      } finally {
        await cleanup.quit();
      }
    }
  }, 15_000);

  it.each(["job", "edition", "lesson"] as const)(
    "does not mutate the legitimate durable source when a valid-shaped Bull payload has the wrong %s owner field",
    async (field) => {
    const fixture = await createFixture(client);
    fixtures.push(fixture);
    const payload = await dispatchFixture(fixture);
    const before = (await client.query(
      "select to_jsonb(job) as row from textbook_system_certification_jobs job where id=$1",
      [payload.certificationJobId],
    )).rows[0]!.row;
    const mismatch = {
      ...payload,
      ...(field === "job" ? { certificationJobId: randomUUID() } : {}),
      ...(field === "edition" ? { editionId: randomUUID() } : {}),
      ...(field === "lesson" ? { lessonId: randomUUID() } : {}),
    };
    await expect(runCertifyTextbookLesson(mismatch, {
      connectionString: connectionString!,
    })).rejects.toThrow(field === "job" ? "job_missing" : "job_payload_mismatch");
    const after = (await client.query(
      "select to_jsonb(job) as row from textbook_system_certification_jobs job where id=$1",
      [payload.certificationJobId],
    )).rows[0]!.row;
    expect(after).toEqual(before);
    },
  );

  it.each(["source", "lease"] as const)("does not clobber a newer %s fence after claim", async (kind) => {
    const fixture = await createFixture(client);
    fixtures.push(fixture);
    const payload = await dispatchFixture(fixture);
    await expect(runCertifyTextbookLesson(payload, {
      connectionString: connectionString!,
      loadEvidence: async (database, source) => {
        const evidence = await loadClaimedSystemEvidence(database, source);
        await client.query("begin");
        await client.query("set local session_replication_role = replica");
        if (kind === "source") {
          await client.query("update textbook_files set ai_source_revision=ai_source_revision+1 where id=$1", [fixture.fileId]);
        } else {
          await client.query("update textbook_system_certification_jobs set lease_token=$2 where id=$1", [source.jobId, randomUUID()]);
        }
        await client.query("commit");
        return evidence;
      },
    })).rejects.toThrow(kind === "source" ? "source_stale" : "lease_lost");
    const durable = await client.query(
      `select header.status, job.status, job.error_code, job.lease_token
         from textbook_system_lesson_certifications header
         join textbook_system_certification_jobs job on job.certification_id=header.id
        where header.lesson_id=$1`,
      [fixture.lessonId],
    );
    expect(durable.rows[0].status).toBe("processing");
    expect(durable.rows[0].error_code).toBeNull();
  });
});
