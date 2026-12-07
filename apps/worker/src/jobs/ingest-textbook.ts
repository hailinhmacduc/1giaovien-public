import { createHash, randomUUID } from "node:crypto";

import { TEXTBOOK_RESOURCE_LIMITS, TextbookResourceLimitError, type IngestTextbookJob } from "@soanday/domain";
import { isTextbookPermanentFailureCode } from "@soanday/db";
import type { SupabaseClient } from "@supabase/supabase-js";
import pg, { type PoolClient } from "pg";

import { createServiceSupabase } from "../supabase.js";
import { arbitratePageText, type ArbitratedPageText } from "../textbooks/page-arbitration.js";
import { assessPageText } from "../textbooks/page-quality.js";
import type { ExtractedPdfPage, PageTextAssessment, TextBlock } from "../textbooks/page-types.js";
import { createPdfLoadingTask, extractPdfPages, renderPdfPage } from "../textbooks/pdf-pages.js";
import {
  pageContentHash,
  TEXTBOOK_INGEST_PIPELINE_VERSION,
  toPersistedPageLayout,
  type PersistedPageLayout,
} from "../textbooks/persisted-page.js";
import { isPersistableMachineProposal, proposeTextbookUnits, type ProposedTextbookUnit } from "../textbooks/structure-proposal.js";
import { createTextbookOcrProvider } from "../textbooks/textbook-ocr-provider.js";
import { validateOcrPageResult, type TextbookOcrProvider } from "../textbooks/tesseract-ocr.js";

const TEXTBOOK_BUCKET = "textbooks";
const PIPELINE_VERSION = TEXTBOOK_INGEST_PIPELINE_VERSION;
const MAX_PROCESSING_ATTEMPTS = 3;
const PROCESSING_LEASE_MS = 90_000;
const HEARTBEAT_INTERVAL_MS = 20_000;

export type TextbookIngestErrorCode =
  | "download_failed"
  | "checksum_mismatch"
  | "invalid_pdf"
  | "page_extract_failed"
  | "ocr_failed"
  | "persist_failed"
  | "resource_limit_exceeded"
  | "attempts_exhausted"
  | "textbook_run_not_active";

export class TextbookIngestError extends Error {
  constructor(readonly code: TextbookIngestErrorCode, options?: ErrorOptions) {
    super(code, options);
    this.name = "TextbookIngestError";
  }
}

export interface IngestTextbookDependencies {
  service?: SupabaseClient;
  ocrProvider?: TextbookOcrProvider;
  downloadObject?: (storagePath: string, service: SupabaseClient) => Promise<Buffer>;
  extractPages?: typeof extractPdfPages;
  uploadRenderedPage?: (storagePath: string, image: Buffer, service: SupabaseClient) => Promise<void>;
  signal?: AbortSignal;
}

export interface IngestTextbookResult {
  editionId: string;
  fileId: string;
  ingestionRunId: string;
  pageCount: number;
  ocrPageCount: number;
  idempotent: boolean;
}

type ClaimedRun = {
  state: "claimed";
  editionId: string;
  fileId: string;
  ingestionRunId: string;
  storagePath: string;
  reservedSha256: string;
  reservedSizeBytes: number;
  leaseToken: string;
};

type ExistingRun = {
  state: "existing";
  editionId: string;
  fileId: string;
  ingestionRunId: string;
  pageCount: number;
  ocrPageCount: number;
};

type StaleRun = {
  state: "stale";
};

type ExhaustedRun = {
  state: "exhausted";
};

type ProcessedPage = {
  id: string;
  pdfPageNumber: number;
  rawText: string;
  normalizedText: string;
  blocks: TextBlock[];
  width: number;
  height: number;
  assessment: PageTextAssessment;
  ocrUsed: boolean;
  ocrConfidence: number | null;
  renderedImagePath: string | null;
  renderedImageSizeBytes: number | null;
  renderedImageSha256: string | null;
  contentHash: string;
  layout: PersistedPageLayout;
};

type FailureMetrics = {
  actualSha256?: string;
  actualSizeBytes?: number;
};

type DownloadedObject = {
  buffer: Buffer;
  actualSha256: string;
  actualSizeBytes: number;
};

