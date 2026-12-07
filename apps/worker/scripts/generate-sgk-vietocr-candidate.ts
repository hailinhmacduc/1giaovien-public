/**
 * Builds one blue/green VietOCR generation beside the active SGK source,
 * certifies it under a session-scoped authority, and activates it only after
 * every previously valid lesson remains valid and at least one lesson is
 * recovered. Output is content-free.
 */
import { createHash, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

import pg from "pg";

import { readSystemCertificationCorpusFingerprint } from "@soanday/db";

import { runCertifyTextbookLesson } from "../src/jobs/certify-textbook-lesson.js";
import { runPrepareTextbookAi } from "../src/jobs/prepare-textbook-ai.js";
import { createServiceSupabase } from "../src/supabase.js";
import {
  createNativeVietOcrProvider,
  NATIVE_VIETOCR_MODEL,
  NATIVE_VIETOCR_PROFILE_HASH,
  VIETOCR_ENGINE_VERSION,
} from "../src/textbooks/native-vietocr-ocr.js";
import {
  assertOperatorAuthorization,
  connectVerifiedRemotePostgresClient,
  resolveAndPinRemoteHttpsOrigin,
  resolveAndPinRemotePostgresEndpoint,
  splitOperatorTargetArgs,
  verifyRemotePostgresSession,
  type RemoteOperatorTarget,
} from "../src/textbooks/operator-target.js";
import { arbitratePageText, OCR_AUTO_ACCEPT_CONFIDENCE } from "../src/textbooks/page-arbitration.js";
import { assessPageText } from "../src/textbooks/page-quality.js";
import { createPdfLoadingTask, extractPdfPages, renderPdfPage } from "../src/textbooks/pdf-pages.js";
import { pageContentHash, toPersistedPageLayout } from "../src/textbooks/persisted-page.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const SHA256 = /^[a-f0-9]{64}$/u;
const CERTIFICATION_VERSION = "sgk-system-cert-v1";
const PREPARATION_VERSION = "sgk-ai-prep-v1";
const BUCKET = "textbooks";

export type VietOcrCandidateArgs = {
  editionId: string;
  pageNumbers: number[];
  mode: "dry-run" | "apply";
  expectedSourceFingerprint: string;
  expectedAuditFingerprint: string;
};

export function parseVietOcrCandidateArgs(argv: string[]): VietOcrCandidateArgs {
  const allowed = new Set([
    "edition-id", "pages", "mode", "expected-source-fingerprint", "expected-audit-fingerprint",
  ]);
  const values = new Map<string, string>();
  for (const argument of argv) {
    const match = /^--([a-z-]+)=(.+)$/u.exec(argument);
    if (!match || !allowed.has(match[1]!) || values.has(match[1]!)) {
      throw new Error("vietocr_candidate_arguments_invalid");
    }
    values.set(match[1]!, match[2]!);
  }
  const editionId = values.get("edition-id")?.toLowerCase() ?? "";
  const mode = values.get("mode");
  const expectedSourceFingerprint = values.get("expected-source-fingerprint") ?? "";
  const expectedAuditFingerprint = values.get("expected-audit-fingerprint") ?? "";
  const rawPages = values.get("pages")?.split(",") ?? [];
  const pageNumbers = [...new Set(rawPages.map(Number))].sort((a, b) => a - b);
  if (!UUID.test(editionId) || (mode !== "dry-run" && mode !== "apply")
    || rawPages.length < 1 || rawPages.length > 100 || pageNumbers.length !== rawPages.length
    || pageNumbers.some((page) => !Number.isSafeInteger(page) || page < 1 || page > 600)) {
    throw new Error("vietocr_candidate_arguments_invalid");
  }
  if (!SHA256.test(expectedSourceFingerprint) || !SHA256.test(expectedAuditFingerprint)) {
    throw new Error("vietocr_candidate_exact_fences_required");
  }
  return { editionId, pageNumbers, mode, expectedSourceFingerprint, expectedAuditFingerprint };
}

export function evaluateVietOcrCandidate(input: {
  baselineLessonIds: string[];
  candidateLessonIds: string[];
}): { baselineCount: number; candidateCount: number; recoveredCount: number; digest: string } {
  const baseline = [...new Set(input.baselineLessonIds)].sort();
  const candidate = [...new Set(input.candidateLessonIds)].sort();
  const candidateSet = new Set(candidate);
  if (baseline.some((id) => !candidateSet.has(id)) || candidate.length < baseline.length) {
    throw new Error("textbook_vietocr_candidate_regression");
  }
  const baselineSet = new Set(baseline);
  const recoveredCount = candidate.filter((id) => !baselineSet.has(id)).length;
  if (recoveredCount < 1) throw new Error("textbook_vietocr_candidate_no_improvement");
  return {
    baselineCount: baseline.length,
    candidateCount: candidate.length,
    recoveredCount,
    digest: createHash("sha256").update(JSON.stringify({ baseline, candidate })).digest("hex"),
  };
}

export function candidatePageRejectionError(pageNumbers: number | number[]): Error {
  const pages = [...new Set(Array.isArray(pageNumbers) ? pageNumbers : [pageNumbers])].sort((a, b) => a - b);
  return new Error(`vietocr_candidate_page_not_accepted:${pages.join(",")}`);
}

type SourceScope = {
  editionId: string;
  fileId: string;
  ingestionRunId: string;
  sourceRevision: string;
  sourceFingerprint: string;
  sha256: string;
  sizeBytes: string;
  storagePath: string;
  pageCount: number;
};

type StoredPage = {
  pdfPageNumber: number;
  printedPageLabel: string | null;
  rawText: string;
  normalizedText: string;
  layout: Record<string, unknown>;
  ocrUsed: boolean;
  ocrConfidence: string | null;
  contentHash: string;
};

type CandidatePage = StoredPage & {
  renderedImagePath: null;
  renderedImageSizeBytes: null;
  renderedImageSha256: null;
};

type CandidateCertificationJob = {
  jobId: string;
  payload: Parameters<typeof runCertifyTextbookLesson>[0];
};

function stableFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? "candidate_failed");
  return message.toLowerCase().replaceAll(/[^a-z0-9_]/gu, "_").slice(0, 80) || "candidate_failed";
}

