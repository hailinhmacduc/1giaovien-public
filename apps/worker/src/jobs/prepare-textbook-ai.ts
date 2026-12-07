import { randomUUID } from "node:crypto";
import pg, { type PoolClient } from "pg";

import { type PrepareTextbookAiJob } from "@soanday/domain";

import {
  buildSgkAiPreparationMetrics,
  prepareSgkAiChunks,
  SGK_AI_PREPARATION_VERSION,
  type SgkAiPreparationAsset,
  type SgkAiPreparationPage,
} from "../textbooks/ai-preparation.js";

const MAX_PREPARATION_ATTEMPTS = 3;
const PREPARATION_LEASE_MS = 120_000;
const INSERT_BATCH_SIZE = 200;

export class PrepareTextbookAiError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

type ClaimedPreparation = {
  id: string;
  editionId: string;
  fileId: string;
  ingestionRunId: string;
  sourceFingerprint: string;
  sourceRevision: string;
  normalizationVersion: "sgk-ai-prep-v1";
  leaseToken: string;
};

type PageRow = {
  sourceFingerprint: string;
  sourceRevision: string;
  id: string;
  pdfPageNumber: number;
  contentHash: string;
  rawText: string;
  normalizedText: string;
  ocrUsed: boolean;
  ocrConfidence: string | null;
  assetReviewCurrent: boolean;
  assets: Array<{ assetType: SgkAiPreparationAsset["assetType"]; reviewStatus: SgkAiPreparationAsset["reviewStatus"] }>;
};

type QueryClient = Pick<PoolClient, "query">;

type PreparationResult = {
  preparationRunId: string;
  chunkCount: number;
  cleanChunkCount: number;
  reviewChunkCount: number;
};

export type PrepareTextbookAiOptions = {
  connectionString?: string;
  connectionConfig?: pg.ClientConfig;
  verifySession?: (client: pg.Client) => Promise<void>;
};

