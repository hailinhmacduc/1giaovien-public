import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

import pg from "pg";
import { afterEach, describe, expect, it } from "vitest";

import { readSystemCertificationCorpusFingerprint } from "../src/index.js";
import {
  applyCatalogRemediation,
  createCatalogRemediationResultHash,
  loadCatalogRemediationInventory,
  loadCatalogRemediationScope,
  type CatalogRemediationQueryClient,
} from "../../../apps/worker/src/textbooks/catalog-remediation-operator.js";

const testUrl = process.env.TEXTBOOK_TEST_DATABASE_URL ?? process.env.DATABASE_URL;
const clients: pg.Client[] = [];

const certificationTables = [
  "textbook_system_source_classifications",
  "textbook_system_lesson_certifications",
  "textbook_system_certification_pages",
  "textbook_system_certification_chunks",
  "textbook_system_certification_assets",
  "textbook_system_certification_jobs",
] as const;

const certificationTriggers = [
  "z_textbook_system_source_classifications_integrity",
  "z_textbook_system_lesson_certifications_integrity",
  "z_textbook_system_certification_pages_integrity",
  "z_textbook_system_certification_chunks_integrity",
  "z_textbook_system_certification_assets_integrity",
  "z_textbook_system_certification_jobs_integrity",
] as const;

const referenceCatalogTables = [
  "curriculum_outcomes",
  "education_levels",
  "grades",
  "subjects",
] as const;

type SourcePage = {
  id: string;
  pageNumber: number;
  contentHash: string;
  renderedImageHash: string;
  rawText: string;
};

type PreparedChunk = {
  id: string;
  pageId: string;
  pageNumber: number;
  pageContentHash: string;
  contentHash: string;
  sourceText: string;
  qualityStatus: "clean" | "needs_review";
  qualityReasons: string[];
};

type CertificationFixture = {
  editionId: string;
  lessonId: string;
  fileId: string;
  ingestionRunId: string;
  preparationRunId: string;
  sourceFingerprint: string;
  pages: SourcePage[];
  trustedChunk: PreparedChunk;
  secondTrustedChunk: PreparedChunk;
  outOfRangeChunk: PreparedChunk;
  untrustedChunk: PreparedChunk;
  machineValidationId: string;
  machineValidationHash: string;
  machineAssetContentHash: string;
};

