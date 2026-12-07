import { createHash, randomUUID } from "node:crypto";
import { chmod, copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { SYSTEM_CERTIFICATION_VERSION } from "@soanday/domain";
import {
  parseCatalogArgs,
  runCatalogOperator,
} from "../../../apps/worker/scripts/certify-sgk-corpus.js";
import { loadClaimedSystemEvidence } from "../../../apps/worker/src/jobs/certify-textbook-lesson.js";
import { buildSystemEvidence } from "../../../apps/worker/src/textbooks/system-evidence.js";

import {
  claimSystemCertificationJob,
  completeSystemCertification,
  createSystemCertificationEditionScopeHash,
  createSystemCertificationLessonScopeHash,
  enqueueSystemCertificationJobs,
  failSystemCertificationJob,
  heartbeatSystemCertificationJob,
  reconcileSystemCertificationJobs,
  readSystemCertificationCorpusFingerprint,
  retrySystemCertificationFailure,
  SYSTEM_CERTIFICATION_STRICT_BACKFILL_SCOPE,
  type CompleteSystemCertificationInput,
} from "../src/textbook-system-certification.js";
// @ts-ignore Plain ESM audit is exercised against the real local database.
import { readSystemCertificationAudit } from "../scripts/textbook-system-certification-audit.mjs";
// @ts-ignore Plain ESM migration runner is exercised against an exact disposable database.
import { applyPendingMigrations } from "../scripts/migration-runner.mjs";

const connectionString = process.env.DATABASE_URL;

type Fixture = Awaited<ReturnType<typeof createFixture>>;

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

async function createFixture(client: pg.Client, withHumanPublication = false) {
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
  const sourceRevision = 1;

  await client.query("begin");
  try {
    await client.query("set local session_replication_role = replica");
    await client.query("insert into auth.users (id) values ($1)", [reviewerId]);
    await client.query(
      "insert into public.education_levels (code, name_vi) values ('upper_secondary', 'THPT') on conflict do nothing",
    );
    await client.query(
      "insert into public.grades (id, education_level_code, name_vi) values (12, 'upper_secondary', 'Lớp 12') on conflict do nothing",
    );
    await client.query("insert into public.subjects (id, name_vi, slug) values ($1, 'Toán', $2)", [subjectId, `cert-repo-${suffix}`]);
    await client.query("insert into public.textbook_series (id, slug, name_vi) values ($1, $2, 'Kết nối tri thức')", [seriesId, `cert-repo-${suffix}`]);
    await client.query(
      `insert into public.textbooks
         (id, series_id, education_level_code, grade_id, subject_id, title, normalized_title, volume)
       values ($1,$2,'upper_secondary',12,$3,'Toán 12',$4,'Tập 1')`,
      [textbookId, seriesId, subjectId, `toan-12-${suffix}`],
    );
    await client.query(
      `insert into public.textbook_editions
         (id, textbook_id, edition_label, rights_status, content_status, active_ingestion_run_id)
       values ($1,$2,'Bản chứng nhận','licensed','review',$3)`,
      [editionId, textbookId, ingestionRunId],
    );
    await client.query(
      `insert into public.textbook_files
         (id, edition_id, storage_path, original_filename, mime_type, size_bytes, sha256, page_count,
          extraction_status, extraction_version, upload_state, uploaded_at, current_ingestion_run_id,
          reservation_key, reservation_expires_at, ai_source_revision)
       values ($1,$2,$3,'fixture.pdf','application/pdf',2048,$4,11,'ready','textbook-ingest-v1',
         'uploaded',clock_timestamp(),$5,$6,clock_timestamp() + interval '1 day',$7)`,
      [fileId, editionId, `${editionId}/${fileId}/fixture.pdf`, sha256(`file:${suffix}`), ingestionRunId, `cert-repo:${suffix}`, sourceRevision],
    );
    await client.query(
      `insert into public.textbook_ingestion_runs
         (id, file_id, pipeline_version, status, stage, job_id, structure_revision, structure_hash,
          approved_structure_revision, approved_structure_hash, approved_source_hash,
          approved_by_user_id, approved_at, completed_at)
       values ($1,$2,'textbook-ingest-v1','completed','completed',$3,1,$4,1,$4,$5,$6,
         clock_timestamp(),clock_timestamp())`,
      [ingestionRunId, fileId, `cert-repo:${suffix}`, sha256(`structure:${suffix}`), sha256(`source:${suffix}`), reviewerId],
    );
    await client.query(
      `insert into public.textbook_lessons
         (id, edition_id, chapter_title, lesson_code, lesson_title, page_start, page_end, sort_order, source)
       values ($1,$2,'Chương I','Bài 1','Ứng dụng đạo hàm',10,11,0,'manual')`,
      [lessonId, editionId],
    );

    const pages = [] as Array<{ id: string; pageNumber: number; contentHash: string; renderedImageSha256: string }>;
    for (const pageNumber of [10, 11]) {
      const pageId = randomUUID();
      const pageText = pageNumber === 10 ? "Khảo sát hàm số" : "f(x) = x^2 + 1";
      const contentHash = sha256(`page:${suffix}:${pageNumber}`);
      const renderedImageSha256 = sha256(`render:${suffix}:${pageNumber}`);
      pages.push({ id: pageId, pageNumber, contentHash, renderedImageSha256 });
      await client.query(
        `insert into public.textbook_pages
           (id, edition_id, file_id, ingestion_run_id, pdf_page_number, raw_text, normalized_text,
            layout, ocr_used, ocr_confidence, rendered_image_path, rendered_image_size_bytes,
            rendered_image_sha256, content_hash)
         values ($1,$2,$3,$4,$5,$6,$6,'{"coordinateSpace":{"width":100,"height":100},"blocks":[]}',
           true,0.99,$7,128,$8,$9)`,
        [pageId, editionId, fileId, ingestionRunId, pageNumber, pageText, `${editionId}/${ingestionRunId}/pages/${pageNumber}.png`, renderedImageSha256, contentHash],
      );
    }
    const sourceFingerprint = (await client.query<{ fingerprint: string }>(
      "select private.textbook_ai_preparation_revision_fingerprint($1,$2,$3) as fingerprint",
      [fileId, ingestionRunId, sourceRevision],
    )).rows[0]!.fingerprint;
    await client.query(
      `insert into public.textbook_ai_preparation_runs
         (id, edition_id, file_id, ingestion_run_id, normalization_version, source_fingerprint,
          source_revision, status, attempt_count, completed_at)
       values ($1,$2,$3,$4,'sgk-ai-prep-v1',$5,$6,'completed',1,clock_timestamp())`,
      [preparationRunId, editionId, fileId, ingestionRunId, sourceFingerprint, sourceRevision],
    );

    const chunks = [] as Array<{ id: string; pageId: string; contentHash: string; evidenceKind: "text" | "formula" }>;
    for (const [index, evidenceKind] of ["text", "formula"].entries() as IterableIterator<[number, "text" | "formula"]>) {
      const id = randomUUID();
      const text = evidenceKind === "formula" ? "f(x) = x^2 + 1" : "Khảo sát hàm số";
      const contentHash = sha256(text);
      const reasons = evidenceKind === "formula" ? ["formula_source_unreviewed"] : [];
      chunks.push({ id, pageId: pages[index]!.id, contentHash, evidenceKind });
      await client.query(
        `insert into public.textbook_ai_prepared_chunks
           (id, preparation_run_id, chunk_index, source_page_id, source_page_content_hash,
            pdf_page_number, source_char_start, source_char_end, source_text, content,
            normalized_content, content_hash, token_count, quality_status, quality_reasons,
            retrieval_eligible)
         values ($1,$2,$3,$4,$5,$6,0,$7,$8,$8,$8,$9,8,'clean',$10::text[],true)`,
        [id, preparationRunId, index, pages[index]!.id, pages[index]!.contentHash,
          pages[index]!.pageNumber, text.length, text, contentHash, reasons],
      );
    }
    await client.query("set local session_replication_role = origin");

    const machineAssetContentHash = sha256(`asset:${suffix}`);
    const validationVersion = `fixture-model-${suffix.slice(0, 12)}`;
    const machineValidation = await client.query<{ id: string }>(
      `insert into public.textbook_machine_visual_validations
         (page_id, validation_version, source_page_content_hash, source_rendered_image_sha256,
          status, assets, validation_hash)
       values ($1,$2,$3,$4,'verified',$5::jsonb,$6)
       returning id`,
      [pages[1]!.id, validationVersion, pages[1]!.contentHash, pages[1]!.renderedImageSha256,
        JSON.stringify([{ assetType: "formula", text: "f(x) = x^2 + 1", bbox: { x: 1, y: 2, width: 30, height: 8 }, confidence: 0.99, modelHashes: { layout: "a".repeat(64), formula: "b".repeat(64) }, contentHash: machineAssetContentHash }]),
        "0".repeat(64)],
    );

    let publicationId: string | null = null;
    if (withHumanPublication) {
      publicationId = randomUUID();
      await client.query("set local session_replication_role = replica");
      await client.query(
        `insert into public.textbook_lesson_publications
           (id, edition_id, lesson_id, file_id, ingestion_run_id, publisher_user_id,
            lesson_title, page_start, page_end, lesson_scope_review_hash, source_fingerprint)
         values ($1,$2,$3,$4,$5,$6,'Ứng dụng đạo hàm',10,11,$7,$8)`,
        [publicationId, editionId, lessonId, fileId, ingestionRunId, reviewerId,
          sha256(`scope:${suffix}`),
          sha256(`${sha256(`file:${suffix}`)}|${sha256(`source:${suffix}`)}|${lessonId}|10|11|${sha256(`scope:${suffix}`)}`)],
      );
      await client.query("set local session_replication_role = origin");
    }
    await client.query("commit");
    return {
      editionId, lessonId, fileId, ingestionRunId, preparationRunId, sourceFingerprint,
      pages, chunks, machineValidationId: machineValidation.rows[0]!.id,
      machineAssetContentHash, validationVersion, publicationId,
    };
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}

async function configureDuplicateAliasFixture(client: pg.Client, fixture: Fixture) {
  const canonicalPageId = randomUUID();
  const canonicalChunkId = randomUUID();
  const local = fixture.chunks[0]!;
  const localPage = fixture.pages.find((page) => page.id === local.pageId)!;
  const canonicalPageContentHash = sha256(`canonical-page:${canonicalPageId}`);
  const canonicalRenderHash = sha256(`canonical-render:${canonicalPageId}`);
  const source = await client.query<{ content: string }>(
    "select content from textbook_ai_prepared_chunks where id=$1",
    [local.id],
  );
  let refreshedSourceFingerprint = fixture.sourceFingerprint;
  await client.query("begin");
  try {
    await client.query("set local session_replication_role = replica");
    await client.query(
      `update textbook_ai_prepared_chunks
          set chunk_index=2,retrieval_eligible=false,duplicate_of_chunk_index=0,
              quality_status='needs_review',quality_reasons=array['duplicate_text']::text[]
        where id=$1`,
      [local.id],
    );
    await client.query(
      `update textbook_ai_prepared_chunks
          set retrieval_eligible=false,quality_status='needs_review',
              quality_reasons=array['very_short_text']::text[]
        where id=$1`,
      [fixture.chunks[1]!.id],
    );
    await client.query(
      `insert into textbook_pages
         (id,edition_id,file_id,ingestion_run_id,pdf_page_number,raw_text,normalized_text,
          layout,ocr_used,ocr_confidence,rendered_image_path,rendered_image_size_bytes,
          rendered_image_sha256,content_hash)
       values ($1,$2,$3,$4,9,$5,$5,
         '{"coordinateSpace":{"width":100,"height":100},"blocks":[]}',false,null,
         $6,128,$7,$8)`,
      [canonicalPageId,fixture.editionId,fixture.fileId,fixture.ingestionRunId,
        source.rows[0]!.content,`${fixture.editionId}/${fixture.ingestionRunId}/pages/9.png`,
        canonicalRenderHash,canonicalPageContentHash],
    );
    await client.query(
      `insert into textbook_ai_prepared_chunks
         (id,preparation_run_id,chunk_index,source_page_id,source_page_content_hash,
          pdf_page_number,source_char_start,source_char_end,source_text,content,
          normalized_content,content_hash,token_count,quality_status,quality_reasons,
          retrieval_eligible,duplicate_of_chunk_index)
       values ($1,$2,0,$3,$4,9,0,$5,$6,$6,$6,$7,8,'clean','{}'::text[],true,null)`,
      [canonicalChunkId,fixture.preparationRunId,canonicalPageId,canonicalPageContentHash,
        source.rows[0]!.content.length,source.rows[0]!.content,local.contentHash],
    );
    refreshedSourceFingerprint = (await client.query<{ fingerprint: string }>(
      "select private.textbook_ai_preparation_revision_fingerprint($1,$2,1) as fingerprint",
      [fixture.fileId,fixture.ingestionRunId],
    )).rows[0]!.fingerprint;
    await client.query(
      "update textbook_ai_preparation_runs set source_fingerprint=$2 where id=$1",
      [fixture.preparationRunId,refreshedSourceFingerprint],
    );
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
  fixture.sourceFingerprint = refreshedSourceFingerprint;
  return {
    localPreparedChunkId: local.id,
    localSourcePageId: localPage.id,
    localSourcePageContentHash: localPage.contentHash,
    localContentHash: local.contentHash,
    canonicalPreparedChunkId: canonicalChunkId,
    canonicalSourcePageId: canonicalPageId,
    canonicalSourcePageContentHash: canonicalPageContentHash,
    canonicalContentHash: local.contentHash,
  };
}

async function certifyDirectCompatibilityFixture(client: pg.Client): Promise<{
  fixture: Fixture; certificationId: string;
}> {
  const fixture = await createFixture(client);
  await client.query(
    `insert into public.textbook_system_source_classifications
       (edition_id,file_id,ingestion_run_id,source_fingerprint,source_kind,reason_code,
        classification_version,classification_hash)
     values ($1,$2,$3,$4,'lesson_book','lesson_catalog_present',$5,$6)`,
    [fixture.editionId,fixture.fileId,fixture.ingestionRunId,fixture.sourceFingerprint,
      SYSTEM_CERTIFICATION_VERSION,"0".repeat(64)],
  );
  const certification = await client.query<{ id: string }>(
    `insert into public.textbook_system_lesson_certifications
       (edition_id,lesson_id,file_id,ingestion_run_id,preparation_run_id,
        lesson_title,chapter_title,lesson_code,page_start,page_end,
        certification_version,source_fingerprint,capabilities)
     values ($1,$2,$3,$4,$5,'Ứng dụng đạo hàm','Chương I','Bài 1',10,11,$6,$7,array['text']::text[])
     returning id`,
    [fixture.editionId,fixture.lessonId,fixture.fileId,fixture.ingestionRunId,
      fixture.preparationRunId,SYSTEM_CERTIFICATION_VERSION,fixture.sourceFingerprint],
  );
  const certificationId = certification.rows[0]!.id;
  const jobId = randomUUID();
  const payload = {
    certificationJobId: jobId,
    editionId: fixture.editionId,
    lessonId: fixture.lessonId,
    certificationVersion: SYSTEM_CERTIFICATION_VERSION,
  };
  await client.query(
    `insert into public.textbook_system_certification_jobs
       (id,certification_id,job_id,payload)
     values ($1,$2,$3,$4::jsonb)`,
    [jobId,certificationId,`certify:${jobId}:${SYSTEM_CERTIFICATION_VERSION}`,JSON.stringify(payload)],
  );
  const dispatchedPayload = await dispatchExactJob(jobId);
  const claim = requireClaimed(await claimSystemCertificationJob(client, dispatchedPayload));
  await completeSystemCertification(client, completionInput(fixture, claim));
  return { fixture, certificationId: claim.source.certificationId };
}

async function certifyAliasCompatibilityFixture(client: pg.Client): Promise<{
  fixture: Fixture; certificationId: string;
}> {
  const fixture = await createFixture(client);
  const alias = await configureDuplicateAliasFixture(client, fixture);
  await client.query(
    `insert into textbook_system_source_classifications
       (edition_id,file_id,ingestion_run_id,source_fingerprint,source_kind,reason_code,
        classification_version,classification_hash)
     values ($1,$2,$3,$4,'lesson_book','lesson_catalog_present',$5,$6)`,
    [fixture.editionId,fixture.fileId,fixture.ingestionRunId,fixture.sourceFingerprint,
      SYSTEM_CERTIFICATION_VERSION,"0".repeat(64)],
  );
  const scope = {
    editionIds: [fixture.editionId],
    expectedEditionScopeHash: createSystemCertificationEditionScopeHash([fixture.editionId]),
    lessonIds: [fixture.lessonId],
    expectedLessonScopeHash: createSystemCertificationLessonScopeHash([fixture.lessonId]),
    scope: SYSTEM_CERTIFICATION_STRICT_BACKFILL_SCOPE,
    limit: 1,
  };
  const enqueued = await enqueueSystemCertificationJobs(client, scope);
  const payload = await dispatchExactJob(enqueued.jobs[0]!.jobId);
  const claim = requireClaimed(await claimSystemCertificationJob(client, payload));
  await client.query(
    `select private.register_textbook_system_certification_duplicate_alias(
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12
    )`,
    [claim.source.certificationId,claim.source.jobId,claim.source.leaseToken,
      alias.localPreparedChunkId,alias.localSourcePageId,alias.localSourcePageContentHash,
      alias.localContentHash,alias.canonicalPreparedChunkId,alias.canonicalSourcePageId,
      alias.canonicalSourcePageContentHash,alias.canonicalContentHash,fixture.sourceFingerprint],
  );
  const loaded = await loadClaimedSystemEvidence(client, claim.source);
  const evidence = buildSystemEvidence(loaded);
  const input = completionInput(fixture, claim);
  input.chunks = evidence.chunks;
  await completeSystemCertification(client, input);
  return { fixture, certificationId: claim.source.certificationId };
}

async function compatibilityRows(client: pg.Client, certificationIds: string[]): Promise<Record<string, unknown[]>> {
  const queries = {
    headers: `select to_jsonb(row) as row from textbook_system_lesson_certifications row
      where id=any($1::uuid[]) order by id`,
    jobs: `select to_jsonb(row) as row from textbook_system_certification_jobs row
      where certification_id=any($1::uuid[]) order by certification_id,id`,
    pages: `select to_jsonb(row) as row from textbook_system_certification_pages row
      where certification_id=any($1::uuid[]) order by certification_id,page_number`,
    chunks: `select to_jsonb(row) as row from textbook_system_certification_chunks row
      where certification_id=any($1::uuid[]) order by certification_id,prepared_chunk_id`,
    assets: `select to_jsonb(row) as row from textbook_system_certification_assets row
      where certification_id=any($1::uuid[]) order by certification_id,source_page_id,evidence_kind`,
    aliases: `select to_jsonb(row) as row from private.textbook_system_certification_duplicate_aliases row
      where certification_id=any($1::uuid[]) order by certification_id,local_prepared_chunk_id`,
  } as const;
  const rows: Array<[string,unknown[]]> = [];
  for (const [name,statement] of Object.entries(queries)) {
    rows.push([
      name,
      (await client.query<{ row: unknown }>(statement,[certificationIds])).rows.map((item) => item.row),
    ]);
  }
  return Object.fromEntries(rows);
}

async function systemCertificationTableDigests(client: pg.Client): Promise<Record<string,{ count: number; digest: string }>> {
  const tables = [
    "public.textbook_system_source_classifications",
    "public.textbook_system_lesson_certifications",
    "public.textbook_system_certification_pages",
    "public.textbook_system_certification_chunks",
    "public.textbook_system_certification_assets",
    "public.textbook_system_certification_jobs",
    "private.textbook_system_certification_duplicate_aliases",
    "private.textbook_system_certification_retry_eligibility",
    "public.textbook_ai_prepared_chunks",
  ] as const;
  const digests: Array<[string,{ count: number; digest: string }]> = [];
  for (const table of tables) {
    const row = (await client.query<{ count: number; digest: string }>(
      `select count(*)::int as count,pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
         coalesce(pg_catalog.string_agg(pg_catalog.to_jsonb(row)::text,'' order by pg_catalog.to_jsonb(row)::text),''),
         'utf8'),'sha256'),'hex') as digest from ${table} row`,
    )).rows[0]!;
    digests.push([table,row]);
  }
  return Object.fromEntries(digests);
}

async function countVerifierIdentifierTruncationNotices(
  client: pg.Client,
  certificationIds: string[],
  calls: number,
): Promise<number> {
  let truncationNotices = 0;
  const onNotice = (notice: { message?: string }) => {
    if (/identifier .* will be truncated to/iu.test(notice.message ?? "")) truncationNotices += 1;
  };
  client.on("notice", onNotice);
  try {
    const proof = await client.query<{ total: number; verified: number }>(
      `select count(*)::int as total,
              count(*) filter (where public.verify_textbook_system_grounding_package(
                ($1::uuid[])[((series-1)%pg_catalog.cardinality($1::uuid[]))+1]
              ))::int as verified
         from pg_catalog.generate_series(1,$2::integer) series`,
      [certificationIds,calls],
    );
    expect(proof.rows).toEqual([{ total: calls,verified: calls }]);
  } finally {
    client.off("notice", onNotice);
  }
  return truncationNotices;
}

async function migrationPrefixDirectory(through: string): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "sgk-0069-prefix-"));
  await chmod(directory, 0o700);
  const source = new URL("../migrations/", import.meta.url);
  const files = (await readdir(source)).filter((filename) => /^\d{4}_[a-z0-9_]+\.sql$/u.test(filename)
    && filename <= through).sort();
  for (const filename of files) {
    const destination = join(directory, filename);
    await copyFile(new URL(filename, source), destination);
    await chmod(destination, 0o600);
  }
  return directory;
}

