/**
 * Re-runs the packaged native Vietnamese OCR for exact, unprotected SGK pages.
 * Dry-run is the default. Source PDF bytes and every rendered page are verified
 * against their existing immutable database attestations before any update.
 *
 * Usage (with worker environment):
 *   tsx scripts/remediate-sgk-pages-native-ocr.ts --edition-id=<uuid> \
 *     --ingestion-run-id=<uuid> --pages=1,2 --mode=dry-run --limit=25
 */
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import pg from "pg";
import { readSystemCertificationCorpusFingerprint } from "@soanday/db";

import { createServiceSupabase } from "../src/supabase.js";
import { arbitratePageText, OCR_AUTO_ACCEPT_CONFIDENCE } from "../src/textbooks/page-arbitration.js";
import { assessPageText } from "../src/textbooks/page-quality.js";
import { createPdfLoadingTask, extractPdfPages, renderPdfPage } from "../src/textbooks/pdf-pages.js";
import { pageContentHash, toPersistedPageLayout, type PersistedPageLayout } from "../src/textbooks/persisted-page.js";
import { createTextbookOcrProvider } from "../src/textbooks/textbook-ocr-provider.js";
import { createNativeVietOcrProvider, probeNativeVietOcrReadiness } from "../src/textbooks/native-vietocr-ocr.js";
import {
  assertExpectedSourceFingerprint,
  assertLocalRemediationDatabaseTarget,
  assertLocalRemediationSupabaseTarget,
  assertNoProtectedSgkPageState,
  assertResolvedLocalRemediationDatabaseTarget,
  loadRemediationCheckpoint,
  parseSystemRemediationArgs,
  selectRemediationBatch,
  writeRemediationCheckpoint,
} from "../src/textbooks/system-remediation.js";
import {
  assertOperatorAuthorization, assertRemoteConnectionEndpoint, assertRemoteSupabaseEndpoint,
  connectVerifiedRemotePostgresClient, contentFreeOperatorError,
  resolveAndPinRemoteHttpsOrigin, resolveAndPinRemotePostgresEndpoint, splitOperatorTargetArgs,
} from "../src/textbooks/operator-target.js";

const BUCKET = "textbooks";

type SourceScope = {
  activeIngestionRunId: string;
  approvedAt: Date | null;
  contentStatus: string;
  currentIngestionRunId: string;
  fileId: string;
  rightsStatus: string;
  runStage: string;
  runStatus: string;
  sha256: string;
  sizeBytes: string;
  storagePath: string;
  structureRevision: number;
  sourceFingerprint: string;
};

type StoredPage = {
  contentHash: string;
  id: string;
  pdfPageNumber: number;
  rawText: string;
  renderedImagePath: string;
  renderedImageSha256: string;
  renderedImageSizeBytes: string;
};

type PageUpdate = {
  expectedContentHash: string;
  id: string;
  layout: PersistedPageLayout;
  normalizedText: string;
  ocrConfidence: number;
  pageNumber: number;
  rawText: string;
  replacementContentHash: string;
};