export async function runPrepareTextbookAi(
  job: PrepareTextbookAiJob,
  options: PrepareTextbookAiOptions = {},
): Promise<PreparationResult> {
  if (job.preparationVersion !== SGK_AI_PREPARATION_VERSION) {
    throw new PrepareTextbookAiError("unsupported_sgk_ai_preparation_version");
  }
  if (options.connectionString && options.connectionConfig) {
    throw new Error("database_configuration_ambiguous");
  }
  const connectionString = options.connectionString ?? process.env.DATABASE_URL;
  const connectionConfig = options.connectionConfig
    ?? (connectionString ? defaultClientConfig(connectionString) : undefined);
  if (!connectionConfig) throw new Error("DATABASE_URL is required");
  const client = new pg.Client({ ...connectionConfig, application_name: "textbook-ai-preparation" });
  let claimed: ClaimedPreparation | undefined;
  try {
    await client.connect();
    if (options.verifySession) await options.verifySession(client);
    await client.query("begin");
    const claim = await claimPreparationRun(client, job.preparationRunId, job.preparationVersion);
    if ("existing" in claim) {
      await client.query("commit");
      return claim.existing;
    }
    if ("terminalError" in claim) {
      await client.query("commit");
      throw new PrepareTextbookAiError(claim.terminalError);
    }
    claimed = claim;
    await client.query("commit");

    const source = await loadSourceSnapshot(client, claim);
    if (source.sourceRevision !== claim.sourceRevision
      || source.sourceFingerprint !== claim.sourceFingerprint) {
      throw new PrepareTextbookAiError("textbook_ai_preparation_source_changed");
    }
    const pages = source.pages;
    const chunks = prepareSgkAiChunks({
      preparationVersion: claim.normalizationVersion,
      pages,
    });
    const metrics = buildSgkAiPreparationMetrics(chunks, pages);

    await client.query("begin");
    const fileFence = await client.query<{ sourceRevision: string }>(
      `select ai_source_revision as "sourceRevision"
         from textbook_files where id = $1 for update`,
      [claim.fileId],
    );
    if (fileFence.rows[0]?.sourceRevision !== claim.sourceRevision) {
      throw new PrepareTextbookAiError("textbook_ai_preparation_source_changed");
    }
    const fence = await client.query(
      `select 1 from textbook_ai_preparation_runs
        where id = $1 and status = 'processing' and lease_token = $2
        for update`,
      [claim.id, claim.leaseToken],
    );
    if (fence.rowCount !== 1) throw new PrepareTextbookAiError("textbook_ai_preparation_lease_lost");
    await client.query(
      "select private.clear_textbook_ai_prepared_chunks($1,$2,$3::bigint,$4)",
      [claim.id, claim.fileId, claim.sourceRevision, claim.leaseToken],
    );
    for (let offset = 0; offset < chunks.length; offset += INSERT_BATCH_SIZE) {
      await insertPreparedChunkBatch(client, claim.id, chunks.slice(offset, offset + INSERT_BATCH_SIZE));
    }
    const finalRevision = await client.query<{ sourceRevision: string }>(
      `select ai_source_revision as "sourceRevision" from textbook_files where id = $1`,
      [claim.fileId],
    );
    if (finalRevision.rows[0]?.sourceRevision !== claim.sourceRevision) {
      throw new PrepareTextbookAiError("textbook_ai_preparation_source_changed");
    }
    const completed = await client.query(
      `update textbook_ai_preparation_runs
          set status = 'completed', metrics = $3::jsonb, error_code = null,
              lease_token = null, lease_expires_at = null
        where id = $1 and status = 'processing' and lease_token = $2`,
      [claim.id, claim.leaseToken, JSON.stringify(metrics)],
    );
    if (completed.rowCount !== 1) throw new PrepareTextbookAiError("textbook_ai_preparation_lease_lost");
    await client.query("commit");
    return {
      preparationRunId: claim.id,
      chunkCount: chunks.length,
      cleanChunkCount: metrics.clean_chunk_count,
      reviewChunkCount: metrics.needs_review_chunk_count,
    };
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    if (claimed) await markPreparationFailed(client, claimed, errorCode(error));
    throw error;
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function claimPreparationRun(
  client: QueryClient,
  preparationRunId: string,
  preparationVersion: PrepareTextbookAiJob["preparationVersion"],
): Promise<ClaimedPreparation | {
  existing: PreparationResult;
} | { terminalError: "attempts_exhausted" }> {
  const run = await client.query<{
    id: string;
    editionId: string;
    fileId: string;
    ingestionRunId: string;
    sourceFingerprint: string;
    sourceRevision: string | null;
    currentRevision: string;
    normalizationVersion: "sgk-ai-prep-v1";
    status: string;
    attemptCount: number;
    leaseExpired: boolean;
  }>(
    `select prep.id, prep.edition_id as "editionId", prep.file_id as "fileId",
            prep.ingestion_run_id as "ingestionRunId", prep.source_fingerprint as "sourceFingerprint",
            prep.source_revision as "sourceRevision", file.ai_source_revision as "currentRevision",
            prep.status, prep.attempt_count as "attemptCount",
            prep.normalization_version as "normalizationVersion",
            prep.lease_expires_at < clock_timestamp() as "leaseExpired"
       from textbook_ai_preparation_runs prep
       join textbook_files file on file.id = prep.file_id
      where prep.id = $1
      for update of prep`,
    [preparationRunId],
  );
  const row = run.rows[0];
  if (!row) throw new PrepareTextbookAiError("textbook_ai_preparation_scope_not_found");
  if (row.normalizationVersion !== preparationVersion) {
    throw new PrepareTextbookAiError("textbook_ai_preparation_version_mismatch");
  }
  if (row.sourceRevision === null) {
    throw new PrepareTextbookAiError("preparation_revision_required");
  }
  if (row.sourceRevision !== row.currentRevision) {
    throw new PrepareTextbookAiError("textbook_ai_preparation_source_changed");
  }
  if (row.status === "completed") {
    const counts = await client.query<{ total: number; clean: number; review: number }>(
      `select count(*)::int as total,
              count(*) filter (where quality_status = 'clean')::int as clean,
              count(*) filter (where quality_status = 'needs_review')::int as review
         from textbook_ai_prepared_chunks where preparation_run_id = $1`,
      [row.id],
    );
    return { existing: {
      preparationRunId: row.id,
      chunkCount: counts.rows[0]?.total ?? 0,
      cleanChunkCount: counts.rows[0]?.clean ?? 0,
      reviewChunkCount: counts.rows[0]?.review ?? 0,
    } };
  }
  const canClaim = row.status === "queued" || (row.status === "processing" && row.leaseExpired);
  if (!canClaim) throw new PrepareTextbookAiError("textbook_ai_preparation_not_claimable");
  if (row.attemptCount >= MAX_PREPARATION_ATTEMPTS) {
    await client.query(
      `update textbook_ai_preparation_runs
          set status = 'failed', error_code = 'attempts_exhausted',
              lease_token = null, lease_expires_at = null
        where id = $1 and status in ('queued','processing')`,
      [row.id],
    );
    await client.query(
      `update textbook_ai_preparation_jobs
          set status = 'failed', last_error_code = 'attempts_exhausted',
              lock_token = null, locked_until = null
        where preparation_run_id = $1 and status <> 'cancelled'`,
      [row.id],
    );
    return { terminalError: "attempts_exhausted" };
  }
  const leaseToken = randomUUID();
  const claimed = await client.query<ClaimedPreparation>(
    `update textbook_ai_preparation_runs
        set status = 'processing', attempt_count = attempt_count + 1,
            lease_token = $2, lease_expires_at = clock_timestamp() + ($3::int * interval '1 millisecond')
      where id = $1 and (
        status = 'queued' or (status = 'processing' and lease_expires_at < clock_timestamp())
      )
      returning id, edition_id as "editionId", file_id as "fileId", ingestion_run_id as "ingestionRunId",
                source_fingerprint as "sourceFingerprint", source_revision::text as "sourceRevision",
                normalization_version as "normalizationVersion",
                lease_token as "leaseToken"`,
    [row.id, leaseToken, PREPARATION_LEASE_MS],
  );
  const result = claimed.rows[0];
  if (!result) throw new PrepareTextbookAiError("textbook_ai_preparation_lease_lost");
  return result;
}

async function loadSourceSnapshot(client: QueryClient, claim: ClaimedPreparation): Promise<{
  sourceRevision: string;
  sourceFingerprint: string;
  pages: SgkAiPreparationPage[];
}> {
  const result = await client.query<PageRow>(
    `select file.ai_source_revision::text as "sourceRevision",
            private.textbook_ai_preparation_revision_fingerprint(
              file.id, $2, file.ai_source_revision
            ) as "sourceFingerprint",
            page.id, page.pdf_page_number as "pdfPageNumber", page.content_hash as "contentHash",
            page.raw_text as "rawText", page.normalized_text as "normalizedText",
            page.ocr_used as "ocrUsed", page.ocr_confidence as "ocrConfidence",
            exists (
              select 1 from textbook_page_asset_reviews review
               where review.page_id = page.id
                 and review.reviewed_page_content_hash = page.content_hash
                 and review.reviewed_rendered_image_sha256 is not distinct from page.rendered_image_sha256
            ) as "assetReviewCurrent",
            coalesce(jsonb_agg(jsonb_build_object(
              'assetType', asset.asset_type, 'reviewStatus', asset.review_status
            ) order by asset.id) filter (where asset.id is not null), '[]'::jsonb) as assets
       from textbook_files file
       join textbook_pages page on page.file_id = file.id
       left join textbook_assets asset on asset.page_id = page.id
      where file.id = $1 and page.ingestion_run_id = $2
      group by file.id, page.id
      order by page.pdf_page_number, page.id`,
    [claim.fileId, claim.ingestionRunId],
  );
  if (result.rows.length === 0) throw new PrepareTextbookAiError("textbook_ai_preparation_source_missing");
  const first = result.rows[0]!;
  return {
    sourceRevision: first.sourceRevision,
    sourceFingerprint: first.sourceFingerprint,
    pages: result.rows.map((page) => ({
    ...page,
    ocrConfidence: page.ocrConfidence === null ? null : Number(page.ocrConfidence),
    blocks: [],
    assets: page.assets,
    })),
  };
}

async function insertPreparedChunkBatch(
  client: QueryClient,
  preparationRunId: string,
  chunks: ReturnType<typeof prepareSgkAiChunks>,
): Promise<void> {
  const values = chunks.map((chunk) => ({
    chunk_index: chunk.chunkIndex,
    source_page_id: chunk.sourcePageId,
    source_page_content_hash: chunk.sourcePageContentHash,
    pdf_page_number: chunk.pdfPageNumber,
    source_block_index: chunk.sourceBlockIndex,
    source_char_start: chunk.sourceCharStart,
    source_char_end: chunk.sourceCharEnd,
    source_text: chunk.sourceText,
    content: chunk.content,
    normalized_content: chunk.normalizedContent,
    content_hash: chunk.contentHash,
    token_count: chunk.tokenCount,
    quality_status: chunk.qualityStatus,
    quality_reasons: chunk.qualityReasons,
    retrieval_eligible: chunk.retrievalEligible,
    duplicate_of_chunk_index: chunk.duplicateOfChunkIndex,
  }));
  const claim = await client.query<{ fileId: string; sourceRevision: string; leaseToken: string }>(
    `select file_id as "fileId", source_revision::text as "sourceRevision", lease_token as "leaseToken"
       from textbook_ai_preparation_runs where id = $1`,
    [preparationRunId],
  );
  const fenced = claim.rows[0];
  if (!fenced) throw new PrepareTextbookAiError("textbook_ai_preparation_scope_not_found");
  await client.query(
    "select private.insert_textbook_ai_prepared_chunks($1,$2,$3::bigint,$4,$5::jsonb)",
    [preparationRunId, fenced.fileId, fenced.sourceRevision, fenced.leaseToken, JSON.stringify(values)],
  );
}

async function markPreparationFailed(client: pg.Client, claim: ClaimedPreparation, code: string): Promise<void> {
  await client.query("begin");
  try {
    const locked = await client.query<{ attemptCount: number }>(
      `select attempt_count as "attemptCount"
         from textbook_ai_preparation_runs
        where id = $1 and status = 'processing' and lease_token = $2
        for update`,
      [claim.id, claim.leaseToken],
    );
    const row = locked.rows[0];
    if (!row) {
      await client.query("commit");
      return;
    }
    const permanent = isPermanentPreparationFailureCode(code);
    const terminal = permanent || row.attemptCount >= MAX_PREPARATION_ATTEMPTS;
    const durableErrorCode = terminal && !permanent ? "attempts_exhausted" : code;
    const updatedRun = await client.query(
      `update textbook_ai_preparation_runs
          set status = case when $4::boolean then 'failed' else 'queued' end,
              error_code = $3::text, lease_token = null, lease_expires_at = null,
              metrics = coalesce(metrics, '{}'::jsonb) || jsonb_build_object('last_error', $5::text)
        where id = $1 and status = 'processing' and lease_token = $2`,
      [claim.id, claim.leaseToken, durableErrorCode, terminal, code],
    );
    if (updatedRun.rowCount !== 1) throw new PrepareTextbookAiError("textbook_ai_preparation_lease_lost");
    const updatedJob = await client.query(
      `update textbook_ai_preparation_jobs
          set status = case when $3::boolean then 'failed' else 'pending' end,
              next_attempt_at = case when $3::boolean then next_attempt_at else clock_timestamp() + interval '5 seconds' end,
              last_error_code = $2, lock_token = null, locked_until = null
        where preparation_run_id = $1
          and status in ('pending','dispatching','dispatched','failed')`,
      [claim.id, durableErrorCode, terminal],
    );
    if (updatedJob.rowCount !== 1) throw new PrepareTextbookAiError("textbook_ai_preparation_job_not_found");
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  }
}

function errorCode(error: unknown): string {
  if (error instanceof PrepareTextbookAiError) return error.code;
  const message = error instanceof Error ? error.message : String(error);
  return message.trim().slice(0, 160) || "textbook_ai_preparation_failed";
}

function isPermanentPreparationFailureCode(code: string): boolean {
  return new Set([
    "textbook_ai_preparation_scope_not_found",
    "textbook_ai_preparation_source_missing",
    "textbook_ai_preparation_source_changed",
    "textbook_ai_preparation_version_mismatch",
    "textbook_ai_preparation_lease_lost",
    "attempts_exhausted",
  ]).has(code);
}

function defaultClientConfig(connectionString: string): pg.ClientConfig {
  const hostname = new URL(connectionString).hostname;
  const isLocal = hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1";
  return {
    connectionString,
    ssl: isLocal ? undefined : { rejectUnauthorized: false },
  };
}
