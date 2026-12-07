import { randomUUID } from "node:crypto";
import pg, { type PoolClient } from "pg";
import { isTextbookPermanentFailureCode } from "@soanday/db";
import {
  deterministicTextbookChunkId,
  hashTextbookSource,
  hashTextbookStructure,
  type CanonicalTextbookSource,
  type CanonicalTextbookUnit,
  type ChunkTextbookJob,
} from "@soanday/domain";

import {
  chunkReviewedLesson,
  TEXTBOOK_CHUNKING_VERSION,
  type ReviewedTextbookUnitForChunking,
  type TextbookChunkDraft,
  type TextbookPageForChunking,
} from "../textbooks/chunking.js";

export type RunChunkTextbookJob = ChunkTextbookJob;

const MAX_CHUNK_ATTEMPTS = 3;
const CHUNK_LEASE_MS = 90_000;
const CHUNK_HEARTBEAT_MS = 20_000;

export class ChunkTextbookError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "ChunkTextbookError";
  }
}

type ScopedRun = {
  editionId: string;
  fileId: string;
  ingestionRunId: string;
  contentStatus: string;
  activeIngestionRunId: string | null;
  currentIngestionRunId: string | null;
  leaseToken: string;
  structureRevision: number;
  structureHash: string;
  sourceHash: string;
  versionBuild: boolean;
};

type ExistingChunkRun = {
  state: "existing";
  editionId: string;
  ingestionRunId: string;
  chunkCount: number;
};

type ClaimedChunkRun = ScopedRun & { state: "claimed" };
type ExhaustedChunkRun = { state: "exhausted" };

type UnitRow = ReviewedTextbookUnitForChunking & {
  parentId: string | null;
  unitType: string;
  code: string | null;
  depth: number;
  sortOrder: number;
  confidence: string;
  ambiguity: boolean;
};

type PageRow = TextbookPageForChunking & {
  layout: unknown;
  ocrUsed: boolean;
  ocrConfidence: string | null;
  renderedImagePath: string | null;
};

type QueryClient = Pick<PoolClient, "query">;

/**
 * Replaces one active reviewed run's versioned chunks in one transaction.
 * The queue payload identifies a run, but the locked edition/file pointers
 * remain the authority so retries cannot chunk a stale run.
 */
export async function runChunkTextbook(job: RunChunkTextbookJob): Promise<{ editionId: string; ingestionRunId: string; chunkCount: number }> {
  if (job.chunkingVersion !== TEXTBOOK_CHUNKING_VERSION) throw new ChunkTextbookError("unsupported_chunking_version");
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required");
  const isLocal = /localhost|127\.0\.0\.1/.test(connectionString);
  const client = new pg.Client({ connectionString, ssl: isLocal ? undefined : { rejectUnauthorized: false } });
  await client.connect();
  let claimed: ClaimedChunkRun | undefined;
  let stopHeartbeat: (() => void) | undefined;

  try {
    await client.query("begin");
    const claim = await claimActiveReviewedRun(client, job);
    if (claim.state === "existing") {
      await client.query("commit");
      return { editionId: claim.editionId, ingestionRunId: claim.ingestionRunId, chunkCount: claim.chunkCount };
    }
    if (claim.state === "exhausted") {
      await client.query("commit");
      throw new ChunkTextbookError("attempts_exhausted");
    }
    claimed = claim;
    await client.query("commit");
    stopHeartbeat = startChunkHeartbeat(connectionString, claim);

    // Approval freezes pages/units. Load and build outside the final write
    // transaction so the heartbeat is never blocked behind our own run lock.
    const [units, pages] = await Promise.all([loadReviewedUnits(client, claim), loadPages(client, claim)]);
    await assertApprovedSnapshot(client, claim, units, pages);
    const chunks = buildChunks(claim, units, pages);

    await client.query("begin");
    const scope = await lockFencedChunkRun(client, claim);
    await assertApprovedSnapshot(client, scope, units, pages);
    for (let offset = 0; offset < chunks.length; offset += 500) {
      await insertChunkBatch(client, scope, chunks.slice(offset, offset + 500));
    }
    const completed = scope.versionBuild
      ? await client.query(
        `update textbook_chunk_builds
            set status = 'completed', chunk_count = $2, completed_at = now(), error_code = null,
                lease_token = null, lease_expires_at = null
          where ingestion_run_id = $1 and chunking_version = $3
            and status = 'processing' and lease_token = $4`,
        [scope.ingestionRunId, chunks.length, job.chunkingVersion, scope.leaseToken],
      )
      : await client.query(
      `update textbook_ingestion_runs
          set status = 'completed',
              stage = 'completed',
              error_code = null,
              completed_at = now(),
              lease_token = null,
              lease_expires_at = null,
              metrics = coalesce(metrics, '{}'::jsonb) || jsonb_build_object('chunk_count', $2::int, 'chunking_version', $3::text)
        where id = $1 and status = 'processing' and lease_token = $4
          and approved_structure_revision = $5 and approved_structure_hash = $6 and approved_source_hash = $7`,
      [scope.ingestionRunId, chunks.length, job.chunkingVersion, scope.leaseToken, scope.structureRevision, scope.structureHash, scope.sourceHash],
    );
    if (completed.rowCount !== 1) throw new ChunkTextbookError("textbook_chunk_lease_lost");
    await client.query("commit");
    return { editionId: scope.editionId, ingestionRunId: scope.ingestionRunId, chunkCount: chunks.length };
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    const errorCode = chunkErrorCode(error);
    if (claimed) await markChunkFailed(client, claimed, errorCode).catch(() => undefined);
    else if (isTextbookPermanentFailureCode(errorCode)) {
      await markUnclaimedChunkOutboxFailed(client, job, errorCode).catch(() => undefined);
    }
    throw error;
  } finally {
    stopHeartbeat?.();
    await client.end();
  }
}