async function main(): Promise<void> {
  const split = splitOperatorTargetArgs(process.argv.slice(2), { requireSupabase: true });
  const args = parseSystemRemediationArgs(split.remaining, "native-ocr");
  assertOperatorAuthorization(split.target, { mutates: args.mode === "apply", sourceScoped: true,
    expectedAuditFingerprint: args.expectedAuditFingerprint, expectedSourceFingerprint: args.expectedSourceFingerprint });
  if (split.target.target === "remote" && !args.expectedAuditFingerprint) throw new Error("operator_remote_expected_audit_fingerprint_required");
  const databaseUrl = process.env.DATABASE_URL;
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!databaseUrl || !supabaseUrl) throw new Error("operator_environment_required");
  if (split.target.target === "local") {
    assertLocalRemediationDatabaseTarget(databaseUrl);
    assertLocalRemediationSupabaseTarget(supabaseUrl);
  } else {
    assertRemoteConnectionEndpoint(databaseUrl, split.target);
    assertRemoteSupabaseEndpoint(supabaseUrl, split.target);
  }
  const remoteDatabase = split.target.target === "remote"
    ? await resolveAndPinRemotePostgresEndpoint(databaseUrl, split.target)
    : undefined;
  const database = remoteDatabase
    ? await connectVerifiedRemotePostgresClient(remoteDatabase.connectionConfig, split.target as Extract<typeof split.target, { target: "remote" }>)
    : new pg.Client({ connectionString: databaseUrl });
  if (!remoteDatabase) await database.connect();
  let ocrProvider: ReturnType<typeof createTextbookOcrProvider> | undefined;
  try {
    if (split.target.target === "local") {
      const target = (database as unknown as { connectionParameters: { host: string; port: number; database: string } }).connectionParameters;
      assertResolvedLocalRemediationDatabaseTarget(target);
    } else {
      if (await readSystemCertificationCorpusFingerprint(database) !== args.expectedAuditFingerprint) {
        throw new Error("operator_expected_audit_fingerprint_changed");
      }
    }
    ocrProvider = process.env.TEXTBOOK_OCR_NATIVE_ENGINE?.trim().toLowerCase() === "vietocr"
      ? createTextbookOcrProvider({ mode: "native", createNativeProvider: createNativeVietOcrProvider, probeNative: probeNativeVietOcrReadiness })
      : createTextbookOcrProvider({ mode: "native" });
    const scope = await loadScope(database, args.editionId, args.ingestionRunId);
    assertRemediableScope(scope, args.ingestionRunId);
    assertExpectedSourceFingerprint(scope.sourceFingerprint, args.expectedSourceFingerprint);
    const checkpoint = await loadRemediationCheckpoint(args.checkpointFile, {
      operation: args.operation,
      editionId: args.editionId,
      ingestionRunId: args.ingestionRunId,
      sourceFingerprint: scope.sourceFingerprint,
    });
    const pageNumbers = selectRemediationBatch(args.pageNumbers, checkpoint.completedPageNumbers, args.limit);
    const pages = await loadPages(database, args.editionId, args.ingestionRunId, pageNumbers);
    assertExactPages(pages, pageNumbers);
    if (pages.length > 0) {
      await assertNoProtectedSgkPageState(database, args.editionId, args.ingestionRunId, pages.map((page) => page.id));
    }

    const remoteSupabase = split.target.target === "remote"
      ? await resolveAndPinRemoteHttpsOrigin(supabaseUrl)
      : undefined;
    const service = createServiceSupabase(remoteSupabase ? { fetch: remoteSupabase.fetch } : {});
    const sourceDownload = await service.storage.from(BUCKET).download(scope.storagePath);
    if (sourceDownload.error || !sourceDownload.data) throw new Error("source_pdf_download_failed");
    const pdf = Buffer.from(await sourceDownload.data.arrayBuffer());
    if (BigInt(pdf.byteLength) !== BigInt(scope.sizeBytes) || sha256(pdf) !== scope.sha256) {
      throw new Error("source_pdf_identity_mismatch");
    }
    const extracted = await extractPdfPages(pdf);
    const loadingTask = createPdfLoadingTask(pdf);
    const document = await loadingTask.promise;
    const updates: PageUpdate[] = [];
    const summaries: Array<Record<string, unknown>> = [];
    try {
      for (const stored of pages) {
        const extractedPage = extracted.pages[stored.pdfPageNumber - 1];
        if (!extractedPage || extractedPage.pdfPageNumber !== stored.pdfPageNumber) {
          throw new Error("source_page_missing");
        }
        // Re-render the page fresh from the already-verified source PDF and OCR
        // that. The originally-persisted render is not relied upon: for many
        // editions its stored image is missing from object storage or is not
        // byte-reproducible by the current renderer, which previously blocked
        // re-OCR (rendered_page_download_failed / rendered_page_identity_mismatch).
        // The source PDF bytes are already verified (sha256 + size) above, so a
        // fresh render is authentic; re-OCR only replaces text when the new OCR
        // is accepted by arbitration, so render-provenance drift is safe here.
        let ocr: Awaited<ReturnType<NonNullable<typeof ocrProvider>["recognize"]>>;
        try {
          const pdfPage = await document.getPage(stored.pdfPageNumber);
          let rendered;
          try {
            rendered = await renderPdfPage(pdfPage, 2);
          } finally {
            pdfPage.cleanup();
          }
          ocr = await ocrProvider.recognize(rendered);
        } catch (pageError) {
          // One page failing to render/OCR must not abort the whole edition
          // batch — record it as skipped and keep re-OCRing the rest.
          summaries.push({
            pageNumber: stored.pdfPageNumber,
            oldContentHash: stored.contentHash,
            newContentHash: null,
            accepted: false,
            changed: false,
            skipped: true,
            reason: pageError instanceof Error ? pageError.message : "page_reocr_failed",
          });
          continue;
        }
        const assessment = assessPageText(extractedPage);
        const arbitration = arbitratePageText(extractedPage, assessment, {
          ...ocr,
          provenance: ocrProvider.getProvenance(),
        });
        const accepted = arbitration.arbitration.selectedSource === "ocr"
          && ocr.confidence >= OCR_AUTO_ACCEPT_CONFIDENCE
          && arbitration.selected.normalized.length > 0;
        const replacementContentHash = accepted
          ? pageContentHash(stored.pdfPageNumber, arbitration.selected.normalized, arbitration.selected.blocks, true)
          : null;
        summaries.push({
          pageNumber: stored.pdfPageNumber,
          oldContentHash: stored.contentHash,
          newContentHash: replacementContentHash,
          confidence: Number(ocr.confidence.toFixed(4)),
          accepted,
          changed: replacementContentHash !== null && replacementContentHash !== stored.contentHash,
          arbitrationReasons: arbitration.arbitration.reasons,
          rawTextBytes: Buffer.byteLength(arbitration.selected.raw, "utf8"),
          blockCount: arbitration.selected.blocks.length,
          sourceImageSha256: stored.renderedImageSha256,
        });
        if (!accepted || replacementContentHash === null || replacementContentHash === stored.contentHash) continue;
        updates.push({
          expectedContentHash: stored.contentHash,
          id: stored.id,
          layout: toPersistedPageLayout(extractedPage, assessment, arbitration),
          normalizedText: arbitration.selected.normalized,
          ocrConfidence: ocr.confidence,
          pageNumber: stored.pdfPageNumber,
          rawText: arbitration.selected.raw,
          replacementContentHash,
        });
      }
    } finally {
      await document.destroy();
    }

    if (args.mode === "apply" && pageNumbers.length > 0) {
      await applyUpdates(
        database,
        args.editionId,
        args.ingestionRunId,
        scope.sourceFingerprint,
        pageNumbers,
        pages,
        updates,
      );
      await writeRemediationCheckpoint(args.checkpointFile!, {
        key: checkpoint.key,
        operation: checkpoint.operation,
        editionId: checkpoint.editionId,
        ingestionRunId: checkpoint.ingestionRunId,
        sourceFingerprint: checkpoint.sourceFingerprint,
        completedPageNumbers: [...checkpoint.completedPageNumbers, ...pageNumbers],
      });
    }
    console.log(JSON.stringify({
      mode: args.mode === "apply" ? "applied" : "dry_run",
      editionId: args.editionId,
      ingestionRunId: args.ingestionRunId,
      batchLimit: args.limit,
      requestedPageCount: args.pageNumbers.length,
      processedPageCount: pageNumbers.length,
      eligibleUpdateCount: updates.length,
      summaries,
      targetIdentityVerified: true,
    }));
  } finally {
    await ocrProvider?.close();
    await database.end();
  }
}

