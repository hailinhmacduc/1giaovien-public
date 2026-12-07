import pg from "pg";

import {
  claimSystemCertificationJob,
  completeSystemCertification,
  failSystemCertificationJob,
  heartbeatSystemCertificationJob,
  type CertificationSourceSnapshot,
} from "@soanday/db";
import {
  SYSTEM_CERTIFICATION_VERSION,
  parseCertifyTextbookLessonJob,
  type CertifyTextbookLessonJob,
} from "@soanday/domain";

import {
  buildSystemEvidence,
  type SystemEvidenceChunkInput,
  type SystemEvidencePage,
  type SystemEvidenceValidationInput,
} from "../textbooks/system-evidence.js";

type EvidenceInput = Parameters<typeof buildSystemEvidence>[0];

export type CertifyTextbookLessonResult =
  | { status: "certified"; certificationHash: string; capabilities: string[] }
  | { status: "skipped"; reasonCode: "already_completed" | "already_terminal" };

export type CertifyTextbookLessonOptions = {
  connectionString?: string;
  connectionConfig?: pg.ClientConfig;
  heartbeatIntervalMs?: number;
  verifySession?: (client: pg.Client) => Promise<void>;
  loadEvidence?: typeof loadClaimedSystemEvidence;
  afterComplete?: (client: pg.Client, source: CertificationSourceSnapshot) => Promise<void>;
};

export async function loadClaimedSystemEvidence(
  client: pg.Client,
  source: CertificationSourceSnapshot,
): Promise<EvidenceInput> {
  const pages = await client.query<SystemEvidencePage>(
    `select page.id, page.pdf_page_number as "pageNumber", page.content_hash as "contentHash",
            page.rendered_image_sha256 as "renderedImageSha256"
       from public.textbook_pages page
      where page.edition_id=$1 and page.file_id=$2 and page.ingestion_run_id=$3
        and page.pdf_page_number between $4 and $5
      order by page.pdf_page_number, page.id`,
    [source.editionId, source.fileId, source.ingestionRunId, source.pageStart, source.pageEnd],
  );
  assertCompletePhysicalRange(pages.rows, source.pageStart, source.pageEnd);

  const chunks = await client.query<Omit<SystemEvidenceChunkInput, "sourceFingerprint"> & {
    canonicalAlias: Omit<NonNullable<SystemEvidenceChunkInput["canonicalAlias"]>, "sourceFingerprint"> | null;
  }>(
    `select chunk.id, chunk.preparation_run_id as "preparationRunId",
            chunk.source_page_id as "sourcePageId",
            chunk.source_page_content_hash as "sourcePageContentHash",
            chunk.content_hash as "contentHash", chunk.content,
            chunk.quality_status as "qualityStatus", chunk.quality_reasons as "qualityReasons",
            chunk.retrieval_eligible as "retrievalEligible",
            chunk.duplicate_of_chunk_index as "duplicateOfChunkIndex",
            case when chunk.duplicate_of_chunk_index is null then null else jsonb_build_object(
              'preparedChunkId', canonical_chunk.id,
              'preparationRunId', canonical_chunk.preparation_run_id,
              'sourcePageId', canonical_chunk.source_page_id,
              'sourcePageContentHash', canonical_chunk.source_page_content_hash,
              'currentPageContentHash', canonical_page.content_hash,
              'chunkIndex', canonical_chunk.chunk_index,
              'contentHash', canonical_chunk.content_hash,
              'content', canonical_chunk.content,
              'qualityStatus', canonical_chunk.quality_status,
              'qualityReasons', canonical_chunk.quality_reasons,
              'retrievalEligible', canonical_chunk.retrieval_eligible,
              'duplicateOfChunkIndex', canonical_chunk.duplicate_of_chunk_index
            ) end as "canonicalAlias"
       from public.textbook_ai_prepared_chunks chunk
       join public.textbook_pages page on page.id=chunk.source_page_id
       left join public.textbook_ai_prepared_chunks canonical_chunk
         on canonical_chunk.preparation_run_id=chunk.preparation_run_id
        and canonical_chunk.chunk_index=chunk.duplicate_of_chunk_index
       left join public.textbook_pages canonical_page
         on canonical_page.id=canonical_chunk.source_page_id
        and canonical_page.edition_id=$2 and canonical_page.file_id=$3
        and canonical_page.ingestion_run_id=$4
      where chunk.preparation_run_id=$1 and page.edition_id=$2 and page.file_id=$3
        and page.ingestion_run_id=$4 and page.pdf_page_number between $5 and $6
      order by chunk.chunk_index, chunk.id`,
    [source.preparationRunId, source.editionId, source.fileId, source.ingestionRunId,
      source.pageStart, source.pageEnd],
  );
  const validations = await client.query<SystemEvidenceValidationInput>(
    `select validation.id, validation.page_id as "pageId",
            validation.validation_version as "validationVersion",
            validation.source_page_content_hash as "sourcePageContentHash",
            validation.source_rendered_image_sha256 as "sourceRenderedImageSha256",
            validation.status, validation.validation_hash as "validationHash", validation.assets
       from public.textbook_machine_visual_validations validation
       join public.textbook_pages page on page.id=validation.page_id
      where page.edition_id=$1 and page.file_id=$2 and page.ingestion_run_id=$3
        and page.pdf_page_number between $4 and $5
      order by validation.page_id, validation.validation_version, validation.id`,
    [source.editionId, source.fileId, source.ingestionRunId, source.pageStart, source.pageEnd],
  );

  return {
    expected: {
      preparationRunId: source.preparationRunId,
      sourceFingerprint: source.sourceFingerprint,
    },
    pages: pages.rows,
    chunks: chunks.rows.map((chunk) => ({
      ...chunk,
      sourceFingerprint: source.sourceFingerprint,
      ...(chunk.canonicalAlias ? {
        canonicalAlias: { ...chunk.canonicalAlias, sourceFingerprint: source.sourceFingerprint },
      } : { canonicalAlias: undefined }),
    })),
    validations: validations.rows,
  };
}

