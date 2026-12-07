import { createHash } from "node:crypto";
import { config } from "dotenv";

config({ path: new URL("../../../.env", import.meta.url).pathname });

import { createClient } from "@supabase/supabase-js";
import { hashTextbookSource, hashTextbookStructure } from "@soanday/domain";
import pg from "pg";
import { afterEach, describe, expect, it } from "vitest";

import { runChunkTextbook } from "../src/jobs/chunk-textbook.js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const service = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

type Fixture = {
  seriesId?: string;
  textbookId?: string;
  editionId?: string;
  fileId?: string;
  runId?: string;
  reviewerId?: string;
  structureRevision: number;
  structureHash: string;
  sourceHash: string;
};
const fixtures: Fixture[] = [];

function repeatedSentence(sentence: string, count: number) {
  return Array.from({ length: count }, () => sentence).join(" ");
}

async function createFixture(suffix: string): Promise<Fixture> {
  const fixture: Fixture = {
    structureRevision: 1,
    structureHash: "",
    sourceHash: "",
  };
  fixtures.push(fixture);
  const reviewer = await service.auth.admin.createUser({
    email: `chunk-reviewer-${suffix}@t.test`,
    password: "Passw0rd!",
    email_confirm: true,
  });
  if (reviewer.error || !reviewer.data.user) throw reviewer.error ?? new Error("reviewer creation failed");
  fixture.reviewerId = reviewer.data.user.id;
  const reviewerRole = await service.from("platform_user_roles").insert({ user_id: fixture.reviewerId, role: "content_reviewer" });
  if (reviewerRole.error) throw reviewerRole.error;
  const series = await service.from("textbook_series").insert({ slug: `chunk-${suffix}`, name_vi: "Bộ kiểm thử chunk" }).select("id").single();
  if (series.error) throw series.error;
  fixture.seriesId = series.data.id;
  const textbook = await service.from("textbooks").insert({ series_id: fixture.seriesId, education_level_code: "primary", grade_id: 1, subject_id: "11111111-1111-1111-1111-111111111111", title: "Tin học 1", normalized_title: `tin-hoc-${suffix}` }).select("id").single();
  if (textbook.error) throw textbook.error;
  fixture.textbookId = textbook.data.id;
  const edition = await service.from("textbook_editions").insert({ textbook_id: fixture.textbookId, edition_label: "Bản chunk", rights_status: "licensed" }).select("id").single();
  if (edition.error) throw edition.error;
  fixture.editionId = edition.data.id;
  const fileId = crypto.randomUUID();
  const storagePath = `${fixture.editionId}/${fileId}/${suffix}.pdf`;
  const fileSha256 = createHash("sha256").update(`chunk:${suffix}`).digest("hex");
  const file = await service.from("textbook_files").insert({ id: fileId, edition_id: fixture.editionId, storage_path: storagePath, original_filename: `${suffix}.pdf`, mime_type: "application/pdf", size_bytes: 10, sha256: fileSha256, page_count: 3, extraction_status: "ready", extraction_version: "textbook-ingest-v1", reservation_key: `worker-test:${suffix}`, reservation_actor_user_id: fixture.reviewerId, reservation_expires_at: new Date(Date.now() + 60_000).toISOString() }).select("id").single();
  if (file.error) throw file.error;
  fixture.fileId = file.data.id;
  const run = await service.from("textbook_ingestion_runs").insert({
    file_id: fixture.fileId,
    pipeline_version: "textbook-ingest-v1",
    stage: "structure_review",
    status: "review",
    job_id: `chunk-${suffix}`,
  }).select("id").single();
  if (run.error) throw run.error;
  fixture.runId = run.data.id;

  const pageIds: string[] = [];
  const pageHashes: string[] = [];
  const pageTexts: string[] = [];
  for (const [pdfPageNumber, normalizedText] of [
    [1, `ĐỊNH NGHĨA. ${repeatedSentence("Công nghệ số giúp học sinh quan sát, trao đổi và giải quyết vấn đề trong lớp học.", 18)}`],
    [2, `BÀI TẬP. ${repeatedSentence("Em hãy quan sát thiết bị và mô tả cách sử dụng an toàn cùng các bạn trong nhóm.", 18)}`],
    [3, `GHI NHỚ. ${repeatedSentence("Sử dụng thiết bị số đúng mục đích giúp việc học hiệu quả và bảo vệ thông tin cá nhân.", 7)}`],
  ] as const) {
    const contentHash = createHash("sha256").update(`${suffix}-${pdfPageNumber}`).digest("hex");
    const page = await service.from("textbook_pages").insert({ edition_id: fixture.editionId, file_id: fixture.fileId, ingestion_run_id: fixture.runId, pdf_page_number: pdfPageNumber, normalized_text: normalizedText, raw_text: normalizedText, layout: { needsOcr: false, blocks: [{ text: normalizedText, x: 0, y: 0, width: 100, height: 10 }] }, content_hash: contentHash }).select("id").single();
    if (page.error) throw page.error;
    pageIds.push(page.data.id);
    pageHashes.push(contentHash);
    pageTexts.push(normalizedText);
  }

  const lessonProvenance = { ingestionRunId: fixture.runId, fileId: fixture.fileId, pageId: pageIds[0], pageNumber: 1, pageContentHash: pageHashes[0], blockIndex: 0, sourceText: pageTexts[0], bbox: { x: 0, y: 0, width: 100, height: 10 }, headingKind: "lesson_marker", reviewed: true, reviewedByUserId: fixture.reviewerId };
  const sectionProvenance = { ingestionRunId: fixture.runId, fileId: fixture.fileId, pageId: pageIds[1], pageNumber: 2, pageContentHash: pageHashes[1], blockIndex: 0, sourceText: pageTexts[1], bbox: { x: 0, y: 0, width: 100, height: 10 }, headingKind: "section_marker", reviewed: true, reviewedByUserId: fixture.reviewerId };
  const lesson = await service.from("textbook_units").insert({ edition_id: fixture.editionId, ingestion_run_id: fixture.runId, unit_type: "lesson", title: "Bài 1: Công nghệ số", page_start: 1, page_end: 3, path: "/lesson-1", depth: 0, sort_order: 0, review_status: "reviewed", provenance: lessonProvenance, content_hash: `lesson-${suffix}` }).select("id").single();
  if (lesson.error) throw lesson.error;
  const section = await service.from("textbook_units").insert({ edition_id: fixture.editionId, ingestion_run_id: fixture.runId, parent_id: lesson.data.id, unit_type: "section", title: "Luyện tập", page_start: 2, page_end: 2, path: "/lesson-1/section-1", depth: 1, sort_order: 0, review_status: "reviewed", provenance: sectionProvenance, content_hash: `section-${suffix}` });
  if (section.error) throw section.error;

  const filePointer = await service.from("textbook_files").update({ current_ingestion_run_id: fixture.runId }).eq("id", fixture.fileId);
  if (filePointer.error) throw filePointer.error;
  const editionPointer = await service.from("textbook_editions").update({ active_ingestion_run_id: fixture.runId, content_status: "processing" }).eq("id", fixture.editionId);
  if (editionPointer.error) throw editionPointer.error;
  fixture.structureHash = hashTextbookStructure([
    { unitType: "lesson", code: null, title: "Bài 1: Công nghệ số", pageStart: 1, pageEnd: 3, path: "/lesson-1", parentPath: null, depth: 0, sortOrder: 0, provenance: lessonProvenance, confidence: "unknown", ambiguity: false },
    { unitType: "section", code: null, title: "Luyện tập", pageStart: 2, pageEnd: 2, path: "/lesson-1/section-1", parentPath: "/lesson-1", depth: 1, sortOrder: 0, provenance: sectionProvenance, confidence: "unknown", ambiguity: false },
  ]);
  const storedPages = await service.from("textbook_pages").select("id, pdf_page_number, raw_text, normalized_text, layout, ocr_used, ocr_confidence, rendered_image_path, content_hash").eq("ingestion_run_id", fixture.runId).order("pdf_page_number");
  if (storedPages.error) throw storedPages.error;
  fixture.sourceHash = hashTextbookSource({
    file: { id: fixture.fileId!, editionId: fixture.editionId!, storagePath, originalFilename: `${suffix}.pdf`, mimeType: "application/pdf", sizeBytes: 10, sha256: fileSha256, extractionVersion: "textbook-ingest-v1", pageCount: 3 },
    ingestionRunId: fixture.runId!,
    pages: storedPages.data.map((page) => ({ id: page.id, pdfPageNumber: page.pdf_page_number, rawText: page.raw_text, normalizedText: page.normalized_text, layout: page.layout, ocrUsed: page.ocr_used, ocrConfidence: page.ocr_confidence, renderedImagePath: page.rendered_image_path, contentHash: page.content_hash })),
  });
  const approved = await service.from("textbook_ingestion_runs").update({
    structure_revision: fixture.structureRevision,
    structure_hash: fixture.structureHash,
    approved_structure_revision: fixture.structureRevision,
    approved_structure_hash: fixture.structureHash,
    approved_source_hash: fixture.sourceHash,
    approved_by_user_id: fixture.reviewerId,
    approved_at: new Date().toISOString(),
  }).eq("id", fixture.runId);
  if (approved.error) throw approved.error;
  const reviewed = await service.from("textbook_editions").update({ content_status: "review" }).eq("id", fixture.editionId);
  if (reviewed.error) throw reviewed.error;
  return fixture;
}