async function claimActiveReviewedRun(client: QueryClient, job: RunChunkTextbookJob): Promise<ClaimedChunkRun | ExistingChunkRun | ExhaustedChunkRun> {
  const result = await client.query<{
    editionId: string;
    fileId: string;
    ingestionRunId: string;
    contentStatus: string;
    activeIngestionRunId: string | null;
    currentIngestionRunId: string | null;
    status: string;
    stage: string;
    attemptCount: number;
    chunkAttemptCount: number;
    leaseExpired: boolean;
    structureRevision: number | null;
    structureHash: string | null;
    sourceHash: string | null;
  }>(
    `select edition.id as "editionId", file.id as "fileId", run.id as "ingestionRunId",
            edition.content_status as "contentStatus", edition.active_ingestion_run_id as "activeIngestionRunId",
            file.current_ingestion_run_id as "currentIngestionRunId", run.status, run.stage,
            run.attempt_count as "attemptCount", run.chunk_attempt_count as "chunkAttemptCount",
            run.lease_expires_at < clock_timestamp() as "leaseExpired",
            run.approved_structure_revision as "structureRevision",
            run.approved_structure_hash as "structureHash",
            run.approved_source_hash as "sourceHash"
       from textbook_editions edition
       join textbook_ingestion_runs run on run.id = $2
       join textbook_files file on file.id = run.file_id and file.edition_id = edition.id
      where edition.id = $1
      for update of edition, file, run`,
    [job.editionId, job.ingestionRunId],
  );
  const scope = result.rows[0];
  if (!scope) throw new ChunkTextbookError("textbook_chunk_scope_not_found");
  if (scope.contentStatus !== "review") throw new ChunkTextbookError("textbook_edition_not_review");
  if (scope.activeIngestionRunId !== job.ingestionRunId || scope.currentIngestionRunId !== job.ingestionRunId) {
    throw new ChunkTextbookError("textbook_run_not_active");
  }
  if (scope.structureRevision !== job.structureRevision || scope.structureHash !== job.structureHash || scope.sourceHash !== job.sourceHash) {
    throw new ChunkTextbookError("textbook_approved_snapshot_mismatch");
  }
  if (scope.status === "completed") {
    const count = await client.query<{ count: number }>(
      `select count(*)::int as count from textbook_chunks
        where ingestion_run_id = $1 and chunking_version = $2`,
      [scope.ingestionRunId, job.chunkingVersion],
    );
    const chunkCount = count.rows[0]?.count ?? 0;
    if (chunkCount > 0) return { state: "existing", editionId: scope.editionId, ingestionRunId: scope.ingestionRunId, chunkCount };
    await client.query(
      `insert into textbook_chunk_builds (ingestion_run_id, chunking_version, status)
       values ($1, $2, 'queued') on conflict do nothing`,
      [scope.ingestionRunId, job.chunkingVersion],
    );
    const leaseToken = randomUUID();
    const claimedBuild = await client.query(
      `update textbook_chunk_builds
          set status = 'processing', attempt_count = attempt_count + 1, error_code = null,
              lease_token = $3, lease_expires_at = clock_timestamp() + ($4::int * interval '1 millisecond'),
              heartbeat_at = clock_timestamp()
        where ingestion_run_id = $1 and chunking_version = $2 and attempt_count < $5
          and (status in ('queued', 'failed')
            or (status = 'processing' and lease_expires_at < clock_timestamp()))
        returning ingestion_run_id`,
      [scope.ingestionRunId, job.chunkingVersion, leaseToken, CHUNK_LEASE_MS, MAX_CHUNK_ATTEMPTS],
    );
    if (claimedBuild.rowCount !== 1) throw new ChunkTextbookError("textbook_chunk_build_not_claimable");
    return {
      ...scope,
      state: "claimed",
      leaseToken,
      versionBuild: true,
      structureRevision: scope.structureRevision,
      structureHash: scope.structureHash,
      sourceHash: scope.sourceHash,
    };
  }
  const expiredProcessing = scope.status === "processing" && scope.stage === "chunking"
    && scope.leaseExpired;
  const failedChunk = scope.status === "failed" && scope.stage === "chunk_failed";
  if (scope.status !== "review" && !failedChunk && !expiredProcessing) {
    throw new ChunkTextbookError("textbook_chunk_run_not_claimable");
  }
  if (scope.chunkAttemptCount >= MAX_CHUNK_ATTEMPTS) {
    await client.query(
      `update textbook_ingestion_runs
          set status = 'failed', stage = 'chunk_failed', error_code = 'attempts_exhausted',
              completed_at = now(), lease_token = null, lease_expires_at = null
        where id = $1`,
      [scope.ingestionRunId],
    );
    await client.query(
      `update textbook_job_outbox
          set status = 'failed', last_error_code = 'attempts_exhausted',
              lock_token = null, locked_until = null
        where ingestion_run_id = $1 and job_kind = 'chunk'`,
      [scope.ingestionRunId],
    );
    return { state: "exhausted" };
  }
  const leaseToken = randomUUID();
  const claimed = await client.query(
    `update textbook_ingestion_runs
        set status = 'processing', stage = 'chunking', error_code = null, completed_at = null,
            attempt_count = attempt_count + 1, chunk_attempt_count = chunk_attempt_count + 1,
            lease_token = $2,
            lease_expires_at = clock_timestamp() + ($3::int * interval '1 millisecond'), heartbeat_at = clock_timestamp()
      where id = $1`,
    [scope.ingestionRunId, leaseToken, CHUNK_LEASE_MS],
  );
  if (claimed.rowCount !== 1) throw new ChunkTextbookError("textbook_chunk_claim_failed");
  return {
    ...scope,
    state: "claimed",
    leaseToken,
    structureRevision: scope.structureRevision,
    structureHash: scope.structureHash,
    sourceHash: scope.sourceHash,
    versionBuild: false,
  };
}