async function loadSourceScope(client: pg.Client, args: VietOcrCandidateArgs): Promise<SourceScope> {
  const result = await client.query<SourceScope>(
    `select edition.id as "editionId", file.id as "fileId", ingestion.id as "ingestionRunId",
            file.ai_source_revision::text as "sourceRevision",
            private.textbook_ai_preparation_revision_fingerprint(
              file.id, ingestion.id, file.ai_source_revision
            ) as "sourceFingerprint",
            file.sha256, file.size_bytes::text as "sizeBytes", file.storage_path as "storagePath",
            file.page_count as "pageCount"
       from public.textbook_editions edition
       join public.textbook_ingestion_runs ingestion on ingestion.id = edition.active_ingestion_run_id
       join public.textbook_files file on file.id = ingestion.file_id
        and file.edition_id = edition.id and file.current_ingestion_run_id = ingestion.id
      where edition.id = $1 and edition.rights_status = 'licensed'
        and file.upload_state = 'uploaded' and file.extraction_status = 'ready'
        and ingestion.status in ('review','completed')`,
    [args.editionId],
  );
  const row = result.rows[0];
  if (!row || result.rowCount !== 1 || row.sourceFingerprint !== args.expectedSourceFingerprint) {
    throw new Error("vietocr_candidate_source_drift");
  }
  if (args.pageNumbers.some((page) => page > row.pageCount)) {
    throw new Error("vietocr_candidate_page_scope_invalid");
  }
  return row;
}