export async function runCertifyTextbookLesson(
  input: CertifyTextbookLessonJob,
  options: CertifyTextbookLessonOptions = {},
): Promise<CertifyTextbookLessonResult> {
  const payload = parseCertifyTextbookLessonJob(input);
  if (options.connectionString && options.connectionConfig) throw new Error("database_configuration_ambiguous");
  const connectionString = options.connectionString ?? process.env.DATABASE_URL;
  const connectionConfig = options.connectionConfig
    ?? (connectionString ? { connectionString } : undefined);
  if (!connectionConfig) throw new Error("database_unavailable");
  const operation = new pg.Client(connectionConfig);
  const heartbeat = new pg.Client(connectionConfig);
  // node-postgres requires an error listener for connection-level errors that
  // arrive while no query promise is pending. Query failures still reject at
  // their call sites; this listener only prevents an out-of-band process crash.
  operation.on("error", () => undefined);
  heartbeat.on("error", () => undefined);
  let operationConnected = false;
  let heartbeatConnected = false;
  let source: CertificationSourceSnapshot | undefined;
  let leaseHeartbeat: LeaseHeartbeat | undefined;
  try {
    await operation.connect();
    operationConnected = true;
    if (options.verifySession) await options.verifySession(operation);
    await heartbeat.connect();
    heartbeatConnected = true;
    if (options.verifySession) await options.verifySession(heartbeat);
    const claimed = await claimSystemCertificationJob(operation, payload);
    if (claimed.status === "idempotent") {
      return { status: "skipped", reasonCode: claimed.reasonCode };
    }
    if (claimed.status === "retryable" || claimed.status === "not_owner") {
      throw new Error(claimed.reasonCode);
    }
    source = claimed.source;
    leaseHeartbeat = startLeaseHeartbeat(
      heartbeat,
      source,
      options.heartbeatIntervalMs ?? 60_000,
    );
    const evidenceInput = await (options.loadEvidence ?? loadClaimedSystemEvidence)(operation, source);
    const evidence = buildSystemEvidence(evidenceInput);
    if (!evidence.capabilities.includes("text") || evidence.chunks.length === 0) {
      throw new Error("trusted_text_missing");
    }
    const textPageIds = new Set(evidence.chunks
      .filter((chunk) => chunk.evidenceKind === "text")
      .map((chunk) => chunk.sourcePageId));
    const completed = await completeSystemCertification(operation, {
      source,
      pages: evidenceInput.pages.map((page) => ({
        pageId: page.id,
        pageNumber: page.pageNumber,
        contentHash: page.contentHash,
        renderedImageSha256: page.renderedImageSha256,
        capabilities: textPageIds.has(page.id) ? ["text"] : [],
      })),
      chunks: evidence.chunks,
      assets: evidence.assets,
      capabilities: evidence.capabilities,
      qualityReport: {
        certificationVersion: SYSTEM_CERTIFICATION_VERSION,
        trustedTextChunks: evidence.chunks.filter((chunk) => chunk.evidenceKind === "text").length,
        acceptedAssets: evidence.assets.length,
        blockedReasons: evidence.blockedReasons,
      },
    });
    await options.afterComplete?.(operation, source);
    await leaseHeartbeat.stop({ ignoreCompletionFence: true });
    leaseHeartbeat = undefined;
    return {
      status: "certified",
      certificationHash: completed.certificationHash,
      capabilities: completed.capabilities,
    };
  } catch (error) {
    await leaseHeartbeat?.stop().catch(() => undefined);
    const code = stableCertificationError(error);
    if (source && !NON_OWNER_FAILURE_CODES.has(code)) {
      const retry = !TERMINAL_CODES.has(code);
      try {
        await failSystemCertificationJob(operation, source, code, { retry });
      } catch (failureError) {
        throw new Error(stableCertificationError(failureError));
      }
    }
    throw new Error(code);
  } finally {
    await Promise.allSettled([
      ...(operationConnected ? [operation.end()] : []),
      ...(heartbeatConnected ? [heartbeat.end()] : []),
    ]);
  }
}