async function lockFencedChunkRun(client: QueryClient, claim: ClaimedChunkRun): Promise<ScopedRun> {
  if (claim.versionBuild) {
    const result = await client.query<ScopedRun>(
      `select edition.id as "editionId", file.id as "fileId", run.id as "ingestionRunId",
              edition.content_status as "contentStatus", edition.active_ingestion_run_id as "activeIngestionRunId",
              file.current_ingestion_run_id as "currentIngestionRunId", build.lease_token as "leaseToken",
              run.approved_structure_revision as "structureRevision",
              run.approved_structure_hash as "structureHash", run.approved_source_hash as "sourceHash",
              true as "versionBuild"
         from textbook_chunk_builds build
         join textbook_ingestion_runs run on run.id = build.ingestion_run_id
         join textbook_files file on file.id = run.file_id
         join textbook_editions edition on edition.id = file.edition_id
        where build.ingestion_run_id = $1 and build.chunking_version = $2
          and build.status = 'processing' and build.lease_token = $3 and run.status = 'completed'
        for update of edition, file, run, build`,
      [claim.ingestionRunId, TEXTBOOK_CHUNKING_VERSION, claim.leaseToken],
    );
    const buildScope = result.rows[0];
    if (!buildScope) throw new ChunkTextbookError("textbook_chunk_lease_lost");
    return buildScope;
  }
  const result = await client.query<ScopedRun>(
    `select edition.id as "editionId", file.id as "fileId", run.id as "ingestionRunId",
            edition.content_status as "contentStatus", edition.active_ingestion_run_id as "activeIngestionRunId",
            file.current_ingestion_run_id as "currentIngestionRunId", run.lease_token as "leaseToken",
            run.approved_structure_revision as "structureRevision",
            run.approved_structure_hash as "structureHash",
            run.approved_source_hash as "sourceHash"
       from textbook_editions edition
       join textbook_ingestion_runs run on run.id = $2
       join textbook_files file on file.id = run.file_id and file.edition_id = edition.id
      where edition.id = $1 and run.status = 'processing' and run.lease_token = $3
      for update of edition, file, run`,
    [claim.editionId, claim.ingestionRunId, claim.leaseToken],
  );
  const scope = result.rows[0];
  if (!scope) throw new ChunkTextbookError("textbook_chunk_lease_lost");
  if (scope.contentStatus !== "review"
    || scope.activeIngestionRunId !== claim.ingestionRunId
    || scope.currentIngestionRunId !== claim.ingestionRunId) {
    throw new ChunkTextbookError("textbook_run_not_active");
  }
  if (scope.structureRevision !== claim.structureRevision
    || scope.structureHash !== claim.structureHash
    || scope.sourceHash !== claim.sourceHash) {
    throw new ChunkTextbookError("textbook_approved_snapshot_mismatch");
  }
  return scope;
}