async function dispatchFixture(fixture: Fixture) {
  let payload: Parameters<typeof claimSystemCertificationJob>[1] | undefined;
  const result = await reconcileSystemCertificationJobs({
    connectionString: connectionString!,
    dispatch: async (job) => { payload = job.payload; },
  });
  expect(result.claimed).toBeGreaterThanOrEqual(1);
  expect(result.dispatched).toBeGreaterThanOrEqual(1);
  expect(result.failed).toBe(0);
  expect(payload).toBeDefined();
  return payload!;
}

async function dispatchExactJob(jobId: string) {
  let payload: Parameters<typeof claimSystemCertificationJob>[1] | undefined;
  const result = await reconcileSystemCertificationJobs({
    connectionString: connectionString!,
    jobIds: [jobId],
    limit: 1,
    dispatch: async (job) => { payload = job.payload; },
  });
  expect(result).toMatchObject({ claimed: 1, dispatched: 1, failed: 0 });
  expect(payload).toBeDefined();
  return payload!;
}

async function createStrictTerminalFailure(
  client: pg.Client,
  reasonCode: "machine_evidence_invalid" | "certification_transient_failure" | "trusted_text_missing",
  snapshotHistoricalMachineFailure = false,
) {
  const fixture = await createFixture(client);
  await client.query(
    `insert into textbook_system_source_classifications
       (edition_id,file_id,ingestion_run_id,source_fingerprint,source_kind,reason_code,
        classification_version,classification_hash)
     values ($1,$2,$3,$4,'lesson_book','lesson_catalog_present',
       'sgk-system-cert-v1',$5)`,
    [fixture.editionId, fixture.fileId, fixture.ingestionRunId, fixture.sourceFingerprint, "0".repeat(64)],
  );
  const scope = {
    editionIds: [fixture.editionId],
    expectedEditionScopeHash: createSystemCertificationEditionScopeHash([fixture.editionId]),
    scope: "preexisting-lesson-book-without-current-human" as const,
  };
  const original = (await enqueueSystemCertificationJobs(client, scope)).jobs[0]!;
  const claim = requireClaimed(await claimSystemCertificationJob(client, await dispatchExactJob(original.jobId)));
  await failSystemCertificationJob(client, claim.source, reasonCode, { retry: false });
  if (snapshotHistoricalMachineFailure) {
    await client.query(
      `insert into private.textbook_system_certification_retry_eligibility
         (certification_id,failure_reason,source_fingerprint,attempt_generation)
       values ($1,'machine_evidence_invalid',$2,1)`,
      [claim.source.certificationId, fixture.sourceFingerprint],
    );
  }
  return { fixture, scope, original, claim };
}