export async function ingestTextbook(
  job: IngestTextbookJob,
  dependencies: IngestTextbookDependencies = {},
): Promise<IngestTextbookResult> {
  const service = dependencies.service ?? createServiceSupabase();
  const ocrProvider = dependencies.ocrProvider ?? createTextbookOcrProvider();
  let claimed: ClaimedRun | undefined;
  let stopHeartbeat: (() => void) | undefined;

  try {
    const claim = await claimRun(job);
    if (claim.state === "stale") throw new TextbookIngestError("textbook_run_not_active");
    if (claim.state === "exhausted") throw new TextbookIngestError("attempts_exhausted");
    if (claim.state === "existing") {
      return {
        editionId: claim.editionId,
        fileId: claim.fileId,
        ingestionRunId: claim.ingestionRunId,
        pageCount: claim.pageCount,
        ocrPageCount: claim.ocrPageCount,
        idempotent: true,
      };
    }
    claimed = claim;
    stopHeartbeat = startLeaseHeartbeat(claim);

    const downloaded = await runStage("download_failed", async () => {
      await assertPrivateTextbookBucket(service);
      if (dependencies.downloadObject) {
        return inspectDownloadedBuffer(await dependencies.downloadObject(claim.storagePath, service));
      }
      return downloadExactObject(claim.storagePath, claim.reservedSizeBytes, service, dependencies.signal);
    });
    const { buffer: pdf, actualSha256, actualSizeBytes } = downloaded;
    if (actualSha256 !== claim.reservedSha256 || actualSizeBytes !== claim.reservedSizeBytes) {
      throw new TextbookIngestError("checksum_mismatch", {
        cause: { actualSha256, actualSizeBytes },
      });
    }

    const extracted = await extractPages(pdf, dependencies.extractPages ?? extractPdfPages, dependencies.signal);
    if (extracted.pages.length === 0) throw new TextbookIngestError("invalid_pdf");
    const pages = await processPages(
      pdf,
      claim,
      extracted.pages,
      service,
      ocrProvider,
      dependencies.uploadRenderedPage ?? uploadImmutableRenderedPage,
      dependencies.signal,
    );
    const units = proposeTextbookUnits(
      pages.map((page) => ({ pdfPageNumber: page.pdfPageNumber, blocks: page.blocks })),
    );

    await persistReviewCandidate(claim, pages, units, actualSha256, actualSizeBytes, service);
    return {
      editionId: claim.editionId,
      fileId: claim.fileId,
      ingestionRunId: claim.ingestionRunId,
      pageCount: pages.length,
      ocrPageCount: pages.filter((page) => page.ocrUsed).length,
      idempotent: false,
    };
  } catch (error) {
    const normalized = normalizeFailure(error);
    if (claimed) {
      const failureMetrics = readFailureMetrics(error);
      await markFailed(claimed, normalized.code, failureMetrics).catch(() => undefined);
    }
    throw normalized;
  } finally {
    stopHeartbeat?.();
    await ocrProvider.close().catch((error: unknown) => {
      console.error("textbook_ocr_close_failed", error);
    });
  }
}

async function claimRun(job: IngestTextbookJob): Promise<ClaimedRun | ExistingRun | StaleRun | ExhaustedRun> {
  if (job.pipelineVersion !== PIPELINE_VERSION) throw new TextbookIngestError("persist_failed");
  return withTransaction(async (client) => {
    const result = await client.query<{
      editionId: string;
      fileId: string;
      ingestionRunId: string;
      storagePath: string;
      reservedSha256: string;
      reservedSizeBytes: string;
      status: string;
      stage: string;
      activeIngestionRunId: string | null;
      currentIngestionRunId: string | null;
      pageCount: number | null;
      metrics: unknown;
      attemptCount: number;
      ingestAttemptCount: number;
      leaseExpired: boolean;
    }>(
      `select edition.id as "editionId", file.id as "fileId", run.id as "ingestionRunId",
              file.storage_path as "storagePath", file.sha256 as "reservedSha256",
              file.size_bytes::text as "reservedSizeBytes", run.status, run.stage,
              edition.active_ingestion_run_id as "activeIngestionRunId",
              file.current_ingestion_run_id as "currentIngestionRunId",
              file.page_count as "pageCount", run.metrics,
              run.attempt_count as "attemptCount", run.ingest_attempt_count as "ingestAttemptCount",
              run.lease_expires_at < clock_timestamp() as "leaseExpired"
         from textbook_ingestion_runs run
         join textbook_files file on file.id = run.file_id
         join textbook_editions edition on edition.id = file.edition_id
        where run.id = $1 and file.id = $2 and run.pipeline_version = $3
        for update of edition, file, run`,
      [job.ingestionRunId, job.fileId, job.pipelineVersion],
    );
    const row = result.rows[0];
    if (!row) throw new TextbookIngestError("persist_failed");

    if (row.status === "review" || row.status === "completed") {
      const metrics = readRecord(row.metrics);
      return {
        state: "existing",
        editionId: row.editionId,
        fileId: row.fileId,
        ingestionRunId: row.ingestionRunId,
        pageCount: row.pageCount ?? readInteger(metrics.page_count),
        ocrPageCount: readInteger(metrics.ocr_page_count),
      };
    }
    const ingestProcessingStage = ["download", "extract", "ocr", "persist"].includes(row.stage);
    const expiredProcessing = row.status === "processing" && ingestProcessingStage
      && row.leaseExpired;
    const failedIngest = row.status === "failed" && row.stage === "failed";
    if (row.status !== "queued" && !failedIngest && !expiredProcessing) {
      throw new TextbookIngestError("persist_failed");
    }
    if (row.ingestAttemptCount >= MAX_PROCESSING_ATTEMPTS) {
      await client.query(
        `update textbook_ingestion_runs
            set status = 'failed', stage = 'failed', error_code = 'attempts_exhausted', completed_at = clock_timestamp(),
                lease_token = null, lease_expires_at = null
          where id = $1`,
        [row.ingestionRunId],
      );
      await client.query(
        `update textbook_files set extraction_status = 'failed', error_code = 'attempts_exhausted'
          where id = $1 and current_ingestion_run_id = $2`,
        [row.fileId, row.ingestionRunId],
      );
      await client.query(
        `update textbook_editions set content_status = 'failed'
          where id = $1 and active_ingestion_run_id = $2`,
        [row.editionId, row.ingestionRunId],
      );
      await client.query(
        `update textbook_job_outbox
            set status = 'failed', last_error_code = 'attempts_exhausted',
                lock_token = null, locked_until = null
          where ingestion_run_id = $1 and job_kind = 'ingest'`,
        [row.ingestionRunId],
      );
      return { state: "exhausted" };
    }
    if (row.activeIngestionRunId !== row.ingestionRunId || row.currentIngestionRunId !== row.ingestionRunId) {
      await client.query(
        `update textbook_ingestion_runs
            set status = 'failed', stage = 'failed', error_code = 'textbook_run_not_active', completed_at = clock_timestamp(),
                lease_token = null, lease_expires_at = null
          where id = $1`,
        [row.ingestionRunId],
      );
      await client.query(
        `update textbook_job_outbox
            set status = 'failed', last_error_code = 'textbook_run_not_active',
                lock_token = null, locked_until = null
          where ingestion_run_id = $1 and job_kind = 'ingest'`,
        [row.ingestionRunId],
      );
      return { state: "stale" };
    }

    const leaseToken = randomUUID();
    const claimed = await client.query(
      `update textbook_ingestion_runs
          set status = 'processing', stage = 'download', error_code = null,
              started_at = coalesce(started_at, clock_timestamp()), completed_at = null,
              attempt_count = attempt_count + 1, ingest_attempt_count = ingest_attempt_count + 1,
              lease_token = $2,
              lease_expires_at = clock_timestamp() + ($3::int * interval '1 millisecond'), heartbeat_at = clock_timestamp()
        where id = $1
        returning lease_token`,
      [row.ingestionRunId, leaseToken, PROCESSING_LEASE_MS],
    );
    if (claimed.rowCount !== 1) throw new TextbookIngestError("persist_failed");
    await client.query(
      `update textbook_files
          set extraction_status = 'extracting', error_code = null
        where id = $1`,
      [row.fileId],
    );
    await client.query(
      `update textbook_editions set content_status = 'processing' where id = $1`,
      [row.editionId],
    );
    return {
      state: "claimed",
      editionId: row.editionId,
      fileId: row.fileId,
      ingestionRunId: row.ingestionRunId,
      storagePath: row.storagePath,
      reservedSha256: row.reservedSha256,
      reservedSizeBytes: Number(row.reservedSizeBytes),
      leaseToken,
    };
  });
}

