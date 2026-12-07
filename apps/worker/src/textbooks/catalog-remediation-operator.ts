import { createHash } from "node:crypto";

import { readSystemCertificationCorpusFingerprint } from "@soanday/db";

import type {
  CatalogRemediationLesson,
  CatalogRemediationPage,
  CatalogRemediationResult,
} from "./catalog-remediation-parser.js";

export interface CatalogRemediationQueryClient {
  query<T = Record<string, unknown>>(
    statement: string,
    values?: readonly unknown[],
  ): Promise<{ rows: T[]; rowCount: number | null }>;
}

export type CatalogRemediationScope = {
  editionId: string;
  fileId: string;
  ingestionRunId: string;
  preparationRunId: string;
  sourceFingerprint: string;
  sourceFileSha256: string;
  sourceFileSizeBytes: string;
  sourceStoragePath: string;
  pageCount: number;
  classificationSourceFingerprint: string | null;
};

export type CatalogRemediationStoredPage = Omit<CatalogRemediationPage, "lines"> & {
  renderedImagePath: string | null;
  renderedImageSha256: string | null;
  renderedImageSizeBytes: string | null;
};

export type CatalogRemediationApplyInput = {
  expectedAuditFingerprint: string;
  scope: CatalogRemediationScope;
  pages: CatalogRemediationStoredPage[];
  lessons: CatalogRemediationLesson[];
  result: Extract<CatalogRemediationResult, { status: "accepted" }>;
  extractorVersionHash: string;
  ocrModelSha256: string;
  renderEvidence: CatalogRemediationRenderEvidence[];
  resultHash: string;
};

export type CatalogRemediationRenderEvidence = {
  pageNumber: number;
  source: "prepared_page" | "local_source_pdf";
  imageSha256: string;
  rendererVersionHash: string | null;
};

type HumanEvidence = { hash: string; reviews: string; publications: string };
const SHA256 = /^[a-f0-9]{64}$/u;

export async function loadCatalogRemediationScope(
  client: CatalogRemediationQueryClient,
  editionId: string,
  ingestionRunId: string,
  lock = false,
): Promise<CatalogRemediationScope> {
  const result = await client.query<CatalogRemediationScope>(
    `select edition.id as "editionId", file.id as "fileId", run.id as "ingestionRunId",
            preparation.id as "preparationRunId", preparation.source_fingerprint as "sourceFingerprint",
            file.sha256 as "sourceFileSha256", file.size_bytes::text as "sourceFileSizeBytes",
            file.storage_path as "sourceStoragePath", file.page_count as "pageCount",
            classification.source_fingerprint as "classificationSourceFingerprint"
       from public.textbook_editions edition
       join public.textbook_ingestion_runs run on run.id=$2 and run.id=edition.active_ingestion_run_id
       join public.textbook_files file on file.id=run.file_id and file.edition_id=edition.id
        and file.current_ingestion_run_id=run.id
       join public.textbook_ai_preparation_runs preparation
         on preparation.edition_id=edition.id and preparation.file_id=file.id
        and preparation.ingestion_run_id=run.id and preparation.status='completed'
        and preparation.normalization_version='sgk-ai-prep-v1'
        and preparation.source_revision=file.ai_source_revision
       left join public.textbook_system_source_classifications classification
         on classification.file_id=file.id and classification.ingestion_run_id=run.id
        and classification.classification_version='sgk-system-cert-v1'
        and classification.source_fingerprint=preparation.source_fingerprint
      where edition.id=$1 and edition.rights_status='licensed'
        and file.page_count is not null and file.page_count >= 1
        and private.textbook_system_certification_source_is_eligible(
          edition.id,file.id,run.id,preparation.id,preparation.source_fingerprint
        )
      ${lock ? "for update of edition,file,run,preparation" : ""}`,
    [editionId, ingestionRunId],
  );
  if (result.rowCount !== 1) throw new Error("catalog_remediation_source_not_current_or_ambiguous");
  const scope = result.rows[0]!;
  if (!validScope(scope, editionId, ingestionRunId)) throw new Error("catalog_remediation_source_identity_invalid");
  if (scope.classificationSourceFingerprint !== null
    && scope.classificationSourceFingerprint !== scope.sourceFingerprint) {
    throw new Error("catalog_remediation_source_classification_stale_or_conflicting");
  }
  return scope;
}

