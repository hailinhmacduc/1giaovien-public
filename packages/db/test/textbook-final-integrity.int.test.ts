import { config } from "dotenv";

config({ path: new URL("../../../.env", import.meta.url).pathname });

import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const SOURCE_BYTES = 67_108_864;
const PAGE_TEXT_BYTES = 262_144;
const STRUCTURE_HASH = "a".repeat(64);
const SOURCE_HASH = "b".repeat(64);

let client: pg.Client;
let savepointIndex = 0;

type Fixture = {
  seriesId: string;
  textbookId: string;
  editionId: string;
  fileId: string;
  runId: string;
  unitId: string;
  reviewerId: string;
  pageIds: string[];
  pageHashes: string[];
};

beforeEach(async () => {
  client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  await client.query("begin");
});

afterEach(async () => {
  await client.query("rollback").catch(() => undefined);
  await client.end();
});

async function expectDatabaseRejection(sql: string, parameters: unknown[], pattern: RegExp) {
  return expectDatabaseWorkRejection(() => client.query(sql, parameters), pattern);
}

async function expectDatabaseWorkRejection(work: () => Promise<unknown>, pattern: RegExp) {
  const savepoint = `expected_error_${savepointIndex++}`;
  await client.query(`savepoint ${savepoint}`);
  let error: unknown;
  try {
    await work();
  } catch (candidate) {
    error = candidate;
  } finally {
    await client.query(`rollback to savepoint ${savepoint}`);
  }
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).message).toMatch(pattern);
}