async function loadReviewedUnits(client: QueryClient, scope: ScopedRun): Promise<UnitRow[]> {
  const result = await client.query<UnitRow>(
    `select id, parent_id as "parentId", unit_type as "unitType", code, title, path,
            page_start as "pageStart", page_end as "pageEnd", provenance,
            depth, sort_order as "sortOrder", confidence, ambiguity
       from textbook_units
      where edition_id = $1 and ingestion_run_id = $2 and review_status = 'reviewed'
      order by depth asc, sort_order asc, path asc`,
    [scope.editionId, scope.ingestionRunId],
  );
  return result.rows;
}

async function loadPages(client: QueryClient, scope: ScopedRun): Promise<PageRow[]> {
  const result = await client.query<PageRow>(
    `select id, pdf_page_number as "pdfPageNumber", raw_text as "rawText",
            normalized_text as "normalizedText", content_hash as "contentHash", layout,
            ocr_used as "ocrUsed", ocr_confidence::text as "ocrConfidence",
            rendered_image_path as "renderedImagePath",
            coalesce((select jsonb_agg(jsonb_build_object(
              'blockIndex', block.ordinality - 1,
              'text', block.value ->> 'text'
            ) order by block.ordinality)
              from jsonb_array_elements(
                case when jsonb_typeof(layout -> 'blocks') = 'array' then layout -> 'blocks' else '[]'::jsonb end
              ) with ordinality block(value, ordinality)), '[]'::jsonb) as blocks
       from textbook_pages
      where edition_id = $1 and file_id = $2 and ingestion_run_id = $3
      order by pdf_page_number asc`,
    [scope.editionId, scope.fileId, scope.ingestionRunId],
  );
  return result.rows;
}