async function downloadExactObject(
  storagePath: string,
  reservedSizeBytes: number,
  service: SupabaseClient,
  signal?: AbortSignal,
): Promise<DownloadedObject> {
  if (!Number.isSafeInteger(reservedSizeBytes) || reservedSizeBytes <= 0 || reservedSizeBytes > TEXTBOOK_RESOURCE_LIMITS.sourceBytes) {
    throw new TextbookIngestError("checksum_mismatch", { cause: { actualSizeBytes: 0 } });
  }
  const controller = new AbortController();
  const abortDownload = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", abortDownload, { once: true });
  if (signal?.aborted) controller.abort(signal.reason);
  const downloaded = await service.storage.from(TEXTBOOK_BUCKET).download(storagePath, {}, { signal: controller.signal }).asStream();
  if (downloaded.error || !downloaded.data) throw downloaded.error ?? new Error("storage_object_missing");
  const buffer = Buffer.allocUnsafe(reservedSizeBytes);
  const hash = createHash("sha256");
  let actualSizeBytes = 0;
  const reader = downloaded.data.getReader();
  const cancelReader = () => { void reader.cancel(signal?.reason).catch(() => undefined); };
  signal?.addEventListener("abort", cancelReader, { once: true });
  try {
    while (true) {
      throwIfAborted(signal);
      const { done, value } = await reader.read();
      throwIfAborted(signal);
      if (done) break;
      const nextSize = actualSizeBytes + value.byteLength;
      if (nextSize > reservedSizeBytes || nextSize > TEXTBOOK_RESOURCE_LIMITS.sourceBytes) {
        controller.abort();
        await reader.cancel("textbook source byte limit exceeded").catch(() => undefined);
        throw new TextbookIngestError("checksum_mismatch", { cause: { actualSizeBytes: nextSize } });
      }
      hash.update(value);
      buffer.set(value, actualSizeBytes);
      actualSizeBytes = nextSize;
    }
  } finally {
    signal?.removeEventListener("abort", cancelReader);
    signal?.removeEventListener("abort", abortDownload);
    reader.releaseLock();
  }
  const actualSha256 = hash.digest("hex");
  if (actualSizeBytes !== reservedSizeBytes) {
    throw new TextbookIngestError("checksum_mismatch", {
      cause: { actualSha256, actualSizeBytes },
    });
  }
  return { buffer, actualSha256, actualSizeBytes };
}

function inspectDownloadedBuffer(buffer: Buffer): DownloadedObject {
  if (buffer.byteLength > TEXTBOOK_RESOURCE_LIMITS.sourceBytes) {
    throw new TextbookIngestError("checksum_mismatch", { cause: { actualSizeBytes: buffer.byteLength } });
  }
  return {
    buffer,
    actualSha256: createHash("sha256").update(buffer).digest("hex"),
    actualSizeBytes: buffer.byteLength,
  };
}