function databaseUrl(): string {
  if (!testUrl) {
    throw new Error("TEXTBOOK_TEST_DATABASE_URL or DATABASE_URL is required for system-certification integration tests");
  }
  return testUrl;
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

async function openTestClient(): Promise<pg.Client> {
  const client = new pg.Client({ connectionString: databaseUrl() });
  clients.push(client);
  await client.connect();
  await client.query("begin");
  return client;
}

async function expectDatabaseRejection(
  client: pg.Client,
  statement: string,
  values: unknown[],
  expected: RegExp,
): Promise<void> {
  const savepoint = `reject_${randomUUID().replaceAll("-", "")}`;
  await client.query(`savepoint ${savepoint}`);
  try {
    await expect(client.query(statement, values)).rejects.toThrow(expected);
  } finally {
    await client.query(`rollback to savepoint ${savepoint}`);
    await client.query(`release savepoint ${savepoint}`);
  }
}

async function createFixture(
  client: pg.Client,
  createClassification = true,
  suffix = randomUUID().replaceAll("-", ""),
  fullPageInventory = false,
): Promise<CertificationFixture> {
  const reviewerId = randomUUID();
  const subjectId = randomUUID();
  const seriesId = randomUUID();
  const textbookId = randomUUID();
  const editionId = randomUUID();
  const fileId = randomUUID();
  const ingestionRunId = randomUUID();
  const lessonId = randomUUID();
  const sourceRevision = "7";
  const structureHash = sha256(`structure:${suffix}`);
  const approvedSourceHash = sha256(`approved-source:${suffix}`);

  await client.query("set local session_replication_role = replica");
  await client.query("insert into auth.users (id) values ($1)", [reviewerId]);
  await client.query(
    "insert into public.education_levels (code, name_vi) values ('upper_secondary', 'THPT') on conflict (code) do nothing",
  );
  await client.query(
    "insert into public.grades (id, education_level_code, name_vi) values (12, 'upper_secondary', 'Lớp 12') on conflict (id) do nothing",
  );
  await client.query(
    "insert into public.subjects (id, name_vi, slug) values ($1, 'Toán', $2)",
    [subjectId, `toan-cert-${suffix}`],
  );
  await client.query(
    "insert into public.textbook_series (id, slug, name_vi) values ($1, $2, 'Kết nối tri thức')",
    [seriesId, `cert-${suffix}`],
  );
  await client.query(
    `insert into public.textbooks
       (id, series_id, education_level_code, grade_id, subject_id, title, normalized_title, volume)
     values ($1, $2, 'upper_secondary', 12, $3, 'Toán 12', $4, 'Tập 2')`,
    [textbookId, seriesId, subjectId, `toan-cert-${suffix}`],
  );
  await client.query(
     `insert into public.textbook_editions
       (id, textbook_id, edition_label, rights_status, content_status, active_ingestion_run_id)
     values ($1, $2, 'Bản kiểm thử', 'licensed', 'review', $3)`,
    [editionId, textbookId, ingestionRunId],
  );
  await client.query(
    `insert into public.textbook_files
       (id, edition_id, storage_path, original_filename, mime_type, size_bytes, sha256, page_count,
        extraction_status, extraction_version, upload_state, uploaded_at, current_ingestion_run_id,
        reservation_key, reservation_expires_at, ai_source_revision)
     values ($1, $2, $3, 'toan-12.pdf', 'application/pdf', 2048, $4, 12,
       'ready', 'textbook-ingest-v1', 'uploaded', clock_timestamp(), $5, $6,
       clock_timestamp() + interval '1 day', $7::bigint)`,
    [
      fileId,
      editionId,
      `${editionId}/${fileId}/toan-12.pdf`,
      sha256(`file:${suffix}`),
      ingestionRunId,
      `cert:${suffix}`,
      sourceRevision,
    ],
  );
  await client.query(
    `insert into public.textbook_ingestion_runs
       (id, file_id, pipeline_version, status, stage, job_id, structure_revision, structure_hash,
        approved_structure_revision, approved_structure_hash, approved_source_hash,
        approved_by_user_id, approved_at, completed_at)
     values ($1, $2, 'textbook-ingest-v1', 'completed', 'completed', $3, 1, $4,
       1, $4, $5, $6, clock_timestamp(), clock_timestamp())`,
    [ingestionRunId, fileId, `cert:${suffix}`, structureHash, approvedSourceHash, reviewerId],
  );
  await client.query(
    `insert into public.textbook_lessons
       (id, edition_id, chapter_title, lesson_code, lesson_title, page_start, page_end, sort_order, source)
     values ($1, $2, 'Chương I', 'Bài 1', 'Ứng dụng đạo hàm', 10, 12, 0, 'manual')`,
    [lessonId, editionId],
  );

  const pages: SourcePage[] = [];
  for (const pageNumber of (fullPageInventory ? Array.from({ length: 12 }, (_, index) => index + 1) : [9, 10, 11, 12])) {
    const pageId = randomUUID();
    const rawText = `Nội dung SGK trang ${pageNumber} cho ${suffix}.`;
    const contentHash = sha256(`page:${suffix}:${pageNumber}`);
    const renderedImageHash = sha256(`render:${suffix}:${pageNumber}`);
    pages.push({ id: pageId, pageNumber, contentHash, renderedImageHash, rawText });
    await client.query(
      `insert into public.textbook_pages
         (id, edition_id, file_id, ingestion_run_id, pdf_page_number, raw_text, normalized_text,
          layout, ocr_used, ocr_confidence, rendered_image_path, rendered_image_size_bytes,
          rendered_image_sha256, content_hash)
       values ($1, $2, $3, $4, $5, $6, $6, $7::jsonb, true, 0.97, $8, 128, $9, $10)`,
      [
        pageId,
        editionId,
        fileId,
        ingestionRunId,
        pageNumber,
        rawText,
        JSON.stringify({ coordinateSpace: { width: 100, height: 100 }, blocks: [] }),
        `${editionId}/${ingestionRunId}/pages/${pageNumber}.png`,
        renderedImageHash,
        contentHash,
      ],
    );
  }

  const lessonPages = pages.filter((page) => page.pageNumber >= 9);
  const sourceFingerprint = (await client.query<{ fingerprint: string }>(
    `select private.textbook_ai_preparation_revision_fingerprint($1, $2, $3::bigint) as fingerprint`,
    [fileId, ingestionRunId, sourceRevision],
  )).rows[0]!.fingerprint;
  const preparationRunId = randomUUID();
  await client.query(
    `insert into public.textbook_ai_preparation_runs
       (id, edition_id, file_id, ingestion_run_id, normalization_version, source_fingerprint,
        source_revision, status, attempt_count, completed_at)
     values ($1, $2, $3, $4, 'sgk-ai-prep-v1', $5, $6::bigint, 'completed', 1, clock_timestamp())`,
    [preparationRunId, editionId, fileId, ingestionRunId, sourceFingerprint, sourceRevision],
  );

  const insertPreparedChunk = async (
    page: SourcePage,
    chunkIndex: number,
    qualityStatus: "clean" | "needs_review",
    qualityReasons: string[],
  ): Promise<PreparedChunk> => {
    const id = randomUUID();
    const contentHash = sha256(page.rawText);
    await client.query(
      `insert into public.textbook_ai_prepared_chunks
         (id, preparation_run_id, chunk_index, source_page_id, source_page_content_hash,
          pdf_page_number, source_char_start, source_char_end, source_text, content,
          normalized_content, content_hash, token_count, quality_status, quality_reasons,
          retrieval_eligible)
       values ($1, $2, $3, $4, $5, $6, 0, $7, $8, $8, $8, $9, 8, $10, $11::text[], true)`,
      [
        id,
        preparationRunId,
        chunkIndex,
        page.id,
        page.contentHash,
        page.pageNumber,
        page.rawText.length,
        page.rawText,
        contentHash,
        qualityStatus,
        qualityReasons,
      ],
    );
    return {
      id,
      pageId: page.id,
      pageNumber: page.pageNumber,
      pageContentHash: page.contentHash,
      contentHash,
      sourceText: page.rawText,
      qualityStatus,
      qualityReasons,
    };
  };

  const outOfRangeChunk = await insertPreparedChunk(lessonPages[0]!, 0, "clean", []);
  const trustedChunk = await insertPreparedChunk(lessonPages[1]!, 1, "clean", []);
  const untrustedChunk = await insertPreparedChunk(lessonPages[2]!, 2, "needs_review", ["low_ocr_confidence"]);
  const secondTrustedChunk = await insertPreparedChunk(lessonPages[3]!, 3, "clean", []);
  await client.query("set local session_replication_role = origin");

  if (createClassification) {
    await client.query(
      `insert into public.textbook_system_source_classifications
         (edition_id,file_id,ingestion_run_id,source_fingerprint,source_kind,reason_code,
          classification_version,classification_hash)
       values ($1,$2,$3,$4,'lesson_book','lesson_catalog_present','sgk-system-cert-v1',$5)`,
      [editionId, fileId, ingestionRunId, sourceFingerprint, "0".repeat(64)],
    );
  }

  const machineAssetContentHash = sha256(`machine-asset:${suffix}`);
  const machineValidation = await client.query<{ id: string; validationHash: string }>(
    `insert into public.textbook_machine_visual_validations
       (page_id, validation_version, source_page_content_hash, source_rendered_image_sha256,
        status, assets, validation_hash)
     values ($1, 'sgk-open-source-visual-v1', $2, $3, 'verified', $4::jsonb, $5)
     returning id, validation_hash as "validationHash"`,
    [
      lessonPages[2]!.id,
      lessonPages[2]!.contentHash,
      lessonPages[2]!.renderedImageHash,
      JSON.stringify([{
        assetType: "formula",
        text: "f(x) = x^2 + 1",
        bbox: { x: 10, y: 20, width: 30, height: 12 },
        confidence: 0.98,
        modelHashes: { layout: "a".repeat(64), formula: "b".repeat(64) },
        contentHash: machineAssetContentHash,
      }]),
      "0".repeat(64),
    ],
  );

  return {
    editionId,
    lessonId,
    fileId,
    ingestionRunId,
    preparationRunId,
    sourceFingerprint,
    pages: lessonPages,
    trustedChunk,
    secondTrustedChunk,
    outOfRangeChunk,
    untrustedChunk,
    machineValidationId: machineValidation.rows[0]!.id,
    machineValidationHash: machineValidation.rows[0]!.validationHash,
    machineAssetContentHash,
  };
}

async function createDraft(
  client: pg.Client,
  fixture: CertificationFixture,
  capabilities: string[] = ["text"],
): Promise<string> {
  const result = await client.query<{ id: string }>(
    `insert into public.textbook_system_lesson_certifications
       (edition_id, lesson_id, file_id, ingestion_run_id, preparation_run_id,
        lesson_title, chapter_title, lesson_code, page_start, page_end,
        certification_version, source_fingerprint, capabilities, quality_report)
     values ($1, $2, $3, $4, $5, 'Ứng dụng đạo hàm', 'Chương I', 'Bài 1', 10, 12,
       'sgk-system-cert-v1', $6, $7::text[], '{"trustedTextChunks":1}'::jsonb)
     returning id`,
    [
      fixture.editionId,
      fixture.lessonId,
      fixture.fileId,
      fixture.ingestionRunId,
      fixture.preparationRunId,
      fixture.sourceFingerprint,
      capabilities,
    ],
  );
  return result.rows[0]!.id;
}

async function mapPage(client: pg.Client, certificationId: string, page: SourcePage): Promise<void> {
  await client.query(
    `insert into public.textbook_system_certification_pages
       (certification_id, page_id, page_number, source_content_sha256, render_image_sha256,
        text_quality, ocr_engine, ocr_model_sha256, capabilities, validation_version)
     values ($1, $2, $3, $4, $5, 'clean', 'tesseract-5', $6, $7::text[], 'sgk-system-cert-v1')`,
    [
      certificationId,
      page.id,
      page.pageNumber,
      page.contentHash,
      page.renderedImageHash,
      "c".repeat(64),
      page.pageNumber === 10 ? ["text"] : [],
    ],
  );
}

async function mapChunk(
  client: pg.Client,
  certificationId: string,
  chunk: PreparedChunk,
  overrides: {
    contentHash?: string;
    pageContentHash?: string;
    evidenceKind?: "text" | "formula" | "image" | "table" | "diagram" | "callout";
    capability?: "text" | "formula" | "visual" | "table";
  } = {},
): Promise<void> {
  await client.query(
    `insert into public.textbook_system_certification_chunks
       (certification_id, prepared_chunk_id, source_page_id, source_page_content_hash,
        evidence_kind, source_char_start, source_char_end, content_hash, quality_status,
        quality_reasons, capability, canonical_content_hash, validation_version)
     values ($1, $2, $3, $4, $9, 0, $5, $6, $7, $8::text[], $10, $6,
       'sgk-system-cert-v1')`,
    [
      certificationId,
      chunk.id,
      chunk.pageId,
      overrides.pageContentHash ?? chunk.pageContentHash,
      chunk.sourceText.length,
      overrides.contentHash ?? chunk.contentHash,
      chunk.qualityStatus,
      chunk.qualityReasons,
      overrides.evidenceKind ?? "text",
      overrides.capability ?? "text",
    ],
  );
}

async function mapMachineAsset(
  client: pg.Client,
  certificationId: string,
  fixture: CertificationFixture,
  overrides: { validationHash?: string; renderedImageHash?: string } = {},
): Promise<void> {
  const page = fixture.pages[2]!;
  await client.query(
    `insert into public.textbook_system_certification_assets
       (certification_id, source_page_id, machine_validation_id, validation_asset_index,
        evidence_kind, source_page_content_hash, source_rendered_image_sha256, source_text,
        bbox, confidence, model_hashes, asset_content_hash, capability, validation_version,
        validation_hash)
     values ($1, $2, $3, 0, 'formula', $4, $5, 'f(x) = x^2 + 1',
       '{"x":10,"y":20,"width":30,"height":12}'::jsonb, 0.98,
       $6::jsonb, $7, 'formula', 'sgk-system-cert-v1', $8)`,
    [
      certificationId,
      page.id,
      fixture.machineValidationId,
      page.contentHash,
      overrides.renderedImageHash ?? page.renderedImageHash,
      JSON.stringify({ layout: "a".repeat(64), formula: "b".repeat(64) }),
      fixture.machineAssetContentHash,
      overrides.validationHash ?? fixture.machineValidationHash,
    ],
  );
}

async function mapCompleteTextPackage(
  client: pg.Client,
  certificationId: string,
  fixture: CertificationFixture,
): Promise<void> {
  for (const page of fixture.pages.filter((candidate) => candidate.pageNumber >= 10)) {
    await mapPage(client, certificationId, page);
  }
  await mapChunk(client, certificationId, fixture.trustedChunk);
}

afterEach(async () => {
  await Promise.all(clients.splice(0).map(async (client) => {
    await client.query("rollback").catch(() => undefined);
    await client.end();
  }));
});

describe.runIf(process.env.RUN_DB_INTEGRATION === "1")("textbook system certification", () => {
  it("stores catalog-remediation provenance privately and immutably without browser grants", async () => {
    const client = await openTestClient();
    await client.query(await readFile(
      new URL("../migrations/0063_sgk_system_source_eligibility.sql", import.meta.url),
      "utf8",
    ));
    const migration = await readFile(
      new URL("../migrations/0064_sgk_system_catalog_remediation.sql", import.meta.url),
      "utf8",
    );
    await client.query(migration);
    await client.query(await readFile(
      new URL("../migrations/0065_sgk_local_render_catalog_provenance.sql", import.meta.url),
      "utf8",
    ));
    const fixture = await createFixture(client);
    const file = await client.query<{ sha256: string }>(
      "select sha256 from public.textbook_files where id=$1",
      [fixture.fileId],
    );
    const locator = fixture.pages.find((page) => page.pageNumber === 10)!;
    const inserted = await client.query<{ id: string; catalogEntryHash: string }>(
      `insert into private.textbook_system_catalog_entries
         (edition_id,file_id,ingestion_run_id,preparation_run_id,lesson_id,source_fingerprint,
          source_file_sha256,locator_kind,locator_page_id,locator_page_number,
          locator_page_content_hash,page_start,page_end,extractor_version_hash,ocr_model_sha256,
          result_hash,locator_render_source,locator_render_sha256,renderer_version_hash,
          catalog_version,catalog_entry_hash)
       values ($1,$2,$3,$4,$5,$6,$7,'native_ocr_heading',$8,10,$9,10,12,$10,$11,$12,
         'local_source_pdf',$13,$14,'sgk-system-catalog-v1',$15)
       returning id,catalog_entry_hash as "catalogEntryHash"`,
      [fixture.editionId, fixture.fileId, fixture.ingestionRunId, fixture.preparationRunId,
        fixture.lessonId, fixture.sourceFingerprint, file.rows[0]!.sha256, locator.id,
        locator.contentHash, "a".repeat(64), "b".repeat(64), "c".repeat(64),
        "d".repeat(64), "e".repeat(64), "0".repeat(64)],
    );
    expect(inserted.rows[0]!.catalogEntryHash).toMatch(/^[a-f0-9]{64}$/u);
    await expectDatabaseRejection(client,
      "update private.textbook_system_catalog_entries set page_end=11 where id=$1",
      [inserted.rows[0]!.id], /textbook_system_catalog_entry_immutable/iu);
    await expectDatabaseRejection(client,
      "delete from private.textbook_system_catalog_entries where id=$1",
      [inserted.rows[0]!.id], /textbook_system_catalog_entry_immutable/iu);
    const grants = await client.query<{ role: string; select: boolean; insert: boolean }>(
      `select role_name as role,
              has_table_privilege(role_name,'private.textbook_system_catalog_entries','select') as select,
              has_table_privilege(role_name,'private.textbook_system_catalog_entries','insert') as insert
         from unnest(array['anon','authenticated','service_role']) role_name order by role_name`,
    );
    expect(grants.rows.every((row) => !row.select && !row.insert)).toBe(true);
  });

  it("applies an exact no-op catalog while preserving human evidence byte-for-byte", async () => {
    const client = await openTestClient();
    await client.query(await readFile(
      new URL("../migrations/0063_sgk_system_source_eligibility.sql", import.meta.url), "utf8",
    ));
    await client.query(await readFile(
      new URL("../migrations/0064_sgk_system_catalog_remediation.sql", import.meta.url), "utf8",
    ));
    await client.query(await readFile(
      new URL("../migrations/0065_sgk_local_render_catalog_provenance.sql", import.meta.url), "utf8",
    ));
    const fixture = await createFixture(client, true, randomUUID().replaceAll("-", ""), true);
    await client.query("set local session_replication_role=replica");
    const user = await client.query<{ id: string }>("select id from auth.users order by id limit 1");
    await client.query(
      `insert into public.textbook_lesson_scope_reviews
         (edition_id,lesson_id,file_id,ingestion_run_id,lesson_title,chapter_title,lesson_code,
          page_start,page_end,reviewed_by_user_id,reviewed_at,review_hash)
       values ($1,$2,$3,$4,'fixture','fixture','fixture',10,12,$5,clock_timestamp(),$6)`,
      [fixture.editionId, fixture.lessonId, fixture.fileId, fixture.ingestionRunId,
        user.rows[0]!.id, "d".repeat(64)],
    );
    await client.query(
      `insert into public.textbook_lesson_publications
         (edition_id,lesson_id,file_id,ingestion_run_id,publisher_user_id,lesson_title,page_start,page_end,
          source_fingerprint,status,publication_hash,published_at,lesson_scope_review_hash)
       values ($1,$2,$3,$4,$5,'fixture',10,12,$6,'published',$7,clock_timestamp(),$8)`,
      [fixture.editionId, fixture.lessonId, fixture.fileId, fixture.ingestionRunId,
        user.rows[0]!.id, fixture.sourceFingerprint, "e".repeat(64), "d".repeat(64)],
    );
    await client.query("set local session_replication_role=origin");
    const before = await client.query<{ review: unknown; publication: unknown }>(
      `select (select pg_catalog.to_jsonb(review) from public.textbook_lesson_scope_reviews review
                where review.edition_id=$1) as review,
              (select pg_catalog.to_jsonb(publication) from public.textbook_lesson_publications publication
                where publication.edition_id=$1) as publication`, [fixture.editionId],
    );
    const scope = await loadCatalogRemediationScope(client, fixture.editionId, fixture.ingestionRunId);
    const inventory = await loadCatalogRemediationInventory(client, scope);
    const result = {
      status: "accepted" as const,
      mode: "existing_lessons" as const,
      finalBoundaryKind: "existing_last_lesson_end" as const,
      ranges: [{ lessonId: fixture.lessonId, pageStart: 10, pageEnd: 12, locatorKind: "pdf_text_heading" as const }],
    };
    const base = {
      scope, pages: inventory.pages, lessons: inventory.lessons, result,
      extractorVersionHash: "a".repeat(64), ocrModelSha256: "b".repeat(64), renderEvidence: [],
    };
    const resultHash = createCatalogRemediationResultHash(base);
    const transactionalClient = {
      query(statement: string, values?: readonly unknown[]) {
        if (statement === "begin isolation level serializable") return client.query("savepoint catalog_apply");
        if (statement === "commit") return client.query("release savepoint catalog_apply");
        if (statement === "rollback") return client.query("rollback to savepoint catalog_apply; release savepoint catalog_apply");
        return client.query(statement, values as unknown[] | undefined);
      },
    } as unknown as CatalogRemediationQueryClient;
    const applied = await applyCatalogRemediation(transactionalClient, {
      ...base,
      resultHash,
      expectedAuditFingerprint: await readSystemCertificationCorpusFingerprint(client),
    });
    expect(applied).toMatchObject({ appliedRangeCount: 1, createdLessonCount: 0 });
    const after = await client.query<{ review: unknown; publication: unknown }>(
      `select (select pg_catalog.to_jsonb(review) from public.textbook_lesson_scope_reviews review
                where review.edition_id=$1) as review,
              (select pg_catalog.to_jsonb(publication) from public.textbook_lesson_publications publication
                where publication.edition_id=$1) as publication`, [fixture.editionId],
    );
    expect(after.rows[0]).toEqual(before.rows[0]);

    const changedResult = {
      ...result,
      ranges: [{ lessonId: fixture.lessonId, pageStart: 9, pageEnd: 12, locatorKind: "pdf_text_heading" as const }],
    };
    const changedBase = { ...base, result: changedResult };
    await expect(applyCatalogRemediation(transactionalClient, {
      ...changedBase,
      resultHash: createCatalogRemediationResultHash(changedBase),
      expectedAuditFingerprint: applied.nextAuditFingerprint,
    })).rejects.toThrow("catalog_remediation_would_change_human_catalog");
  });

  it("allows only source-current completed preparation for the system path while human publication stays closed", async () => {
    const client = await openTestClient();
    const migration = await readFile(
      new URL("../migrations/0063_sgk_system_source_eligibility.sql", import.meta.url),
      "utf8",
    );
    await client.query(migration);

    const functionPrivileges = await client.query(
      `select role_name as role,
              has_function_privilege(
                role_name,
                'private.textbook_system_certification_source_is_eligible(uuid,uuid,uuid,uuid,text)',
                'execute'
              ) as eligible,
              has_function_privilege(
                role_name,
                'private.textbook_system_certification_source_is_current(uuid,uuid,uuid,uuid,uuid,text,text)',
                'execute'
              ) as current
         from unnest(array['anon','authenticated','service_role']) role_name
        order by role_name`,
    );
    expect(functionPrivileges.rows).toEqual([
      { role: "anon", eligible: false, current: false },
      { role: "authenticated", eligible: false, current: false },
      { role: "service_role", eligible: true, current: true },
    ]);
    const browserTablePrivileges = await client.query(
      `select role_name as role,
              bool_or(has_table_privilege(role_name, format('public.%I', table_name), 'select,insert,update,delete')) as access
         from unnest($1::text[]) table_name
         cross join unnest(array['anon','authenticated']) role_name
        group by role_name order by role_name`,
      [certificationTables],
    );
    expect(browserTablePrivileges.rows).toEqual([
      { role: "anon", access: false },
      { role: "authenticated", access: false },
    ]);

    const fixture = await createFixture(client, false);
    await client.query("set local session_replication_role = replica");
    await client.query(
      "update public.textbook_editions set content_status = 'processing' where id = $1",
      [fixture.editionId],
    );
    await client.query(
      `update public.textbook_ingestion_runs
          set status = 'review', stage = 'structure_review', approved_structure_revision = null,
              approved_structure_hash = null, approved_source_hash = null,
              approved_by_user_id = null, approved_at = null, completed_at = null
        where id = $1`,
      [fixture.ingestionRunId],
    );
    await client.query("set local session_replication_role = origin");

    expect((await client.query<{ eligible: boolean }>(
      `select private.textbook_system_certification_source_is_eligible($1,$2,$3,$4,$5) as eligible`,
      [fixture.editionId, fixture.fileId, fixture.ingestionRunId, fixture.preparationRunId, fixture.sourceFingerprint],
    )).rows).toEqual([{ eligible: true }]);
    await client.query(
      `insert into public.textbook_system_source_classifications
         (edition_id,file_id,ingestion_run_id,source_fingerprint,source_kind,reason_code,
          classification_version,classification_hash)
       values ($1,$2,$3,$4,'lesson_book','lesson_catalog_present','sgk-system-cert-v1',$5)`,
      [fixture.editionId, fixture.fileId, fixture.ingestionRunId, fixture.sourceFingerprint, "0".repeat(64)],
    );
    const certificationId = await createDraft(client, fixture);
    await mapCompleteTextPackage(client, certificationId, fixture);
    await client.query(
      "update public.textbook_system_lesson_certifications set status = 'certified' where id = $1",
      [certificationId],
    );
    expect((await client.query<{ valid: boolean }>(
      "select public.verify_textbook_system_grounding_package($1) as valid",
      [certificationId],
    )).rows).toEqual([{ valid: true }]);
    expect((await client.query<{ count: string }>(
      "select count(*)::text as count from public.textbook_lesson_publications where edition_id = $1",
      [fixture.editionId],
    )).rows).toEqual([{ count: "0" }]);
    expect((await client.query<{ valid: boolean }>(
      "select public.verify_textbook_human_grounding_package($1) as valid",
      [certificationId],
    )).rows).toEqual([{ valid: false }]);

    await client.query("set local session_replication_role = replica");
    await client.query(
      "update public.textbook_ai_prepared_chunks set source_page_content_hash = $2 where id = $1",
      [fixture.trustedChunk.id, "f".repeat(64)],
    );
    await client.query("set local session_replication_role = origin");
    expect((await client.query<{ current: boolean }>(
      `select private.textbook_system_certification_source_is_current($1,$2,$3,$4,$5,$6,$7) as current`,
      [fixture.editionId, fixture.lessonId, fixture.fileId, fixture.ingestionRunId,
        fixture.preparationRunId, fixture.sourceFingerprint, "sgk-system-cert-v1"],
    )).rows).toEqual([{ current: false }]);
    expect((await client.query<{ valid: boolean }>(
      "select public.verify_textbook_system_grounding_package($1) as valid",
      [certificationId],
    )).rows).toEqual([{ valid: false }]);

    const incomplete = await createFixture(client, false);
    await client.query("set local session_replication_role = replica");
    await client.query(
      "update public.textbook_ai_preparation_runs set status = 'processing', completed_at = null where id = $1",
      [incomplete.preparationRunId],
    );
    await client.query("set local session_replication_role = origin");
    await expectDatabaseRejection(
      client,
      `insert into public.textbook_system_source_classifications
         (edition_id,file_id,ingestion_run_id,source_fingerprint,source_kind,reason_code,
          classification_version,classification_hash)
       values ($1,$2,$3,$4,'lesson_book','lesson_catalog_present','sgk-system-cert-v1',$5)`,
      [incomplete.editionId, incomplete.fileId, incomplete.ingestionRunId, incomplete.sourceFingerprint, "0".repeat(64)],
      /textbook_system_source_classification_scope_invalid/iu,
    );

    const inactive = await createFixture(client, false);
    await client.query("set local session_replication_role = replica");
    await client.query("update public.textbook_files set current_ingestion_run_id = null where id = $1", [inactive.fileId]);
    await client.query("set local session_replication_role = origin");
    await expectDatabaseRejection(
      client,
      `insert into public.textbook_system_source_classifications
         (edition_id,file_id,ingestion_run_id,source_fingerprint,source_kind,reason_code,
          classification_version,classification_hash)
       values ($1,$2,$3,$4,'lesson_book','lesson_catalog_present','sgk-system-cert-v1',$5)`,
      [inactive.editionId, inactive.fileId, inactive.ingestionRunId, inactive.sourceFingerprint, "0".repeat(64)],
      /textbook_system_source_classification_scope_invalid/iu,
    );
  });

  it("creates all six force-RLS tables with no browser privileges and one private trigger function", async () => {
    const client = await openTestClient();
    for (const table of certificationTables) {
      const result = await client.query(
        `select c.relrowsecurity as rls, c.relforcerowsecurity as forced,
                has_table_privilege('authenticated', $1, 'select,insert,update,delete') as client_access
           from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relname = split_part($1, '.', 2)`,
        [`public.${table}`],
      );
      expect(result.rows[0]).toEqual({ rls: true, forced: true, client_access: false });
    }

    const triggerResult = await client.query<{ triggerName: string; functionName: string }>(
      `select trigger.tgname as "triggerName", procedure.proname as "functionName"
         from pg_trigger trigger
         join pg_proc procedure on procedure.oid = trigger.tgfoid
         join pg_class relation on relation.oid = trigger.tgrelid
         join pg_namespace namespace on namespace.oid = relation.relnamespace
        where namespace.nspname = 'public'
          and relation.relname = any($1::text[]) and not trigger.tgisinternal
        order by trigger.tgname`,
      [certificationTables],
    );
    expect(triggerResult.rows).toEqual([...certificationTriggers]
      .sort()
      .map((triggerName) => ({
        triggerName,
        functionName: "enforce_textbook_system_certification",
      })));

    const execute = await client.query(
      `select role_name,
              has_function_privilege(role_name, 'private.enforce_textbook_system_certification()', 'execute') as can_execute
         from unnest(array['anon','authenticated','service_role']) role_name
        order by role_name`,
    );
    expect(execute.rows).toEqual([
      { role_name: "anon", can_execute: false },
      { role_name: "authenticated", can_execute: false },
      { role_name: "service_role", can_execute: false },
    ]);
    const sourceAuthority = await client.query(
      `select procedure.prosecdef as "securityDefiner", role_name,
              has_function_privilege(
                role_name,
                'private.textbook_system_certification_source_is_current(uuid,uuid,uuid,uuid,uuid,text,text)',
                'execute'
              ) as can_execute
         from pg_proc procedure
         join pg_namespace namespace on namespace.oid=procedure.pronamespace
         cross join unnest(array['anon','authenticated','service_role']) role_name
        where namespace.nspname='private'
          and procedure.proname='textbook_system_certification_source_is_current'
        order by role_name`,
    );
    expect(sourceAuthority.rows).toEqual([
      { securityDefiner: false, role_name: "anon", can_execute: false },
      { securityDefiner: false, role_name: "authenticated", can_execute: false },
      { securityDefiner: false, role_name: "service_role", can_execute: true },
    ]);
    const workerOwner = await client.query(
      `select current_user as role,
              has_function_privilege(
                current_user,
                'private.textbook_system_certification_source_is_current(uuid,uuid,uuid,uuid,uuid,text,text)',
                'execute'
              ) as "canExecute"`,
    );
    expect(workerOwner.rows[0]).toMatchObject({ canExecute: true });
    expect(["anon", "authenticated", "service_role"]).not.toContain(workerOwner.rows[0]!.role);
  });

  it("grants only the required service-role operation matrix", async () => {
    const client = await openTestClient();
    const result = await client.query<{
      tableName: string;
      select: boolean;
      insert: boolean;
      update: boolean;
      delete: boolean;
    }>(
      `select table_name as "tableName",
              has_table_privilege('service_role', format('public.%I', table_name), 'select') as select,
              has_table_privilege('service_role', format('public.%I', table_name), 'insert') as insert,
              has_table_privilege('service_role', format('public.%I', table_name), 'update') as update,
              has_table_privilege('service_role', format('public.%I', table_name), 'delete') as delete
         from unnest($1::text[]) table_name order by table_name`,
      [certificationTables],
    );
    expect(result.rows).toEqual([
      { tableName: "textbook_system_certification_assets", select: true, insert: true, update: true, delete: true },
      { tableName: "textbook_system_certification_chunks", select: true, insert: true, update: true, delete: true },
      { tableName: "textbook_system_certification_jobs", select: true, insert: true, update: true, delete: false },
      { tableName: "textbook_system_certification_pages", select: true, insert: true, update: true, delete: true },
      { tableName: "textbook_system_lesson_certifications", select: true, insert: true, update: true, delete: false },
      { tableName: "textbook_system_source_classifications", select: true, insert: true, update: false, delete: false },
    ]);
  });

  it("keeps duplicate-alias provenance private, forced-RLS, immutable, and service-RPC only", async () => {
    const client = await openTestClient();
    const relation = await client.query(
      `select relrowsecurity as rls,relforcerowsecurity as "forceRls",
              pg_get_userbyid(relowner) as owner
         from pg_class
        where oid='private.textbook_system_certification_duplicate_aliases'::regclass`,
    );
    expect(relation.rows).toEqual([{ rls: true, forceRls: true, owner: "postgres" }]);
    const tablePrivileges = await client.query(
      `select role_name as role,
              has_table_privilege(role_name,
                'private.textbook_system_certification_duplicate_aliases','select') as select,
              has_table_privilege(role_name,
                'private.textbook_system_certification_duplicate_aliases','insert') as insert,
              has_table_privilege(role_name,
                'private.textbook_system_certification_duplicate_aliases','update') as update,
              has_table_privilege(role_name,
                'private.textbook_system_certification_duplicate_aliases','delete') as delete,
              has_table_privilege(role_name,
                'private.textbook_system_certification_duplicate_aliases','truncate') as truncate,
              has_table_privilege(role_name,
                'private.textbook_system_certification_duplicate_aliases','references') as references,
              has_table_privilege(role_name,
                'private.textbook_system_certification_duplicate_aliases','trigger') as trigger
         from unnest(array['anon','authenticated','service_role']) role_name order by role_name`,
    );
    expect(tablePrivileges.rows).toEqual(["anon","authenticated","service_role"].map((role) => ({
      role,select: false,insert: false,update: false,delete: false,truncate: false,references: false,trigger: false,
    })));
    const rpcPrivileges = await client.query(
      `select role_name as role,
              has_function_privilege(role_name,
                'private.register_textbook_system_certification_duplicate_alias(uuid,uuid,uuid,uuid,uuid,text,text,uuid,uuid,text,text,text)',
                'execute') as register,
              has_function_privilege(role_name,
                'public.list_textbook_system_certification_duplicate_aliases(uuid[])',
                'execute') as list,
              has_function_privilege(role_name,
                'private.textbook_system_certification_duplicate_alias_values_are_valid(uuid,uuid,text,uuid,uuid,text,text,uuid,uuid,text,text)',
                'execute') as raw_validator
         from unnest(array['anon','authenticated','service_role']) role_name order by role_name`,
    );
    expect(rpcPrivileges.rows).toEqual([
      { role: "anon",register: false,list: false,raw_validator: false },
      { role: "authenticated",register: false,list: false,raw_validator: false },
      { role: "service_role",register: true,list: true,raw_validator: false },
    ]);
    const trigger = await client.query(
      `select count(*)::int as count
         from pg_trigger
        where tgrelid='private.textbook_system_certification_duplicate_aliases'::regclass
          and not tgisinternal
          and tgname='z_textbook_system_certification_duplicate_alias_integrity'`,
    );
    expect(trigger.rows[0]).toEqual({ count: 1 });
  });

  it("repairs inherited default ACL drift on reference catalogs", async () => {
    const client = await openTestClient();
    await client.query(
      `grant all privileges on table
         public.education_levels,
         public.grades,
         public.subjects,
         public.curriculum_outcomes
       to anon, authenticated, service_role`,
    );
    const inheritedAcl = await client.query(
      `select has_table_privilege('anon', 'public.education_levels', 'delete') as "anonDelete",
              has_table_privilege('authenticated', 'public.grades', 'truncate') as "authenticatedTruncate",
              has_table_privilege('service_role', 'public.subjects', 'trigger') as "serviceTrigger"`,
    );
    expect(inheritedAcl.rows[0]).toEqual({
      anonDelete: true,
      authenticatedTruncate: true,
      serviceTrigger: true,
    });

    const migration = await readFile(
      new URL("../migrations/0062_reference_catalog_read_only_grants.sql", import.meta.url),
      "utf8",
    );
    await client.query(migration);

    const privileges = await client.query<{
      tableName: string;
      roleName: string;
      select: boolean;
      insert: boolean;
      update: boolean;
      delete: boolean;
      truncate: boolean;
      references: boolean;
      trigger: boolean;
    }>(
      `select table_name as "tableName", role_name as "roleName",
              has_table_privilege(role_name, format('public.%I', table_name), 'select') as select,
              has_table_privilege(role_name, format('public.%I', table_name), 'insert') as insert,
              has_table_privilege(role_name, format('public.%I', table_name), 'update') as update,
              has_table_privilege(role_name, format('public.%I', table_name), 'delete') as delete,
              has_table_privilege(role_name, format('public.%I', table_name), 'truncate') as truncate,
              has_table_privilege(role_name, format('public.%I', table_name), 'references') as references,
              has_table_privilege(role_name, format('public.%I', table_name), 'trigger') as trigger
         from unnest($1::text[]) table_name
         cross join unnest(array['anon','authenticated','service_role']) role_name
        order by table_name, role_name`,
      [referenceCatalogTables],
    );

    expect(privileges.rows).toEqual(referenceCatalogTables.flatMap((tableName) => [
      {
        tableName,
        roleName: "anon",
        select: false,
        insert: false,
        update: false,
        delete: false,
        truncate: false,
        references: false,
        trigger: false,
      },
      {
        tableName,
        roleName: "authenticated",
        select: true,
        insert: false,
        update: false,
        delete: false,
        truncate: false,
        references: false,
        trigger: false,
      },
      {
        tableName,
        roleName: "service_role",
        select: true,
        insert: false,
        update: false,
        delete: false,
        truncate: false,
        references: false,
        trigger: false,
      },
    ]));
  });

  it("exposes only a content-free invoker hash verifier to service_role", async () => {
    const client = await openTestClient();
    const metadata = await client.query(
      `select namespace.nspname as schema_name,
              procedure.prosecdef as security_definer,
              procedure.proretset as returns_set,
              procedure.provolatile as volatility,
              pg_get_function_result(procedure.oid) as result_type,
              procedure.proconfig as config
         from pg_proc procedure
         join pg_namespace namespace on namespace.oid=procedure.pronamespace
        where namespace.nspname='public'
          and procedure.proname='verify_textbook_system_grounding_package'`,
    );
    expect(metadata.rows).toEqual([{
      schema_name: "public",
      security_definer: false,
      returns_set: false,
      volatility: "s",
      result_type: "boolean",
      config: ["search_path=\"\""],
    }]);

    const privileges = await client.query(
      `select role_name,
              has_function_privilege(
                role_name,
                'public.verify_textbook_system_grounding_package(uuid)',
                'execute'
              ) as can_execute
         from unnest(array['public','anon','authenticated','service_role']) role_name
        order by role_name`,
    );
    expect(privileges.rows).toEqual([
      { role_name: "anon", can_execute: false },
      { role_name: "authenticated", can_execute: false },
      { role_name: "public", can_execute: false },
      { role_name: "service_role", can_execute: true },
    ]);

    await client.query("savepoint denied_hash_verifier");
    await client.query("set local role authenticated");
    await expect(client.query(
      "select public.verify_textbook_system_grounding_package($1)",
      [randomUUID()],
    )).rejects.toMatchObject({ code: "42501" });
    await client.query("rollback to savepoint denied_hash_verifier");
  });

  it("exposes catalog verifiers as content-free stable invokers only to service_role", async () => {
    const client = await openTestClient();
    const metadata = await client.query(
      `select procedure.proname as name,
              procedure.prosecdef as security_definer,
              procedure.provolatile as volatility,
              pg_get_function_result(procedure.oid) as result_type,
              procedure.proconfig as config
         from pg_proc procedure
         join pg_namespace namespace on namespace.oid=procedure.pronamespace
        where namespace.nspname='public'
          and procedure.proname = any($1::text[])
        order by procedure.proname`,
      [[
        "list_valid_textbook_human_grounding_packages",
        "list_valid_textbook_system_grounding_packages",
        "verify_textbook_human_grounding_package",
      ]],
    );
    expect(metadata.rows).toEqual([
      { name: "list_valid_textbook_human_grounding_packages", security_definer: false, volatility: "s", result_type: "TABLE(package_id uuid, lesson_id uuid)", config: ["search_path=\"\""] },
      { name: "list_valid_textbook_system_grounding_packages", security_definer: false, volatility: "s", result_type: "TABLE(package_id uuid, lesson_id uuid)", config: ["search_path=\"\""] },
      { name: "verify_textbook_human_grounding_package", security_definer: false, volatility: "s", result_type: "boolean", config: ["search_path=\"\""] },
    ]);

    const privileges = await client.query(
      `select role_name, signature,
              has_function_privilege(role_name, signature, 'execute') as can_execute
         from unnest(array['public','anon','authenticated','service_role']) role_name
         cross join unnest($1::text[]) signature
        order by signature, role_name`,
      [[
        "public.list_valid_textbook_human_grounding_packages(uuid[])",
        "public.list_valid_textbook_system_grounding_packages(uuid[])",
        "public.verify_textbook_human_grounding_package(uuid)",
      ]],
    );
    expect(privileges.rows.filter((row) => row.role_name === "service_role").every((row) => row.can_execute)).toBe(true);
    expect(privileges.rows.filter((row) => row.role_name !== "service_role").every((row) => !row.can_execute)).toBe(true);

    await client.query("savepoint denied_catalog_verifier");
    await client.query("set local role authenticated");
    await expect(client.query(
      "select * from public.list_valid_textbook_human_grounding_packages($1::uuid[])",
      [[randomUUID()]],
    )).rejects.toMatchObject({ code: "42501" });
    await client.query("rollback to savepoint denied_catalog_verifier");
  });

  it("derives an immutable source-classification hash from the current source identity", async () => {
    const client = await openTestClient();
    const fixture = await createFixture(client, false);
    const inserted = await client.query<{ id: string; classificationHash: string }>(
      `insert into public.textbook_system_source_classifications
         (edition_id, file_id, ingestion_run_id, source_fingerprint, source_kind,
          reason_code, classification_version)
       values ($1, $2, $3, $4, 'lesson_book', 'lesson_catalog_present', 'sgk-system-cert-v1')
       returning id, classification_hash as "classificationHash"`,
      [fixture.editionId, fixture.fileId, fixture.ingestionRunId, fixture.sourceFingerprint],
    );
    expect(inserted.rows[0]!.classificationHash).toMatch(/^[a-f0-9]{64}$/u);
    await expectDatabaseRejection(
      client,
      "update public.textbook_system_source_classifications set reason_code = 'lesson_structure_inferred' where id = $1",
      [inserted.rows[0]!.id],
      /textbook_system_source_classification_immutable/iu,
    );
    await expectDatabaseRejection(
      client,
      "delete from public.textbook_system_source_classifications where id = $1",
      [inserted.rows[0]!.id],
      /textbook_system_source_classification_immutable/iu,
    );
  });

  it("requires an exact current lesson-book classification before any certification header", async () => {
    const client = await openTestClient();
    const nonLesson = await createFixture(client, false);
    await client.query(
      `insert into public.textbook_system_source_classifications
         (edition_id,file_id,ingestion_run_id,source_fingerprint,source_kind,reason_code,
          classification_version,classification_hash)
       values ($1,$2,$3,$4,'non_lesson_source','non_lesson_source_verified',
         'sgk-system-cert-v1',$5)`,
      [nonLesson.editionId, nonLesson.fileId, nonLesson.ingestionRunId,
        nonLesson.sourceFingerprint, "0".repeat(64)],
    );
    await expectDatabaseRejection(
      client,
      `insert into public.textbook_system_lesson_certifications
         (edition_id,lesson_id,file_id,ingestion_run_id,preparation_run_id,lesson_title,
          chapter_title,lesson_code,page_start,page_end,certification_version,
          source_fingerprint,capabilities)
       values ($1,$2,$3,$4,$5,'Ứng dụng đạo hàm','Chương I','Bài 1',10,12,
         'sgk-system-cert-v1',$6,array['text'])`,
      [nonLesson.editionId, nonLesson.lessonId, nonLesson.fileId,
        nonLesson.ingestionRunId, nonLesson.preparationRunId, nonLesson.sourceFingerprint],
      /textbook_system_certification_source_classification_invalid/iu,
    );

    const lessonBook = await createFixture(client, false);
    await client.query(
      `insert into public.textbook_system_source_classifications
         (edition_id,file_id,ingestion_run_id,source_fingerprint,source_kind,reason_code,
          classification_version,classification_hash)
       values ($1,$2,$3,$4,'lesson_book','lesson_catalog_present','sgk-system-cert-v1',$5)`,
      [lessonBook.editionId, lessonBook.fileId, lessonBook.ingestionRunId,
        lessonBook.sourceFingerprint, "0".repeat(64)],
    );
    await expect(createDraft(client, lessonBook)).resolves.toMatch(/^[0-9a-f-]{36}$/iu);
  });

  it("rejects wrong lesson, edition, run, preparation and source-fingerprint identities", async () => {
    const client = await openTestClient();
    const fixture = await createFixture(client);
    const other = await createFixture(client);
    const insert = `insert into public.textbook_system_lesson_certifications
      (edition_id, lesson_id, file_id, ingestion_run_id, preparation_run_id, lesson_title,
       chapter_title, lesson_code, page_start, page_end, certification_version,
       source_fingerprint, capabilities)
      values ($1,$2,$3,$4,$5,'Ứng dụng đạo hàm','Chương I','Bài 1',10,12,
        'sgk-system-cert-v1',$6,array['text'])`;

    await expectDatabaseRejection(client, insert, [
      fixture.editionId, other.lessonId, fixture.fileId, fixture.ingestionRunId,
      fixture.preparationRunId, fixture.sourceFingerprint,
    ], /textbook_system_certification_scope_invalid/iu);
    await expectDatabaseRejection(client, insert, [
      fixture.editionId, fixture.lessonId, other.fileId, other.ingestionRunId,
      other.preparationRunId, other.sourceFingerprint,
    ], /textbook_system_certification_scope_invalid/iu);
    await expectDatabaseRejection(client, insert, [
      fixture.editionId, fixture.lessonId, fixture.fileId, fixture.ingestionRunId,
      other.preparationRunId, fixture.sourceFingerprint,
    ], /textbook_system_certification_scope_invalid/iu);
    await expectDatabaseRejection(client, insert, [
      fixture.editionId, fixture.lessonId, fixture.fileId, fixture.ingestionRunId,
      fixture.preparationRunId, "f".repeat(64),
    ], /textbook_system_certification_source_fingerprint_invalid/iu);
  });

  it("rejects incomplete pages, out-of-range chunks, stale page/chunk/visual hashes, untrusted text and unknown capabilities", async () => {
    const client = await openTestClient();
    const fixture = await createFixture(client);

    const incompleteId = await createDraft(client, fixture);
    await mapPage(client, incompleteId, fixture.pages[1]!);
    await mapPage(client, incompleteId, fixture.pages[2]!);
    await mapChunk(client, incompleteId, fixture.trustedChunk);
    await expectDatabaseRejection(
      client,
      "update public.textbook_system_lesson_certifications set status = 'certified' where id = $1",
      [incompleteId],
      /textbook_system_certification_pages_incomplete/iu,
    );

    const mappingFixture = await createFixture(client);
    const draftId = await createDraft(client, mappingFixture);
    await mapCompleteTextPackage(client, draftId, mappingFixture);
    await expectDatabaseRejection(
      client,
      `insert into public.textbook_system_certification_pages
         (certification_id, page_id, page_number, source_content_sha256, render_image_sha256,
          text_quality, capabilities, validation_version)
       values ($1,$2,9,$3,$4,'clean',array['text'],'sgk-system-cert-v1')`,
      [draftId, mappingFixture.pages[0]!.id, "d".repeat(64), mappingFixture.pages[0]!.renderedImageHash],
      /textbook_system_certification_page_source_invalid/iu,
    );
    await expectDatabaseRejection(
      client,
      `insert into public.textbook_system_certification_chunks
         (certification_id, prepared_chunk_id, source_page_id, source_page_content_hash,
          evidence_kind, source_char_start, source_char_end, content_hash, quality_status,
          quality_reasons, capability, canonical_content_hash, validation_version)
       values ($1,$2,$3,$4,'text',0,$5,$6,'clean','{}','text',$6,'sgk-system-cert-v1')`,
      [draftId, mappingFixture.outOfRangeChunk.id, mappingFixture.outOfRangeChunk.pageId,
        mappingFixture.outOfRangeChunk.pageContentHash, mappingFixture.outOfRangeChunk.sourceText.length,
        mappingFixture.outOfRangeChunk.contentHash],
      /textbook_system_certification_chunk_scope_invalid/iu,
    );
    await expectDatabaseRejection(
      client,
      `insert into public.textbook_system_certification_chunks
         (certification_id, prepared_chunk_id, source_page_id, source_page_content_hash,
          evidence_kind, source_char_start, source_char_end, content_hash, quality_status,
          quality_reasons, capability, canonical_content_hash, validation_version)
       values ($1,$2,$3,$4,'text',0,$5,$6,'needs_review',$7::text[],'text',$6,'sgk-system-cert-v1')`,
      [draftId, mappingFixture.untrustedChunk.id, mappingFixture.untrustedChunk.pageId,
        mappingFixture.untrustedChunk.pageContentHash, mappingFixture.untrustedChunk.sourceText.length,
        mappingFixture.untrustedChunk.contentHash, mappingFixture.untrustedChunk.qualityReasons],
      /textbook_system_certification_chunk_untrusted/iu,
    );
    await expectDatabaseRejection(
      client,
      `insert into public.textbook_system_certification_chunks
         (certification_id, prepared_chunk_id, source_page_id, source_page_content_hash,
          evidence_kind, source_char_start, source_char_end, content_hash, quality_status,
          quality_reasons, capability, canonical_content_hash, validation_version)
       values ($1,$2,$3,$4,'text',0,$5,$6,'clean','{}','text',$6,'sgk-system-cert-v1')`,
      [draftId, mappingFixture.trustedChunk.id, mappingFixture.trustedChunk.pageId,
        mappingFixture.trustedChunk.pageContentHash, mappingFixture.trustedChunk.sourceText.length, "e".repeat(64)],
      /textbook_system_certification_chunk_source_invalid/iu,
    );
    await expectDatabaseRejection(
      client,
      `insert into public.textbook_system_certification_assets
         (certification_id, source_page_id, machine_validation_id, validation_asset_index,
          evidence_kind, source_page_content_hash, source_rendered_image_sha256, source_text,
          bbox, confidence, model_hashes, asset_content_hash, capability, validation_version,
          validation_hash)
       values ($1,$2,$3,0,'formula',$4,$5,'f(x) = x^2 + 1',
         '{"x":10,"y":20,"width":30,"height":12}',0.98,$6::jsonb,$7,'formula',
         'sgk-system-cert-v1',$8)`,
      [draftId, mappingFixture.pages[2]!.id, mappingFixture.machineValidationId,
        mappingFixture.pages[2]!.contentHash, "9".repeat(64),
        JSON.stringify({ layout: "a".repeat(64), formula: "b".repeat(64) }),
        mappingFixture.machineAssetContentHash, mappingFixture.machineValidationHash],
      /textbook_system_certification_asset_source_invalid/iu,
    );
    await expectDatabaseRejection(
      client,
      `insert into public.textbook_system_certification_assets
         (certification_id, source_page_id, machine_validation_id, validation_asset_index,
          evidence_kind, source_page_content_hash, source_rendered_image_sha256, source_text,
          bbox, confidence, model_hashes, asset_content_hash, capability, validation_version,
          validation_hash)
       values ($1,$2,$3,0,'formula',$4,$5,'f(x) = x^2 + 1',
         '{"x":10,"y":20,"width":30,"height":12}',0.98,$6::jsonb,$7,'formula',
         'sgk-system-cert-v1',$8)`,
      [draftId, mappingFixture.pages[2]!.id, mappingFixture.machineValidationId,
        mappingFixture.pages[2]!.contentHash, mappingFixture.pages[2]!.renderedImageHash,
        JSON.stringify({ layout: "a".repeat(64), formula: "b".repeat(64) }),
        mappingFixture.machineAssetContentHash, "8".repeat(64)],
      /textbook_system_certification_asset_validation_invalid/iu,
    );

    const zeroTextFixture = await createFixture(client);
    const zeroTextId = await createDraft(client, zeroTextFixture);
    for (const page of zeroTextFixture.pages.filter((candidate) => candidate.pageNumber >= 10)) {
      await mapPage(client, zeroTextId, page);
    }
    await expectDatabaseRejection(
      client,
      "update public.textbook_system_lesson_certifications set status = 'certified' where id = $1",
      [zeroTextId],
      /textbook_system_certification_text_chunk_required/iu,
    );
    const invalidCapabilityFixture = await createFixture(client);
    await expectDatabaseRejection(
      client,
      `insert into public.textbook_system_lesson_certifications
         (edition_id, lesson_id, file_id, ingestion_run_id, preparation_run_id,
          lesson_title, chapter_title, lesson_code, page_start, page_end,
          certification_version, source_fingerprint, capabilities)
       values ($1,$2,$3,$4,$5,'Ứng dụng đạo hàm','Chương I','Bài 1',10,12,'sgk-system-cert-v1',$6,
          array['text','audio'])`,
      [invalidCapabilityFixture.editionId, invalidCapabilityFixture.lessonId,
        invalidCapabilityFixture.fileId, invalidCapabilityFixture.ingestionRunId,
        invalidCapabilityFixture.preparationRunId, invalidCapabilityFixture.sourceFingerprint],
      /textbook_system_lesson_certifications_capabilities_check/iu,
    );
  });

  it("does not let a relabeled trusted-text chunk manufacture a non-text capability without machine evidence", async () => {
    const client = await openTestClient();
    const fixture = await createFixture(client);
    const certificationId = await createDraft(client, fixture, ["formula", "text"]);
    for (const page of fixture.pages.filter((candidate) => candidate.pageNumber >= 10)) {
      await mapPage(client, certificationId, page);
    }
    await mapChunk(client, certificationId, fixture.trustedChunk);
    await mapChunk(client, certificationId, fixture.secondTrustedChunk, {
      evidenceKind: "formula",
      capability: "formula",
    });

    await expectDatabaseRejection(
      client,
      "update public.textbook_system_lesson_certifications set status = 'certified' where id = $1",
      [certificationId],
      /textbook_system_certification_non_text_machine_evidence_required/iu,
    );
  });

  it("does not let page capabilities claim non-text evidence from a different page", async () => {
    const client = await openTestClient();
    const fixture = await createFixture(client);
    const certificationId = await createDraft(client, fixture, ["formula", "text"]);
    await mapCompleteTextPackage(client, certificationId, fixture);
    await mapMachineAsset(client, certificationId, fixture);
    await client.query(
      `update public.textbook_system_certification_pages
          set capabilities = array['text','visual']::text[]
        where certification_id = $1 and page_number = 10`,
      [certificationId],
    );

    await expectDatabaseRejection(
      client,
      "update public.textbook_system_lesson_certifications set status = 'certified' where id = $1",
      [certificationId],
      /textbook_system_certification_page_non_text_machine_evidence_required/iu,
    );
  });

  it("certifies a complete source-bound package, hashes it, and freezes the header and every mapping", async () => {
    const client = await openTestClient();
    const fixture = await createFixture(client);
    const certificationId = await createDraft(client, fixture, ["formula", "text"]);
    await mapCompleteTextPackage(client, certificationId, fixture);
    await mapMachineAsset(client, certificationId, fixture);

    const certified = await client.query<{ certificationHash: string; certifiedAt: Date; capabilities: string[] }>(
      `update public.textbook_system_lesson_certifications
          set status = 'certified'
        where id = $1
      returning certification_hash as "certificationHash", certified_at as "certifiedAt", capabilities`,
      [certificationId],
    );
    expect(certified.rows[0]).toMatchObject({ capabilities: ["formula", "text"] });
    expect(certified.rows[0]!.certificationHash).toMatch(/^[a-f0-9]{64}$/u);
    expect(certified.rows[0]!.certifiedAt).toBeInstanceOf(Date);
    for (const [statement, values] of [
      ["update public.textbook_system_lesson_certifications set quality_report = '{\"drift\":true}' where id = $1", [certificationId]],
      ["delete from public.textbook_system_lesson_certifications where id = $1", [certificationId]],
      ["update public.textbook_system_certification_pages set text_quality = 'needs_review' where certification_id = $1", [certificationId]],
      ["delete from public.textbook_system_certification_pages where certification_id = $1", [certificationId]],
      ["update public.textbook_system_certification_chunks set evidence_kind = 'callout' where certification_id = $1", [certificationId]],
      ["delete from public.textbook_system_certification_chunks where certification_id = $1", [certificationId]],
      ["update public.textbook_system_certification_assets set confidence = 0.5 where certification_id = $1", [certificationId]],
      ["delete from public.textbook_system_certification_assets where certification_id = $1", [certificationId]],
    ] as const) {
      await expectDatabaseRejection(
        client,
        statement,
        [...values],
        /textbook_system_certification_(?:immutable|mapping_locked)/iu,
      );
    }
  });

  it("keeps an old certified package unchanged when a new active source run makes it non-current", async () => {
    const client = await openTestClient();
    const fixture = await createFixture(client);
    const certificationId = await createDraft(client, fixture);
    await mapCompleteTextPackage(client, certificationId, fixture);
    const before = (await client.query<{ certificationHash: string }>(
      `update public.textbook_system_lesson_certifications set status = 'certified' where id = $1
       returning certification_hash as "certificationHash"`,
      [certificationId],
    )).rows[0]!;

    const replacementRunId = randomUUID();
    const replacementPreparationRunId = randomUUID();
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
    const replacementFingerprint = (await client.query<{ fingerprint: string }>(
      `select private.textbook_ai_preparation_revision_fingerprint(
         $1, $2, (select ai_source_revision from public.textbook_files where id = $1)
       ) as fingerprint`,
      [fixture.fileId, replacementRunId],
    )).rows[0]!.fingerprint;
    await client.query(
      `insert into public.textbook_ai_preparation_runs
         (id, edition_id, file_id, ingestion_run_id, normalization_version, source_fingerprint,
          source_revision, status, attempt_count, completed_at)
       select $1, $2, $3, $4, 'sgk-ai-prep-v1', $5, file.ai_source_revision,
              'completed', 1, clock_timestamp()
         from public.textbook_files file where file.id = $3`,
      [replacementPreparationRunId, fixture.editionId, fixture.fileId, replacementRunId, replacementFingerprint],
    );
    await client.query("set local session_replication_role = origin");

    const current = await client.query<{ current: boolean; certificationHash: string }>(
      `select exists (
          select 1
            from public.textbook_editions edition
            join public.textbook_files file
              on file.id = certification.file_id and file.edition_id = edition.id
            join public.textbook_ai_preparation_runs preparation
              on preparation.id = certification.preparation_run_id
           where edition.id = certification.edition_id
             and edition.active_ingestion_run_id = certification.ingestion_run_id
             and file.current_ingestion_run_id = certification.ingestion_run_id
             and preparation.status = 'completed'
             and preparation.source_revision = file.ai_source_revision
             and preparation.source_fingerprint = certification.source_fingerprint
        ) as current,
        certification.certification_hash as "certificationHash"
       from public.textbook_system_lesson_certifications certification where certification.id = $1`,
      [certificationId],
    );
    expect(current.rows[0]).toEqual({ current: false, certificationHash: before.certificationHash });
  });

  it("enforces bounded certification-job payload, lease and terminal transitions", async () => {
    const client = await openTestClient();
    const fixture = await createFixture(client);
    const certificationId = await createDraft(client, fixture);
    const jobId = randomUUID();
    const payload = {
      certificationJobId: jobId,
      editionId: fixture.editionId,
      lessonId: fixture.lessonId,
      certificationVersion: "sgk-system-cert-v1",
    };
    await expectDatabaseRejection(
      client,
      `insert into public.textbook_system_certification_jobs
         (id, certification_id, job_id, payload, status, attempt_count)
       values ($1,$2,$3,$4::jsonb,'processing',1)`,
      [jobId, certificationId, `certify:${jobId}`, JSON.stringify(payload)],
      /textbook_system_certification_job_initial_state_invalid/iu,
    );
    await client.query(
      `insert into public.textbook_system_certification_jobs
         (id, certification_id, job_id, payload)
       values ($1,$2,$3,$4::jsonb)`,
      [jobId, certificationId, `certify:${jobId}`, JSON.stringify(payload)],
    );
    const dispatchToken = randomUUID();
    await client.query(
      `update public.textbook_system_certification_jobs
          set status = 'dispatching', attempt_count = attempt_count + 1,
              lease_token = $2, lease_expires_at = clock_timestamp() + interval '1 minute'
        where id = $1`,
      [jobId, dispatchToken],
    );
    await expectDatabaseRejection(
      client,
      `update public.textbook_system_certification_jobs
          set lease_token = null, lease_expires_at = null
        where id = $1`,
      [jobId],
      /textbook_system_certification_job_lease_invalid/iu,
    );
    await expectDatabaseRejection(
      client,
      `update public.textbook_system_certification_jobs
          set lease_expires_at = clock_timestamp() - interval '1 second'
        where id = $1`,
      [jobId],
      /textbook_system_certification_job_lease_invalid/iu,
    );
    await expectDatabaseRejection(
      client,
      `update public.textbook_system_certification_jobs
          set attempt_count = attempt_count + 1
        where id = $1`,
      [jobId],
      /textbook_system_certification_job_attempt_counter_invalid/iu,
    );
    await client.query(
      `update public.textbook_system_certification_jobs
          set status = 'dispatched', dispatched_at = clock_timestamp(),
              lease_token = null, lease_expires_at = null
        where id = $1`,
      [jobId],
    );
    await expectDatabaseRejection(
      client,
      `update public.textbook_system_certification_jobs
          set started_at = clock_timestamp()
        where id = $1`,
      [jobId],
      /textbook_system_certification_job_lifecycle_invalid/iu,
    );
    const processingToken = randomUUID();
    await client.query(
      `update public.textbook_system_certification_jobs
          set status = 'processing', lease_token = $2,
              lease_expires_at = clock_timestamp() + interval '1 minute'
        where id = $1`,
      [jobId, processingToken],
    );
    await expectDatabaseRejection(
      client,
      `update public.textbook_system_certification_jobs
          set lease_token = null, lease_expires_at = null
        where id = $1`,
      [jobId],
      /textbook_system_certification_job_lease_invalid/iu,
    );
    await expectDatabaseRejection(
      client,
      `update public.textbook_system_certification_jobs
          set lease_expires_at = clock_timestamp() - interval '1 second'
        where id = $1`,
      [jobId],
      /textbook_system_certification_job_lease_invalid/iu,
    );
    await expectDatabaseRejection(
      client,
      `update public.textbook_system_certification_jobs
          set attempt_count = attempt_count + 2
        where id = $1`,
      [jobId],
      /textbook_system_certification_job_attempt_counter_invalid/iu,
    );
    await expectDatabaseRejection(
      client,
      `update public.textbook_system_certification_jobs
          set status = 'pending', lease_token = null, lease_expires_at = null
        where id = $1`,
      [jobId],
      /textbook_system_certification_job_retry_state_invalid/iu,
    );
    await client.query(
      `update public.textbook_system_certification_jobs
          set status = 'pending', lease_token = null, lease_expires_at = null,
              heartbeat_at = null, dispatched_at = null, started_at = null,
              completed_at = null, error_code = null,
              next_attempt_at = clock_timestamp() + interval '1 minute'
        where id = $1`,
      [jobId],
    );
    await expectDatabaseRejection(
      client,
      `update public.textbook_system_certification_jobs
          set attempt_count = attempt_count + 1
        where id = $1`,
      [jobId],
      /textbook_system_certification_job_attempt_counter_invalid/iu,
    );
    const retryDispatchToken = randomUUID();
    await client.query(
      `update public.textbook_system_certification_jobs
          set status = 'dispatching', attempt_count = attempt_count + 1,
              lease_token = $2, lease_expires_at = clock_timestamp() + interval '1 minute'
        where id = $1`,
      [jobId, retryDispatchToken],
    );
    await client.query(
      `update public.textbook_system_certification_jobs
          set status = 'dispatched', dispatched_at = clock_timestamp(),
              lease_token = null, lease_expires_at = null
        where id = $1`,
      [jobId],
    );
    const retryProcessingToken = randomUUID();
    await client.query(
      `update public.textbook_system_certification_jobs
          set status = 'processing', lease_token = $2,
              lease_expires_at = clock_timestamp() + interval '1 minute'
        where id = $1`,
      [jobId, retryProcessingToken],
    );
    await expectDatabaseRejection(
      client,
      `update public.textbook_system_certification_jobs
          set status = 'completed', started_at = null, completed_at = clock_timestamp(),
              lease_token = null, lease_expires_at = null
        where id = $1`,
      [jobId],
      /textbook_system_certification_job_completion_invalid/iu,
    );
    await expectDatabaseRejection(
      client,
      `update public.textbook_system_certification_jobs
          set status = 'completed', completed_at = started_at - interval '1 second',
              lease_token = null, lease_expires_at = null
        where id = $1`,
      [jobId],
      /textbook_system_certification_job_completion_invalid/iu,
    );
    await client.query(
      `update public.textbook_system_certification_jobs
          set status = 'completed', completed_at = clock_timestamp(),
              lease_token = null, lease_expires_at = null, heartbeat_at = null
        where id = $1`,
      [jobId],
    );
    await expectDatabaseRejection(
      client,
      "update public.textbook_system_certification_jobs set status = 'failed' where id = $1",
      [jobId],
      /textbook_system_certification_job_terminal_immutable/iu,
    );
  });
});