async function loadStoredPages(client: pg.Client, scope: SourceScope): Promise<StoredPage[]> {
  const result = await client.query<StoredPage>(
    `select pdf_page_number as "pdfPageNumber", printed_page_label as "printedPageLabel",
            raw_text as "rawText", normalized_text as "normalizedText", layout, ocr_used as "ocrUsed",
            ocr_confidence::text as "ocrConfidence", content_hash as "contentHash"
       from public.textbook_pages
      where edition_id=$1 and file_id=$2 and ingestion_run_id=$3
      order by pdf_page_number`,
    [scope.editionId, scope.fileId, scope.ingestionRunId],
  );
  if (result.rows.length !== scope.pageCount
    || result.rows.some((page, index) => page.pdfPageNumber !== index + 1)) {
    throw new Error("vietocr_candidate_baseline_pages_incomplete");
  }
  return result.rows;
}

async function loadBaselineLessonIds(client: pg.Client, scope: SourceScope): Promise<string[]> {
  const result = await client.query<{ lessonId: string }>(
    `select distinct header.lesson_id as "lessonId"
       from public.textbook_system_lesson_certifications header
      where header.edition_id=$1 and header.file_id=$2 and header.ingestion_run_id=$3
        and header.status='certified' and public.verify_textbook_system_grounding_package(header.id)
      order by header.lesson_id`,
    [scope.editionId, scope.fileId, scope.ingestionRunId],
  );
  return result.rows.map((row) => row.lessonId);
}

async function buildCandidatePages(input: {
  pdf: Buffer;
  storedPages: StoredPage[];
  pageNumbers: number[];
}): Promise<{ pages: CandidatePage[]; accepted: number; changed: number; rejectedPages: number[] }> {
  const extracted = await extractPdfPages(input.pdf);
  const loadingTask = createPdfLoadingTask(input.pdf);
  const document = await loadingTask.promise;
  const provider = createNativeVietOcrProvider();
  const replacements = new Map<number, CandidatePage>();
  const rejectedPages: number[] = [];
  let changed = 0;
  try {
    for (const pageNumber of input.pageNumbers) {
      const baseline = input.storedPages[pageNumber - 1];
      const source = extracted.pages[pageNumber - 1];
      if (!baseline || !source || source.pdfPageNumber !== pageNumber) {
        throw new Error("vietocr_candidate_source_page_missing");
      }
      const pdfPage = await document.getPage(pageNumber);
      let rendered;
      try {
        rendered = await renderPdfPage(pdfPage, 2);
      } finally {
        pdfPage.cleanup();
      }
      const ocr = await provider.recognize(rendered);
      const assessment = assessPageText(source);
      const arbitration = arbitratePageText(source, assessment, {
        ...ocr,
        provenance: {
          engine: "vietocr-native",
          engineVersion: VIETOCR_ENGINE_VERSION,
          language: "vie",
          modelSha256: NATIVE_VIETOCR_MODEL.sha256,
        },
      });
      if (arbitration.arbitration.selectedSource !== "ocr"
        || ocr.confidence < OCR_AUTO_ACCEPT_CONFIDENCE
        || arbitration.selected.normalized.length === 0) {
        rejectedPages.push(pageNumber);
        continue;
      }
      const contentHash = pageContentHash(
        pageNumber, arbitration.selected.normalized, arbitration.selected.blocks, true,
      );
      if (contentHash !== baseline.contentHash || Number(baseline.ocrConfidence ?? 0) < ocr.confidence) {
        changed += 1;
      }
      replacements.set(pageNumber, {
        ...baseline,
        rawText: arbitration.selected.raw,
        normalizedText: arbitration.selected.normalized,
        layout: toPersistedPageLayout(source, assessment, arbitration),
        ocrUsed: true,
        ocrConfidence: ocr.confidence.toFixed(4),
        contentHash,
        renderedImagePath: null,
        renderedImageSizeBytes: null,
        renderedImageSha256: null,
      });
    }
  } finally {
    await Promise.allSettled([provider.close(), document.destroy()]);
  }
  return {
    pages: input.storedPages.map((page) => replacements.get(page.pdfPageNumber) ?? {
      ...page,
      renderedImagePath: null,
      renderedImageSizeBytes: null,
      renderedImageSha256: null,
    }),
    accepted: replacements.size,
    changed,
    rejectedPages,
  };
}