function completionInput(
  fixture: Fixture,
  claim: Awaited<ReturnType<typeof claimSystemCertificationJob>>,
): CompleteSystemCertificationInput {
  if (claim.status !== "claimed") throw new Error("expected claimed source");
  const source = claim.source;
  return {
    source,
    pages: fixture.pages.map((page, index) => ({
      pageId: page.id,
      pageNumber: page.pageNumber,
      contentHash: page.contentHash,
      renderedImageSha256: page.renderedImageSha256,
      capabilities: [index === 0 ? "text" : "formula"],
    })),
    chunks: fixture.chunks.map((chunk) => ({
      preparedChunkId: chunk.id,
      sourcePageId: chunk.pageId,
      sourcePageContentHash: fixture.pages.find((page) => page.id === chunk.pageId)!.contentHash,
      evidenceKind: chunk.evidenceKind,
      contentHash: chunk.contentHash,
    })),
    assets: [{
      validationId: fixture.machineValidationId,
      sourcePageId: fixture.pages[1]!.id,
      evidenceKind: "formula" as const,
      contentHash: fixture.machineAssetContentHash,
      validationVersion: fixture.validationVersion,
    }],
    capabilities: ["text", "formula"] as const,
    qualityReport: { passed: true, fixture: "repository" },
  };
}

function requireClaimed(
  claim: Awaited<ReturnType<typeof claimSystemCertificationJob>>,
): Extract<Awaited<ReturnType<typeof claimSystemCertificationJob>>, { status: "claimed" }> {
  if (claim.status !== "claimed") throw new Error(`expected claim, received ${claim.status}`);
  return claim;
}