async function cleanupFixture(fixture: Fixture) {
  if (fixture.runId) await service.from("textbook_ingestion_runs").delete().eq("id", fixture.runId);
  if (fixture.fileId) await service.from("textbook_files").delete().eq("id", fixture.fileId);
  if (fixture.editionId) await service.from("textbook_editions").delete().eq("id", fixture.editionId);
  if (fixture.textbookId) await service.from("textbooks").delete().eq("id", fixture.textbookId);
  if (fixture.seriesId) await service.from("textbook_series").delete().eq("id", fixture.seriesId);
  if (fixture.reviewerId) await service.auth.admin.deleteUser(fixture.reviewerId);
}

afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await cleanupFixture(fixture);
});

describe("runChunkTextbook", () => {
  it("materializes v2 for a completed approved v1 run without deleting v1 history", async () => {
    const fixture = await createFixture(`${Date.now()}-${crypto.randomUUID()}`);
    const lesson = await service.from("textbook_units").select("id").eq("ingestion_run_id", fixture.runId!).eq("unit_type", "lesson").single();
    const page = await service.from("textbook_pages").select("id, content_hash").eq("ingestion_run_id", fixture.runId!).eq("pdf_page_number", 1).single();
    if (lesson.error || page.error) throw lesson.error ?? page.error;
    const database = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await database.connect();
    await database.query(
      `insert into textbook_chunks
         (edition_id, unit_id, ingestion_run_id, structure_revision, structure_hash, source_hash,
          chunk_index, page_start, page_end, content, normalized_content, token_count, content_kind,
          content_hash, chunking_version, search_vector, source_provenance, published)
       values ($1,$2,$3,$4,$5,$6,0,1,1,'Nội dung v1','Nội dung v1',4,'other',$7,
               'textbook-chunk-v1',to_tsvector('simple','Nội dung v1'),$8::jsonb,false)`,
      [fixture.editionId, lesson.data.id, fixture.runId, fixture.structureRevision, fixture.structureHash,
        fixture.sourceHash, createHash("sha256").update("v1").digest("hex"), JSON.stringify([{ pageId: page.data.id,
          pdfPageNumber: 1, pageContentHash: page.data.content_hash, blockIndex: null, sectionId: null }])],
    );
    await database.end();
    const lease = crypto.randomUUID();
    const processing = await service.from("textbook_ingestion_runs").update({ status: "processing", stage: "chunking", lease_token: lease,
      lease_expires_at: new Date(Date.now() + 60_000).toISOString(), attempt_count: 1, chunk_attempt_count: 1 }).eq("id", fixture.runId!);
    if (processing.error) throw processing.error;
    const completed = await service.from("textbook_ingestion_runs").update({ status: "completed", stage: "completed", completed_at: new Date().toISOString(),
      lease_token: null, lease_expires_at: null }).eq("id", fixture.runId!);
    if (completed.error) throw completed.error;

    await expect(runChunkTextbook({ editionId: fixture.editionId!, ingestionRunId: fixture.runId!,
      chunkingVersion: "textbook-chunk-v2", structureRevision: fixture.structureRevision,
      structureHash: fixture.structureHash, sourceHash: fixture.sourceHash })).resolves.toMatchObject({ chunkCount: 3 });
    const versions = await service.from("textbook_chunks").select("chunking_version").eq("ingestion_run_id", fixture.runId!);
    expect(versions.data?.filter((row) => row.chunking_version === "textbook-chunk-v1")).toHaveLength(1);
    expect(versions.data?.filter((row) => row.chunking_version === "textbook-chunk-v2")).toHaveLength(3);
    const build = await service.from("textbook_chunk_builds").select("status, chunk_count").eq("ingestion_run_id", fixture.runId!)
      .eq("chunking_version", "textbook-chunk-v2").single();
    expect(build.data).toEqual({ status: "completed", chunk_count: 3 });
  });

  it("replaces only the active reviewed run with deterministic unpublished lesson chunks", async () => {
    const fixture = await createFixture(`${Date.now()}-${crypto.randomUUID()}`);
    const job = { editionId: fixture.editionId!, ingestionRunId: fixture.runId!, chunkingVersion: "textbook-chunk-v2" as const, structureRevision: fixture.structureRevision, structureHash: fixture.structureHash, sourceHash: fixture.sourceHash };

    await expect(runChunkTextbook(job)).resolves.toEqual({ editionId: fixture.editionId, ingestionRunId: fixture.runId, chunkCount: expect.any(Number) });
    const first = await service.from("textbook_chunks").select("id, unit_id, ingestion_run_id, chunk_index, content_hash, published, chunking_version, structure_revision, structure_hash, source_hash, section_ids, source_provenance").eq("ingestion_run_id", fixture.runId!).order("chunk_index");
    if (first.error) throw first.error;
    expect(first.data).toHaveLength(3);
    expect(first.data.every((chunk) => chunk.ingestion_run_id === fixture.runId && chunk.published === false && chunk.chunking_version === "textbook-chunk-v2")).toBe(true);

    await runChunkTextbook(job);
    const second = await service.from("textbook_chunks").select("id, unit_id, ingestion_run_id, chunk_index, content_hash, published, chunking_version, structure_revision, structure_hash, source_hash, section_ids, source_provenance").eq("ingestion_run_id", fixture.runId!).order("chunk_index");
    if (second.error) throw second.error;
    expect(second.data).toEqual(first.data);

    const run = await service.from("textbook_ingestion_runs").select("status, stage, metrics").eq("id", fixture.runId!).single();
    const edition = await service.from("textbook_editions").select("content_status, active_ingestion_run_id").eq("id", fixture.editionId!).single();
    expect(run.data).toMatchObject({ status: "completed", stage: "completed", metrics: { chunk_count: first.data.length, chunking_version: "textbook-chunk-v2" } });
    expect(edition.data).toEqual({ content_status: "review", active_ingestion_run_id: fixture.runId });
  });

  it("rejects a stale approved snapshot before claim without mutating the current run", async () => {
    const fixture = await createFixture(`${Date.now()}-${crypto.randomUUID()}`);
    const stale = { editionId: fixture.editionId!, ingestionRunId: fixture.runId!, chunkingVersion: "textbook-chunk-v2" as const, structureRevision: fixture.structureRevision, structureHash: fixture.structureHash, sourceHash: "f".repeat(64) };
    const outbox = await service.from("textbook_job_outbox").insert({
      ingestion_run_id: fixture.runId!,
      job_kind: "chunk",
      job_id: `stale-chunk:${fixture.runId}`,
      payload: stale,
      status: "dispatched",
      dispatched_at: new Date().toISOString(),
    });
    if (outbox.error) throw outbox.error;
    await expect(runChunkTextbook(stale)).rejects.toMatchObject({ code: "textbook_approved_snapshot_mismatch" });
    const run = await service.from("textbook_ingestion_runs").select("status, stage, attempt_count, chunk_attempt_count").eq("id", fixture.runId!).single();
    expect(run.data).toEqual({ status: "review", stage: "structure_review", attempt_count: 0, chunk_attempt_count: 0 });
    const durableJob = await service.from("textbook_job_outbox")
      .select("status, last_error_code")
      .eq("ingestion_run_id", fixture.runId!).eq("job_kind", "chunk").single();
    if (durableJob.error) throw durableJob.error;
    expect(durableJob.data).toEqual({ status: "failed", last_error_code: "textbook_approved_snapshot_mismatch" });
  });

  it("commits chunk attempt exhaustion before surfacing the permanent failure", async () => {
    const fixture = await createFixture(`${Date.now()}-${crypto.randomUUID()}`);
    const job = { editionId: fixture.editionId!, ingestionRunId: fixture.runId!, chunkingVersion: "textbook-chunk-v2" as const, structureRevision: fixture.structureRevision, structureHash: fixture.structureHash, sourceHash: fixture.sourceHash };
    const setup = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await setup.connect();
    try {
      await setup.query("begin");
      await setup.query("set local session_replication_role = replica");
      await setup.query(
        "update textbook_ingestion_runs set attempt_count = 3, chunk_attempt_count = 3 where id = $1",
        [fixture.runId],
      );
      await setup.query("commit");
    } catch (error) {
      await setup.query("rollback");
      throw error;
    } finally {
      await setup.end();
    }
    const outbox = await service.from("textbook_job_outbox").insert({
      ingestion_run_id: fixture.runId!,
      job_kind: "chunk",
      job_id: `exhausted-chunk:${fixture.runId}`,
      payload: job,
      status: "dispatched",
      dispatched_at: new Date().toISOString(),
    });
    if (outbox.error) throw outbox.error;

    await expect(runChunkTextbook(job)).rejects.toMatchObject({ code: "attempts_exhausted" });
    const run = await service.from("textbook_ingestion_runs")
      .select("status, stage, error_code, lease_token, lease_expires_at")
      .eq("id", fixture.runId!).single();
    if (run.error) throw run.error;
    expect(run.data).toEqual({ status: "failed", stage: "chunk_failed", error_code: "attempts_exhausted", lease_token: null, lease_expires_at: null });
    const durableJob = await service.from("textbook_job_outbox")
      .select("status, last_error_code")
      .eq("ingestion_run_id", fixture.runId!).eq("job_kind", "chunk").single();
    if (durableJob.error) throw durableJob.error;
    expect(durableJob.data).toEqual({ status: "failed", last_error_code: "attempts_exhausted" });
  });

  it("terminalizes the durable chunk handoff on the third genuine transient database failure", async () => {
    const fixture = await createFixture(`${Date.now()}-${crypto.randomUUID()}`);
    const job = { editionId: fixture.editionId!, ingestionRunId: fixture.runId!, chunkingVersion: "textbook-chunk-v2" as const, structureRevision: fixture.structureRevision, structureHash: fixture.structureHash, sourceHash: fixture.sourceHash };
    const outbox = await service.from("textbook_job_outbox").insert({
      ingestion_run_id: fixture.runId!,
      job_kind: "chunk",
      job_id: `three-failures-chunk:${fixture.runId}`,
      payload: job,
      status: "dispatched",
      dispatched_at: new Date().toISOString(),
    });
    if (outbox.error) throw outbox.error;

    const triggerSuffix = crypto.randomUUID().replaceAll("-", "");
    const functionName = `test_fail_chunk_${triggerSuffix}`;
    const triggerName = `test_fail_chunk_${triggerSuffix}`;
    const database = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await database.connect();
    try {
      await database.query(`create function public.${functionName}() returns trigger language plpgsql as $$ begin raise exception 'transient chunk write failure'; end $$`);
      await database.query(`create trigger ${triggerName} before insert on textbook_chunks for each row when (new.ingestion_run_id = '${fixture.runId}'::uuid) execute function public.${functionName}()`);
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        await expect(runChunkTextbook(job)).rejects.toThrow(/transient chunk write failure/i);
      }
    } finally {
      await database.query(`drop trigger if exists ${triggerName} on textbook_chunks`);
      await database.query(`drop function if exists public.${functionName}()`);
      await database.end();
    }

    const [run, durableJob] = await Promise.all([
      service.from("textbook_ingestion_runs")
        .select("status, stage, error_code, attempt_count, chunk_attempt_count, metrics, lease_token, lease_expires_at")
        .eq("id", fixture.runId!).single(),
      service.from("textbook_job_outbox")
        .select("status, last_error_code, lock_token, locked_until")
        .eq("ingestion_run_id", fixture.runId!).eq("job_kind", "chunk").single(),
    ]);
    if (run.error || durableJob.error) throw run.error ?? durableJob.error;
    expect(run.data).toMatchObject({
      status: "failed",
      stage: "chunk_failed",
      error_code: "attempts_exhausted",
      attempt_count: 3,
      chunk_attempt_count: 3,
      metrics: expect.objectContaining({ last_error_code: "chunk_failed" }),
      lease_token: null,
      lease_expires_at: null,
    });
    expect(durableJob.data).toEqual({
      status: "failed",
      last_error_code: "attempts_exhausted",
      lock_token: null,
      locked_until: null,
    });
  });
});