async function createCandidateSource(input: {
  client: pg.Client;
  scope: SourceScope;
  pages: CandidatePage[];
  candidateId: string;
  candidateFileId: string;
  candidateRunId: string;
  candidateStoragePath: string;
}): Promise<void> {
  const leaseToken = randomUUID();
  await input.client.query("begin");
  try {
    await input.client.query(
      `select * from private.reserve_textbook_vietocr_candidate_generation(
        $1,$2,$3,$4,$5::bigint,$6,$7,$8,$9,$10,$11,$12
      )`,
      [input.candidateId, input.scope.editionId, input.scope.fileId, input.scope.ingestionRunId,
        input.scope.sourceRevision, input.scope.sha256, input.candidateFileId, input.candidateRunId,
        input.candidateStoragePath, VIETOCR_ENGINE_VERSION, NATIVE_VIETOCR_MODEL.sha256,
        NATIVE_VIETOCR_PROFILE_HASH],
    );
    await input.client.query(
      "select private.transition_textbook_vietocr_candidate_generation($1,'reserved','ingesting',null,null)",
      [input.candidateId],
    );
    await input.client.query(
      `update public.textbook_ingestion_runs
          set status='processing', stage='download', attempt_count=1, ingest_attempt_count=1,
              lease_token=$2, lease_expires_at=clock_timestamp()+interval '30 minutes',
              heartbeat_at=clock_timestamp(), started_at=clock_timestamp()
        where id=$1 and status='queued'`,
      [input.candidateRunId, leaseToken],
    );
    await input.client.query(
      `update public.textbook_files set extraction_status='extracting'
        where id=$1 and current_ingestion_run_id=$2`,
      [input.candidateFileId, input.candidateRunId],
    );
    await input.client.query(
      `insert into public.textbook_pages
        (edition_id,file_id,ingestion_run_id,pdf_page_number,printed_page_label,
         raw_text,normalized_text,layout,ocr_used,ocr_confidence,rendered_image_path,
         rendered_image_size_bytes,rendered_image_sha256,content_hash)
       select $1,$2,$3,page.pdf_page_number,page.printed_page_label,page.raw_text,
              page.normalized_text,page.layout,page.ocr_used,page.ocr_confidence,
              null,null,null,page.content_hash
         from jsonb_to_recordset($4::jsonb) as page(
           pdf_page_number integer, printed_page_label text, raw_text text, normalized_text text,
           layout jsonb, ocr_used boolean, ocr_confidence numeric, content_hash text
         )`,
      [input.scope.editionId, input.candidateFileId, input.candidateRunId, JSON.stringify(
        input.pages.map((page) => ({
          pdf_page_number: page.pdfPageNumber,
          printed_page_label: page.printedPageLabel,
          raw_text: page.rawText,
          normalized_text: page.normalizedText,
          layout: page.layout,
          ocr_used: page.ocrUsed,
          ocr_confidence: page.ocrConfidence,
          content_hash: page.contentHash,
        })),
      )],
    );
    await input.client.query(
      `update public.textbook_files
          set extraction_status='ready', page_count=$2, has_text_layer=true, error_code=null
        where id=$1 and current_ingestion_run_id=$3`,
      [input.candidateFileId, input.scope.pageCount, input.candidateRunId],
    );
    const completed = await input.client.query(
      `update public.textbook_ingestion_runs
          set status='review', stage='structure_review',
              metrics=jsonb_build_object('page_count',$3::int,'vietocr_candidate',true),
              lease_token=null, lease_expires_at=null, heartbeat_at=null
        where id=$1 and status='processing' and lease_token=$2`,
      [input.candidateRunId, leaseToken, input.scope.pageCount],
    );
    if (completed.rowCount !== 1) throw new Error("vietocr_candidate_ingestion_lease_lost");
    await input.client.query(
      "select private.transition_textbook_vietocr_candidate_generation($1,'ingesting','ingested',null,null)",
      [input.candidateId],
    );
    await input.client.query("commit");
  } catch (error) {
    await input.client.query("rollback");
    throw error;
  }
}