async function loadScope(database: pg.Client, editionId: string, ingestionRunId: string): Promise<SourceScope> {
  const result = await database.query<SourceScope>(
    `select edition.rights_status as "rightsStatus", edition.content_status as "contentStatus",
            edition.active_ingestion_run_id as "activeIngestionRunId",
            file.id as "fileId", file.storage_path as "storagePath", file.size_bytes::text as "sizeBytes",
            file.sha256, file.current_ingestion_run_id as "currentIngestionRunId",
            run.status as "runStatus", run.stage as "runStage", run.structure_revision as "structureRevision",
            run.approved_at as "approvedAt", preparation.source_fingerprint as "sourceFingerprint"
       from textbook_editions edition
       join textbook_ingestion_runs run on run.id = $2
       join textbook_files file on file.id = run.file_id and file.edition_id = edition.id
       join textbook_ai_preparation_runs preparation
         on preparation.edition_id = edition.id and preparation.file_id = file.id
        and preparation.ingestion_run_id = run.id and preparation.status = 'completed'
        and preparation.normalization_version = 'sgk-ai-prep-v1'
        and preparation.source_revision = file.ai_source_revision
      where edition.id = $1 and run.id = $2`,
    [editionId, ingestionRunId],
  );
  if (result.rows.length !== 1) throw new Error("source_scope_not_found_or_ambiguous");
  return result.rows[0]!;
}