async function assertApprovedSnapshot(
  client: QueryClient,
  scope: ScopedRun,
  units: UnitRow[],
  pages: PageRow[],
): Promise<void> {
  const byId = new Map(units.map((unit) => [unit.id, unit]));
  const canonicalUnits: CanonicalTextbookUnit[] = units.map((unit) => ({
    unitType: unit.unitType,
    code: unit.code,
    title: unit.title,
    pageStart: unit.pageStart,
    pageEnd: unit.pageEnd,
    path: unit.path,
    parentPath: unit.parentId ? byId.get(unit.parentId)?.path ?? null : null,
    depth: unit.depth,
    sortOrder: unit.sortOrder,
    provenance: unit.provenance ?? {},
    confidence: unit.confidence,
    ambiguity: unit.ambiguity,
  }));
  if (hashTextbookStructure(canonicalUnits) !== scope.structureHash) {
    throw new ChunkTextbookError("textbook_approved_snapshot_mismatch");
  }

  const fileResult = await client.query<{
    id: string;
    editionId: string;
    storagePath: string;
    originalFilename: string;
    mimeType: string;
    sizeBytes: string;
    sha256: string;
    extractionVersion: string;
    pageCount: number;
  }>(
    `select id, edition_id as "editionId", storage_path as "storagePath",
            original_filename as "originalFilename", mime_type as "mimeType",
            size_bytes::text as "sizeBytes", sha256, extraction_version as "extractionVersion",
            page_count as "pageCount"
       from textbook_files where id = $1`,
    [scope.fileId],
  );
  const file = fileResult.rows[0];
  if (!file) throw new ChunkTextbookError("textbook_approved_snapshot_mismatch");
  const source: CanonicalTextbookSource = {
    file: { ...file, sizeBytes: Number(file.sizeBytes) },
    ingestionRunId: scope.ingestionRunId,
    pages: pages.map((page) => ({
      id: page.id,
      pdfPageNumber: page.pdfPageNumber,
      rawText: page.rawText,
      normalizedText: page.normalizedText,
      layout: page.layout,
      ocrUsed: page.ocrUsed,
      ocrConfidence: page.ocrConfidence === null ? null : Number(page.ocrConfidence),
      renderedImagePath: page.renderedImagePath,
      contentHash: page.contentHash,
    })),
  };
  if (hashTextbookSource(source) !== scope.sourceHash) {
    throw new ChunkTextbookError("textbook_approved_snapshot_mismatch");
  }
}

function buildChunks(scope: ScopedRun, units: UnitRow[], pages: TextbookPageForChunking[]): TextbookChunkDraft[] {
  const byId = new Map(units.map((unit) => [unit.id, unit]));
  const lessons = units.filter((unit) => unit.unitType === "lesson");
  if (lessons.length === 0) throw new ChunkTextbookError("reviewed_lessons_missing");

  return lessons.flatMap((lesson) => {
    const sections = units.filter((unit) => unit.unitType === "section" && belongsToLesson(unit, lesson.id, byId));
    const lessonChunks = chunkReviewedLesson({
      editionId: scope.editionId,
      ingestionRunId: scope.ingestionRunId,
      structureRevision: scope.structureRevision,
      structureHash: scope.structureHash,
      sourceHash: scope.sourceHash,
      lesson,
      sections,
      pages,
    });
    if (lessonChunks.length === 0) throw new ChunkTextbookError("reviewed_lesson_text_missing");
    return lessonChunks;
  });
}