export async function listPendingCatalogRemediationScopes(
  client: CatalogRemediationQueryClient,
  input: { offset: number; limit: number },
): Promise<{ total: number; scopes: CatalogRemediationScope[] }> {
  if (!Number.isSafeInteger(input.offset) || input.offset < 0
    || !Number.isSafeInteger(input.limit) || input.limit < 1 || input.limit > 25) {
    throw new Error("catalog_remediation_inventory_bounds_invalid");
  }
  const result = await client.query<CatalogRemediationScope & { pendingTotal: string }>(
    `select edition.id as "editionId", file.id as "fileId", run.id as "ingestionRunId",
            preparation.id as "preparationRunId", preparation.source_fingerprint as "sourceFingerprint",
            file.sha256 as "sourceFileSha256", file.size_bytes::text as "sourceFileSizeBytes",
            file.storage_path as "sourceStoragePath", file.page_count as "pageCount",
            classification.source_fingerprint as "classificationSourceFingerprint",
            count(*) over()::text as "pendingTotal"
       from public.textbook_editions edition
       join public.textbook_ingestion_runs run on run.id=edition.active_ingestion_run_id
       join public.textbook_files file on file.id=run.file_id and file.edition_id=edition.id
        and file.current_ingestion_run_id=run.id
       join public.textbook_ai_preparation_runs preparation
         on preparation.edition_id=edition.id and preparation.file_id=file.id
        and preparation.ingestion_run_id=run.id and preparation.status='completed'
        and preparation.normalization_version='sgk-ai-prep-v1'
        and preparation.source_revision=file.ai_source_revision
       left join public.textbook_system_source_classifications classification
         on classification.file_id=file.id and classification.ingestion_run_id=run.id
        and classification.classification_version='sgk-system-cert-v1'
      where edition.rights_status='licensed' and file.page_count is not null and file.page_count >= 1
        and classification.id is null
        and private.textbook_system_certification_source_is_eligible(
          edition.id,file.id,run.id,preparation.id,preparation.source_fingerprint
        )
      order by edition.id
      limit $1 offset $2`,
    [input.limit, input.offset],
  );
  if (result.rows.length === 0) {
    const count = await client.query<{ total: string }>(
      `select count(*)::text as total
         from public.textbook_editions edition
         join public.textbook_ingestion_runs run on run.id=edition.active_ingestion_run_id
         join public.textbook_files file on file.id=run.file_id and file.edition_id=edition.id
          and file.current_ingestion_run_id=run.id
         join public.textbook_ai_preparation_runs preparation
           on preparation.edition_id=edition.id and preparation.file_id=file.id
          and preparation.ingestion_run_id=run.id and preparation.status='completed'
          and preparation.normalization_version='sgk-ai-prep-v1'
          and preparation.source_revision=file.ai_source_revision
         left join public.textbook_system_source_classifications classification
           on classification.file_id=file.id and classification.ingestion_run_id=run.id
          and classification.classification_version='sgk-system-cert-v1'
          and classification.source_fingerprint=preparation.source_fingerprint
        where edition.rights_status='licensed' and file.page_count is not null and file.page_count >= 1
          and classification.id is null
          and private.textbook_system_certification_source_is_eligible(
            edition.id,file.id,run.id,preparation.id,preparation.source_fingerprint
          )`,
    );
    const total = Number(count.rows[0]?.total);
    if (!Number.isSafeInteger(total) || total < 0) throw new Error("catalog_remediation_inventory_count_invalid");
    return { total, scopes: [] };
  }
  const total = Number(result.rows[0]!.pendingTotal);
  const scopes = result.rows.map(({ pendingTotal: _pendingTotal, ...scope }) => scope);
  if (!Number.isSafeInteger(total) || total < scopes.length
    || scopes.some((scope) => !validScope(scope, scope.editionId, scope.ingestionRunId))) {
    throw new Error("catalog_remediation_inventory_scope_invalid");
  }
  return { total, scopes };
}