async function createPreparation(input: {
  client: pg.Client;
  scope: SourceScope;
  candidateFileId: string;
  candidateRunId: string;
}): Promise<{ preparationRunId: string; sourceFingerprint: string; sourceRevision: string }> {
  const source = await input.client.query<{ sourceFingerprint: string; sourceRevision: string }>(
    `select private.textbook_ai_preparation_revision_fingerprint(
       file.id,$2,file.ai_source_revision
     ) as "sourceFingerprint", file.ai_source_revision::text as "sourceRevision"
       from public.textbook_files file where file.id=$1 and file.current_ingestion_run_id=$2`,
    [input.candidateFileId, input.candidateRunId],
  );
  const row = source.rows[0];
  if (!row || !SHA256.test(row.sourceFingerprint)) throw new Error("vietocr_candidate_fingerprint_missing");
  const preparationRunId = randomUUID();
  const payload = { preparationRunId, preparationVersion: PREPARATION_VERSION };
  await input.client.query("begin");
  try {
    await input.client.query(
      `insert into public.textbook_ai_preparation_runs
        (id,edition_id,file_id,ingestion_run_id,normalization_version,
         source_fingerprint,source_revision)
       values ($1,$2,$3,$4,$5,$6,$7::bigint)`,
      [preparationRunId, input.scope.editionId, input.candidateFileId, input.candidateRunId,
        PREPARATION_VERSION, row.sourceFingerprint, row.sourceRevision],
    );
    await input.client.query(
      `insert into public.textbook_ai_preparation_jobs(preparation_run_id,job_id,payload)
       values($1,$2,$3::jsonb)`,
      [preparationRunId, `prepare:${preparationRunId}:${PREPARATION_VERSION}`, JSON.stringify(payload)],
    );
    await input.client.query("commit");
  } catch (error) {
    await input.client.query("rollback");
    throw error;
  }
  return { preparationRunId, ...row };
}