async function processPages(
  pdf: Buffer,
  scope: ClaimedRun,
  extractedPages: ExtractedPdfPage[],
  service: SupabaseClient,
  ocrProvider: TextbookOcrProvider,
  uploadRenderedPage: (storagePath: string, image: Buffer, service: SupabaseClient) => Promise<void>,
  signal?: AbortSignal,
): Promise<ProcessedPage[]> {
  let loadingTask: ReturnType<typeof createPdfLoadingTask> | undefined;
  let document: Awaited<ReturnType<typeof createPdfLoadingTask>["promise"]> | undefined;
  let retainedCandidateTextBytes = 0;
  let retainedCandidateBlocks = 0;
  const abortLoadingTask = () => { void loadingTask?.destroy(); };
  signal?.addEventListener("abort", abortLoadingTask, { once: true });
  try {
    const assessed = extractedPages.map((page) => ({ page, assessment: assessPageText(page) }));
    const retainRenderedPageImages = process.env.TEXTBOOK_STORE_PAGE_IMAGES === "1";
    if (assessed.some(({ assessment }) => assessment.needsOcr)) {
      if (retainRenderedPageImages) await ensureOcrImageUploadAllowed(service);
      loadingTask = createPdfLoadingTask(pdf);
      throwIfAborted(signal);
      document = await runStage("page_extract_failed", () => loadingTask!.promise);
    }

    const processed: ProcessedPage[] = [];
    for (const { page, assessment } of assessed) {
      if (!assessment.needsOcr) {
        const arbitration = arbitratePageText(page, assessment);
        ({ retainedCandidateTextBytes, retainedCandidateBlocks } = accountRetainedCandidates(
          arbitration,
          retainedCandidateTextBytes,
          retainedCandidateBlocks,
        ));
        const normalizedText = arbitration.selected.normalized;
        processed.push({
          id: randomUUID(),
          pdfPageNumber: page.pdfPageNumber,
          rawText: arbitration.selected.raw,
          normalizedText,
          blocks: arbitration.selected.blocks,
          width: page.width,
          height: page.height,
          assessment,
          ocrUsed: false,
          ocrConfidence: null,
          renderedImagePath: null,
          renderedImageSizeBytes: null,
          renderedImageSha256: null,
          contentHash: pageContentHash(page.pdfPageNumber, normalizedText, arbitration.selected.blocks, false),
          layout: toPersistedPageLayout(page, assessment, arbitration),
        });
        continue;
      }

      const rendered = await runStage("page_extract_failed", async () => {
        if (!document) throw new Error("pdf document unavailable");
        const pdfPage = await document.getPage(page.pdfPageNumber);
        try {
          return await renderPdfPage(pdfPage, 2, signal);
        } finally {
          pdfPage.cleanup();
        }
      });
      const ocr = await runStage("ocr_failed", async () => validateOcrPageResult(
        await ocrProvider.recognize(rendered, { signal }),
        rendered,
      ));
      const arbitration = arbitratePageText(page, assessment, {
        ...ocr,
        provenance: ocrProvider.getProvenance?.(),
      });
      ({ retainedCandidateTextBytes, retainedCandidateBlocks } = accountRetainedCandidates(
        arbitration,
        retainedCandidateTextBytes,
        retainedCandidateBlocks,
      ));
      const pageId = deterministicPageId(scope.ingestionRunId, page.pdfPageNumber);
      // Page-image persistence is OPTIONAL — the rendered PNG is only for human
      // visual review; the AI grounds on OCR TEXT, not images. Skipping the
      // Storage upload by default avoids object-storage bloat/limits and the
      // `persist_failed` those cause. The page is still rendered in memory above
      // for OCR; we just don't upload it. (Set TEXTBOOK_STORE_PAGE_IMAGES=1 to keep.)
      let renderedImagePath: string | null = null;
      let renderedImageSizeBytes: number | null = null;
      let renderedImageSha256: string | null = null;
      if (retainRenderedPageImages) {
        renderedImagePath = `${scope.editionId}/${scope.ingestionRunId}/pages/${page.pdfPageNumber}.png`;
        renderedImageSizeBytes = rendered.png.byteLength;
        renderedImageSha256 = createHash("sha256").update(rendered.png).digest("hex");
        await runStage("persist_failed", () => reserveRenderedPage(
          scope,
          pageId,
          renderedImagePath as string,
          renderedImageSizeBytes as number,
          renderedImageSha256 as string,
        ));
        await runStage("persist_failed", () => uploadRenderedPage(renderedImagePath as string, rendered.png, service));
      }
      const ocrUsed = arbitration.arbitration.selectedSource === "ocr";
      const normalizedText = arbitration.selected.normalized;
      processed.push({
        id: pageId,
        pdfPageNumber: page.pdfPageNumber,
        rawText: arbitration.selected.raw,
        normalizedText,
        blocks: arbitration.selected.blocks,
        width: page.width,
        height: page.height,
        assessment,
        ocrUsed,
        ocrConfidence: ocr.confidence,
        renderedImagePath,
        renderedImageSizeBytes,
        renderedImageSha256,
        contentHash: pageContentHash(page.pdfPageNumber, normalizedText, arbitration.selected.blocks, ocrUsed),
        layout: toPersistedPageLayout(page, assessment, arbitration),
      });
    }
    return processed;
  } finally {
    signal?.removeEventListener("abort", abortLoadingTask);
    if (document) await document.destroy();
    else if (loadingTask) await loadingTask.destroy();
  }
}