export async function loadCatalogRemediationInventory(
  client: CatalogRemediationQueryClient,
  scope: CatalogRemediationScope,
  lock = false,
): Promise<{ pages: CatalogRemediationStoredPage[]; lessons: CatalogRemediationLesson[]; instructionalPageEnd: number | null }> {
  const pages = await client.query<CatalogRemediationStoredPage>(
    `select page.id, page.pdf_page_number as "pageNumber", page.printed_page_label as "printedPageLabel",
            page.content_hash as "contentHash", page.rendered_image_path as "renderedImagePath",
            page.rendered_image_sha256 as "renderedImageSha256",
            page.rendered_image_size_bytes::text as "renderedImageSizeBytes",
            exists (
              select 1 from public.textbook_ai_prepared_chunks chunk
               where chunk.preparation_run_id=$4 and chunk.source_page_id=page.id
                 and chunk.source_page_content_hash=page.content_hash and chunk.retrieval_eligible
                 and chunk.duplicate_of_chunk_index is null
                 and not exists (
                   select 1 from unnest(chunk.quality_reasons) reason
                    where reason not in ('formula_source_unreviewed','visual_source_unreviewed',
                      'soft_hyphen_removed','invisible_characters_removed','control_characters_removed')
                 )
            ) as "trustedText"
       from public.textbook_pages page
      where page.edition_id=$1 and page.file_id=$2 and page.ingestion_run_id=$3
      order by page.pdf_page_number ${lock ? "for share of page" : ""}`,
    [scope.editionId, scope.fileId, scope.ingestionRunId, scope.preparationRunId],
  );
  const lessons = await client.query<CatalogRemediationLesson>(
    `select id,lesson_title as title,chapter_title as "chapterTitle",lesson_code as "lessonCode",
            sort_order as "sortOrder",page_start as "pageStart",page_end as "pageEnd"
       from public.textbook_lessons where edition_id=$1
      order by sort_order,id ${lock ? "for update" : ""}`,
    [scope.editionId],
  );
  const boundary = await client.query<{ pageEnd: number | null }>(
    `select case
       when count(*) filter (where review_status='reviewed') > 0
         and count(*) filter (where review_status='reviewed' and page_end is not null)
           = count(*) filter (where review_status='reviewed')
       then max(page_end) filter (where review_status='reviewed')
       when count(*) filter (where review_status='reviewed') = 0
         and count(*) filter (where review_status='machine') > 0
         and count(*) filter (where review_status='machine' and page_end is not null)
           = count(*) filter (where review_status='machine')
       then max(page_end) filter (where review_status='machine')
       else null end as "pageEnd"
       from public.textbook_units
      where edition_id=$1 and ingestion_run_id=$2 and unit_type='lesson'
        and review_status in ('machine','reviewed')`,
    [scope.editionId, scope.ingestionRunId],
  );
  assertCompletePageInventory(pages.rows, scope.pageCount);
  return { pages: pages.rows, lessons: lessons.rows, instructionalPageEnd: boundary.rows[0]?.pageEnd ?? null };
}

export function createCatalogRemediationResultHash(input: Omit<CatalogRemediationApplyInput,
"expectedAuditFingerprint" | "resultHash">): string {
  const result = input.result;
  const ranges = result.ranges.map((range) => ({
    ...(range.lessonId ? { lessonId: range.lessonId } : {}),
    ...(range.lessonTitle ? { lessonTitleHash: sha256Text(range.lessonTitle.normalize("NFKC")) } : {}),
    ...(range.chapterTitle !== undefined ? { chapterTitleHash: sha256Text((range.chapterTitle ?? "").normalize("NFKC")) } : {}),
    ...(range.lessonCode ? { lessonCodeHash: sha256Text(range.lessonCode.normalize("NFKC")) } : {}),
    ...(range.sortOrder !== undefined ? { sortOrder: range.sortOrder } : {}),
    pageStart: range.pageStart,
    pageEnd: range.pageEnd,
    locatorKind: range.locatorKind,
  }));
  return sha256Text(stableJson({
    version: 2,
    editionId: input.scope.editionId,
    fileId: input.scope.fileId,
    ingestionRunId: input.scope.ingestionRunId,
    preparationRunId: input.scope.preparationRunId,
    sourceFingerprint: input.scope.sourceFingerprint,
    sourceFileSha256: input.scope.sourceFileSha256,
    extractorVersionHash: input.extractorVersionHash,
    ocrModelSha256: input.ocrModelSha256,
    renderEvidence: [...input.renderEvidence]
      .sort((left, right) => left.pageNumber - right.pageNumber)
      .map((evidence) => [evidence.pageNumber, evidence.source, evidence.imageSha256, evidence.rendererVersionHash]),
    pageIdentities: input.pages.map((page) => [page.id, page.pageNumber, page.contentHash]),
    lessonIdentities: input.lessons.map((lesson) => [lesson.id, sha256Text(stableJson(lesson))]),
    mode: result.mode,
    finalBoundaryKind: result.finalBoundaryKind,
    ranges,
  }));
}