async function enqueueCandidateCertification(input: {
  client: pg.Client;
  candidateId: string;
  scope: SourceScope;
  candidateFileId: string;
  candidateRunId: string;
  preparationRunId: string;
  sourceFingerprint: string;
}): Promise<CandidateCertificationJob[]> {
  await input.client.query(
    "select pg_catalog.set_config('app.vietocr_candidate_certification_id',$1,false)",
    [input.candidateId],
  );
  await input.client.query("begin");
  try {
    await input.client.query(
      `insert into public.textbook_system_source_classifications
        (edition_id,file_id,ingestion_run_id,source_fingerprint,source_kind,
         reason_code,classification_version,classification_hash)
       values($1,$2,$3,$4,'lesson_book','lesson_catalog_present',$5,$6)`,
      [input.scope.editionId, input.candidateFileId, input.candidateRunId,
        input.sourceFingerprint, CERTIFICATION_VERSION, "0".repeat(64)],
    );
    await input.client.query(
      "select private.transition_textbook_vietocr_candidate_generation($1,'prepared','certifying',null,null)",
      [input.candidateId],
    );
    const headers = await input.client.query<{ id: string; lessonId: string }>(
      `insert into public.textbook_system_lesson_certifications
        (edition_id,lesson_id,file_id,ingestion_run_id,preparation_run_id,
         lesson_title,chapter_title,lesson_code,page_start,page_end,
         certification_version,source_fingerprint,capabilities)
       select lesson.edition_id,lesson.id,$2,$3,$4,lesson.lesson_title,
              lesson.chapter_title,lesson.lesson_code,lesson.page_start,lesson.page_end,
              $5,$6,array['text']::text[]
         from public.textbook_lessons lesson
        where lesson.edition_id=$1 and lesson.page_start is not null and lesson.page_end is not null
          and lesson.page_start>=1 and lesson.page_end>=lesson.page_start
          and lesson.page_end<=$7
          and exists (
            select 1 from public.textbook_ai_prepared_chunks chunk
            join public.textbook_pages page on page.id=chunk.source_page_id
             where chunk.preparation_run_id=$4 and page.edition_id=$1 and page.file_id=$2
               and page.ingestion_run_id=$3
               and page.pdf_page_number between lesson.page_start and lesson.page_end
               and chunk.source_page_content_hash=page.content_hash
               and chunk.retrieval_eligible and chunk.duplicate_of_chunk_index is null
               and not exists (
                 select 1 from unnest(chunk.quality_reasons) reason
                  where reason not in ('formula_source_unreviewed','visual_source_unreviewed',
                    'soft_hyphen_removed','invisible_characters_removed','control_characters_removed')
               )
          )
        order by lesson.sort_order,lesson.id
       returning id,lesson_id as "lessonId"`,
      [input.scope.editionId, input.candidateFileId, input.candidateRunId,
        input.preparationRunId, CERTIFICATION_VERSION, input.sourceFingerprint, input.scope.pageCount],
    );
    const jobs: CandidateCertificationJob[] = [];
    for (const header of headers.rows) {
      const jobId = randomUUID();
      const dispatchLeaseToken = randomUUID();
      const payload: CandidateCertificationJob["payload"] = {
        certificationJobId: jobId,
        editionId: input.scope.editionId,
        lessonId: header.lessonId,
        certificationVersion: CERTIFICATION_VERSION,
      };
      const dispatching = await input.client.query(
        `insert into public.textbook_system_certification_jobs
          (id,certification_id,job_id,payload,vietocr_candidate_generation_id)
         values($1,$2,$3,$4::jsonb,$5)`,
        [jobId, header.id, `certify:${jobId}:${CERTIFICATION_VERSION}`,
          JSON.stringify(payload), input.candidateId],
      );
      await input.client.query(
        `update public.textbook_system_certification_jobs
            set status='dispatching',attempt_count=1,lease_token=$2,
                lease_expires_at=clock_timestamp()+interval '10 minutes'
          where id=$1 and status='pending'`,
        [jobId, dispatchLeaseToken],
      );
      if (dispatching.rowCount !== 1) throw new Error("vietocr_candidate_dispatch_stage_lost");
      const dispatched = await input.client.query(
        `update public.textbook_system_certification_jobs
            set status='dispatched',dispatched_at=clock_timestamp(),
                next_attempt_at=clock_timestamp()+interval '24 hours',
                lease_token=null,lease_expires_at=null
          where id=$1 and status='dispatching' and lease_token=$2`,
        [jobId, dispatchLeaseToken],
      );
      if (dispatched.rowCount !== 1) throw new Error("vietocr_candidate_dispatch_fence_lost");
      jobs.push({ jobId, payload });
    }
    await input.client.query("commit");
    return jobs;
  } catch (error) {
    await input.client.query("rollback");
    throw error;
  }
}

function candidateSessionVerifier(
  target: RemoteOperatorTarget,
  candidateId: string,
): (client: pg.Client) => Promise<void> {
  return async (client) => {
    await verifyRemotePostgresSession(client, target);
    await client.query(
      "select pg_catalog.set_config('app.vietocr_candidate_certification_id',$1,false)",
      [candidateId],
    );
  };
}

async function processCertificationJobs(input: {
  jobs: CandidateCertificationJob[];
  candidateId: string;
  connectionConfig: pg.ClientConfig;
  target: RemoteOperatorTarget;
}): Promise<{ certified: number; skipped: number }> {
  let certified = 0;
  let skipped = 0;
  for (const job of input.jobs) {
    const result = await runCertifyTextbookLesson(job.payload, {
      connectionConfig: input.connectionConfig,
      verifySession: candidateSessionVerifier(input.target, input.candidateId),
    });
    if (result.status === "certified") certified += 1;
    else skipped += 1;
  }
  return { certified, skipped };
}