async function createApprovedFixture(approve = true): Promise<Fixture> {
  const suffix = crypto.randomUUID();
  const reviewerId = crypto.randomUUID();
  await client.query(`insert into auth.users (id) values ($1)`, [reviewerId]);
  await client.query(
    `insert into platform_user_roles (user_id, role) values ($1, 'content_reviewer')`,
    [reviewerId],
  );
  const series = await client.query<{ id: string }>(
    `insert into textbook_series (slug, name_vi) values ($1, 'Bộ integrity') returning id`,
    [`integrity-${suffix}`],
  );
  const textbook = await client.query<{ id: string }>(
    `insert into textbooks
       (series_id, education_level_code, grade_id, subject_id, title, normalized_title)
     values ($1, 'primary', 1, '11111111-1111-1111-1111-111111111111', 'Công nghệ', $2)
     returning id`,
    [series.rows[0]!.id, `cong-nghe-${suffix}`],
  );
  const edition = await client.query<{ id: string }>(
    `insert into textbook_editions (textbook_id, edition_label, rights_status)
     values ($1, 'Bản integrity', 'licensed') returning id`,
    [textbook.rows[0]!.id],
  );
  const fileId = crypto.randomUUID();
  const fileSha = suffix.replaceAll("-", "").repeat(2);
  const file = await client.query<{ id: string }>(
    `insert into textbook_files
       (id, edition_id, storage_path, original_filename, mime_type, size_bytes, sha256, page_count,
        extraction_status, extraction_version, reservation_key, reservation_expires_at)
     values ($1, $2, $3, 'fixture.pdf', 'application/pdf', 1024, $4, 2,
             'ready', 'textbook-ingest-v1', $5, now() + interval '1 day')
     returning id`,
    [fileId, edition.rows[0]!.id, `${edition.rows[0]!.id}/${fileId}/fixture.pdf`, fileSha, `integrity:${suffix}`],
  );
  const run = await client.query<{ id: string }>(
    `insert into textbook_ingestion_runs
       (file_id, pipeline_version, status, stage, job_id, structure_revision, structure_hash)
     values ($1, 'textbook-ingest-v1', 'review', 'structure_review', $2,
             1, $3)
     returning id`,
    [file.rows[0]!.id, `integrity:${suffix}`, STRUCTURE_HASH],
  );
  await client.query(`update textbook_files set current_ingestion_run_id = $2 where id = $1`, [file.rows[0]!.id, run.rows[0]!.id]);
  await client.query(`update textbook_editions set content_status = 'processing', active_ingestion_run_id = $2 where id = $1`, [edition.rows[0]!.id, run.rows[0]!.id]);
  const pageIds: string[] = [];
  const pageHashes: string[] = [];
  for (const pageNumber of [1, 2]) {
    const pageHash = `${pageNumber}`.repeat(64);
    const page = await client.query<{ id: string }>(
      `insert into textbook_pages
         (edition_id, file_id, ingestion_run_id, pdf_page_number, raw_text, normalized_text, layout, content_hash)
       values ($1, $2, $3, $4, $5, $5, $6::jsonb, $7)
       returning id`,
      [edition.rows[0]!.id, file.rows[0]!.id, run.rows[0]!.id, pageNumber, `Trang ${pageNumber}`, JSON.stringify({
        version: 2,
        blocks: [{ text: `Trang ${pageNumber}`, x: 10, y: 20, width: 100, height: 12 }],
      }), pageHash],
    );
    pageIds.push(page.rows[0]!.id);
    pageHashes.push(pageHash);
  }
  const unit = await client.query<{ id: string }>(
    `insert into textbook_units
       (edition_id, ingestion_run_id, unit_type, title, page_start, page_end, path, depth,
        sort_order, review_status, provenance, content_hash)
     values ($1, $2, 'lesson', 'Bài integrity', 1, 2, '/lesson-1', 0, 0, 'reviewed', $3::jsonb, $4)
     returning id`,
    [edition.rows[0]!.id, run.rows[0]!.id, JSON.stringify({
      ingestionRunId: run.rows[0]!.id,
      fileId: file.rows[0]!.id,
      pageId: pageIds[0],
      pageNumber: 1,
      pageContentHash: pageHashes[0],
      blockIndex: 0,
      sourceText: "Trang 1",
      bbox: { x: 10, y: 20, width: 100, height: 12 },
      headingKind: "lesson_marker",
      reviewed: true,
      reviewedByUserId: reviewerId,
    }), `unit-${suffix}`],
  );
  if (approve) {
    await client.query(
      `update textbook_ingestion_runs
          set approved_structure_revision = 1, approved_structure_hash = $2,
              approved_source_hash = $3, approved_by_user_id = $4, approved_at = now()
        where id = $1`,
      [run.rows[0]!.id, STRUCTURE_HASH, SOURCE_HASH, reviewerId],
    );
    await client.query(`update textbook_editions set content_status = 'review' where id = $1`, [edition.rows[0]!.id]);
  }
  return {
    seriesId: series.rows[0]!.id,
    textbookId: textbook.rows[0]!.id,
    editionId: edition.rows[0]!.id,
    fileId: file.rows[0]!.id,
    runId: run.rows[0]!.id,
    unitId: unit.rows[0]!.id,
    reviewerId,
    pageIds,
    pageHashes,
  };
}

async function insertChunk(fixture: Fixture, version: string, index: number, pageStart = 1, pageEnd = 2, published = false) {
  const locatorPage = Math.min(Math.max(pageStart, 1), fixture.pageIds.length);
  const v2 = version === "textbook-chunk-v2";
  const content = v2 ? "Trang 1\n\nTrang 2" : "Nội dung gốc";
  const normalizedContent = v2 ? "Trang 1 Trang 2" : "nội dung gốc";
  const provenance = v2
    ? [1, 2].map((pageNumber) => ({
      pageId: fixture.pageIds[pageNumber - 1],
      pdfPageNumber: pageNumber,
      pageContentHash: fixture.pageHashes[pageNumber - 1],
      blockIndex: 0,
      sectionId: null,
      charStart: 0,
      charEnd: 7,
      separatorBefore: pageNumber === 1 ? "" : "\n\n",
    }))
    : [{
      pageId: fixture.pageIds[locatorPage - 1],
      pdfPageNumber: locatorPage,
      pageContentHash: fixture.pageHashes[locatorPage - 1],
      blockIndex: null,
      sectionId: null,
    }];
  return client.query(
    `insert into textbook_chunks
       (id, edition_id, unit_id, ingestion_run_id, structure_revision, structure_hash, source_hash,
        chunk_index, page_start, page_end, content, normalized_content, token_count, content_kind,
        content_hash, chunking_version, search_vector, section_ids, source_provenance, published)
     values ($1, $2, $3, $4, 1, $5, $6, $7, $8, $9,
             $14, $15, 4, 'exposition', $10, $11,
             to_tsvector('simple', $15), '{}'::uuid[], $12::jsonb, $13)`,
    [
      crypto.randomUUID(), fixture.editionId, fixture.unitId, fixture.runId,
      STRUCTURE_HASH, SOURCE_HASH, index, pageStart, pageEnd,
      `chunk-${version}-${index}`, version,
      JSON.stringify(provenance),
      published, content, normalizedContent,
    ],
  );
}