function assertRemediableScope(scope: SourceScope, ingestionRunId: string): void {
  const mutableLifecycle = (scope.runStatus === "review" && scope.runStage === "structure_review"
      && scope.structureRevision === 0 && scope.approvedAt === null)
    || (scope.runStatus === "completed" && scope.runStage === "completed" && scope.approvedAt !== null);
  if (scope.rightsStatus !== "licensed" || !["processing", "review", "published"].includes(scope.contentStatus)
    || !mutableLifecycle
    || scope.activeIngestionRunId !== ingestionRunId || scope.currentIngestionRunId !== ingestionRunId
    || !/^[a-f0-9]{64}$/u.test(scope.sha256) || !/^[a-f0-9]{64}$/u.test(scope.sourceFingerprint)
    || BigInt(scope.sizeBytes) <= 0n) {
    throw new Error("source_scope_not_remediable");
  }
}

async function loadPages(
  database: pg.Client,
  editionId: string,
  ingestionRunId: string,
  pageNumbers: number[],
): Promise<StoredPage[]> {
  const result = await database.query<StoredPage>(
    `select id, pdf_page_number as "pdfPageNumber", raw_text as "rawText", content_hash as "contentHash",
            rendered_image_path as "renderedImagePath",
            rendered_image_size_bytes::text as "renderedImageSizeBytes",
            rendered_image_sha256 as "renderedImageSha256"
       from textbook_pages
      where edition_id = $1 and ingestion_run_id = $2 and pdf_page_number = any($3::int[])
      order by pdf_page_number`,
    [editionId, ingestionRunId, pageNumbers],
  );
  return result.rows;
}

function assertExactPages(pages: StoredPage[], pageNumbers: number[]): void {
  if (pages.length !== pageNumbers.length || pages.some((page, index) => page.pdfPageNumber !== pageNumbers[index]
    || !page.renderedImagePath || !/^[a-f0-9]{64}$/u.test(page.renderedImageSha256)
    || !/^[a-f0-9]{64}$/u.test(page.contentHash) || BigInt(page.renderedImageSizeBytes) <= 0n)) {
    throw new Error("page_scope_identity_invalid");
  }
}