async function markCandidateFailed(
  client: pg.Client,
  candidateId: string,
  state: string,
  error: unknown,
): Promise<void> {
  if (!["ingesting", "ingested", "prepared", "certifying"].includes(state)) return;
  await client.query(
    "select private.transition_textbook_vietocr_candidate_generation($1,$2,'failed',null,$3)",
    [candidateId, state, stableFailure(error)],
  ).catch(() => undefined);
}

async function main(): Promise<void> {
  const split = splitOperatorTargetArgs(process.argv.slice(2), { requireSupabase: true });
  const args = parseVietOcrCandidateArgs(split.remaining);
  assertOperatorAuthorization(split.target, {
    mutates: args.mode === "apply",
    sourceScoped: true,
    expectedAuditFingerprint: args.expectedAuditFingerprint,
    expectedSourceFingerprint: args.expectedSourceFingerprint,
  });
  if (split.target.target !== "remote") throw new Error("vietocr_candidate_remote_target_required");
  const target = split.target;
  const databaseUrl = process.env.DATABASE_URL;
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!databaseUrl || !supabaseUrl) throw new Error("vietocr_candidate_environment_required");
  const remoteDatabase = await resolveAndPinRemotePostgresEndpoint(databaseUrl, target);
  const remoteSupabase = await resolveAndPinRemoteHttpsOrigin(supabaseUrl);
  const client = await connectVerifiedRemotePostgresClient(remoteDatabase.connectionConfig, target);
  const service = createServiceSupabase({ fetch: remoteSupabase.fetch });
  let candidateId: string | undefined;
  let candidateState = "none";
  let copiedStoragePath: string | undefined;
  try {
    const actualAudit = await readSystemCertificationCorpusFingerprint(client);
    if (actualAudit !== args.expectedAuditFingerprint) throw new Error("vietocr_candidate_audit_drift");
    const scope = await loadSourceScope(client, args);
    const baselineLessonIds = await loadBaselineLessonIds(client, scope);
    const storedPages = await loadStoredPages(client, scope);
    const downloaded = await service.storage.from(BUCKET).download(scope.storagePath);
    if (downloaded.error || !downloaded.data) throw new Error("vietocr_candidate_pdf_download_failed");
    const pdf = Buffer.from(await downloaded.data.arrayBuffer());
    if (BigInt(pdf.byteLength) !== BigInt(scope.sizeBytes)
      || createHash("sha256").update(pdf).digest("hex") !== scope.sha256) {
      throw new Error("vietocr_candidate_pdf_identity_mismatch");
    }
    const built = await buildCandidatePages({ pdf, storedPages, pageNumbers: args.pageNumbers });
    if (args.mode === "dry-run") {
      process.stdout.write(`${JSON.stringify({
        mode: "dry_run", editionId: scope.editionId, targetPages: args.pageNumbers.length,
        acceptedPages: built.accepted, changedPages: built.changed, rejectedPages: built.rejectedPages,
        baselineCertifiedLessons: baselineLessonIds.length,
      })}\n`);
      return;
    }
    if (built.rejectedPages.length > 0) throw candidatePageRejectionError(built.rejectedPages);

    candidateId = randomUUID();
    const candidateFileId = randomUUID();
    const candidateRunId = randomUUID();
    copiedStoragePath = `${scope.editionId}/${candidateFileId}/vietocr-candidate.pdf`;
    const copied = await service.storage.from(BUCKET).copy(scope.storagePath, copiedStoragePath);
    if (copied.error) throw new Error("vietocr_candidate_pdf_copy_failed");
    await createCandidateSource({
      client, scope, pages: built.pages, candidateId, candidateFileId,
      candidateRunId, candidateStoragePath: copiedStoragePath,
    });
    candidateState = "ingested";
    const preparation = await createPreparation({ client, scope, candidateFileId, candidateRunId });
    await runPrepareTextbookAi({
      preparationRunId: preparation.preparationRunId,
      preparationVersion: PREPARATION_VERSION,
    }, {
      connectionConfig: remoteDatabase.connectionConfig,
      verifySession: async (session) => verifyRemotePostgresSession(session, target),
    });
    await client.query(
      "select private.transition_textbook_vietocr_candidate_generation($1,'ingested','prepared',$2,null)",
      [candidateId, preparation.preparationRunId],
    );
    candidateState = "prepared";
    const jobs = await enqueueCandidateCertification({
      client, candidateId, scope, candidateFileId, candidateRunId,
      preparationRunId: preparation.preparationRunId,
      sourceFingerprint: preparation.sourceFingerprint,
    });
    candidateState = "certifying";
    const processed = await processCertificationJobs({
      jobs, candidateId, connectionConfig: remoteDatabase.connectionConfig, target,
    });
    const candidateRows = await client.query<{ lessonId: string }>(
      `select distinct lesson_id as "lessonId"
         from public.textbook_system_lesson_certifications
        where edition_id=$1 and file_id=$2 and ingestion_run_id=$3 and preparation_run_id=$4
          and status='certified' order by lesson_id`,
      [scope.editionId, candidateFileId, candidateRunId, preparation.preparationRunId],
    );
    const evaluation = evaluateVietOcrCandidate({
      baselineLessonIds,
      candidateLessonIds: candidateRows.rows.map((row) => row.lessonId),
    });
    const ready = await client.query<{
      baselineCertifiedLessonCount: number;
      candidateCertifiedLessonCount: number;
      recoveredLessonCount: number;
    }>(
      `select baseline_certified_lesson_count as "baselineCertifiedLessonCount",
              candidate_certified_lesson_count as "candidateCertifiedLessonCount",
              recovered_lesson_count as "recoveredLessonCount"
         from private.mark_textbook_vietocr_candidate_ready($1,$2)`,
      [candidateId, evaluation.digest],
    );
    candidateState = "ready";
    await client.query(
      "select private.activate_textbook_vietocr_candidate_generation($1,$2)",
      [candidateId, evaluation.digest],
    );
    candidateState = "active";
    await client.end();

    const readback = await connectVerifiedRemotePostgresClient(remoteDatabase.connectionConfig, target);
    try {
      const live = await readback.query<{ active: boolean; valid: number }>(
        `select edition.active_ingestion_run_id=$2 as active,
                (select count(distinct header.lesson_id)::int
                   from public.textbook_system_lesson_certifications header
                  where header.edition_id=$1 and header.file_id=$3 and header.ingestion_run_id=$2
                    and header.preparation_run_id=$4 and header.status='certified'
                    and public.verify_textbook_system_grounding_package(header.id)) as valid
           from public.textbook_editions edition where edition.id=$1`,
        [scope.editionId, candidateRunId, candidateFileId, preparation.preparationRunId],
      );
      if (live.rows[0]?.active !== true || live.rows[0].valid !== evaluation.candidateCount) {
        await readback.query(
          "select private.rollback_textbook_vietocr_candidate_generation($1,$2)",
          [candidateId, evaluation.digest],
        );
        throw new Error("vietocr_candidate_live_readback_failed_rolled_back");
      }
      process.stdout.write(`${JSON.stringify({
        mode: "activated", editionId: scope.editionId, candidateId,
        targetPages: args.pageNumbers.length, changedPages: built.changed,
        baselineCertifiedLessons: evaluation.baselineCount,
        candidateCertifiedLessons: evaluation.candidateCount,
        recoveredLessons: evaluation.recoveredCount,
        jobs: jobs.length, certifiedJobs: processed.certified, skippedJobs: processed.skipped,
        databaseGate: ready.rows[0],
      })}\n`);
    } finally {
      await readback.end();
    }
  } catch (error) {
    if (candidateId && candidateState !== "active") {
      await markCandidateFailed(client, candidateId, candidateState, error);
    }
    if (copiedStoragePath && candidateState === "none") {
      await service.storage.from(BUCKET).remove([copiedStoragePath]).catch(() => undefined);
    }
    throw error;
  } finally {
    await client.end().catch(() => undefined);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main().catch((error) => {
    process.stderr.write(`${JSON.stringify({ error: stableFailure(error) })}\n`);
    process.exitCode = 1;
  });
}