describe("final textbook integrity contracts", () => {
  it("rejects approved aggregate deletion and approval inserted without a validated transition", async () => {
    const fixture = await createApprovedFixture();
    await expectDatabaseRejection(
      `delete from textbook_ingestion_runs where id = $1`,
      [fixture.runId],
      /textbook_approved_history_delete_forbidden/i,
    );

    const unapproved = await createApprovedFixture(false);
    await expectDatabaseRejection(
      `insert into textbook_ingestion_runs
         (file_id, pipeline_version, status, stage, job_id, structure_revision, structure_hash,
          approved_structure_revision, approved_structure_hash, approved_source_hash,
          approved_by_user_id, approved_at)
       values ($1, 'textbook-ingest-v1', 'review', 'structure_review', $2, 1, $3,
               1, $3, $4, $5, now())`,
      [unapproved.fileId, `inserted-approved:${crypto.randomUUID()}`, STRUCTURE_HASH, SOURCE_HASH, unapproved.reviewerId],
      /textbook_approval_insert_forbidden/i,
    );
  });

  it("enforces the shared database and Storage resource ceilings", async () => {
    const fixture = await createApprovedFixture(false);
    const bucket = await client.query<{ file_size_limit: number | string | null }>(`select file_size_limit from storage.buckets where id = 'textbooks'`);
    expect(Number(bucket.rows[0]?.file_size_limit)).toBe(SOURCE_BYTES);

    const tooLargeId = crypto.randomUUID();
    await expectDatabaseRejection(
      `insert into textbook_files
       (id, edition_id, storage_path, original_filename, mime_type, size_bytes, sha256,
          extraction_status, extraction_version, reservation_key, reservation_actor_user_id, reservation_expires_at)
       values ($1, $2, $3, 'too-large.pdf', 'application/pdf', $4, $5,
               'ready', 'textbook-ingest-v1', $6, $7, now() + interval '1 day')`,
      [tooLargeId, fixture.editionId, `${fixture.editionId}/${tooLargeId}/too-large.pdf`, SOURCE_BYTES + 1,
        "7".repeat(64), `limit:${crypto.randomUUID()}`, fixture.reviewerId],
      /textbook_files_size_bytes_limit/i,
    );
    await expectDatabaseRejection(
      `update textbook_pages set raw_text = $2 where ingestion_run_id = $1 and pdf_page_number = 1`,
      [fixture.runId, "x".repeat(PAGE_TEXT_BYTES + 1)],
      /textbook_pages_raw_text_bytes_limit/i,
    );
  });

  it("freezes approved revision and canonical file identity", async () => {
    const unapproved = await createApprovedFixture(false);
    await expectDatabaseRejection(
      `update textbook_ingestion_runs
          set approved_structure_revision = 1, approved_structure_hash = $2,
              approved_source_hash = $3, approved_at = now()
        where id = $1`,
      [unapproved.runId, STRUCTURE_HASH, SOURCE_HASH],
      /textbook_(?:ingestion_runs_approval_coherence|approval_actor_invalid|approval_tuple_incomplete)/i,
    );
    const fixture = await createApprovedFixture();
    await expectDatabaseRejection(
      `update textbook_ingestion_runs set structure_hash = $2 where id = $1`,
      [fixture.runId, "c".repeat(64)],
      /textbook_approved_revision_immutable/i,
    );
    await expectDatabaseRejection(
      `update textbook_files set storage_path = $2 where id = $1`,
      [fixture.fileId, `${fixture.editionId}/${crypto.randomUUID()}/drift.pdf`],
      /textbook_(?:file_canonical_identity_immutable|file_storage_path_invalid)/i,
    );
    await expectDatabaseRejection(
      `update textbook_files set page_count = 1 where id = $1`,
      [fixture.fileId],
      /textbook_file_canonical_identity_immutable/i,
    );
    await expectDatabaseRejection(
      `update textbook_files set has_text_layer = true where id = $1`,
      [fixture.fileId],
      /textbook_file_approved_source_immutable/i,
    );
    await expectDatabaseRejection(
      `update textbook_ingestion_runs set pipeline_version = 'drift' where id = $1`,
      [fixture.runId],
      /textbook_approved_revision_immutable/i,
    );
    await expectDatabaseRejection(
      `update textbook_series set name_vi = 'Bộ khác' where id = $1`,
      [fixture.seriesId],
      /textbook_series_identity_immutable/i,
    );
    await expectDatabaseRejection(
      `update textbooks set title = 'Sách khác' where id = $1`,
      [fixture.textbookId],
      /textbook_identity_immutable/i,
    );
    await client.query(`update textbook_editions set content_status = 'retired' where id = $1`, [fixture.editionId]);
    await expectDatabaseRejection(
      `update textbook_pages set normalized_text = normalized_text || ' drift' where ingestion_run_id = $1 and pdf_page_number = 1`,
      [fixture.runId],
      /textbook_approved_source_immutable/i,
    );
    await expectDatabaseRejection(
      `update textbook_units set title = 'Drift' where id = $1`,
      [fixture.unitId],
      /textbook_approved_structure_immutable/i,
    );
  });

  it("requires a platform actor and current server provenance at approval", async () => {
    const missingRole = await createApprovedFixture(false);
    await client.query(`delete from platform_user_roles where user_id = $1`, [missingRole.reviewerId]);
    await expectDatabaseRejection(
      `update textbook_ingestion_runs
          set approved_structure_revision = 1, approved_structure_hash = $2,
              approved_source_hash = $3, approved_by_user_id = $4, approved_at = now()
        where id = $1`,
      [missingRole.runId, STRUCTURE_HASH, SOURCE_HASH, missingRole.reviewerId],
      /textbook_approval_actor_invalid/i,
    );

    const stale = await createApprovedFixture(false);
    await client.query(
      `update textbook_pages set content_hash = $2 where id = $1`,
      [stale.pageIds[0], "c".repeat(64)],
    );
    await expectDatabaseRejection(
      `update textbook_ingestion_runs
          set approved_structure_revision = 1, approved_structure_hash = $2,
              approved_source_hash = $3, approved_by_user_id = $4, approved_at = now()
        where id = $1`,
      [stale.runId, STRUCTURE_HASH, SOURCE_HASH, stale.reviewerId],
      /textbook_reviewed_provenance_stale/i,
    );
  });

  it("rejects a canonical Storage name owned by two textbook aggregates", async () => {
    const fixture = await createApprovedFixture(false);
    const file = await client.query<{ storage_path: string }>(
      "select storage_path from textbook_files where id = $1",
      [fixture.fileId],
    );
    await client.query("delete from textbook_pages where id = $1", [fixture.pageIds[1]]);
    await expectDatabaseRejection(
      `insert into textbook_pages
         (edition_id, file_id, ingestion_run_id, pdf_page_number, raw_text, normalized_text,
          layout, content_hash, rendered_image_path, rendered_image_size_bytes, rendered_image_sha256)
       values ($1, $2, $3, 2, 'collision', 'collision',
               '{"version":2,"blocks":[]}'::jsonb, $4, $5, 10, $6)`,
      [fixture.editionId, fixture.fileId, fixture.runId, "3".repeat(64), file.rows[0]!.storage_path, "4".repeat(64)],
      /textbook_(?:storage_owner_conflict|page_storage_path_invalid)/i,
    );
  });

  it("synchronizes a canonical rendered-page owner on UPDATE and freezes its identity", async () => {
    const fixture = await createApprovedFixture(false);
    const pageId = fixture.pageIds[0]!;
    const canonicalPath = `${fixture.editionId}/${fixture.runId}/pages/1.png`;
    await client.query(
      `update textbook_pages
          set rendered_image_path = $2, rendered_image_size_bytes = 10,
              rendered_image_sha256 = $3
        where id = $1`,
      [pageId, canonicalPath, "9".repeat(64)],
    );
    const owner = await client.query(
      `select object_name, owner_kind, owner_id, edition_id, ingestion_run_id,
              size_bytes, content_sha256, state
         from textbook_storage_objects where owner_kind = 'page' and owner_id = $1`,
      [pageId],
    );
    expect(owner.rows).toEqual([{
      object_name: canonicalPath,
      owner_kind: "page",
      owner_id: pageId,
      edition_id: fixture.editionId,
      ingestion_run_id: fixture.runId,
      size_bytes: "10",
      content_sha256: "9".repeat(64),
      state: "bound",
    }]);
    await expectDatabaseRejection(
      `update textbook_pages set rendered_image_path = $2 where id = $1`,
      [pageId, `${fixture.editionId}/${fixture.runId}/pages/999.png`],
      /textbook_page_storage_(?:identity_immutable|path_invalid)/i,
    );
    await expectDatabaseRejection(
      `update textbook_pages set pdf_page_number = 2 where id = $1`,
      [pageId],
      /textbook_page_storage_identity_immutable/i,
    );
  });

  it("rejects NULL rendered metadata and owner paths not derived from the aggregate", async () => {
    const fixture = await createApprovedFixture(false);
    const pageId = fixture.pageIds[0]!;
    const canonicalPath = `${fixture.editionId}/${fixture.runId}/pages/1.png`;
    await expectDatabaseRejection(
      `update textbook_pages
          set rendered_image_path = $2, rendered_image_size_bytes = null,
              rendered_image_sha256 = null
        where id = $1`,
      [pageId, canonicalPath],
      /textbook_(?:pages_rendered_image_metadata|page_storage_path_invalid)/i,
    );
    await expectDatabaseRejection(
      `insert into textbook_storage_objects
         (object_name, owner_kind, owner_id, edition_id, ingestion_run_id, mime_type,
          size_bytes, content_sha256, state, bound_at)
       values ($1, 'page', $2, $3, $4, 'image/png', 10, $5, 'bound', clock_timestamp())`,
      [`${fixture.editionId}/${fixture.runId}/pages/999.png`, pageId, fixture.editionId, fixture.runId, "8".repeat(64)],
      /textbook_storage_owner_path_invalid/i,
    );
  });

  it("serializes a direct source writer behind approval and rejects the stale write", async () => {
    const fixture = await createApprovedFixture(false);
    await client.query("commit");
    const writer = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await writer.connect();
    try {
      const writerPid = await writer.query<{ pid: number }>("select pg_backend_pid() as pid");
      await client.query("begin");
      await client.query(`select id from textbook_ingestion_runs where id = $1 for update`, [fixture.runId]);
      const writerResult = writer.query(
        `update textbook_pages set normalized_text = normalized_text || ' stale' where id = $1`,
        [fixture.pageIds[0]],
      ).then(() => null, (error: unknown) => error);
      let lockObserved = false;
      for (let probe = 0; probe < 100 && !lockObserved; probe += 1) {
        const waiting = await client.query<{ wait_event_type: string | null }>(
          `select wait_event_type from pg_stat_activity where pid = $1`,
          [writerPid.rows[0]!.pid],
        );
        lockObserved = waiting.rows[0]?.wait_event_type === "Lock";
        if (!lockObserved) await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(lockObserved).toBe(true);
      await client.query(
        `update textbook_ingestion_runs
            set approved_structure_revision = 1, approved_structure_hash = $2,
                approved_source_hash = $3, approved_by_user_id = $4, approved_at = now()
          where id = $1`,
        [fixture.runId, STRUCTURE_HASH, SOURCE_HASH, fixture.reviewerId],
      );
      await client.query("commit");
      const staleError = await writerResult;
      expect(staleError).toBeInstanceOf(Error);
      expect((staleError as Error).message).toMatch(/textbook_approved_source_immutable/i);
    } finally {
      await writer.end();
    }

    await client.query("begin");
    await client.query(`set local session_replication_role = replica`);
    await client.query(`delete from textbook_storage_objects where edition_id = $1`, [fixture.editionId]);
    await client.query(`delete from textbook_assets where page_id = any($1::uuid[])`, [fixture.pageIds]);
    await client.query(`delete from textbook_outcome_links where unit_id = $1`, [fixture.unitId]);
    await client.query(`delete from textbook_chunks where ingestion_run_id = $1`, [fixture.runId]);
    await client.query(`delete from textbook_units where ingestion_run_id = $1`, [fixture.runId]);
    await client.query(`delete from textbook_pages where ingestion_run_id = $1`, [fixture.runId]);
    await client.query(`delete from textbook_job_outbox where ingestion_run_id = $1`, [fixture.runId]);
    await client.query(`delete from textbook_ingestion_runs where id = $1`, [fixture.runId]);
    await client.query(`delete from textbook_files where id = $1`, [fixture.fileId]);
    await client.query(`delete from textbook_editions where id = $1`, [fixture.editionId]);
    await client.query(`delete from textbooks where id = $1`, [fixture.textbookId]);
    await client.query(`delete from textbook_series where id = $1`, [fixture.seriesId]);
    await client.query(`delete from auth.users where id = $1`, [fixture.reviewerId]);
    await client.query("commit");
  });

  it("rejects incoherent run lifecycle states", async () => {
    const fixture = await createApprovedFixture();
    await expectDatabaseRejection(
      `insert into textbook_ingestion_runs (file_id, pipeline_version, status, stage, job_id)
       values ($1, 'textbook-ingest-v1', 'queued', 'chunking', $2)`,
      [fixture.fileId, `invalid-stage:${crypto.randomUUID()}`],
      /textbook_ingestion_runs_lifecycle_coherence/i,
    );
    await expectDatabaseRejection(
      `update textbook_ingestion_runs set status = 'queued', stage = 'queued' where id = $1`,
      [fixture.runId],
      /textbook_ingestion_run_transition_invalid/i,
    );
  });

  it("requires non-empty exact chunk provenance and makes persisted chunks immutable", async () => {
    const fixture = await createApprovedFixture();
    await expectDatabaseRejection(
      `insert into textbook_chunks
         (id, edition_id, unit_id, ingestion_run_id, structure_revision, structure_hash, source_hash,
          chunk_index, page_start, page_end, content, normalized_content, token_count, content_kind,
          content_hash, chunking_version, search_vector, section_ids, source_provenance, published)
       values ($1, $2, $3, $4, 1, $5, $6, 0, 1, 2,
               'Thiếu provenance', 'thiếu provenance', 4, 'other', $7, 'probe-v1',
               to_tsvector('simple', 'thiếu provenance'), '{}'::uuid[], '[]'::jsonb, false)`,
      [crypto.randomUUID(), fixture.editionId, fixture.unitId, fixture.runId, STRUCTURE_HASH, SOURCE_HASH, `empty-${crypto.randomUUID()}`],
      /textbook_chunk(?:s)?_source_provenance_(?:shape|mismatch)/i,
    );

    await insertChunk(fixture, "textbook-chunk-v1", 0);
    const leaseToken = crypto.randomUUID();
    await client.query(
      `update textbook_ingestion_runs
          set status = 'processing', stage = 'chunking', lease_token = $2,
              lease_expires_at = now() + interval '1 minute',
              attempt_count = attempt_count + 1,
              chunk_attempt_count = chunk_attempt_count + 1
        where id = $1`,
      [fixture.runId, leaseToken],
    );
    await client.query(
      `update textbook_ingestion_runs
          set status = 'completed', stage = 'completed', completed_at = now(),
              lease_token = null, lease_expires_at = null
        where id = $1`,
      [fixture.runId],
    );
    await expectDatabaseRejection(
      `update textbook_chunks set content = 'mutated' where ingestion_run_id = $1`,
      [fixture.runId],
      /textbook_chunk_immutable/i,
    );
    await expectDatabaseRejection(
      `delete from textbook_chunks where ingestion_run_id = $1`,
      [fixture.runId],
      /textbook_chunk_immutable/i,
    );
  });

  it("allows chunk versions to coexist while enforcing approved scope and unit ranges", async () => {
    const fixture = await createApprovedFixture();
    await insertChunk(fixture, "textbook-chunk-v1", 0);
    await insertChunk(fixture, "textbook-chunk-v2", 0);
    const versions = await client.query<{ chunking_version: string }>(
      `select chunking_version from textbook_chunks where ingestion_run_id = $1 order by chunking_version`,
      [fixture.runId],
    );
    expect(versions.rows.map((row) => row.chunking_version)).toEqual(["textbook-chunk-v1", "textbook-chunk-v2"]);
    await expectDatabaseRejection(
      `insert into textbook_chunks
         (id, edition_id, unit_id, ingestion_run_id, structure_revision, structure_hash, source_hash,
          chunk_index, page_start, page_end, content, normalized_content, token_count, content_kind,
          content_hash, chunking_version, search_vector, section_ids, source_provenance, published)
       values ($1, $2, $3, $4, 1, $5, $6, 1, 2, 3, 'Sai range', 'sai range', 3, 'other',
               $7, 'textbook-chunk-v1', to_tsvector('simple', 'sai range'), '{}'::uuid[], '[]'::jsonb, false)`,
      [crypto.randomUUID(), fixture.editionId, fixture.unitId, fixture.runId, STRUCTURE_HASH, SOURCE_HASH, `range-${crypto.randomUUID()}`],
      /textbook_chunk_page_range_out_of_scope/i,
    );
  });

  it("rejects v2 chunk locators that cannot reconstruct the exact raw content", async () => {
    const fixture = await createApprovedFixture();
    await expectDatabaseRejection(
      `insert into textbook_chunks
         (id, edition_id, unit_id, ingestion_run_id, structure_revision, structure_hash, source_hash,
          chunk_index, page_start, page_end, content, normalized_content, token_count, content_kind,
          content_hash, chunking_version, search_vector, section_ids, source_provenance, published)
       values ($1, $2, $3, $4, 1, $5, $6, 0, 1, 1, 'Drift', 'Drift', 2, 'other',
               $7, 'textbook-chunk-v2', to_tsvector('simple', 'Drift'), '{}'::uuid[], $8::jsonb, false)`,
      [
        crypto.randomUUID(), fixture.editionId, fixture.unitId, fixture.runId,
        STRUCTURE_HASH, SOURCE_HASH, `slice-${crypto.randomUUID()}`,
        JSON.stringify([{
          pageId: fixture.pageIds[0],
          pdfPageNumber: 1,
          pageContentHash: fixture.pageHashes[0],
          blockIndex: 0,
          sectionId: null,
          charStart: 0,
          charEnd: 2,
          separatorBefore: "",
        }]),
      ],
      /textbook_chunk_source_provenance_mismatch/i,
    );
  });

  it("accepts an exact v2 raw reconstruction spanning multiple reviewed sections", async () => {
    const fixture = await createApprovedFixture(false);
    const sectionIds: string[] = [];
    for (const pageNumber of [1, 2]) {
      const section = await client.query<{ id: string }>(
        `insert into textbook_units
           (edition_id, ingestion_run_id, parent_id, unit_type, title, page_start, page_end,
            path, depth, sort_order, review_status, provenance, content_hash)
         values ($1, $2, $3, 'section', $4, $5, $5, $6, 1, $5, 'reviewed', $7::jsonb, $8)
         returning id`,
        [
          fixture.editionId,
          fixture.runId,
          fixture.unitId,
          `Mục ${pageNumber}`,
          pageNumber,
          `/lesson-1/section-${pageNumber}`,
          JSON.stringify({
            ingestionRunId: fixture.runId,
            fileId: fixture.fileId,
            pageId: fixture.pageIds[pageNumber - 1],
            pageNumber,
            pageContentHash: fixture.pageHashes[pageNumber - 1],
            blockIndex: 0,
            sourceText: `Trang ${pageNumber}`,
            bbox: { x: 10, y: 20, width: 100, height: 12 },
            headingKind: "section_marker",
            reviewed: true,
            reviewedByUserId: fixture.reviewerId,
          }),
          `section-${pageNumber}-${crypto.randomUUID()}`,
        ],
      );
      sectionIds.push(section.rows[0]!.id);
    }
    await client.query(
      `update textbook_ingestion_runs
          set approved_structure_revision = 1, approved_structure_hash = $2,
              approved_source_hash = $3, approved_by_user_id = $4, approved_at = now()
        where id = $1`,
      [fixture.runId, STRUCTURE_HASH, SOURCE_HASH, fixture.reviewerId],
    );
    await client.query(`update textbook_editions set content_status = 'review' where id = $1`, [fixture.editionId]);
    const inserted = await client.query(
      `insert into textbook_chunks
         (id, edition_id, unit_id, ingestion_run_id, structure_revision, structure_hash, source_hash,
          chunk_index, page_start, page_end, content, normalized_content, token_count, content_kind,
          content_hash, chunking_version, search_vector, section_ids, source_provenance, published)
       values ($1, $2, $3, $4, 1, $5, $6, 0, 1, 2, $7, 'Trang 1 Trang 2', 4, 'other',
               $8, 'textbook-chunk-v2', to_tsvector('simple', 'Trang 1 Trang 2'), $9::uuid[], $10::jsonb, false)
       returning id`,
      [
        crypto.randomUUID(), fixture.editionId, fixture.unitId, fixture.runId,
        STRUCTURE_HASH, SOURCE_HASH, "Trang 1\n\nTrang 2", `multi-${crypto.randomUUID()}`, sectionIds,
        JSON.stringify([1, 2].map((pageNumber) => ({
          pageId: fixture.pageIds[pageNumber - 1],
          pdfPageNumber: pageNumber,
          pageContentHash: fixture.pageHashes[pageNumber - 1],
          blockIndex: 0,
          sectionId: sectionIds[pageNumber - 1],
          charStart: 0,
          charEnd: 7,
          separatorBefore: pageNumber === 1 ? "" : "\n\n",
        }))),
      ],
    );
    expect(inserted.rowCount).toBe(1);
  });

  it("rejects catalog publication markers while allowing reviewed chunks to stage a lesson publication", async () => {
    const fixture = await createApprovedFixture();
    const unapproved = await createApprovedFixture(false);
    await insertChunk(fixture, "textbook-chunk-v1", 0);
    await expectDatabaseRejection(
      `update textbook_editions set published_at = now() where id = $1`,
      [fixture.editionId],
      /textbook_(?:plan_a_edition_unpublished|edition_published_at_immutable)/i,
    );
    await expectDatabaseRejection(
      `update textbook_units set review_status = 'published' where id = $1`,
      [unapproved.unitId],
      /textbook_plan_a_unit_unpublished/i,
    );
    await expect(insertChunk(fixture, "textbook-chunk-v1", 1, 1, 2, true))
      .resolves.toMatchObject({ rowCount: 1 });
  });
});