async function replaceCurrentSource(client: pg.Client, fixture: Fixture): Promise<void> {
  const replacementRunId = randomUUID();
  await client.query("begin");
  try {
    await client.query("set local session_replication_role = replica");
    await client.query(
      `insert into public.textbook_ingestion_runs
         (id, file_id, pipeline_version, status, stage, job_id, structure_revision, structure_hash,
          approved_structure_revision, approved_structure_hash, approved_source_hash,
          approved_by_user_id, approved_at, completed_at)
       select $1, file_id, pipeline_version, 'completed', 'completed', $2,
              structure_revision, structure_hash, approved_structure_revision,
              approved_structure_hash, approved_source_hash, approved_by_user_id,
              clock_timestamp(), clock_timestamp()
         from public.textbook_ingestion_runs where id = $3`,
      [replacementRunId, `replacement:${randomUUID()}`, fixture.ingestionRunId],
    );
    await client.query(
      `update public.textbook_files
          set current_ingestion_run_id = $2, ai_source_revision = ai_source_revision + 1
        where id = $1`,
      [fixture.fileId, replacementRunId],
    );
    await client.query(
      "update public.textbook_editions set active_ingestion_run_id = $2 where id = $1",
      [fixture.editionId, replacementRunId],
    );
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}

type CurrentSourceMutation = "rights" | "ingestion_status" | "preparation_normalization" | "current_pointer";

async function mutateCurrentSource(
  client: pg.Client,
  fixture: Fixture,
  mutation: CurrentSourceMutation,
): Promise<void> {
  await client.query("begin");
  try {
    await client.query("set local session_replication_role = replica");
    if (mutation === "rights") {
      await client.query("update textbook_editions set rights_status='restricted' where id=$1", [fixture.editionId]);
    } else if (mutation === "ingestion_status") {
      await client.query(
        `update textbook_ingestion_runs
            set status='cancelled',stage='cancelled',completed_at=now(),error_code=null,
                lease_token=null,lease_expires_at=null
          where id=$1`,
        [fixture.ingestionRunId],
      );
    } else if (mutation === "preparation_normalization") {
      await client.query(
        "update textbook_ai_preparation_runs set normalization_version='sgk-ai-prep-v0' where id=$1",
        [fixture.preparationRunId],
      );
    } else {
      await client.query("update textbook_files set current_ingestion_run_id=null where id=$1", [fixture.fileId]);
    }
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}

describe.skipIf(process.env.RUN_DB_INTEGRATION !== "1")("system certification repository", () => {
  let client: pg.Client;

  beforeAll(async () => {
    if (!connectionString) throw new Error("DATABASE_URL is required");
    client = new pg.Client({ connectionString });
    await client.connect();
  });

  afterAll(async () => {
    await client.end();
  });

  it("enqueues once, claims the exact source, certifies atomically, and never changes human publication rows", async () => {
    const fixture = await createFixture(client, true);
    const beforePublication = (await client.query("select to_jsonb(p) as row from textbook_lesson_publications p where id = $1", [fixture.publicationId])).rows[0]!.row;

    const first = await enqueueSystemCertificationJobs(client, { editionIds: [fixture.editionId] });
    const second = await enqueueSystemCertificationJobs(client, { editionIds: [fixture.editionId] });
    expect(first).toMatchObject({ created: 1, existing: 0 });
    expect(second).toMatchObject({ created: 0, existing: 0, jobs: [] });

    const payload = await dispatchFixture(fixture);
    const source = requireClaimed(await claimSystemCertificationJob(client, payload));
    expect(source?.source).toMatchObject({
      editionId: fixture.editionId,
      lessonId: fixture.lessonId,
      ingestionRunId: fixture.ingestionRunId,
      preparationRunId: fixture.preparationRunId,
      sourceFingerprint: fixture.sourceFingerprint,
    });

    const completeInput = completionInput(fixture, source);
    completeInput.pages[0]!.capabilities.push("visual");
    const completed = await completeSystemCertification(client, completeInput);
    expect(completed.certificationHash).toMatch(/^[a-f0-9]{64}$/u);
    expect(completed.capabilities).toEqual(["formula", "text"]);
    const mappings = await client.query(
      `select
         (select count(*)::int from textbook_system_certification_pages where certification_id = $1) as pages,
         (select count(*)::int from textbook_system_certification_chunks where certification_id = $1) as chunks,
         (select count(*)::int from textbook_system_certification_assets where certification_id = $1) as assets,
         (select capabilities from textbook_system_certification_pages
           where certification_id = $1 and page_number = 10) as "textPageCapabilities"`,
      [source.source.certificationId],
    );
    expect(mappings.rows[0]).toEqual({ pages: 2, chunks: 2, assets: 1, textPageCapabilities: ["text"] });
    const afterPublication = (await client.query("select to_jsonb(p) as row from textbook_lesson_publications p where id = $1", [fixture.publicationId])).rows[0]!.row;
    expect(afterPublication).toEqual(beforePublication);
  });

  it("certifies an exact page-bound duplicate alias while retaining local citation identity", async () => {
    const fixture = await createFixture(client);
    const alias = await configureDuplicateAliasFixture(client, fixture);
    const outOfScopeAliasLessonId = randomUUID();
    await client.query(
      `insert into textbook_lessons
         (id,edition_id,chapter_title,lesson_code,lesson_title,page_start,page_end,sort_order,source)
       values ($1,$2,'Chương I','Bài 2','Ngoài snapshot',10,11,1,'manual')`,
      [outOfScopeAliasLessonId, fixture.editionId],
    );
    await client.query(
      `insert into textbook_system_source_classifications
         (edition_id,file_id,ingestion_run_id,source_fingerprint,source_kind,reason_code,
          classification_version,classification_hash)
       values ($1,$2,$3,$4,'lesson_book','lesson_catalog_present',$5,$6)`,
      [fixture.editionId,fixture.fileId,fixture.ingestionRunId,fixture.sourceFingerprint,
        SYSTEM_CERTIFICATION_VERSION,"0".repeat(64)],
    );
    await expect(enqueueSystemCertificationJobs(client, {
      editionIds: [fixture.editionId],
      expectedEditionScopeHash: createSystemCertificationEditionScopeHash([fixture.editionId]),
      scope: SYSTEM_CERTIFICATION_STRICT_BACKFILL_SCOPE,
      limit: 1,
      dryRun: true,
    })).rejects.toThrow("textbook_system_certification_alias_lesson_scope_required");
    const unrelatedLessonId = randomUUID();
    await expect(enqueueSystemCertificationJobs(client, {
      editionIds: [fixture.editionId],
      expectedEditionScopeHash: createSystemCertificationEditionScopeHash([fixture.editionId]),
      lessonIds: [unrelatedLessonId],
      expectedLessonScopeHash: createSystemCertificationLessonScopeHash([unrelatedLessonId]),
      scope: SYSTEM_CERTIFICATION_STRICT_BACKFILL_SCOPE,
      limit: 1,
      dryRun: true,
    })).rejects.toThrow("textbook_system_certification_lesson_scope_candidate_changed");
    const scope = {
      editionIds: [fixture.editionId],
      expectedEditionScopeHash: createSystemCertificationEditionScopeHash([fixture.editionId]),
      lessonIds: [fixture.lessonId],
      expectedLessonScopeHash: createSystemCertificationLessonScopeHash([fixture.lessonId]),
      scope: SYSTEM_CERTIFICATION_STRICT_BACKFILL_SCOPE,
      limit: 1,
    };
    const dryRun = await enqueueSystemCertificationJobs(client, { ...scope, dryRun: true });
    expect(dryRun).toMatchObject({ candidateCount: 1, skipCounts: { trusted_text_missing: 0 } });
    expect(dryRun.candidates).toEqual([{ editionId: fixture.editionId, lessonId: fixture.lessonId }]);
    expect(dryRun.skipped).toEqual([]);
    const enqueued = await enqueueSystemCertificationJobs(client, scope);
    expect(enqueued).toMatchObject({ created: 1, candidateCount: 1 });
    const payload = await dispatchExactJob(enqueued.jobs[0]!.jobId);
    const claim = requireClaimed(await claimSystemCertificationJob(client, payload));
    const loaded = await loadClaimedSystemEvidence(client, claim.source);
    const evidence = buildSystemEvidence(loaded);
    expect(evidence).toMatchObject({
      capabilities: ["text"],
      blockedReasons: { untrusted_text_chunk: 1 },
      chunks: [{
        preparedChunkId: alias.localPreparedChunkId,
        sourcePageId: alias.localSourcePageId,
        canonicalPreparedChunkId: alias.canonicalPreparedChunkId,
        canonicalSourcePageId: alias.canonicalSourcePageId,
      }],
    });

    const beforePrepared = (await client.query(
      `select id,content_hash,retrieval_eligible,duplicate_of_chunk_index,quality_status,quality_reasons
         from textbook_ai_prepared_chunks where id=any($1::uuid[]) order by id`,
      [[alias.localPreparedChunkId,alias.canonicalPreparedChunkId]],
    )).rows;
    await expect(client.query(
      `insert into private.textbook_system_certification_duplicate_aliases
         (certification_id,preparation_run_id,source_fingerprint,
          local_prepared_chunk_id,local_source_page_id,local_source_page_content_hash,local_content_hash,
          canonical_prepared_chunk_id,canonical_source_page_id,canonical_source_page_content_hash,
          canonical_content_hash,alias_version,alias_validation_hash)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,
         'sgk-system-duplicate-alias-v1',$12)`,
      [claim.source.certificationId,fixture.preparationRunId,fixture.sourceFingerprint,
        alias.localPreparedChunkId,alias.localSourcePageId,alias.localSourcePageContentHash,
        alias.localContentHash,alias.canonicalPreparedChunkId,alias.canonicalSourcePageId,
        alias.canonicalSourcePageContentHash,"f".repeat(64),"0".repeat(64)],
    )).rejects.toThrow(/duplicate_alias_scope_invalid/iu);

    const left = new pg.Client({ connectionString });
    const right = new pg.Client({ connectionString });
    await Promise.all([left.connect(),right.connect()]);
    try {
      const registrationSql = `select private.register_textbook_system_certification_duplicate_alias(
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12
      ) as validation_hash`;
      const registrationValues = [claim.source.certificationId,claim.source.jobId,claim.source.leaseToken,
        alias.localPreparedChunkId,alias.localSourcePageId,alias.localSourcePageContentHash,
        alias.localContentHash,alias.canonicalPreparedChunkId,alias.canonicalSourcePageId,
        alias.canonicalSourcePageContentHash,alias.canonicalContentHash,fixture.sourceFingerprint];
      const [one,two] = await Promise.all([
        left.query<{ validation_hash: string }>(registrationSql,registrationValues),
        right.query<{ validation_hash: string }>(registrationSql,registrationValues),
      ]);
      expect(one.rows[0]!.validation_hash).toBe(two.rows[0]!.validation_hash);
    } finally {
      await Promise.all([left.end(),right.end()]);
    }

    const input = completionInput(fixture, claim);
    input.chunks = evidence.chunks;
    const completed = await completeSystemCertification(client, input);
    expect(completed.capabilities).toEqual(["formula","text"]);
    const proof = await client.query(
      `select private.verify_textbook_system_grounding_package($1) as verified,
              (select count(*)::int from private.textbook_system_certification_duplicate_aliases
                where certification_id=$1) as aliases,
              (select source_page_id from textbook_system_certification_chunks
                where certification_id=$1) as local_page`,
      [claim.source.certificationId],
    );
    expect(proof.rows[0]).toEqual({ verified: true, aliases: 1, local_page: alias.localSourcePageId });
    const afterPrepared = (await client.query(
      `select id,content_hash,retrieval_eligible,duplicate_of_chunk_index,quality_status,quality_reasons
         from textbook_ai_prepared_chunks where id=any($1::uuid[]) order by id`,
      [[alias.localPreparedChunkId,alias.canonicalPreparedChunkId]],
    )).rows;
    expect(afterPrepared).toEqual(beforePrepared);
  });

  it.runIf(process.env.RUN_0069_MIGRATION_COMPAT === "1")(
    "keeps hash cohorts immutable while 0070 removes notices and 0071 hardens verifier execution",
    async () => {
      if (!connectionString) throw new Error("DATABASE_URL is required");
      const ledgerBefore = await client.query<{ filename: string }>(
        "select filename from app_migrations.schema_migrations order by filename desc limit 1",
      );
      expect(ledgerBefore.rows[0]?.filename).toBe("0067_sgk_system_certification_attempt_generation.sql");

      const direct = await certifyDirectCompatibilityFixture(client);
      expect((await client.query<{ verified: boolean }>(
        "select public.verify_textbook_system_grounding_package($1) as verified", [direct.certificationId],
      )).rows[0]?.verified).toBe(true);

      const prefix = await migrationPrefixDirectory("0068_sgk_system_duplicate_page_alias.sql");
      try {
        await applyPendingMigrations({ connectionString, migrationsDirectory: prefix });
      } finally {
        await rm(prefix, { recursive: true, force: true });
      }
      const legacyAlias = await certifyAliasCompatibilityFixture(client);
      expect((await client.query<{ direct: boolean; alias: boolean }>(
        `select public.verify_textbook_system_grounding_package($1) as direct,
                public.verify_textbook_system_grounding_package($2) as alias`,
        [direct.certificationId,legacyAlias.certificationId],
      )).rows[0]).toEqual({ direct: false, alias: true });

      const preservedIds = [direct.certificationId,legacyAlias.certificationId];
      const before = await compatibilityRows(client,preservedIds);
      const through0069 = await migrationPrefixDirectory("0069_sgk_system_chunk_hash_compatibility.sql");
      try {
        await applyPendingMigrations({ connectionString, migrationsDirectory: through0069 });
      } finally {
        await rm(through0069, { recursive: true, force: true });
      }
      const after = await compatibilityRows(client,preservedIds);
      expect(after).toEqual(before);
      expect((await client.query<{ direct: boolean; alias: boolean }>(
        `select public.verify_textbook_system_grounding_package($1) as direct,
                public.verify_textbook_system_grounding_package($2) as alias`,
        preservedIds,
      )).rows[0]).toEqual({ direct: true, alias: true });

      const canonicalAlias = await certifyAliasCompatibilityFixture(client);
      const canonicalProof = await client.query<{
        stored: string; canonical: string; legacy: string | null; verified: boolean;
      }>(
        `select mapped.chunk_validation_hash as stored,
                private.textbook_system_certification_chunk_validation_hash(
                  mapped.certification_id,mapped.prepared_chunk_id,mapped.source_page_id,
                  mapped.source_page_content_hash,mapped.evidence_kind,mapped.source_char_start,
                  mapped.source_char_end,mapped.content_hash,mapped.quality_status,
                  mapped.quality_reasons,mapped.capability,mapped.canonical_content_hash,
                  mapped.validation_version
                ) as canonical,
                private.textbook_system_certification_legacy_0068_alias_chunk_validation_hash(
                  mapped.certification_id,mapped.prepared_chunk_id,mapped.source_page_id,
                  mapped.source_page_content_hash,mapped.evidence_kind,mapped.source_char_start,
                  mapped.source_char_end,mapped.content_hash,mapped.quality_status,
                  mapped.quality_reasons,mapped.capability,mapped.canonical_content_hash,
                  mapped.validation_version
                ) as legacy,
                public.verify_textbook_system_grounding_package(mapped.certification_id) as verified
           from textbook_system_certification_chunks mapped
          where mapped.certification_id=$1`,
        [canonicalAlias.certificationId],
      );
      expect(canonicalProof.rowCount).toBe(1);
      expect(canonicalProof.rows[0]).toMatchObject({ verified: true });
      expect(canonicalProof.rows[0]!.stored).toBe(canonicalProof.rows[0]!.canonical);
      expect(canonicalProof.rows[0]!.stored).not.toBe(canonicalProof.rows[0]!.legacy);

      const tampered = await client.query<{ accepted: boolean; metadataAccepted: boolean }>(
        `select private.textbook_system_certification_chunk_validation_hash_is_valid(
                  repeat('f',64),mapped.certification_id,mapped.prepared_chunk_id,mapped.source_page_id,
                  mapped.source_page_content_hash,mapped.evidence_kind,mapped.source_char_start,
                  mapped.source_char_end,mapped.content_hash,mapped.quality_status,
                  mapped.quality_reasons,mapped.capability,mapped.canonical_content_hash,
                  mapped.validation_version
                ) as accepted,
                private.textbook_system_certification_chunk_validation_hash_is_valid(
                  mapped.chunk_validation_hash,mapped.certification_id,mapped.prepared_chunk_id,
                  mapped.source_page_id,repeat('e',64),mapped.evidence_kind,mapped.source_char_start,
                  mapped.source_char_end,mapped.content_hash,mapped.quality_status,
                  mapped.quality_reasons,mapped.capability,mapped.canonical_content_hash,
                  mapped.validation_version
                ) as "metadataAccepted"
           from textbook_system_certification_chunks mapped
          where mapped.certification_id=$1`,
        [legacyAlias.certificationId],
      );
      expect(tampered.rows).toEqual([{ accepted: false, metadataAccepted: false }]);

      const legacyRowsBeforeTamper = await compatibilityRows(client,[legacyAlias.certificationId]);
      await client.query("begin");
      try {
        await client.query("set local session_replication_role=replica");
        await client.query(
          `update private.textbook_system_certification_duplicate_aliases
              set alias_validation_hash=repeat('f',64)
            where certification_id=$1`,
          [legacyAlias.certificationId],
        );
        expect((await client.query<{ verified: boolean }>(
          "select public.verify_textbook_system_grounding_package($1) as verified",
          [legacyAlias.certificationId],
        )).rows[0]?.verified).toBe(false);
      } finally {
        await client.query("rollback");
      }
      expect(await compatibilityRows(client,[legacyAlias.certificationId])).toEqual(legacyRowsBeforeTamper);
      expect((await client.query<{ verified: boolean }>(
        "select public.verify_textbook_system_grounding_package($1) as verified",
        [legacyAlias.certificationId],
      )).rows[0]?.verified).toBe(true);

      const allCompatibilityIds = [...preservedIds,canonicalAlias.certificationId];
      const before0070 = await compatibilityRows(client,allCompatibilityIds);
      const before0071Digests = await systemCertificationTableDigests(client);
      expect(await countVerifierIdentifierTruncationNotices(client,allCompatibilityIds,3))
        .toBeGreaterThan(0);

      await client.query("begin");
      try {
        await client.query("set local role service_role");
        await expect(client.query(
          "select public.verify_textbook_system_grounding_package($1) as verified",
          [direct.certificationId],
        )).rejects.toMatchObject({ code: "42501" });
      } finally {
        await client.query("rollback");
      }

      await applyPendingMigrations({
        connectionString,
        migrationsDirectory: new URL("../migrations/", import.meta.url).pathname,
      });

      expect(await compatibilityRows(client,allCompatibilityIds)).toEqual(before0070);
      expect(await systemCertificationTableDigests(client)).toEqual(before0071Digests);
      expect(await countVerifierIdentifierTruncationNotices(client,allCompatibilityIds,708)).toBe(0);

      const verify708 = async (verificationClient: pg.Client) => verificationClient.query<{
        total: number; verified: number;
      }>(
        `select count(*)::int as total,
                count(*) filter (where public.verify_textbook_system_grounding_package(
                  ($1::uuid[])[((series-1)%pg_catalog.cardinality($1::uuid[]))+1]
                ))::int as verified
           from pg_catalog.generate_series(1,708) series`,
        [allCompatibilityIds],
      );
      await client.query("begin");
      try {
        await client.query("set local role service_role");
        expect((await verify708(client)).rows).toEqual([{ total: 708,verified: 708 }]);
        await expect(client.query(
          `select private.textbook_system_certification_chunk_validation_hash_is_valid(
             null::text,null::uuid,null::uuid,null::uuid,null::text,null::text,null::integer,
             null::integer,null::text,null::text,null::text[],null::text,null::text,null::text
           )`,
        )).rejects.toMatchObject({ code: "42501" });
      } finally {
        await client.query("rollback");
      }
      for (const role of ["anon","authenticated"] as const) {
        await client.query("begin");
        try {
          await client.query(`set local role ${role}`);
          await expect(client.query(
            "select public.verify_textbook_system_grounding_package($1)",[direct.certificationId],
          )).rejects.toMatchObject({ code: "42501" });
        } finally {
          await client.query("rollback");
        }
      }
      const postgresUrl = new URL(connectionString);
      postgresUrl.username = "postgres";
      const postgresClient = new pg.Client({ connectionString: postgresUrl.toString() });
      await postgresClient.connect();
      try {
        expect((await verify708(postgresClient)).rows).toEqual([{ total: 708,verified: 708 }]);
      } finally {
        await postgresClient.end();
      }

      const rowsBeforeDefinerTamper = await compatibilityRows(client,[legacyAlias.certificationId]);
      await client.query("begin");
      try {
        await client.query("set local session_replication_role=replica");
        await client.query(
          `update private.textbook_system_certification_duplicate_aliases
              set alias_validation_hash=repeat('f',64) where certification_id=$1`,
          [legacyAlias.certificationId],
        );
        await client.query("set local role service_role");
        expect((await client.query<{ verified: boolean }>(
          "select public.verify_textbook_system_grounding_package($1) as verified",
          [legacyAlias.certificationId],
        )).rows).toEqual([{ verified: false }]);
      } finally {
        await client.query("rollback");
      }
      expect(await compatibilityRows(client,[legacyAlias.certificationId])).toEqual(rowsBeforeDefinerTamper);

      const audit = await readSystemCertificationAudit(client);
      expect(audit.certification).toMatchObject({
        current: 3,
        verifierCandidates: 3,
        verifierFalse: 0,
        verifierErrors: 0,
      });

      const security = await client.query<{
        tail: string; ledgerCount: number; checksum: string; oldLegacyMissing: boolean;
        anonPublicVerifier: boolean; authenticatedPublicVerifier: boolean;
        servicePublicVerifier: boolean; privateVerifierHardened: boolean; publicVerifierInvoker: boolean;
        privateVerifierNoDynamicSql: boolean; anonLegacy: boolean; authenticatedValidity: boolean;
        serviceValidity: boolean; serviceCanonical: boolean; aliasRls: boolean;
        aliasForcedRls: boolean; helpersHardened: boolean;
      }>(
        `select (select filename from app_migrations.schema_migrations order by filename desc limit 1) as tail,
                (select count(*)::int from app_migrations.schema_migrations) as "ledgerCount",
                (select checksum from app_migrations.schema_migrations
                  where filename='0071_sgk_system_verifier_execution_boundary.sql') as checksum,
                has_function_privilege('anon','public.verify_textbook_system_grounding_package(uuid)','execute') as "anonPublicVerifier",
                has_function_privilege('authenticated','public.verify_textbook_system_grounding_package(uuid)','execute') as "authenticatedPublicVerifier",
                has_function_privilege('service_role','public.verify_textbook_system_grounding_package(uuid)','execute') as "servicePublicVerifier",
                (select function.prosecdef
                          and pg_catalog.pg_get_userbyid(function.proowner)='supabase_admin'
                          and function.proconfig @> array['search_path=""']::text[]
                   from pg_catalog.pg_proc function
                  where function.oid='private.verify_textbook_system_grounding_package(uuid)'::pg_catalog.regprocedure
                ) as "privateVerifierHardened",
                (select not function.prosecdef and function.proconfig @> array['search_path=""']::text[]
                   from pg_catalog.pg_proc function
                  where function.oid='public.verify_textbook_system_grounding_package(uuid)'::pg_catalog.regprocedure
                ) as "publicVerifierInvoker",
                (select pg_catalog.strpos(pg_catalog.upper(function.prosrc),'EXECUTE')=0
                   from pg_catalog.pg_proc function
                  where function.oid='private.verify_textbook_system_grounding_package(uuid)'::pg_catalog.regprocedure
                ) as "privateVerifierNoDynamicSql",
                to_regprocedure(
                  'private.textbook_system_certification_legacy_0068_alias_chunk_validatio(uuid,uuid,uuid,text,text,integer,integer,text,text,text[],text,text,text)'
                ) is null as "oldLegacyMissing",
                has_function_privilege('anon',
                  'private.sgk_cert_legacy_0068_alias_chunk_hash(uuid,uuid,uuid,text,text,integer,integer,text,text,text[],text,text,text)',
                  'execute') as "anonLegacy",
                has_function_privilege('authenticated',
                  'private.textbook_system_certification_chunk_validation_hash_is_valid(text,uuid,uuid,uuid,text,text,integer,integer,text,text,text[],text,text,text)',
                  'execute') as "authenticatedValidity",
                has_function_privilege('service_role',
                  'private.textbook_system_certification_chunk_validation_hash_is_valid(text,uuid,uuid,uuid,text,text,integer,integer,text,text,text[],text,text,text)',
                  'execute') as "serviceValidity",
                has_function_privilege('service_role',
                  'private.textbook_system_certification_chunk_validation_hash(uuid,uuid,uuid,text,text,integer,integer,text,text,text[],text,text,text)',
                  'execute') as "serviceCanonical",
                (select relation.relrowsecurity from pg_catalog.pg_class relation
                  join pg_catalog.pg_namespace namespace on namespace.oid=relation.relnamespace
                 where namespace.nspname='private'
                   and relation.relname='textbook_system_certification_duplicate_aliases') as "aliasRls",
                (select relation.relforcerowsecurity from pg_catalog.pg_class relation
                  join pg_catalog.pg_namespace namespace on namespace.oid=relation.relnamespace
                 where namespace.nspname='private'
                   and relation.relname='textbook_system_certification_duplicate_aliases') as "aliasForcedRls",
                (select pg_catalog.bool_and(function.prosecdef
                         and pg_catalog.pg_get_userbyid(function.proowner)=current_user
                         and function.proconfig @> array['search_path=""']::text[])
                   from pg_catalog.pg_proc function
                   join pg_catalog.pg_namespace namespace on namespace.oid=function.pronamespace
                  where namespace.nspname='private'
                    and function.proname in (
                      'textbook_system_certification_chunk_validation_hash',
                      'sgk_cert_legacy_0068_alias_chunk_hash',
                      'textbook_system_certification_chunk_validation_hash_is_valid'
                    )) as "helpersHardened"`,
      );
      expect(security.rows[0]).toEqual({
        tail: "0071_sgk_system_verifier_execution_boundary.sql",
        ledgerCount: 72,
        checksum: expect.stringMatching(/^[a-f0-9]{64}$/u),
        anonPublicVerifier: false,
        authenticatedPublicVerifier: false,
        servicePublicVerifier: true,
        privateVerifierHardened: true,
        publicVerifierInvoker: true,
        privateVerifierNoDynamicSql: true,
        oldLegacyMissing: true,
        anonLegacy: false,
        authenticatedValidity: false,
        serviceValidity: false,
        serviceCanonical: true,
        aliasRls: true,
        aliasForcedRls: true,
        helpersHardened: true,
      });
    },
    300_000,
  );

  it("reconciles only the exact requested certification job IDs", async () => {
    const selected = await createFixture(client);
    const dormant = await createFixture(client);
    const selectedJob = (await enqueueSystemCertificationJobs(client, {
      editionIds: [selected.editionId],
    })).jobs[0]!;
    const dormantJob = (await enqueueSystemCertificationJobs(client, {
      editionIds: [dormant.editionId],
    })).jobs[0]!;
    const dispatched: string[] = [];
    const result = await reconcileSystemCertificationJobs({
      connectionString: connectionString!,
      jobIds: [selectedJob.jobId],
      limit: 25,
      dispatch: async (job) => { dispatched.push(job.id); },
    });
    expect(result).toMatchObject({ claimed: 1, dispatched: 1, failed: 0 });
    expect(dispatched).toEqual([selectedJob.jobId]);
    expect((await client.query(
      "select id, status from textbook_system_certification_jobs where id=any($1::uuid[]) order by id",
      [[selectedJob.jobId, dormantJob.jobId]],
    )).rows).toEqual([
      { id: selectedJob.jobId, status: "dispatched" },
      { id: dormantJob.jobId, status: "pending" },
    ].sort((left, right) => left.id.localeCompare(right.id)));
    await expect(reconcileSystemCertificationJobs({
      connectionString: connectionString!,
      jobIds: ["not-a-uuid"],
      dispatch: async () => undefined,
    })).rejects.toThrow("textbook_system_certification_reconcile_job_ids_invalid");
  });

  it("strict backfill accepts only a pre-existing lesson-book classification", async () => {
    const fixture = await createFixture(client);
    const strictInput = {
      editionIds: [fixture.editionId],
      expectedEditionScopeHash: createSystemCertificationEditionScopeHash([fixture.editionId]),
      scope: "preexisting-lesson-book-without-current-human" as const,
      limit: 1,
    };
    const missingClassification = await enqueueSystemCertificationJobs(client, strictInput);
    expect(missingClassification).toMatchObject({ created: 0, existing: 0, jobs: [] });
    expect(missingClassification.skipCounts.preexisting_classification_required).toBe(1);
    expect((await client.query(
      "select count(*)::int as count from textbook_system_source_classifications where edition_id=$1",
      [fixture.editionId],
    )).rows[0]!.count).toBe(0);

    await client.query(
      `insert into textbook_system_source_classifications
         (edition_id,file_id,ingestion_run_id,source_fingerprint,source_kind,reason_code,
          classification_version,classification_hash)
       values ($1,$2,$3,$4,'lesson_book','lesson_catalog_present',
         'sgk-system-cert-v1',$5)`,
      [fixture.editionId, fixture.fileId, fixture.ingestionRunId, fixture.sourceFingerprint, "0".repeat(64)],
    );
    const preview = await enqueueSystemCertificationJobs(client, { ...strictInput, dryRun: true });
    expect(preview).toMatchObject({ created: 0, existing: 0, candidateCount: 1 });
    expect(preview.candidates).toEqual([{ editionId: fixture.editionId, lessonId: fixture.lessonId }]);
    expect((await client.query(
      "select count(*)::int as count from textbook_system_lesson_certifications where edition_id=$1",
      [fixture.editionId],
    )).rows[0]!.count).toBe(0);

    const applied = await enqueueSystemCertificationJobs(client, strictInput);
    expect(applied).toMatchObject({ created: 1, existing: 0, candidateCount: 1 });
  });

  it("strict backfill preserves an exact current human publication and creates no system work", async () => {
    const fixture = await createFixture(client, true);
    await client.query(
      `insert into textbook_system_source_classifications
         (edition_id,file_id,ingestion_run_id,source_fingerprint,source_kind,reason_code,
          classification_version,classification_hash)
       values ($1,$2,$3,$4,'lesson_book','lesson_catalog_present',
         'sgk-system-cert-v1',$5)`,
      [fixture.editionId, fixture.fileId, fixture.ingestionRunId, fixture.sourceFingerprint, "0".repeat(64)],
    );
    await client.query("begin");
    await client.query("set local session_replication_role = replica");
    await client.query(
      `update textbook_lesson_publications
          set status='published', publication_hash=$2, published_at=clock_timestamp()
        where id=$1`,
      [fixture.publicationId, "f".repeat(64)],
    );
    await client.query("commit");
    const before = (await client.query(
      "select to_jsonb(row) as value from textbook_lesson_publications row where id=$1",
      [fixture.publicationId],
    )).rows[0]!.value;
    const result = await enqueueSystemCertificationJobs(client, {
      editionIds: [fixture.editionId],
      expectedEditionScopeHash: createSystemCertificationEditionScopeHash([fixture.editionId]),
      scope: "preexisting-lesson-book-without-current-human",
      limit: 1,
    });
    expect(result).toMatchObject({ created: 0, existing: 0, candidateCount: 0, jobs: [] });
    expect(result.skipCounts.current_human_preserved).toBe(1);
    expect((await client.query(
      "select count(*)::int as count from textbook_system_lesson_certifications where edition_id=$1",
      [fixture.editionId],
    )).rows[0]!.count).toBe(0);
    expect((await client.query(
      "select to_jsonb(row) as value from textbook_lesson_publications row where id=$1",
      [fixture.publicationId],
    )).rows[0]!.value).toEqual(before);
  });

  it("strict backfill leaves lessons without canonical trusted chunks unclaimed", async () => {
    const fixture = await createFixture(client);
    await client.query(
      `insert into textbook_system_source_classifications
         (edition_id,file_id,ingestion_run_id,source_fingerprint,source_kind,reason_code,
          classification_version,classification_hash)
       values ($1,$2,$3,$4,'lesson_book','lesson_catalog_present',
         'sgk-system-cert-v1',$5)`,
      [fixture.editionId, fixture.fileId, fixture.ingestionRunId, fixture.sourceFingerprint, "0".repeat(64)],
    );
    await client.query("begin");
    await client.query("set local session_replication_role = replica");
    await client.query(
      `update textbook_ai_prepared_chunks
          set quality_status='needs_review', quality_reasons=array['low_ocr_confidence']::text[]
        where preparation_run_id=$1`,
      [fixture.preparationRunId],
    );
    await client.query("commit");
    const result = await enqueueSystemCertificationJobs(client, {
      editionIds: [fixture.editionId],
      expectedEditionScopeHash: createSystemCertificationEditionScopeHash([fixture.editionId]),
      scope: "preexisting-lesson-book-without-current-human",
      limit: 1,
    });
    expect(result).toMatchObject({ created: 0, existing: 0, candidateCount: 0, jobs: [] });
    expect(result.skipCounts.trusted_text_missing).toBe(1);
    expect((await client.query(
      "select count(*)::int as count from textbook_system_lesson_certifications where edition_id=$1",
      [fixture.editionId],
    )).rows[0]!.count).toBe(0);
  });

  it("fences lease loss and rolls every mapping back when one reference is invalid", async () => {
    const fixture = await createFixture(client);
    await enqueueSystemCertificationJobs(client, { editionIds: [fixture.editionId] });
    const source = requireClaimed(await claimSystemCertificationJob(client, await dispatchFixture(fixture)));
    const wrongLease = { status: "claimed" as const, source: { ...source.source, leaseToken: randomUUID() } };
    await expect(completeSystemCertification(client, completionInput(fixture, wrongLease))).rejects.toThrow(/lease_lost/iu);

    const input = completionInput(fixture, source);
    input.chunks[1]!.contentHash = "f".repeat(64);
    await expect(completeSystemCertification(client, input)).rejects.toThrow(/source|content|lease/iu);
    const counts = await client.query(
      `select
         (select count(*)::int from textbook_system_certification_pages where certification_id = $1) as pages,
         (select count(*)::int from textbook_system_certification_chunks where certification_id = $1) as chunks,
         (select count(*)::int from textbook_system_certification_assets where certification_id = $1) as assets`,
      [source.source.certificationId],
    );
    expect(counts.rows[0]).toEqual({ pages: 0, chunks: 0, assets: 0 });
  });

  it("loses safely when the source changes before claim or after claim", async () => {
    const beforeClaim = await createFixture(client);
    await enqueueSystemCertificationJobs(client, { editionIds: [beforeClaim.editionId] });
    const beforeClaimPayload = await dispatchFixture(beforeClaim);
    await replaceCurrentSource(client, beforeClaim);
    expect(await claimSystemCertificationJob(client, beforeClaimPayload)).toEqual({
      status: "retryable",
      reasonCode: "source_stale",
    });
    const staleRecovery = await reconcileSystemCertificationJobs({
      connectionString: connectionString!,
      limit: 100,
      dispatch: async () => undefined,
    });
    expect(staleRecovery.terminalized).toBeGreaterThanOrEqual(1);
    expect((await client.query(
      `select header.status, header.error_code as header_error,
              job.status as job_status, job.error_code as job_error
         from textbook_system_certification_jobs job
         join textbook_system_lesson_certifications header on header.id=job.certification_id
        where job.id=$1`,
      [beforeClaimPayload.certificationJobId],
    )).rows[0]).toEqual({
      status: "draft",
      header_error: null,
      job_status: "failed",
      job_error: "source_stale",
    });

    const afterClaim = await createFixture(client);
    await enqueueSystemCertificationJobs(client, { editionIds: [afterClaim.editionId] });
    const source = requireClaimed(await claimSystemCertificationJob(client, await dispatchFixture(afterClaim)));
    await replaceCurrentSource(client, afterClaim);
    await expect(completeSystemCertification(client, completionInput(afterClaim, source))).rejects.toThrow(/source_changed/iu);
    const state = await client.query(
      `select header.status, job.status as "jobStatus",
              (select count(*)::int from textbook_system_certification_pages where certification_id = header.id) as pages
         from textbook_system_lesson_certifications header
         join textbook_system_certification_jobs job on job.certification_id = header.id
        where header.id = $1`,
      [source.source.certificationId],
    );
    expect(state.rows[0]).toEqual({ status: "draft", jobStatus: "processing", pages: 0 });
  });

  it.each([
    "rights",
    "ingestion_status",
    "preparation_normalization",
    "current_pointer",
  ] as const)("classifies a %s mutation consistently before claim and in durable recovery", async (mutation) => {
    const fixture = await createFixture(client);
    await enqueueSystemCertificationJobs(client, { editionIds: [fixture.editionId] });
    const payload = await dispatchFixture(fixture);
    await mutateCurrentSource(client, fixture, mutation);
    await expect(claimSystemCertificationJob(client, payload)).resolves.toEqual({
      status: "retryable",
      reasonCode: "source_stale",
    });
    const recovery = await reconcileSystemCertificationJobs({
      connectionString: connectionString!,
      limit: 100,
      dispatch: async () => undefined,
    });
    expect(recovery.terminalized).toBeGreaterThanOrEqual(1);
    expect((await client.query(
      "select status,error_code from textbook_system_certification_jobs where id=$1",
      [payload.certificationJobId],
    )).rows[0]).toEqual({ status: "failed", error_code: "source_stale" });
  });

  it.each([
    "rights",
    "ingestion_status",
    "preparation_normalization",
    "current_pointer",
  ] as const)("fences heartbeat, completion and failure after a claimed %s mutation", async (mutation) => {
    const fixture = await createFixture(client);
    await enqueueSystemCertificationJobs(client, { editionIds: [fixture.editionId] });
    const claim = requireClaimed(await claimSystemCertificationJob(client, await dispatchFixture(fixture)));
    await mutateCurrentSource(client, fixture, mutation);
    await expect(heartbeatSystemCertificationJob(client, claim.source)).rejects.toThrow(/source_changed/iu);
    await expect(completeSystemCertification(client, completionInput(fixture, claim))).rejects.toThrow(/source_changed/iu);
    await expect(failSystemCertificationJob(client, claim.source, "transient_fixture", { retry: true }))
      .rejects.toThrow(/source_changed/iu);
  });

  it("fences the post-callback dispatch transition with the same current-source predicate", async () => {
    const fixture = await createFixture(client);
    await enqueueSystemCertificationJobs(client, { editionIds: [fixture.editionId] });
    await expect(reconcileSystemCertificationJobs({
      connectionString: connectionString!,
      limit: 100,
      dispatch: async (job) => {
        if (job.payload.editionId === fixture.editionId) {
          await mutateCurrentSource(client, fixture, "ingestion_status");
        }
      },
    })).rejects.toThrow(/dispatch_source_changed/iu);
    const recovery = await reconcileSystemCertificationJobs({
      connectionString: connectionString!,
      limit: 100,
      dispatch: async () => undefined,
    });
    expect(recovery.terminalized).toBeGreaterThanOrEqual(1);
    expect((await client.query(
      `select job.status,job.error_code
         from textbook_system_certification_jobs job
         join textbook_system_lesson_certifications header on header.id=job.certification_id
        where header.edition_id=$1`,
      [fixture.editionId],
    )).rows[0]).toEqual({ status: "failed", error_code: "source_stale" });
  });

  it("retries with a new lease and terminalizes both durable rows when requested", async () => {
    const fixture = await createFixture(client);
    await enqueueSystemCertificationJobs(client, { editionIds: [fixture.editionId] });
    const first = requireClaimed(await claimSystemCertificationJob(client, await dispatchFixture(fixture)));
    const retry = await failSystemCertificationJob(client, first.source, "temporary_model_failure", { retry: true, retryDelayMs: 1 });
    expect(retry).toEqual({ status: "pending", retryScheduled: true });
    await client.query("update textbook_system_certification_jobs set next_attempt_at = clock_timestamp() where id = $1", [first.source.jobId]);
    const second = requireClaimed(await claimSystemCertificationJob(client, await dispatchFixture(fixture)));
    expect(second.source.leaseToken).not.toBe(first.source.leaseToken);

    const terminal = await failSystemCertificationJob(client, second.source, "invalid_certification_output", { retry: false });
    expect(terminal).toEqual({ status: "failed", retryScheduled: false });
    const rows = await client.query(
      `select header.status, header.error_code as "headerError", job.status as "jobStatus", job.error_code as "jobError"
         from textbook_system_lesson_certifications header
         join textbook_system_certification_jobs job on job.certification_id = header.id
        where header.id = $1`,
      [second.source.certificationId],
    );
    expect(rows.rows[0]).toEqual({
      status: "failed", headerError: "invalid_certification_output",
      jobStatus: "failed", jobError: "invalid_certification_output",
    });
  });

  it("creates one monotonic immutable retry attempt only for an allowlisted unchanged trusted failure", async () => {
    const fixture = await createFixture(client);
    await client.query(
      `insert into textbook_system_source_classifications
         (edition_id,file_id,ingestion_run_id,source_fingerprint,source_kind,reason_code,
          classification_version,classification_hash)
       values ($1,$2,$3,$4,'lesson_book','lesson_catalog_present',
         'sgk-system-cert-v1',$5)`,
      [fixture.editionId, fixture.fileId, fixture.ingestionRunId, fixture.sourceFingerprint, "0".repeat(64)],
    );
    const scope = {
      editionIds: [fixture.editionId],
      expectedEditionScopeHash: createSystemCertificationEditionScopeHash([fixture.editionId]),
      scope: "preexisting-lesson-book-without-current-human" as const,
    };
    const original = (await enqueueSystemCertificationJobs(client, scope)).jobs[0]!;
    const claim = requireClaimed(await claimSystemCertificationJob(client, await dispatchFixture(fixture)));
    await failSystemCertificationJob(client, claim.source, "machine_evidence_invalid", { retry: false });
    await client.query(
      `insert into private.textbook_system_certification_retry_eligibility
         (certification_id,failure_reason,source_fingerprint,attempt_generation)
       values ($1,'machine_evidence_invalid',$2,1)`,
      [claim.source.certificationId, fixture.sourceFingerprint],
    );
    const before = (await client.query(
      `select to_jsonb(header) as header, to_jsonb(job) as job
         from textbook_system_lesson_certifications header
         join textbook_system_certification_jobs job on job.certification_id=header.id
        where job.id=$1`,
      [original.jobId],
    )).rows[0]!;
    const audit = await readSystemCertificationCorpusFingerprint(client);
    const preview = await retrySystemCertificationFailure(client, {
      ...scope, failedJobId: original.jobId, expectedAuditFingerprint: audit, dryRun: true,
    });
    expect(preview).toMatchObject({ eligible: true, created: false, attemptGeneration: 2 });
    const applied = await retrySystemCertificationFailure(client, {
      ...scope, failedJobId: original.jobId, expectedAuditFingerprint: audit,
    });
    expect(applied).toMatchObject({ eligible: true, created: true, attemptGeneration: 2, status: "pending" });
    const replay = await retrySystemCertificationFailure(client, {
      ...scope, failedJobId: original.jobId, expectedAuditFingerprint: audit,
    });
    expect(replay).toMatchObject({ eligible: true, created: false, attemptGeneration: 2, status: "pending" });
    expect(replay.jobId).toBe(applied.jobId);
    expect((await client.query(
      `select to_jsonb(header) as header, to_jsonb(job) as job
         from textbook_system_lesson_certifications header
         join textbook_system_certification_jobs job on job.certification_id=header.id
        where job.id=$1`,
      [original.jobId],
    )).rows[0]).toEqual(before);
    expect((await client.query(
      `select attempt_generation as generation, retry_of_certification_id as retry_of, status
         from textbook_system_lesson_certifications where lesson_id=$1 order by attempt_generation`,
      [fixture.lessonId],
    )).rows).toEqual([
      { generation: 1, retry_of: null, status: "failed" },
      { generation: 2, retry_of: claim.source.certificationId, status: "draft" },
    ]);
  });

  it.each(["trusted_text_missing", "lesson_range_missing"])(
    "does not create a new attempt for content-quality failure %s",
    async (reasonCode) => {
      const fixture = await createFixture(client);
      const original = (await enqueueSystemCertificationJobs(client, { editionIds: [fixture.editionId] })).jobs[0]!;
      const claim = requireClaimed(await claimSystemCertificationJob(client, await dispatchFixture(fixture)));
      await failSystemCertificationJob(client, claim.source, reasonCode, { retry: false });
      const audit = await readSystemCertificationCorpusFingerprint(client);
      await expect(retrySystemCertificationFailure(client, {
        failedJobId: original.jobId,
        editionIds: [fixture.editionId],
        expectedEditionScopeHash: createSystemCertificationEditionScopeHash([fixture.editionId]),
        scope: "preexisting-lesson-book-without-current-human",
        expectedAuditFingerprint: audit,
      })).rejects.toThrow("textbook_system_certification_retry_reason_ineligible");
    },
  );

  it("does not treat a future machine-evidence failure as the fixed historical retry", async () => {
    const fixture = await createFixture(client);
    await client.query(
      `insert into textbook_system_source_classifications
         (edition_id,file_id,ingestion_run_id,source_fingerprint,source_kind,reason_code,
          classification_version,classification_hash)
       values ($1,$2,$3,$4,'lesson_book','lesson_catalog_present',
         'sgk-system-cert-v1',$5)`,
      [fixture.editionId, fixture.fileId, fixture.ingestionRunId, fixture.sourceFingerprint, "0".repeat(64)],
    );
    const scope = {
      editionIds: [fixture.editionId],
      expectedEditionScopeHash: createSystemCertificationEditionScopeHash([fixture.editionId]),
      scope: "preexisting-lesson-book-without-current-human" as const,
    };
    const original = (await enqueueSystemCertificationJobs(client, scope)).jobs[0]!;
    const claim = requireClaimed(await claimSystemCertificationJob(client, await dispatchFixture(fixture)));
    await failSystemCertificationJob(client, claim.source, "machine_evidence_invalid", { retry: false });
    const audit = await readSystemCertificationCorpusFingerprint(client);
    await expect(retrySystemCertificationFailure(client, {
      ...scope, failedJobId: original.jobId, expectedAuditFingerprint: audit,
    })).rejects.toThrow("textbook_system_certification_retry_historical_failure_required");
  });

  it("serializes concurrent retry requests into one exact next generation", async () => {
    const { scope, original } = await createStrictTerminalFailure(
      client, "certification_transient_failure",
    );
    const audit = await readSystemCertificationCorpusFingerprint(client);
    const left = new pg.Client({ connectionString });
    const right = new pg.Client({ connectionString });
    await Promise.all([left.connect(), right.connect()]);
    try {
      const [first, second] = await Promise.all([
        retrySystemCertificationFailure(left, {
          ...scope, failedJobId: original.jobId, expectedAuditFingerprint: audit,
        }),
        retrySystemCertificationFailure(right, {
          ...scope, failedJobId: original.jobId, expectedAuditFingerprint: audit,
        }),
      ]);
      expect([first.created, second.created].sort()).toEqual([false, true]);
      expect(first.certificationId).toBe(second.certificationId);
      expect(first.jobId).toBe(second.jobId);
      expect(first.attemptGeneration).toBe(2);
      expect(second.attemptGeneration).toBe(2);
    } finally {
      await Promise.all([left.end(), right.end()]);
    }
  });

  it("rejects retry after exact source authority drifts", async () => {
    const { fixture, scope, original } = await createStrictTerminalFailure(
      client, "certification_transient_failure",
    );
    await mutateCurrentSource(client, fixture, "current_pointer");
    const audit = await readSystemCertificationCorpusFingerprint(client);
    await expect(retrySystemCertificationFailure(client, {
      ...scope, failedJobId: original.jobId, expectedAuditFingerprint: audit,
    })).rejects.toThrow("textbook_system_certification_retry_source_stale");
  });

  it("requires a pre-existing lesson-book classification for every retry", async () => {
    const fixture = await createFixture(client);
    const original = (await enqueueSystemCertificationJobs(client, {
      editionIds: [fixture.editionId],
    })).jobs[0]!;
    const claim = requireClaimed(await claimSystemCertificationJob(client, await dispatchExactJob(original.jobId)));
    await failSystemCertificationJob(client, claim.source, "certification_transient_failure", { retry: false });
    await client.query("set session_replication_role = replica");
    try {
      await client.query(
        "delete from textbook_system_source_classifications where edition_id=$1",
        [fixture.editionId],
      );
    } finally {
      await client.query("set session_replication_role = origin");
    }
    const audit = await readSystemCertificationCorpusFingerprint(client);
    await expect(retrySystemCertificationFailure(client, {
      failedJobId: original.jobId,
      editionIds: [fixture.editionId],
      expectedEditionScopeHash: createSystemCertificationEditionScopeHash([fixture.editionId]),
      scope: "preexisting-lesson-book-without-current-human",
      expectedAuditFingerprint: audit,
    })).rejects.toThrow("textbook_system_certification_retry_preexisting_classification_required");
  });

  it("rolls back the new header when durable retry-job insertion fails", async () => {
    const { fixture, scope, original } = await createStrictTerminalFailure(
      client, "certification_transient_failure",
    );
    await client.query(`
      create function private.test_reject_retry_job_insert() returns trigger
      language plpgsql set search_path='' as $test$
      begin
        if pg_catalog.current_setting('test.reject_retry_job', true) = 'on' then
          raise exception 'test_retry_job_insert_rejected';
        end if;
        return new;
      end
      $test$;
      create trigger aa_test_reject_retry_job_insert
      before insert on public.textbook_system_certification_jobs
      for each row execute function private.test_reject_retry_job_insert();
    `);
    await client.query("select pg_catalog.set_config('test.reject_retry_job','on',false)");
    try {
      const audit = await readSystemCertificationCorpusFingerprint(client);
      await expect(retrySystemCertificationFailure(client, {
        ...scope, failedJobId: original.jobId, expectedAuditFingerprint: audit,
      })).rejects.toThrow("test_retry_job_insert_rejected");
    } finally {
      await client.query("select pg_catalog.set_config('test.reject_retry_job','off',false)");
      await client.query(`
        drop trigger aa_test_reject_retry_job_insert on public.textbook_system_certification_jobs;
        drop function private.test_reject_retry_job_insert();
      `);
    }
    expect((await client.query(
      `select count(*)::int as count
         from textbook_system_lesson_certifications
        where lesson_id=$1 and attempt_generation>1`,
      [fixture.lessonId],
    )).rows[0]?.count).toBe(0);
  });

  it("rejects a skipped generation even when every source field is copied", async () => {
    const { original } = await createStrictTerminalFailure(
      client, "certification_transient_failure",
    );
    await expect(client.query(
      `insert into textbook_system_lesson_certifications
         (edition_id,lesson_id,file_id,ingestion_run_id,preparation_run_id,
          lesson_title,chapter_title,lesson_code,page_start,page_end,
          certification_version,source_fingerprint,capabilities,
          attempt_generation,retry_of_certification_id)
       select header.edition_id,header.lesson_id,header.file_id,header.ingestion_run_id,
              header.preparation_run_id,header.lesson_title,header.chapter_title,
              header.lesson_code,header.page_start,header.page_end,
              header.certification_version,header.source_fingerprint,header.capabilities,
              3,header.id
         from textbook_system_lesson_certifications header
         join textbook_system_certification_jobs job on job.certification_id=header.id
        where job.id=$1`,
      [original.jobId],
    )).rejects.toThrow("textbook_system_certification_attempt_generation_invalid");
  });

  it("certifies generation two while retaining and verifying its failed parent", async () => {
    const { fixture, scope, original, claim: firstClaim } = await createStrictTerminalFailure(
      client, "certification_transient_failure",
    );
    const audit = await readSystemCertificationCorpusFingerprint(client);
    const retry = await retrySystemCertificationFailure(client, {
      ...scope, failedJobId: original.jobId, expectedAuditFingerprint: audit,
    });
    const secondClaim = requireClaimed(await claimSystemCertificationJob(
      client, await dispatchExactJob(retry.jobId!),
    ));
    await completeSystemCertification(client, completionInput(fixture, secondClaim));
    const proof = await client.query(
      `select
         public.verify_textbook_system_grounding_package($1) as valid,
         (select count(*)::int from textbook_system_lesson_certifications
           where id=$2 and status='failed' and error_code='certification_transient_failure') as "failedParent",
         (select count(*)::int from textbook_system_certification_jobs
           where id=$3 and status='failed' and error_code='certification_transient_failure') as "failedJob",
         (select count(*)::int from textbook_system_lesson_certifications
           where lesson_id=$4 and status='certified') as current,
         (select count(*)::int from public.list_valid_textbook_system_grounding_packages(array[$1]::uuid[])) as catalog`,
      [secondClaim.source.certificationId, firstClaim.source.certificationId,
        original.jobId, fixture.lessonId],
    );
    expect(proof.rows[0]).toEqual({ valid: true, failedParent: 1, failedJob: 1, current: 1, catalog: 1 });
  });

  it("lets only one concurrent duplicate completion win without mixing mappings", async () => {
    const fixture = await createFixture(client);
    await enqueueSystemCertificationJobs(client, { editionIds: [fixture.editionId] });
    const source = requireClaimed(await claimSystemCertificationJob(client, await dispatchFixture(fixture)));
    const left = new pg.Client({ connectionString });
    const right = new pg.Client({ connectionString });
    await Promise.all([left.connect(), right.connect()]);
    try {
      const outcomes = await Promise.allSettled([
        completeSystemCertification(left, completionInput(fixture, source)),
        completeSystemCertification(right, completionInput(fixture, source)),
      ]);
      expect(outcomes.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      expect(outcomes.filter((result) => result.status === "rejected")).toHaveLength(1);
    } finally {
      await Promise.all([left.end(), right.end()]);
    }
    const counts = await client.query(
      `select header.status,
              (select count(*)::int from textbook_system_certification_pages where certification_id = header.id) as pages,
              (select count(*)::int from textbook_system_certification_chunks where certification_id = header.id) as chunks,
              (select count(*)::int from textbook_system_certification_assets where certification_id = header.id) as assets
         from textbook_system_lesson_certifications header where header.id = $1`,
      [source.source.certificationId],
    );
    expect(counts.rows[0]).toEqual({ status: "certified", pages: 2, chunks: 2, assets: 1 });
  });

  it("rejects pg.Pool for transaction-owning repository methods before issuing BEGIN", async () => {
    const pool = new pg.Pool({ connectionString });
    try {
      await expect(enqueueSystemCertificationJobs(
        pool as unknown as pg.Client,
        { editionIds: [randomUUID()] },
      )).rejects.toThrow(/dedicated.*transaction client/iu);
      await expect(claimSystemCertificationJob(
        pool as unknown as pg.Client,
        {
          certificationJobId: randomUUID(),
          editionId: randomUUID(),
          lessonId: randomUUID(),
          certificationVersion: SYSTEM_CERTIFICATION_VERSION,
        },
      )).rejects.toThrow(/dedicated.*transaction client/iu);
    } finally {
      await pool.end();
    }
  });

  it("heartbeats only the live processing lease and source fingerprint", async () => {
    const fixture = await createFixture(client);
    await enqueueSystemCertificationJobs(client, { editionIds: [fixture.editionId] });
    const claim = requireClaimed(await claimSystemCertificationJob(client, await dispatchFixture(fixture)));
    const before = await client.query<{ leaseExpiresAt: Date }>(
      `select lease_expires_at as "leaseExpiresAt"
         from textbook_system_certification_jobs where id = $1`,
      [claim.source.jobId],
    );
    const heartbeat = await heartbeatSystemCertificationJob(client, claim.source);
    expect(heartbeat.leaseToken).toBe(claim.source.leaseToken);
    expect(heartbeat.leaseExpiresAt.getTime()).toBeGreaterThanOrEqual(before.rows[0]!.leaseExpiresAt.getTime());
    await expect(heartbeatSystemCertificationJob(client, {
      ...claim.source,
      leaseToken: randomUUID(),
    })).rejects.toThrow(/lease_lost/iu);
  });

  it("recovers expired dispatch and processing leases and terminalizes attempt-five pending work", async () => {
    const dispatchingFixture = await createFixture(client);
    const dispatchedFixture = await createFixture(client);
    const processingFixture = await createFixture(client);
    const exhaustedFixture = await createFixture(client);
    const dispatching = (await enqueueSystemCertificationJobs(client, { editionIds: [dispatchingFixture.editionId] })).jobs[0]!;
    const dispatchingToken = randomUUID();
    await client.query(
      `update textbook_system_certification_jobs
          set status = 'dispatching', attempt_count = attempt_count + 1,
              lease_token = $2, lease_expires_at = clock_timestamp() + interval '1 minute'
        where id = $1`,
      [dispatching.jobId, dispatchingToken],
    );
    await enqueueSystemCertificationJobs(client, { editionIds: [dispatchedFixture.editionId] });
    const dispatchedJobId = (await dispatchFixture(dispatchedFixture)).certificationJobId;
    await enqueueSystemCertificationJobs(client, { editionIds: [processingFixture.editionId] });
    const processingClaim = requireClaimed(await claimSystemCertificationJob(
      client,
      await dispatchFixture(processingFixture),
    ));
    const exhausted = (await enqueueSystemCertificationJobs(client, { editionIds: [exhaustedFixture.editionId] })).jobs[0]!;
    await client.query("begin");
    await client.query("set local session_replication_role = replica");
    await client.query(
      "update textbook_system_certification_jobs set lease_expires_at = clock_timestamp() - interval '1 second' where id = any($1::uuid[])",
      [[dispatching.jobId, processingClaim.source.jobId]],
    );
    await client.query(
      "update textbook_system_certification_jobs set next_attempt_at = clock_timestamp() - interval '1 second' where id = $1",
      [dispatchedJobId],
    );
    await client.query(
      "update textbook_system_certification_jobs set attempt_count = 5 where id = $1",
      [exhausted.jobId],
    );
    await client.query("commit");

    const recovery = await reconcileSystemCertificationJobs({
      connectionString: connectionString!,
      limit: 10,
      dispatch: async () => undefined,
    });
    expect(recovery).toMatchObject({ recovered: 3, terminalized: 1 });
    const states = await client.query<{ id: string; jobStatus: string; headerStatus: string }>(
      `select job.id, job.status as "jobStatus", header.status as "headerStatus"
         from textbook_system_certification_jobs job
         join textbook_system_lesson_certifications header on header.id = job.certification_id
        where job.id = any($1::uuid[]) order by job.id`,
      [[dispatching.jobId, dispatchedJobId, processingClaim.source.jobId, exhausted.jobId]],
    );
    expect(states.rows.filter((row) => row.id === exhausted.jobId)).toEqual([
      { id: exhausted.jobId, jobStatus: "failed", headerStatus: "failed" },
    ]);
    expect(states.rows.filter((row) => row.id !== exhausted.jobId).every((row) => row.jobStatus === "pending")).toBe(true);
  });

  it.each(["success", "failure"] as const)(
    "locks the certification header before the post-callback %s job transition",
    async (outcome) => {
      const fixture = await createFixture(client);
      const enqueued = await enqueueSystemCertificationJobs(client, { editionIds: [fixture.editionId] });
      const durable = enqueued.jobs[0]!;
      let callbackEntered!: () => void;
      let releaseCallback!: () => void;
      const entered = new Promise<void>((resolve) => { callbackEntered = resolve; });
      const released = new Promise<void>((resolve) => { releaseCallback = resolve; });
      const reconciliation = reconcileSystemCertificationJobs({
        connectionString: connectionString!,
        limit: 1,
        dispatch: async () => {
          callbackEntered();
          await released;
          if (outcome === "failure") throw new Error("fixture_dispatch_failure");
        },
      });
      await entered;
      const blocker = new pg.Client({ connectionString });
      await blocker.connect();
      try {
        await blocker.query("begin");
        await blocker.query(
          "select id from textbook_system_lesson_certifications where id = $1 for update",
          [durable.certificationId],
        );
        releaseCallback();
        await blocker.query("select pg_sleep(0.05)");
        await expect(blocker.query(
          "select id from textbook_system_certification_jobs where id = $1 for update nowait",
          [durable.jobId],
        )).resolves.toMatchObject({ rowCount: 1 });
        await blocker.query("commit");
      } finally {
        await blocker.query("rollback").catch(() => undefined);
        await blocker.end();
      }
      const reconciled = await reconciliation;
      expect(reconciled[outcome === "success" ? "dispatched" : "failed"]).toBe(1);
    },
  );

  it("audits live catalog identity, invalidates corrupted active preparation, and redacts unknown quality reasons", async () => {
    const fixture = await createFixture(client);
    await enqueueSystemCertificationJobs(client, { editionIds: [fixture.editionId] });
    const claim = requireClaimed(await claimSystemCertificationJob(client, await dispatchFixture(fixture)));
    await completeSystemCertification(client, completionInput(fixture, claim));
    const baseline = await readSystemCertificationAudit(client);

    const staleHeaderId = randomUUID();
    await client.query("begin");
    await client.query("set local session_replication_role = replica");
    await client.query(
      `insert into textbook_system_lesson_certifications
         (id, edition_id, lesson_id, file_id, ingestion_run_id, preparation_run_id,
          lesson_title, chapter_title, lesson_code, page_start, page_end,
          certification_version, source_fingerprint, capabilities, status,
          certification_hash, certified_at)
       values ($1,$2,$3,$4,$5,$6,'Lịch sử lỗi','Chương cũ','Bài cũ',1,1,
         'sgk-system-cert-v1',$7,array['text'],'certified',$8,clock_timestamp())`,
      [staleHeaderId, fixture.editionId, fixture.lessonId, fixture.fileId, randomUUID(),
        fixture.preparationRunId, fixture.sourceFingerprint, "c".repeat(64)],
    );
    await client.query(
      `insert into textbook_system_certification_pages
         (certification_id, page_id, page_number, source_content_sha256, render_image_sha256,
          text_quality, capabilities, validation_version, page_validation_hash)
       values ($1,$2,1,$3,$4,'clean',array['text'],'sgk-system-cert-v1',$5)`,
      [staleHeaderId, fixture.pages[0]!.id, "d".repeat(64), fixture.pages[0]!.renderedImageSha256, "e".repeat(64)],
    );
    await client.query(
      `insert into textbook_ai_prepared_chunks
         (id, preparation_run_id, chunk_index, source_page_id, source_page_content_hash,
          pdf_page_number, source_char_start, source_char_end, source_text, content,
          normalized_content, content_hash, token_count, quality_status, quality_reasons,
          retrieval_eligible)
       values ($1,$2,99,$3,$4,10,0,7,'ẩn danh','ẩn danh','ẩn danh',$5,2,
         'needs_review',array[$6],true)`,
      [randomUUID(), fixture.preparationRunId, fixture.pages[0]!.id,
        fixture.pages[0]!.contentHash, sha256(`unknown:${fixture.lessonId}`), `secret_reason_${randomUUID()}`],
    );
    await client.query("commit");

    const historical = await readSystemCertificationAudit(client);
    expect(historical.certification.invalidReferences).toBe(baseline.certification.invalidReferences);
    expect(historical.certification.current).toBe(baseline.certification.current - 1);
    expect(historical.certification.stale).toBe(baseline.certification.stale + 1);
    expect(historical.preparation.blockedReasons.unknown_quality_reason).toBe(
      (baseline.preparation.blockedReasons.unknown_quality_reason ?? 0) + 1,
    );
    expect(JSON.stringify(historical)).not.toContain("secret_reason_");

    await client.query("begin");
    await client.query("set local session_replication_role = replica");
    await client.query(
      "update textbook_lessons set lesson_title = lesson_title || ' đã đổi' where id = $1",
      [fixture.lessonId],
    );
    await client.query("commit");
    const obsolete = await readSystemCertificationAudit(client);
    expect(obsolete.certification.current).toBe(baseline.certification.current - 1);
    expect(obsolete.certification.lessonsWithoutCurrentSource).toBe(
      baseline.certification.lessonsWithoutCurrentSource + 1,
    );

    await client.query("begin");
    await client.query("set local session_replication_role = replica");
    await client.query(
      "update textbook_lessons set lesson_title = 'Ứng dụng đạo hàm', page_start = page_start + 1 where id = $1",
      [fixture.lessonId],
    );
    await client.query("commit");
    const reranged = await readSystemCertificationAudit(client);
    expect(reranged.certification.current).toBe(baseline.certification.current - 1);
    expect(reranged.certification.lessonsWithoutCurrentSource).toBe(
      baseline.certification.lessonsWithoutCurrentSource + 1,
    );
  });

  it("audits current human page and chunk mappings symmetrically", async () => {
    const baseline = await readSystemCertificationAudit(client);
    const fixture = await createFixture(client, true);
    const outOfRangePageId = randomUUID();
    const missingChunkId = randomUUID();
    await client.query("begin");
    await client.query("set local session_replication_role = replica");
    await client.query(
      `insert into textbook_pages
         (id, edition_id, file_id, ingestion_run_id, pdf_page_number, raw_text,
          normalized_text, layout, ocr_used, content_hash)
       values ($1,$2,$3,$4,1,'ngoài phạm vi','ngoài phạm vi','{}',false,$5)`,
      [outOfRangePageId, fixture.editionId, fixture.fileId, fixture.ingestionRunId, "7".repeat(64)],
    );
    await client.query(
      `update textbook_lesson_publications
          set status = 'published', publication_hash = $2, published_at = clock_timestamp()
        where id = $1`,
      [fixture.publicationId, "8".repeat(64)],
    );
    await client.query(
      `insert into textbook_lesson_publication_pages
         (publication_id, page_id, page_content_hash, page_review_hash)
       values ($1,$2,$3,$4)`,
      [fixture.publicationId, outOfRangePageId, "9".repeat(64), "a".repeat(64)],
    );
    await client.query(
      `insert into textbook_lesson_publication_chunks
         (publication_id, chunk_id, source_page_id, chunk_content_hash)
       values ($1,$2,$3,$4)`,
      [fixture.publicationId, missingChunkId, outOfRangePageId, "b".repeat(64)],
    );
    await client.query("commit");
    const report = await readSystemCertificationAudit(client);
    expect(report.certification.invalidReferences).toBeGreaterThanOrEqual(
      baseline.certification.invalidReferences + 2,
    );
    expect(report.releaseGate.failures).toEqual(expect.arrayContaining([
      expect.stringMatching(/^invalid_references:/u),
      expect.stringMatching(/^out_of_range_references:/u),
    ]));
  });

  it("applies an identical deterministic catalog without changing current human evidence", async () => {
    const fixture = await createFixture(client, true);
    const scopeReviewId = randomUUID();
    const scopeReviewHash = sha256(`catalog-scope:${fixture.lessonId}`);
    await client.query("begin");
    await client.query("set local session_replication_role = replica");
    await client.query("update textbook_files set page_count=2 where id=$1", [fixture.fileId]);
    await client.query(
      "update textbook_lessons set page_start=1,page_end=2 where id=$1",
      [fixture.lessonId],
    );
    for (const [index, page] of fixture.pages.entries()) {
      await client.query("update textbook_pages set pdf_page_number=$2 where id=$1", [page.id, index + 1]);
      await client.query(
        "update textbook_ai_prepared_chunks set pdf_page_number=$2 where source_page_id=$1 and preparation_run_id=$3",
        [page.id, index + 1, fixture.preparationRunId],
      );
    }
    const currentFingerprint = (await client.query<{ fingerprint: string }>(
      `select private.textbook_ai_preparation_revision_fingerprint(
         $1,$2,(select ai_source_revision from textbook_files where id=$1)
       ) as fingerprint`,
      [fixture.fileId, fixture.ingestionRunId],
    )).rows[0]!.fingerprint;
    await client.query(
      "update textbook_ai_preparation_runs set source_fingerprint=$2 where id=$1",
      [fixture.preparationRunId, currentFingerprint],
    );
    await client.query(
      `insert into textbook_units
         (edition_id,ingestion_run_id,unit_type,title,page_start,page_end,path,depth,sort_order,
          review_status,content_hash)
       values ($1,$2,'lesson','Ứng dụng đạo hàm',1,2,'lesson-1',0,0,'reviewed',$3)`,
      [fixture.editionId, fixture.ingestionRunId, sha256(`catalog-unit:${fixture.lessonId}`)],
    );
    await client.query(
      `insert into textbook_lesson_scope_reviews
         (id,edition_id,lesson_id,file_id,ingestion_run_id,lesson_title,chapter_title,lesson_code,
          page_start,page_end,reviewed_by_user_id,reviewed_at,review_hash)
       select $1,$2,$3,$4,$5,'Ứng dụng đạo hàm','Chương I','Bài 1',1,2,publisher_user_id,
              clock_timestamp(),$6
         from textbook_lesson_publications where id=$7`,
      [scopeReviewId, fixture.editionId, fixture.lessonId, fixture.fileId, fixture.ingestionRunId,
        scopeReviewHash, fixture.publicationId],
    );
    await client.query(
      `update textbook_lesson_publications publication
          set page_start=1,page_end=2,lesson_scope_review_hash=$2,
              source_fingerprint=pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
                file.sha256 || '|' || run.approved_source_hash || '|' || publication.lesson_id::text
                  || '|1|2|' || $2,
                'utf8'), 'sha256'), 'hex'),
              status='published',publication_hash=$3,published_at=clock_timestamp()
         from textbook_files file,textbook_ingestion_runs run
        where publication.id=$1 and file.id=publication.file_id and run.id=publication.ingestion_run_id`,
      [fixture.publicationId, scopeReviewHash, sha256(`publication:${fixture.lessonId}`)],
    );
    await client.query("set local session_replication_role = origin");
    await client.query("commit");

    const before = (await client.query(
      `select (select to_jsonb(lesson) from textbook_lessons lesson where lesson.id=$1) as lesson,
              (select to_jsonb(review) from textbook_lesson_scope_reviews review where review.id=$2) as review,
              (select to_jsonb(publication) from textbook_lesson_publications publication where publication.id=$3) as publication`,
      [fixture.lessonId, scopeReviewId, fixture.publicationId],
    )).rows[0]!;
    const beforeAuditFingerprint = await readSystemCertificationCorpusFingerprint(client);
    const result = await runCatalogOperator(client, parseCatalogArgs([
      "catalog",
      "--mode=apply",
      `--edition-id=${fixture.editionId}`,
      `--expected-source-fingerprint=${currentFingerprint}`,
    ]));
    expect(result).toMatchObject({ mode: "apply", reports: [{
      status: "accepted",
      provenance: "existing_catalog",
      classificationReasonCode: "lesson_catalog_present",
      rangeCount: 1,
    }] });
    const after = (await client.query(
      `select (select to_jsonb(lesson) from textbook_lessons lesson where lesson.id=$1) as lesson,
              (select to_jsonb(review) from textbook_lesson_scope_reviews review where review.id=$2) as review,
              (select to_jsonb(publication) from textbook_lesson_publications publication where publication.id=$3) as publication,
              (select count(*)::int from textbook_system_source_classifications
                where edition_id=$4 and source_fingerprint=$5) as classifications`,
      [fixture.lessonId, scopeReviewId, fixture.publicationId, fixture.editionId, currentFingerprint],
    )).rows[0]!;
    expect(after.lesson).toEqual(before.lesson);
    expect(after.review).toEqual(before.review);
    expect(after.publication).toEqual(before.publication);
    expect(after.classifications).toBe(1);
    expect(result.nextAuditFingerprint).toMatch(/^[a-f0-9]{64}$/u);
    expect(result.nextAuditFingerprint).not.toBe(beforeAuditFingerprint);
    await expect(readSystemCertificationCorpusFingerprint(client)).resolves.toBe(result.nextAuditFingerprint);
    await expect(client.query(
      "select reason_code from textbook_system_source_classifications where edition_id=$1 and source_fingerprint=$2",
      [fixture.editionId, currentFingerprint],
    )).resolves.toMatchObject({ rows: [{ reason_code: "lesson_catalog_present" }] });
  });
});