function deterministicPageId(ingestionRunId: string, pageNumber: number): string {
  const bytes = createHash("sha256")
    .update(`textbook-page-v1\0${ingestionRunId}\0${pageNumber}`)
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const value = bytes.toString("hex");
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
}

function accountRetainedCandidates(
  arbitration: ArbitratedPageText,
  currentTextBytes: number,
  currentBlocks: number,
): { retainedCandidateTextBytes: number; retainedCandidateBlocks: number } {
  const candidates = [arbitration.native, arbitration.ocr].filter(
    (candidate): candidate is NonNullable<typeof arbitration.ocr> | typeof arbitration.native => candidate !== null,
  );
  const retainedCandidateTextBytes = currentTextBytes + candidates.reduce(
    (total, candidate) => total + Buffer.byteLength(candidate.raw, "utf8"),
    0,
  );
  const retainedCandidateBlocks = currentBlocks + candidates.reduce((total, candidate) => total + candidate.blocks.length, 0);
  if (retainedCandidateTextBytes > TEXTBOOK_RESOURCE_LIMITS.textBytesPerDocument) {
    throw new TextbookResourceLimitError("textBytesPerDocument");
  }
  if (retainedCandidateBlocks > TEXTBOOK_RESOURCE_LIMITS.blocksPerDocument) {
    throw new TextbookResourceLimitError("blocksPerDocument");
  }
  return { retainedCandidateTextBytes, retainedCandidateBlocks };
}

async function extractPages(pdf: Buffer, extractor: typeof extractPdfPages, signal?: AbortSignal) {
  try {
    return await extractor(pdf, { signal });
  } catch (error) {
    if (error instanceof TextbookResourceLimitError) {
      throw new TextbookIngestError("resource_limit_exceeded", { cause: error });
    }
    const code = isInvalidPdfError(error) ? "invalid_pdf" : "page_extract_failed";
    throw new TextbookIngestError(code, { cause: error });
  }
}

async function uploadImmutableRenderedPage(
  storagePath: string,
  image: Buffer,
  service: SupabaseClient,
): Promise<void> {
  const uploaded = await service.storage.from(TEXTBOOK_BUCKET).upload(storagePath, image, {
    contentType: "image/png",
    upsert: false,
  });
  if (!uploaded.error) return;
  if (!isStorageDuplicate(uploaded.error)) throw uploaded.error;

  const info = await service.storage.from(TEXTBOOK_BUCKET).info(storagePath);
  if (info.error || !info.data) throw info.error ?? uploaded.error;
  if (info.data.contentType !== "image/png" || info.data.size !== image.byteLength) {
    throw new Error("rendered_image_conflict");
  }
  const existing = await service.storage.from(TEXTBOOK_BUCKET).download(storagePath);
  if (existing.error || !existing.data) throw existing.error ?? uploaded.error;
  const existingBytes = Buffer.from(await existing.data.arrayBuffer());
  const existingHash = createHash("sha256").update(existingBytes).digest("hex");
  const expectedHash = createHash("sha256").update(image).digest("hex");
  if (existingHash !== expectedHash) {
    throw new Error("rendered_image_conflict");
  }
}

async function ensureOcrImageUploadAllowed(service: SupabaseClient): Promise<void> {
  const bucket = await service.storage.getBucket(TEXTBOOK_BUCKET);
  if (bucket.error || !bucket.data) throw new TextbookIngestError("persist_failed", { cause: bucket.error });
  if (bucket.data.public !== false) throw new TextbookIngestError("persist_failed");
  const allowed = [...(bucket.data.allowed_mime_types ?? [])].sort();
  if (allowed.length !== 2 || allowed[0] !== "application/pdf" || allowed[1] !== "image/png") {
    throw new TextbookIngestError("persist_failed");
  }
}

async function assertPrivateTextbookBucket(service: SupabaseClient): Promise<void> {
  const bucket = await service.storage.getBucket(TEXTBOOK_BUCKET);
  if (bucket.error || !bucket.data || bucket.data.public !== false) {
    throw bucket.error ?? new Error("textbook_bucket_not_private");
  }
}

async function reserveRenderedPage(
  scope: ClaimedRun,
  pageId: string,
  storagePath: string,
  sizeBytes: number,
  contentSha256: string,
): Promise<void> {
  await withTransaction(async (client) => {
    const owned = await client.query(
      `select id from textbook_ingestion_runs
        where id = $1 and file_id = $2 and status = 'processing' and lease_token = $3
        for update`,
      [scope.ingestionRunId, scope.fileId, scope.leaseToken],
    );
    if (owned.rowCount !== 1) throw new TextbookIngestError("persist_failed");
    await client.query(
      `select pg_catalog.pg_advisory_xact_lock(
                pg_catalog.hashtextextended('textbooks:' || $1::text, 0)
              )`,
      [storagePath],
    );
    const reserved = await client.query(
      `insert into textbook_storage_objects
         (object_name, owner_kind, owner_id, edition_id, ingestion_run_id, mime_type,
          size_bytes, content_sha256, state, pending_expires_at)
       values ($1, 'page', $2, $3, $4, 'image/png', $5, $6, 'pending', clock_timestamp() + interval '24 hours')
       on conflict (object_name) do update set updated_at = clock_timestamp()
       where textbook_storage_objects.owner_kind = 'page'
         and textbook_storage_objects.owner_id = excluded.owner_id
         and textbook_storage_objects.edition_id = excluded.edition_id
         and textbook_storage_objects.ingestion_run_id = excluded.ingestion_run_id
         and textbook_storage_objects.mime_type = excluded.mime_type
         and textbook_storage_objects.size_bytes = excluded.size_bytes
         and textbook_storage_objects.content_sha256 = excluded.content_sha256
         and textbook_storage_objects.state = 'pending'
       returning owner_id`,
      [storagePath, pageId, scope.editionId, scope.ingestionRunId, sizeBytes, contentSha256],
    );
    if (reserved.rowCount !== 1) throw new TextbookIngestError("persist_failed");
  });
}