export async function applyCatalogRemediation(
  client: CatalogRemediationQueryClient,
  input: CatalogRemediationApplyInput,
): Promise<{ appliedRangeCount: number; createdLessonCount: number; nextAuditFingerprint: string }> {
  assertSha256Inputs(input);
  assertRenderEvidence(input);
  const computedResultHash = createCatalogRemediationResultHash(input);
  if (computedResultHash !== input.resultHash) throw new Error("catalog_remediation_result_hash_changed");
  await client.query("begin isolation level serializable");
  try {
    const audit = await readSystemCertificationCorpusFingerprint(client as never);
    if (audit !== input.expectedAuditFingerprint) throw new Error("operator_expected_audit_fingerprint_changed");
    const scope = await loadCatalogRemediationScope(client, input.scope.editionId, input.scope.ingestionRunId, true);
    if (!sameScope(scope, input.scope)) throw new Error("catalog_remediation_source_changed");
    const inventory = await loadCatalogRemediationInventory(client, scope, true);
    if (!sameInventory(inventory.pages, input.pages) || !sameLessons(inventory.lessons, input.lessons)) {
      throw new Error("catalog_remediation_inventory_changed");
    }
    const humanBefore = await readHumanEvidence(client, scope);
    const lessonsById = new Map(inventory.lessons.map((lesson) => [lesson.id, lesson]));
    const applied: Array<{ lessonId: string; pageStart: number; pageEnd: number; locatorKind: string }> = [];
    const renderEvidenceByPage = new Map(input.renderEvidence.map((evidence) => [evidence.pageNumber, evidence]));
    let createdLessonCount = 0;
    if (input.result.mode === "existing_lessons") {
      for (const range of input.result.ranges) {
        if (!range.lessonId) throw new Error("catalog_remediation_existing_lesson_identity_missing");
        const lesson = lessonsById.get(range.lessonId);
        if (!lesson) throw new Error("catalog_remediation_existing_lesson_identity_missing");
        if (lesson.pageStart !== range.pageStart || lesson.pageEnd !== range.pageEnd) {
          if (humanBefore.reviews !== "0" || humanBefore.publications !== "0") {
            throw new Error("catalog_remediation_would_change_human_catalog");
          }
          const updated = await client.query(
            `update public.textbook_lessons set page_start=$1,page_end=$2
              where id=$3 and edition_id=$4 and page_start is not distinct from $5 and page_end is not distinct from $6`,
            [range.pageStart, range.pageEnd, lesson.id, scope.editionId, lesson.pageStart, lesson.pageEnd],
          );
          if (updated.rowCount !== 1) throw new Error("catalog_remediation_lesson_changed");
        }
        applied.push({ lessonId: lesson.id, pageStart: range.pageStart, pageEnd: range.pageEnd, locatorKind: range.locatorKind });
      }
    } else {
      if (inventory.lessons.length !== 0 || humanBefore.reviews !== "0" || humanBefore.publications !== "0") {
        throw new Error("catalog_remediation_new_catalog_scope_not_empty");
      }
      for (const range of input.result.ranges) {
        if (!range.lessonTitle || !range.lessonCode || range.sortOrder === undefined) {
          throw new Error("catalog_remediation_new_lesson_identity_missing");
        }
        const inserted = await client.query<{ id: string }>(
          `insert into public.textbook_lessons
             (edition_id,chapter_title,lesson_code,lesson_title,page_start,page_end,sort_order,source)
           values ($1,$2,$3,$4,$5,$6,$7,'ai_toc') returning id`,
          [scope.editionId, range.chapterTitle ?? null, range.lessonCode, range.lessonTitle,
            range.pageStart, range.pageEnd, range.sortOrder],
        );
        if (inserted.rowCount !== 1 || !inserted.rows[0]?.id) throw new Error("catalog_remediation_lesson_insert_failed");
        createdLessonCount += 1;
        applied.push({ lessonId: inserted.rows[0].id, pageStart: range.pageStart, pageEnd: range.pageEnd, locatorKind: range.locatorKind });
      }
    }
    const classificationReason = input.result.mode === "existing_lessons" ? "lesson_catalog_present" : "lesson_structure_inferred";
    await client.query(
      `insert into public.textbook_system_source_classifications
         (edition_id,file_id,ingestion_run_id,source_fingerprint,source_kind,reason_code,
          classification_version,classification_hash)
       values ($1,$2,$3,$4,'lesson_book',$5,'sgk-system-cert-v1',$6)
       on conflict (file_id,ingestion_run_id,classification_version) do nothing`,
      [scope.editionId, scope.fileId, scope.ingestionRunId, scope.sourceFingerprint,
        classificationReason, "0".repeat(64)],
    );
    const classification = await client.query<{ count: string }>(
      `select count(*)::text as count from public.textbook_system_source_classifications
        where edition_id=$1 and file_id=$2 and ingestion_run_id=$3 and source_fingerprint=$4
          and source_kind='lesson_book' and reason_code=$5 and classification_version='sgk-system-cert-v1'`,
      [scope.editionId, scope.fileId, scope.ingestionRunId, scope.sourceFingerprint, classificationReason],
    );
    if (classification.rows[0]?.count !== "1") throw new Error("catalog_remediation_classification_invalid");
    for (const entry of applied) {
      const locator = inventory.pages[entry.pageStart - 1];
      if (!locator || locator.pageNumber !== entry.pageStart) throw new Error("catalog_remediation_locator_page_invalid");
      const renderEvidence = entry.locatorKind.startsWith("native_ocr_")
        ? renderEvidenceByPage.get(entry.pageStart)
        : undefined;
      if (entry.locatorKind.startsWith("native_ocr_") && !renderEvidence) {
        throw new Error("catalog_remediation_locator_render_evidence_missing");
      }
      await client.query(
        `insert into private.textbook_system_catalog_entries
           (edition_id,file_id,ingestion_run_id,preparation_run_id,lesson_id,source_fingerprint,
            source_file_sha256,locator_kind,locator_page_id,locator_page_number,locator_page_content_hash,
            page_start,page_end,extractor_version_hash,ocr_model_sha256,result_hash,
            locator_render_source,locator_render_sha256,renderer_version_hash,
            catalog_version,catalog_entry_hash)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,
           'sgk-system-catalog-v1',$20)
         on conflict (lesson_id,ingestion_run_id,preparation_run_id,catalog_version) do nothing`,
        [scope.editionId, scope.fileId, scope.ingestionRunId, scope.preparationRunId, entry.lessonId,
          scope.sourceFingerprint, scope.sourceFileSha256, entry.locatorKind, locator.id, locator.pageNumber,
          locator.contentHash, entry.pageStart, entry.pageEnd, input.extractorVersionHash,
          input.ocrModelSha256, input.resultHash, renderEvidence?.source ?? null,
          renderEvidence?.imageSha256 ?? null, renderEvidence?.rendererVersionHash ?? null,
          "0".repeat(64)],
      );
    }
    const provenance = await client.query<{ count: string }>(
      `select count(*)::text as count from private.textbook_system_catalog_entries
        where edition_id=$1 and file_id=$2 and ingestion_run_id=$3 and preparation_run_id=$4
          and source_fingerprint=$5 and source_file_sha256=$6 and result_hash=$7
          and extractor_version_hash=$8 and ocr_model_sha256=$9 and catalog_version='sgk-system-catalog-v1'`,
      [scope.editionId, scope.fileId, scope.ingestionRunId, scope.preparationRunId,
        scope.sourceFingerprint, scope.sourceFileSha256, input.resultHash,
        input.extractorVersionHash, input.ocrModelSha256],
    );
    if (provenance.rows[0]?.count !== String(applied.length)) throw new Error("catalog_remediation_provenance_invalid");
    const humanAfter = await readHumanEvidence(client, scope);
    if (humanAfter.hash !== humanBefore.hash || humanAfter.reviews !== humanBefore.reviews
      || humanAfter.publications !== humanBefore.publications) {
      throw new Error("catalog_remediation_human_evidence_changed");
    }
    await client.query("commit");
    return {
      appliedRangeCount: applied.length,
      createdLessonCount,
      nextAuditFingerprint: await readSystemCertificationCorpusFingerprint(client as never),
    };
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function readHumanEvidence(client: CatalogRemediationQueryClient, scope: CatalogRemediationScope): Promise<HumanEvidence> {
  const result = await client.query<HumanEvidence>(
    `select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(pg_catalog.jsonb_build_object(
       'reviews',coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(review) order by review.id)
                            from public.textbook_lesson_scope_reviews review
                           where review.edition_id=$1 and review.ingestion_run_id=$2),'[]'::jsonb),
       'publications',coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(publication) order by publication.id)
                                 from public.textbook_lesson_publications publication
                                where publication.edition_id=$1 and publication.ingestion_run_id=$2),'[]'::jsonb)
     )::text,'utf8'),'sha256'),'hex') as hash,
     (select count(*)::text from public.textbook_lesson_scope_reviews where edition_id=$1 and ingestion_run_id=$2) as reviews,
     (select count(*)::text from public.textbook_lesson_publications where edition_id=$1 and ingestion_run_id=$2) as publications`,
    [scope.editionId, scope.ingestionRunId],
  );
  if (!SHA256.test(result.rows[0]?.hash ?? "")) throw new Error("catalog_remediation_human_evidence_invalid");
  return result.rows[0]!;
}

function validScope(scope: CatalogRemediationScope, editionId: string, ingestionRunId: string): boolean {
  return scope.editionId === editionId && scope.ingestionRunId === ingestionRunId
    && [scope.fileId, scope.preparationRunId].every(isUuid)
    && SHA256.test(scope.sourceFingerprint) && SHA256.test(scope.sourceFileSha256)
    && /^[1-9][0-9]*$/u.test(scope.sourceFileSizeBytes) && BigInt(scope.sourceFileSizeBytes) > 0n
    && Number.isSafeInteger(scope.pageCount) && scope.pageCount >= 1 && Boolean(scope.sourceStoragePath);
}

function assertCompletePageInventory(pages: CatalogRemediationStoredPage[], pageCount: number): void {
  if (pages.length !== pageCount || new Set(pages.map((page) => page.id)).size !== pageCount
    || new Set(pages.map((page) => page.contentHash)).size !== pageCount
    || pages.some((page, index) => page.pageNumber !== index + 1 || !isUuid(page.id) || !SHA256.test(page.contentHash))) {
    throw new Error("catalog_remediation_page_inventory_invalid");
  }
}

function assertSha256Inputs(input: CatalogRemediationApplyInput): void {
  if (![input.expectedAuditFingerprint, input.extractorVersionHash, input.ocrModelSha256, input.resultHash]
    .every((value) => SHA256.test(value))) throw new Error("catalog_remediation_hash_invalid");
}

function assertRenderEvidence(input: CatalogRemediationApplyInput): void {
  const seen = new Set<number>();
  for (const evidence of input.renderEvidence) {
    if (!Number.isSafeInteger(evidence.pageNumber) || evidence.pageNumber < 1
      || evidence.pageNumber > input.scope.pageCount || seen.has(evidence.pageNumber)
      || !SHA256.test(evidence.imageSha256)
      || (evidence.source === "local_source_pdf"
        ? !SHA256.test(evidence.rendererVersionHash ?? "")
        : evidence.source !== "prepared_page" || evidence.rendererVersionHash !== null)) {
      throw new Error("catalog_remediation_render_evidence_invalid");
    }
    seen.add(evidence.pageNumber);
  }
}

function sameScope(left: CatalogRemediationScope, right: CatalogRemediationScope): boolean {
  return stableJson(left) === stableJson(right);
}

function sameInventory(left: CatalogRemediationStoredPage[], right: CatalogRemediationStoredPage[]): boolean {
  return stableJson(left) === stableJson(right);
}

function sameLessons(left: CatalogRemediationLesson[], right: CatalogRemediationLesson[]): boolean {
  return stableJson(left) === stableJson(right);
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(",")}}`;
}

function sha256Text(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function isUuid(value: unknown): boolean {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value);
}