const TERMINAL_CODES = new Set([
  "lesson_range_missing",
  "trusted_text_missing",
  "machine_evidence_invalid",
  "job_payload_mismatch",
  "job_missing",
]);

const NON_OWNER_FAILURE_CODES = new Set([
  "source_stale",
  "lease_lost",
  "job_payload_mismatch",
  "job_missing",
  "dispatch_not_visible",
  "already_processing",
]);

function assertCompletePhysicalRange(
  pages: SystemEvidencePage[],
  pageStart: number,
  pageEnd: number,
): void {
  const expectedCount = pageEnd - pageStart + 1;
  if (!Number.isSafeInteger(pageStart) || !Number.isSafeInteger(pageEnd)
    || pageStart < 1 || pageEnd < pageStart || pages.length !== expectedCount
    || pages.some((page, index) => page.pageNumber !== pageStart + index)) {
    throw new Error("lesson_range_missing");
  }
}

function stableCertificationError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? "certification_failed");
  if (/^operator_remote_(?:db_backend_(?:host|port|name|user)_mismatch|identity_readback_invalid)$/u.test(message)) {
    return message;
  }
  if (message === "dispatch_not_visible" || message === "already_processing"
    || message === "job_payload_mismatch" || message === "job_missing") return message;
  if (/source_changed|source_stale/iu.test(message)) return "source_stale";
  if (/lease_lost/iu.test(message)) return "lease_lost";
  if (TERMINAL_CODES.has(message)) return message;
  if (/invalid|malformed/iu.test(message)) return "machine_evidence_invalid";
  return "certification_transient_failure";
}

type LeaseHeartbeat = { stop(options?: { ignoreCompletionFence?: boolean }): Promise<void> };

function startLeaseHeartbeat(
  client: pg.Client,
  source: CertificationSourceSnapshot,
  intervalMs: number,
): LeaseHeartbeat {
  if (!Number.isInteger(intervalMs) || intervalMs < 10 || intervalMs > 120_000) {
    throw new Error("heartbeat_interval_invalid");
  }
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let current: Promise<void> | undefined;
  let failure: unknown;
  const schedule = (): void => {
    if (stopped) return;
    timer = setTimeout(() => {
      current = heartbeatSystemCertificationJob(client, source)
        .then(() => undefined)
        .catch((error: unknown) => { failure = error; })
        .finally(() => {
          current = undefined;
          schedule();
        });
    }, intervalMs);
    timer.unref();
  };
  schedule();
  return {
    async stop(options = {}) {
      stopped = true;
      if (timer) clearTimeout(timer);
      await current;
      if (failure) {
        const code = stableCertificationError(failure);
        if (!(options.ignoreCompletionFence && (code === "source_stale" || code === "lease_lost"))) {
          throw failure;
        }
      }
    },
  };
}