async function verifyRenderedPageUnderLock(
  client: PoolClient,
  scope: ClaimedRun,
  page: ProcessedPage,
  service: SupabaseClient,
): Promise<void> {
  if (!page.renderedImagePath) return;
  await client.query(
    `select pg_catalog.pg_advisory_xact_lock(
              pg_catalog.hashtextextended('textbooks:' || $1::text, 0)
            )`,
    [page.renderedImagePath],
  );
  const exactOwner = await client.query(
    `select 1 from textbook_storage_objects
      where object_name = $1 and owner_kind = 'page' and owner_id = $2
        and edition_id = $3 and ingestion_run_id = $4 and mime_type = 'image/png'
        and size_bytes = $5 and content_sha256 = $6 and state = 'pending'
      for update`,
    [page.renderedImagePath, page.id, scope.editionId, scope.ingestionRunId,
      page.renderedImageSizeBytes, page.renderedImageSha256],
  );
  if (exactOwner.rowCount !== 1) throw new TextbookIngestError("persist_failed");
  const info = await service.storage.from(TEXTBOOK_BUCKET).info(page.renderedImagePath);
  if (info.error || !info.data || info.data.contentType !== "image/png"
    || info.data.size !== page.renderedImageSizeBytes) throw new TextbookIngestError("persist_failed");
  const downloaded = await service.storage.from(TEXTBOOK_BUCKET).download(page.renderedImagePath);
  if (downloaded.error || !downloaded.data) throw new TextbookIngestError("persist_failed");
  const bytes = Buffer.from(await downloaded.data.arrayBuffer());
  if (createHash("sha256").update(bytes).digest("hex") !== page.renderedImageSha256) {
    throw new TextbookIngestError("persist_failed");
  }
}

async function persistReviewCandidate(
  scope: ClaimedRun,
  pages: ProcessedPage[],
  units: ProposedTextbookUnit[],
  actualSha256: string,
  actualSizeBytes: number,
  service: SupabaseClient,
): Promise<void> {
  try {
    await withTransaction(async (client) => {
      const locked = await lockOwnedProcessingRun(client, scope);
      if (!locked) throw new TextbookIngestError("persist_failed");

      const unitState = await client.query<{ machineUnitCount: number; reviewedUnitCount: number }>(
        `select count(*) filter (where review_status = 'machine')::int as "machineUnitCount",
                count(*) filter (where review_status = 'reviewed')::int as "reviewedUnitCount"
           from textbook_units
          where edition_id = $1 and ingestion_run_id = $2`,
        [scope.editionId, scope.ingestionRunId],
      );
      const reviewedUnitCount = unitState.rows[0]?.reviewedUnitCount ?? 0;
      let machineUnitCount = unitState.rows[0]?.machineUnitCount ?? 0;
      if (reviewedUnitCount > 0) throw new TextbookIngestError("persist_failed");
      // Structure is a review-only convenience layer. OCR/PDF headings can be
      // malformed (for example, a child heading landing outside its inferred
      // parent range); retain the source pages and make the structure explicit
      // review work rather than failing the entire SGK import.
      const machineProposalSkipped = !isPersistableMachineProposal(units);
      if (!machineProposalSkipped) {
        await client.query(
          `delete from textbook_units
            where edition_id = $1 and ingestion_run_id = $2 and review_status = 'machine'`,
          [scope.editionId, scope.ingestionRunId],
        );
        const unitIds = new Map<string, string>();
        const orderedUnits = [...units].sort((left, right) => left.depth - right.depth || left.sortOrder - right.sortOrder || left.path.localeCompare(right.path));
        for (const unit of orderedUnits) {
          const parentId = unit.parentClientKey ? unitIds.get(unit.parentClientKey) : null;
          if (unit.parentClientKey && !parentId) throw new TextbookIngestError("persist_failed");
          const id = await insertUnit(client, scope, unit, parentId ?? null);
          unitIds.set(unit.clientKey, id);
        }
        machineUnitCount = units.length;
      }
      await client.query(`delete from textbook_pages where edition_id = $1 and file_id = $2 and ingestion_run_id = $3`, [scope.editionId, scope.fileId, scope.ingestionRunId]);

      for (const page of pages) {
        await verifyRenderedPageUnderLock(client, scope, page, service);
        await insertPage(client, scope, page);
      }

      const ocrPageCount = pages.filter((page) => page.ocrUsed).length;
      const textLayerPageCount = pages.length - ocrPageCount;
      await client.query(
        `update textbook_files
            set page_count = $2, has_text_layer = $3, extraction_status = 'ready',
                current_ingestion_run_id = $4, error_code = null
          where id = $1`,
        [scope.fileId, pages.length, textLayerPageCount > 0, scope.ingestionRunId],
      );
      const completed = await client.query(
        `update textbook_ingestion_runs
            set status = 'review', stage = 'structure_review', error_code = null, completed_at = null,
                lease_token = null, lease_expires_at = null,
                metrics = jsonb_build_object(
                  'verified_sha256', $2::text,
                  'verified_size_bytes', $3::bigint,
                  'page_count', $4::int,
                  'text_layer_page_count', $5::int,
                  'ocr_page_count', $6::int,
                  'machine_unit_count', $7::int,
                  'reviewed_unit_count', $8::int,
                  'proposed_machine_unit_count', $9::int,
                  'machine_proposal_skipped', $10::boolean,
                  'pipeline_version', $11::text
                )
          where id = $1 and lease_token = $12`,
        [
          scope.ingestionRunId,
          actualSha256,
          actualSizeBytes,
          pages.length,
          textLayerPageCount,
          ocrPageCount,
          machineUnitCount,
          reviewedUnitCount,
          units.length,
          machineProposalSkipped,
          PIPELINE_VERSION,
          scope.leaseToken,
        ],
      );
      if (completed.rowCount !== 1) throw new TextbookIngestError("persist_failed");
      await client.query(
        `update textbook_editions
            set content_status = 'processing', active_ingestion_run_id = $2
          where id = $1`,
        [scope.editionId, scope.ingestionRunId],
      );
    });
  } catch (error) {
    if (error instanceof TextbookIngestError) throw error;
    throw new TextbookIngestError("persist_failed", { cause: error });
  }
}