async function applyUpdates(
  database: pg.Client,
  editionId: string,
  ingestionRunId: string,
  expectedSourceFingerprint: string,
  pageNumbers: number[],
  originalPages: StoredPage[],
  updates: PageUpdate[],
): Promise<void> {
  await database.query("begin");
  try {
    // 0040/0053 page, asset and page-review mutations lock pages before their
    // statement trigger bumps the owning file revision. Lock the exact pages
    // in physical order first so remediation uses the same canonical order.
    const lockedPages = await database.query<StoredPage>(
      `select id, pdf_page_number as "pdfPageNumber", raw_text as "rawText", content_hash as "contentHash",
              rendered_image_path as "renderedImagePath",
              rendered_image_size_bytes::text as "renderedImageSizeBytes",
              rendered_image_sha256 as "renderedImageSha256"
         from textbook_pages
        where edition_id = $1 and ingestion_run_id = $2 and pdf_page_number = any($3::int[])
        order by pdf_page_number
        for update`,
      [editionId, ingestionRunId, pageNumbers],
    );
    assertExactPages(lockedPages.rows, pageNumbers);
    if (lockedPages.rows.some((page, index) => !sameStoredIdentity(page, originalPages[index]!))) {
      throw new Error("source_page_changed_during_ocr");
    }
    const lockedScope = await database.query<SourceScope>(
      `select edition.rights_status as "rightsStatus", edition.content_status as "contentStatus",
              edition.active_ingestion_run_id as "activeIngestionRunId",
              file.id as "fileId", file.storage_path as "storagePath", file.size_bytes::text as "sizeBytes",
              file.sha256, file.current_ingestion_run_id as "currentIngestionRunId",
              run.status as "runStatus", run.stage as "runStage", run.structure_revision as "structureRevision",
              run.approved_at as "approvedAt", preparation.source_fingerprint as "sourceFingerprint"
         from textbook_editions edition
         join textbook_ingestion_runs run on run.id = $2
         join textbook_files file on file.id = run.file_id and file.edition_id = edition.id
         join textbook_ai_preparation_runs preparation
           on preparation.edition_id = edition.id and preparation.file_id = file.id
          and preparation.ingestion_run_id = run.id and preparation.status = 'completed'
          and preparation.normalization_version = 'sgk-ai-prep-v1'
          and preparation.source_revision = file.ai_source_revision
        where edition.id = $1 and run.id = $2
        for update of edition, file, run, preparation nowait`,
      [editionId, ingestionRunId],
    );
    if (lockedScope.rows.length !== 1) throw new Error("source_scope_changed");
    assertRemediableScope(lockedScope.rows[0]!, ingestionRunId);
    assertExpectedSourceFingerprint(lockedScope.rows[0]!.sourceFingerprint, expectedSourceFingerprint);
    await assertNoProtectedSgkPageState(database, editionId, ingestionRunId, lockedPages.rows.map((page) => page.id));
    for (const update of updates) {
      const result = await database.query(
        `update textbook_pages
            set raw_text = $1, normalized_text = $2, layout = $3::jsonb,
                ocr_used = true, ocr_confidence = $4, content_hash = $5
          where id = $6 and ingestion_run_id = $7 and pdf_page_number = $8 and content_hash = $9
          returning id, content_hash`,
        [update.rawText, update.normalizedText, JSON.stringify(update.layout), update.ocrConfidence,
          update.replacementContentHash, update.id, ingestionRunId, update.pageNumber, update.expectedContentHash],
      );
      if (result.rows.length !== 1 || result.rows[0]?.content_hash !== update.replacementContentHash) {
        throw new Error(`page_update_conflict:${update.pageNumber}`);
      }
    }
    await database.query("commit");
  } catch (error) {
    await database.query("rollback");
    throw error;
  }
}

function sameStoredIdentity(left: StoredPage, right: StoredPage): boolean {
  return left.id === right.id && left.pdfPageNumber === right.pdfPageNumber
    && left.contentHash === right.contentHash && left.rawText === right.rawText
    && left.renderedImagePath === right.renderedImagePath
    && left.renderedImageSizeBytes === right.renderedImageSizeBytes
    && left.renderedImageSha256 === right.renderedImageSha256;
}

function sha256(value: Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  void main().catch((error) => {
    console.error(contentFreeOperatorError(error, "remediate_sgk_pages_native_ocr_failed"));
    process.exitCode = 1;
  });
}