async function markChunkFailed(client: pg.Client, scope: ClaimedChunkRun, errorCode: string): Promise<void> {
  await client.query("begin");
  try {
    if (scope.versionBuild) {
      const failedBuild = await client.query<{ attemptCount: number }>(
        `update textbook_chunk_builds
            set status = 'failed', error_code = $4, lease_token = null, lease_expires_at = null
          where ingestion_run_id = $1 and chunking_version = $2
            and status = 'processing' and lease_token = $3
          returning attempt_count as "attemptCount"`,
        [scope.ingestionRunId, TEXTBOOK_CHUNKING_VERSION, scope.leaseToken, errorCode],
      );
      const attemptCount = failedBuild.rows[0]?.attemptCount;
      if (attemptCount !== undefined && (isTextbookPermanentFailureCode(errorCode) || attemptCount >= MAX_CHUNK_ATTEMPTS)) {
        await client.query(
          `update textbook_job_outbox set status = 'failed', last_error_code = $3,
                  lock_token = null, locked_until = null
            where ingestion_run_id = $1 and job_kind = 'chunk' and work_key = $2 and status <> 'cancelled'`,
          [scope.ingestionRunId, TEXTBOOK_CHUNKING_VERSION,
            isTextbookPermanentFailureCode(errorCode) ? errorCode : "attempts_exhausted"],
        );
      }
      await client.query("commit");
      return;
    }
    const locked = await client.query<{ chunkAttemptCount: number }>(
      `select chunk_attempt_count as "chunkAttemptCount"
         from textbook_ingestion_runs
        where id = $1 and status = 'processing' and lease_token = $2
        for update`,
      [scope.ingestionRunId, scope.leaseToken],
    );
    const row = locked.rows[0];
    if (!row) {
      await client.query("commit");
      return;
    }
    const terminal = isTextbookPermanentFailureCode(errorCode)
      || row.chunkAttemptCount >= MAX_CHUNK_ATTEMPTS;
    const durableErrorCode = terminal && !isTextbookPermanentFailureCode(errorCode)
      ? "attempts_exhausted"
      : errorCode;
    const failed = await client.query(
      `update textbook_ingestion_runs
          set status = 'failed', stage = 'chunk_failed', error_code = $3,
              completed_at = now(), lease_token = null, lease_expires_at = null,
              metrics = coalesce(metrics, '{}'::jsonb)
                || jsonb_strip_nulls(jsonb_build_object(
                  'last_error_code', case when $4::boolean then $5::text else null end
                ))
        where id = $1 and status = 'processing' and lease_token = $2`,
      [scope.ingestionRunId, scope.leaseToken, durableErrorCode, durableErrorCode === "attempts_exhausted", errorCode],
    );
    if (failed.rowCount === 1 && terminal) {
      await client.query(
        `update textbook_job_outbox
            set status = 'failed', last_error_code = $2,
                lock_token = null, locked_until = null
          where ingestion_run_id = $1 and job_kind = 'chunk'`,
        [scope.ingestionRunId, durableErrorCode],
      );
    }
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function markUnclaimedChunkOutboxFailed(
  client: pg.Client,
  job: RunChunkTextbookJob,
  errorCode: string,
): Promise<void> {
  await client.query(
    `update textbook_job_outbox
        set status = 'failed', last_error_code = $3,
            lock_token = null, locked_until = null
      where ingestion_run_id = $1 and job_kind = 'chunk'
        and payload = $2::jsonb and status <> 'cancelled'`,
    [job.ingestionRunId, JSON.stringify(job), errorCode],
  );
}

function chunkErrorCode(error: unknown): string {
  return error instanceof ChunkTextbookError ? error.code : "chunk_failed";
}

function startChunkHeartbeat(connectionString: string, scope: ClaimedChunkRun): () => void {
  let stopped = false;
  let inFlight = false;
  const timer = setInterval(() => {
    if (stopped || inFlight) return;
    inFlight = true;
    heartbeatChunkLease(connectionString, scope)
      .catch((error: unknown) => console.error("textbook_chunk_heartbeat_failed", error))
      .finally(() => { inFlight = false; });
  }, CHUNK_HEARTBEAT_MS);
  timer.unref();
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

async function heartbeatChunkLease(connectionString: string, scope: ClaimedChunkRun): Promise<void> {
  const local = /localhost|127\.0\.0\.1/u.test(connectionString);
  const client = new pg.Client({ connectionString, ssl: local ? undefined : { rejectUnauthorized: false } });
  await client.connect();
  try {
    await client.query(scope.versionBuild
      ? `update textbook_chunk_builds
          set heartbeat_at = clock_timestamp(),
              lease_expires_at = clock_timestamp() + ($4::int * interval '1 millisecond')
        where ingestion_run_id = $1 and chunking_version = $2 and status = 'processing' and lease_token = $3`
      :
      `update textbook_ingestion_runs
          set heartbeat_at = clock_timestamp(), lease_expires_at = clock_timestamp() + ($3::int * interval '1 millisecond')
        where id = $1 and status = 'processing' and lease_token = $2`,
      scope.versionBuild
        ? [scope.ingestionRunId, TEXTBOOK_CHUNKING_VERSION, scope.leaseToken, CHUNK_LEASE_MS]
        : [scope.ingestionRunId, scope.leaseToken, CHUNK_LEASE_MS],
    );
  } finally {
    await client.end();
  }
}

function belongsToLesson(unit: UnitRow, lessonId: string, byId: Map<string, UnitRow>): boolean {
  let parentId = unit.parentId;
  const seen = new Set<string>([unit.id]);
  while (parentId) {
    if (seen.has(parentId)) return false;
    if (parentId === lessonId) return true;
    seen.add(parentId);
    parentId = byId.get(parentId)?.parentId ?? null;
  }
  return false;
}

async function insertChunkBatch(client: QueryClient, scope: ScopedRun, chunks: TextbookChunkDraft[]): Promise<void> {
  if (chunks.length === 0) return;
  const values: string[] = [];
  const parameters: unknown[] = [];
  for (const chunk of chunks) {
    const start = parameters.length;
    const id = deterministicTextbookChunkId({
      ingestionRunId: scope.ingestionRunId,
      structureRevision: scope.structureRevision,
      structureHash: scope.structureHash,
      sourceHash: scope.sourceHash,
      chunkingVersion: chunk.chunkingVersion,
      unitId: chunk.unitId,
      chunkIndex: chunk.chunkIndex,
      pageStart: chunk.pageStart,
      pageEnd: chunk.pageEnd,
      contentHash: chunk.contentHash,
      sectionIds: chunk.sectionIds,
      sourceProvenance: chunk.sourceProvenance,
    });
    values.push(`($${start + 1}, $${start + 2}, $${start + 3}, $${start + 4}, $${start + 5}, $${start + 6}, $${start + 7}, $${start + 8}, $${start + 9}, $${start + 10}, $${start + 11}, $${start + 12}, $${start + 13}, $${start + 14}, to_tsvector('simple', $${start + 15}), false, $${start + 16}, $${start + 17}, $${start + 18}, $${start + 19}::uuid[], $${start + 20}::jsonb)`);
    parameters.push(
      id,
      scope.editionId,
      chunk.unitId,
      scope.ingestionRunId,
      chunk.chunkIndex,
      chunk.pageStart,
      chunk.pageEnd,
      chunk.headingPath,
      chunk.content,
      chunk.normalizedContent,
      chunk.tokenCount,
      chunk.contentKind,
      chunk.contentHash,
      chunk.chunkingVersion,
      chunk.normalizedContent,
      scope.structureRevision,
      scope.structureHash,
      scope.sourceHash,
      chunk.sectionIds,
      JSON.stringify(chunk.sourceProvenance),
    );
  }
  const inserted = await client.query(
    `insert into textbook_chunks
       (id, edition_id, unit_id, ingestion_run_id, chunk_index, page_start, page_end, heading_path,
        content, normalized_content, token_count, content_kind, content_hash, chunking_version, search_vector, published,
        structure_revision, structure_hash, source_hash, section_ids, source_provenance)
     values ${values.join(", ")}
     on conflict (id) do update set id = excluded.id
       where textbook_chunks.edition_id = excluded.edition_id
         and textbook_chunks.unit_id = excluded.unit_id
         and textbook_chunks.ingestion_run_id = excluded.ingestion_run_id
         and textbook_chunks.structure_revision = excluded.structure_revision
         and textbook_chunks.structure_hash = excluded.structure_hash
         and textbook_chunks.source_hash = excluded.source_hash
         and textbook_chunks.chunking_version = excluded.chunking_version
         and textbook_chunks.chunk_index = excluded.chunk_index
         and textbook_chunks.content_hash = excluded.content_hash
         and textbook_chunks.content = excluded.content
         and textbook_chunks.normalized_content = excluded.normalized_content
         and textbook_chunks.section_ids = excluded.section_ids
         and textbook_chunks.source_provenance = excluded.source_provenance`,
    parameters,
  );
  if (inserted.rowCount !== chunks.length) throw new ChunkTextbookError("textbook_chunk_identity_conflict");
}