async function lockOwnedProcessingRun(client: PoolClient, scope: ClaimedRun): Promise<boolean> {
  const result = await client.query<{ id: string }>(
    `select run.id
       from textbook_ingestion_runs run
       join textbook_files file on file.id = run.file_id
       join textbook_editions edition on edition.id = file.edition_id
      where run.id = $1 and file.id = $2 and edition.id = $3
        and run.status = 'processing' and run.lease_token = $4
        and file.current_ingestion_run_id = run.id
        and edition.active_ingestion_run_id = run.id
      for update of edition, file, run`,
    [scope.ingestionRunId, scope.fileId, scope.editionId, scope.leaseToken],
  );
  return result.rows.length === 1;
}

async function insertPage(client: PoolClient, scope: ClaimedRun, page: ProcessedPage): Promise<void> {
  await client.query(
    `insert into textbook_pages
       (id, edition_id, file_id, ingestion_run_id, pdf_page_number, raw_text, normalized_text, layout,
        ocr_used, ocr_confidence, rendered_image_path, rendered_image_size_bytes,
        rendered_image_sha256, content_hash)
     values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12, $13, $14)`,
    [
      page.id,
      scope.editionId,
      scope.fileId,
      scope.ingestionRunId,
      page.pdfPageNumber,
      page.rawText,
      page.normalizedText,
      JSON.stringify(page.layout),
      page.ocrUsed,
      page.ocrConfidence,
      page.renderedImagePath,
      page.renderedImageSizeBytes,
      page.renderedImageSha256,
      page.contentHash,
    ],
  );
}

async function insertUnit(
  client: PoolClient,
  scope: ClaimedRun,
  unit: ProposedTextbookUnit,
  parentId: string | null,
): Promise<string> {
  const contentHash = createHash("sha256")
    .update(
      JSON.stringify({
        pipelineVersion: PIPELINE_VERSION,
        ingestionRunId: scope.ingestionRunId,
        parentClientKey: unit.parentClientKey,
        unitType: unit.unitType,
        code: unit.code,
        title: unit.title,
        pageStart: unit.pageStart,
        pageEnd: unit.pageEnd,
        path: unit.path,
        provenance: unit.provenance,
      }),
    )
    .digest("hex");
  const inserted = await client.query<{ id: string }>(
    `insert into textbook_units
       (edition_id, ingestion_run_id, parent_id, unit_type, code, title, page_start, page_end, path,
        depth, sort_order, review_status, provenance, confidence, ambiguity, content_hash)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'machine', $12::jsonb, $13, $14, $15)
     returning id`,
    [
      scope.editionId,
      scope.ingestionRunId,
      parentId,
      unit.unitType,
      unit.code,
      unit.title,
      unit.pageStart,
      unit.pageEnd,
      unit.path,
      unit.depth,
      unit.sortOrder,
      JSON.stringify(unit.provenance),
      unit.confidence,
      unit.ambiguous,
      contentHash,
    ],
  );
  const id = inserted.rows[0]?.id;
  if (!id) throw new TextbookIngestError("persist_failed");
  return id;
}

async function markFailed(
  scope: ClaimedRun,
  errorCode: TextbookIngestErrorCode,
  failureMetrics: FailureMetrics,
): Promise<void> {
  await withTransaction(async (client) => {
    const locked = await client.query<{
      activeIngestionRunId: string | null;
      currentIngestionRunId: string | null;
      ingestAttemptCount: number;
    }>(
      `select edition.active_ingestion_run_id as "activeIngestionRunId",
              file.current_ingestion_run_id as "currentIngestionRunId",
              run.ingest_attempt_count as "ingestAttemptCount"
         from textbook_ingestion_runs run
         join textbook_files file on file.id = run.file_id
         join textbook_editions edition on edition.id = file.edition_id
        where run.id = $1 and file.id = $2 and edition.id = $3
        for update of edition, file, run`,
      [scope.ingestionRunId, scope.fileId, scope.editionId],
    );
    const row = locked.rows[0];
    if (!row) return;
    const terminal = isTextbookPermanentFailureCode(errorCode)
      || row.ingestAttemptCount >= MAX_PROCESSING_ATTEMPTS;
    const durableErrorCode = terminal && !isTextbookPermanentFailureCode(errorCode)
      ? "attempts_exhausted"
      : errorCode;

    const failedRun = await client.query(
      `update textbook_ingestion_runs
          set status = 'failed', stage = 'failed', error_code = $2, completed_at = clock_timestamp(),
              lease_token = null, lease_expires_at = null,
              metrics = coalesce(metrics, '{}'::jsonb)
                || jsonb_strip_nulls(jsonb_build_object(
                  'actual_sha256', $3::text,
                  'actual_size_bytes', $4::bigint,
                  'last_error_code', case when $6::boolean then $7::text else null end
                ))
        where id = $1 and status = 'processing' and lease_token = $5
        returning id`,
      [scope.ingestionRunId, durableErrorCode, failureMetrics.actualSha256 ?? null, failureMetrics.actualSizeBytes ?? null, scope.leaseToken, durableErrorCode === "attempts_exhausted", errorCode],
    );
    if (failedRun.rowCount !== 1) return;
    if (row.currentIngestionRunId === scope.ingestionRunId) {
      await client.query(
        `update textbook_files set extraction_status = 'failed', error_code = $2 where id = $1`,
        [scope.fileId, durableErrorCode],
      );
    }
    if (row.activeIngestionRunId === scope.ingestionRunId) {
      await client.query(
        `update textbook_editions set content_status = 'failed' where id = $1`,
        [scope.editionId],
      );
    }
    if (terminal) {
      await client.query(
        `update textbook_job_outbox
            set status = 'failed', last_error_code = $2,
                lock_token = null, locked_until = null
          where ingestion_run_id = $1 and job_kind = 'ingest'`,
        [scope.ingestionRunId, durableErrorCode],
      );
    }
  });
}

function startLeaseHeartbeat(scope: ClaimedRun): () => void {
  let stopped = false;
  let inFlight = false;
  const timer = setInterval(() => {
    if (stopped || inFlight) return;
    inFlight = true;
    heartbeatLease(scope)
      .catch((error: unknown) => console.error("textbook_ingest_heartbeat_failed", error))
      .finally(() => { inFlight = false; });
  }, HEARTBEAT_INTERVAL_MS);
  timer.unref();
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

async function heartbeatLease(scope: ClaimedRun): Promise<void> {
  await withTransaction(async (client) => {
    await client.query(
      `update textbook_ingestion_runs
          set heartbeat_at = clock_timestamp(),
              lease_expires_at = clock_timestamp() + ($3::int * interval '1 millisecond')
        where id = $1 and status = 'processing' and lease_token = $2`,
      [scope.ingestionRunId, scope.leaseToken, PROCESSING_LEASE_MS],
    );
  });
}

async function withTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new TextbookIngestError("persist_failed");
  const isLocal = /localhost|127\.0\.0\.1/u.test(connectionString);
  const client = new pg.Client({ connectionString, ssl: isLocal ? undefined : { rejectUnauthorized: false } });
  await client.connect();
  try {
    await client.query("begin");
    const result = await work(client as PoolClient);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

async function runStage<T>(code: TextbookIngestErrorCode, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof TextbookIngestError) throw error;
    if (error instanceof TextbookResourceLimitError) {
      throw new TextbookIngestError("resource_limit_exceeded", { cause: error });
    }
    throw new TextbookIngestError(code, { cause: error });
  }
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw signal.reason ?? new Error("textbook_ingest_aborted");
}

function normalizeFailure(error: unknown): TextbookIngestError {
  if (error instanceof TextbookIngestError) return error;
  return new TextbookIngestError("persist_failed", { cause: error });
}

function readFailureMetrics(error: unknown): FailureMetrics {
  if (!(error instanceof TextbookIngestError) || error.code !== "checksum_mismatch") return {};
  const cause = readRecord(error.cause);
  return {
    actualSha256: typeof cause.actualSha256 === "string" ? cause.actualSha256 : undefined,
    actualSizeBytes: typeof cause.actualSizeBytes === "number" ? cause.actualSizeBytes : undefined,
  };
}

function normalizeText(text: string): string {
  return text.normalize("NFC").trim().replace(/\s+/gu, " ");
}

function readRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function readInteger(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0;
}

function isInvalidPdfError(error: unknown): boolean {
  if (error instanceof Error && error.name === "InvalidPDFException") return true;
  const message = error instanceof Error ? error.message : String(error);
  return /invalid pdf|pdf structure|xref|trailer|header signature|end-of-file/iu.test(message);
}

function isStorageDuplicate(error: unknown): boolean {
  const candidate = readRecord(error);
  return candidate.error === "Duplicate"
    || candidate.status === 409
    || candidate.statusCode === "409"
    || /duplicate|already exists/iu.test(typeof candidate.message === "string" ? candidate.message : "");
}
