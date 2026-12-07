import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import { resolveGroundingPack } from "../src/textbook-grounding-repository.js";

const ids = {
  edition: "11111111-1111-4111-8111-111111111111",
  textbook: "22222222-2222-4222-8222-222222222222",
  lesson: "33333333-3333-4333-8333-333333333333",
  run: "44444444-4444-4444-8444-444444444444",
  publication: "55555555-5555-4555-8555-555555555555",
  mappedPage: "66666666-6666-4666-8666-666666666666",
  mappedPage2: "66666666-6666-4666-8666-666666666667",
  mappedChunk: "77777777-7777-4777-8777-777777777777",
  unlistedChunk: "88888888-8888-4888-8888-888888888888",
  page2Asset: "99999999-9999-4999-8999-999999999998",
  file: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
  preparation: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2",
  certification: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3",
  preparedChunk: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4",
  canonicalPreparedChunk: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5",
  canonicalPage: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6",
};
const hash = (letter: string) => letter.repeat(64);
const pgJson = (value: unknown): string => {
  if (value && typeof value === "object" && "__pgNumeric" in value) {
    return String((value as { __pgNumeric: string }).__pgNumeric);
  }
  if (value === null || typeof value === "boolean" || typeof value === "number") return JSON.stringify(value);
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(pgJson).join(", ")}]`;
  const row = value as Record<string, unknown>;
  const keys = Object.keys(row).sort((left, right) => Buffer.byteLength(left) - Buffer.byteLength(right) || Buffer.from(left).compare(Buffer.from(right)));
  return `{${keys.map((key) => `${JSON.stringify(key)}: ${pgJson(row[key])}`).join(", ")}}`;
};
const pgHash = (value: unknown) => createHash("sha256").update(pgJson(value)).digest("hex");
const withoutCertification = (value: Row): Row => {
  const { certification_id: _certificationId, ...rest } = value;
  return rest;
};

type Row = Record<string, unknown>;

function humanChunkId(index: number): string {
  return `70000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
}

class FakeQuery {
  private selectedColumns: string | undefined;
  private wantsSingle = false;
  private rowLimit: number | null = null;
  private readonly equalities: Array<[string, unknown]> = [];
  private readonly inclusions: Array<[string, unknown[]]> = [];

  constructor(
    private readonly table: string,
    private readonly rows: Record<string, Row[]>,
    private readonly calls: Array<{ table: string; operation: string; value?: unknown }>,
    private readonly beforeRead?: (table: string, readCount: number, rows: Record<string, Row[]>) => void,
    private readonly readCounts?: Map<string, number>,
    private readonly unavailableColumns?: ReadonlySet<string>,
  ) {}

  select(columns?: string) { this.selectedColumns = columns; return this; }
  eq(column: string, value: unknown) {
    this.calls.push({ table: this.table, operation: `eq:${column}`, value });
    this.equalities.push([column, value]);
    return this;
  }
  in(column: string, value: unknown[]) {
    this.calls.push({ table: this.table, operation: `in:${column}`, value });
    this.inclusions.push([column, value]);
    return this;
  }
  limit(value: number) { this.rowLimit = value; return this; }
  order() { return this; }
  maybeSingle() { this.wantsSingle = true; return this; }

  then<TResult1 = { data: Row[] | Row | null; error: Row | null }, TResult2 = never>(
    onfulfilled?: ((value: { data: Row[] | Row | null; error: Row | null }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ) {
    const readCount = (this.readCounts?.get(this.table) ?? 0) + 1;
    this.readCounts?.set(this.table, readCount);
    this.beforeRead?.(this.table, readCount, this.rows);
    const unavailableColumn = [...(this.unavailableColumns ?? [])].find((column) =>
      this.selectedColumns?.split(",").map((item) => item.trim()).includes(column));
    if (unavailableColumn) {
      return Promise.resolve({
        data: null,
        error: {
          code: "42703",
          message: `column ${this.table}.${unavailableColumn} does not exist`,
        },
      }).then(onfulfilled, onrejected);
    }
    let data = this.rows[this.table] ?? [];
    for (const [column, value] of this.equalities) data = data.filter((row) => row[column] === value);
    for (const [column, values] of this.inclusions) {
      data = data.filter((row) => values.includes(row[column]));
    }
    const snapshot = structuredClone(data.slice(0, Math.min(this.rowLimit ?? 1_000, 1_000)));
    const result = { data: this.wantsSingle ? snapshot[0] ?? null : snapshot, error: null };
    return Promise.resolve(result).then(onfulfilled, onrejected);
  }
}

function makeDb(
  rows: Record<string, Row[]>,
  calls: Array<{ table: string; operation: string; value?: unknown }>,
  options: {
    systemHashValid?: boolean;
    beforeRead?: (table: string, readCount: number, rows: Record<string, Row[]>) => void;
    unavailableSystemCertificationColumns?: ReadonlySet<string>;
    missingDuplicateAliasRpc?: boolean;
  } = {},
) {
  const readCounts = new Map<string, number>();
  return {
    from(table: string) {
      return new FakeQuery(table, rows, calls, options.beforeRead, readCounts,
        table === "textbook_system_lesson_certifications"
          ? options.unavailableSystemCertificationColumns : undefined);
    },
    rpc(name: string, args: unknown) {
      calls.push({ table: `rpc:${name}`, operation: "call", value: args });
      if (name === "list_textbook_system_certification_duplicate_aliases") {
        if (options.missingDuplicateAliasRpc) return Promise.resolve({
          data: null,
          error: {
            code: "PGRST202",
            message: "Could not find the function public.list_textbook_system_certification_duplicate_aliases(target_certification_ids) in the schema cache",
          },
        });
        return Promise.resolve({ data: rows.textbook_system_certification_duplicate_aliases ?? [], error: null });
      }
      return Promise.resolve({ data: options.systemHashValid ?? true, error: null });
    },
  } as unknown as SupabaseClient;
}

function fixture(input: { publication?: boolean; scopeReview?: boolean; staleChunk?: boolean; stalePage?: boolean; multiPageChunk?: boolean; staleSecondLocator?: boolean; duplicateSourcePageLocator?: boolean; humanChunkCount?: number } = {}) {
  const pageEnd = input.multiPageChunk ? 11 : 10;
  const fileSha = hash("6");
  const approvedSourceHash = hash("7");
  const humanSourceFingerprint = createHash("sha256").update(
    `${fileSha}|${approvedSourceHash}|${ids.lesson}|10|${pageEnd}|${hash("f")}`,
  ).digest("hex");
  const sourceProvenance = [
    { pageId: ids.mappedPage, pdfPageNumber: 10, pageContentHash: hash("d") },
    ...(input.multiPageChunk ? [{ pageId: ids.mappedPage2, pdfPageNumber: 11, pageContentHash: input.staleSecondLocator ? hash("3") : hash("8") }] : []),
    ...(input.duplicateSourcePageLocator ? [{ pageId: ids.mappedPage2, pdfPageNumber: 11, pageContentHash: hash("8") }] : []),
  ];
  const rows: Record<string, Row[]> = {
    textbook_editions: [{ id: ids.edition, textbook_id: ids.textbook, edition_label: "KNTT", content_status: "review", rights_status: "licensed", active_ingestion_run_id: ids.run }],
    textbooks: [{ id: ids.textbook, grade_id: 12, subject_id: "99999999-9999-4999-8999-999999999999", title: "Toán 12", volume: "Tập 1" }],
    textbook_lessons: [{ id: ids.lesson, edition_id: ids.edition, lesson_title: "Bài tích phân", page_start: 10, page_end: pageEnd }],
    textbook_files: [{ id: ids.file, edition_id: ids.edition, current_ingestion_run_id: ids.run, ai_source_revision: 3, sha256: fileSha }],
    textbook_ingestion_runs: [{ id: ids.run, file_id: ids.file, status: "completed", stage: "completed", approved_at: "2026-08-25T00:00:00.000Z", approved_source_hash: approvedSourceHash }],
    textbook_lesson_publications: input.publication === false ? [] : [{ id: ids.publication, edition_id: ids.edition, lesson_id: ids.lesson, file_id: ids.file, ingestion_run_id: ids.run, lesson_title: "Bài tích phân", page_start: 10, page_end: pageEnd, source_fingerprint: humanSourceFingerprint, status: "published", publication_hash: hash("a"), published_at: "2026-08-25T00:00:00.000Z", ...(input.scopeReview === false ? {} : { lesson_scope_review_hash: hash("f") }) }],
    textbook_lesson_scope_reviews: input.scopeReview === false ? [] : [{ edition_id: ids.edition, lesson_id: ids.lesson, file_id: ids.file, ingestion_run_id: ids.run, lesson_title: "Bài tích phân", chapter_title: null, lesson_code: null, page_start: 10, page_end: pageEnd, review_hash: hash("f") }],
    textbook_lesson_publication_chunks: Array.from({ length: input.humanChunkCount ?? 1 }, (_, index) => ({
      publication_id: ids.publication,
      chunk_id: input.humanChunkCount ? humanChunkId(index) : ids.mappedChunk,
      source_page_id: ids.mappedPage,
      chunk_content_hash: input.staleChunk && index === 0
        ? hash("c")
        : input.humanChunkCount
          ? createHash("sha256").update(`human-chunk:${index}`).digest("hex")
          : hash("b"),
    })),
    textbook_chunks: [
      ...Array.from({ length: input.humanChunkCount ?? 1 }, (_, index) => ({
        id: input.humanChunkCount ? humanChunkId(index) : ids.mappedChunk,
        edition_id: ids.edition,
        ingestion_run_id: ids.run,
        chunk_index: index,
        page_start: 10,
        page_end: pageEnd,
        heading_path: ["Bài tích phân"],
        content: `Tích phân xác định ${index}`,
        content_hash: input.humanChunkCount
          ? createHash("sha256").update(`human-chunk:${index}`).digest("hex")
          : hash("b"),
        content_kind: "text",
        source_provenance: sourceProvenance,
        published: true,
      })),
      { id: ids.unlistedChunk, edition_id: ids.edition, ingestion_run_id: ids.run, chunk_index: 1, page_start: 10, page_end: 10, heading_path: ["Bài tích phân"], content: "Nội dung không thuộc gói phát hành", content_hash: hash("c"), content_kind: "text", published: true },
    ],
    textbook_lesson_publication_pages: [
      { publication_id: ids.publication, page_id: ids.mappedPage, page_content_hash: input.stalePage ? hash("f") : hash("d"), rendered_image_sha256: hash("9"), page_review_hash: hash("e") },
      ...(input.multiPageChunk ? [{ publication_id: ids.publication, page_id: ids.mappedPage2, page_content_hash: hash("8"), rendered_image_sha256: hash("7"), page_review_hash: hash("6") }] : []),
    ],
    textbook_pages: [
      { id: ids.mappedPage, edition_id: ids.edition, file_id: ids.file, ingestion_run_id: ids.run, pdf_page_number: 10, content_hash: hash("d"), rendered_image_sha256: hash("9") },
      ...(input.multiPageChunk ? [{ id: ids.mappedPage2, edition_id: ids.edition, file_id: ids.file, ingestion_run_id: ids.run, pdf_page_number: 11, content_hash: hash("8"), rendered_image_sha256: hash("7") }] : []),
    ],
    textbook_page_asset_reviews: [
      { page_id: ids.mappedPage, reviewed_page_content_hash: hash("d"), reviewed_rendered_image_sha256: hash("9"), review_hash: hash("e") },
      ...(input.multiPageChunk ? [{ page_id: ids.mappedPage2, reviewed_page_content_hash: hash("8"), reviewed_rendered_image_sha256: hash("7"), review_hash: hash("6") }] : []),
    ],
    textbook_machine_visual_validations: [{
      page_id: ids.mappedPage,
      validation_version: "sgk-oar-ocr-0.9.0-modelset-machine-only",
      source_page_content_hash: hash("d"),
      source_rendered_image_sha256: hash("9"),
      status: "verified",
      assets: [{ assetType: "formula", text: "x^2", confidence: 0.99, bbox: { x: 1, y: 2, width: 3, height: 4 } }],
    }],
    textbook_assets: input.multiPageChunk ? [{
      id: ids.page2Asset,
      page_id: ids.mappedPage2,
      asset_type: "table",
      label: "Bảng trang 11",
      caption_text: "Bảng số liệu ở trang thứ hai của chunk.",
      extracted_text: "Nhóm và tần số",
      content_hash: hash("5"),
      reviewed_page_content_hash: hash("8"),
      reviewed_by_user_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      review_hash: hash("4"),
      review_status: "reviewed",
    }] : [],
  };
  if (rows.textbook_lesson_publications!.length === 1 && rows.textbook_lesson_publications![0]!.lesson_scope_review_hash) {
    rows.textbook_lesson_publications![0]!.publication_hash = pgHash({
      version: 2, editionId: ids.edition, lessonId: ids.lesson, fileId: ids.file,
      ingestionRunId: ids.run, lessonTitle: "Bài tích phân", pageStart: 10, pageEnd,
      lessonScopeReviewHash: rows.textbook_lesson_publications![0]!.lesson_scope_review_hash,
      sourceFingerprint: humanSourceFingerprint,
      pages: rows.textbook_lesson_publication_pages!.map((mapping) => ({
        pageId: mapping.page_id, pageContentHash: mapping.page_content_hash,
        renderedImageSha256: mapping.rendered_image_sha256, pageReviewHash: mapping.page_review_hash,
      })),
      chunks: rows.textbook_lesson_publication_chunks!.map((mapping) => ({
        chunkId: mapping.chunk_id, sourcePageId: mapping.source_page_id, chunkContentHash: mapping.chunk_content_hash,
      })),
    });
  }
  return rows;
}

function systemFixture() {
  const rows = fixture({ publication: false });
  rows.textbook_editions![0] = {
    ...rows.textbook_editions![0],
    rights_status: "licensed",
  };
  rows.textbook_files = [{
    id: ids.file,
    edition_id: ids.edition,
    current_ingestion_run_id: ids.run,
    ai_source_revision: 3,
  }];
  rows.textbook_ingestion_runs = [{ id: ids.run, file_id: ids.file, status: "completed", stage: "completed" }];
  rows.textbook_ai_preparation_runs = [{
    id: ids.preparation,
    edition_id: ids.edition,
    file_id: ids.file,
    ingestion_run_id: ids.run,
    normalization_version: "sgk-ai-prep-v1",
    source_revision: 3,
    source_fingerprint: hash("1"),
    status: "completed",
  }];
  rows.textbook_system_source_classifications = [{
    edition_id: ids.edition,
    file_id: ids.file,
    ingestion_run_id: ids.run,
    source_fingerprint: hash("1"),
    source_kind: "lesson_book",
    reason_code: "lesson_catalog_present",
    classification_version: "sgk-system-cert-v1",
    classification_hash: pgHash({
      version: 1, editionId: ids.edition, fileId: ids.file, ingestionRunId: ids.run,
      sourceFingerprint: hash("1"), sourceKind: "lesson_book", reasonCode: "lesson_catalog_present",
      classificationVersion: "sgk-system-cert-v1",
    }),
  }];
  rows.textbook_system_lesson_certifications = [{
    id: ids.certification,
    edition_id: ids.edition,
    lesson_id: ids.lesson,
    file_id: ids.file,
    ingestion_run_id: ids.run,
    preparation_run_id: ids.preparation,
    lesson_title: "Bài tích phân",
    chapter_title: null,
    lesson_code: null,
    page_start: 10,
    page_end: 10,
    certification_version: "sgk-system-cert-v1",
    source_fingerprint: hash("1"),
    capabilities: ["text"],
    quality_report: {},
    status: "certified",
    certification_hash: hash("2"),
    certified_at: "2026-08-25T00:00:00.000Z",
    created_at: "2026-08-25T00:00:00.000Z",
    attempt_generation: 1,
    retry_of_certification_id: null,
  }];
  rows.textbook_system_certification_pages = [{
    certification_id: ids.certification,
    page_id: ids.mappedPage,
    page_number: 10,
    source_content_sha256: hash("d"),
    render_image_sha256: hash("9"),
    text_quality: "clean",
    ocr_engine: null,
    ocr_model_sha256: null,
    capabilities: ["text"],
    validation_version: "sgk-system-cert-v1",
    page_validation_hash: hash("3"),
    created_at: "2026-08-25T00:00:00.000Z",
  }];
  rows.textbook_system_certification_chunks = [{
    certification_id: ids.certification,
    prepared_chunk_id: ids.preparedChunk,
    source_page_id: ids.mappedPage,
    source_page_content_hash: hash("d"),
    evidence_kind: "text",
    source_char_start: 0,
    source_char_end: 20,
    content_hash: hash("b"),
    quality_status: "clean",
    quality_reasons: [],
    capability: "text",
    canonical_content_hash: hash("b"),
    validation_version: "sgk-system-cert-v1",
    chunk_validation_hash: hash("4"),
    created_at: "2026-08-25T00:00:00.000Z",
  }];
  rows.textbook_ai_prepared_chunks = [{
    id: ids.preparedChunk,
    preparation_run_id: ids.preparation,
    chunk_index: 0,
    source_page_id: ids.mappedPage,
    source_page_content_hash: hash("d"),
    pdf_page_number: 10,
    source_char_start: 0,
    source_char_end: 20,
    content: "Tích phân xác định",
    content_hash: hash("b"),
    quality_status: "clean",
    quality_reasons: [],
    retrieval_eligible: true,
    duplicate_of_chunk_index: null,
  }];
  rows.textbook_system_certification_assets = [];
  const pageMapping = rows.textbook_system_certification_pages[0]!;
  pageMapping.page_validation_hash = pgHash({
    version: 1, certificationId: ids.certification, pageId: ids.mappedPage, pageNumber: 10,
    sourceContentSha256: hash("d"), renderImageSha256: hash("9"), textQuality: "clean",
    ocrEngine: null, ocrModelSha256: null, capabilities: ["text"], validationVersion: "sgk-system-cert-v1",
  });
  const chunkMapping = rows.textbook_system_certification_chunks[0]!;
  chunkMapping.chunk_validation_hash = pgHash({
    version: 1, certificationId: ids.certification, preparedChunkId: ids.preparedChunk,
    sourcePageId: ids.mappedPage, sourcePageContentHash: hash("d"), evidenceKind: "text",
    sourceCharStart: 0, sourceCharEnd: 20, contentHash: hash("b"), qualityStatus: "clean",
    qualityReasons: [], capability: "text", canonicalContentHash: hash("b"), validationVersion: "sgk-system-cert-v1",
  });
  rows.textbook_system_lesson_certifications[0]!.certification_hash = pgHash({
    version: 1, id: ids.certification, editionId: ids.edition, lessonId: ids.lesson,
    fileId: ids.file, ingestionRunId: ids.run, preparationRunId: ids.preparation,
    lessonTitle: "Bài tích phân", chapterTitle: null, lessonCode: null, pageStart: 10, pageEnd: 10,
    certificationVersion: "sgk-system-cert-v1", sourceFingerprint: hash("1"), capabilities: ["text"],
    qualityReport: {}, pages: [withoutCertification(pageMapping)],
    chunks: [withoutCertification(chunkMapping)], assets: [],
  });
  return rows;
}

function duplicateAliasSystemFixture() {
  const rows = systemFixture();
  const local = rows.textbook_ai_prepared_chunks![0]!;
  local.chunk_index = 1;
  local.retrieval_eligible = false;
  local.duplicate_of_chunk_index = 0;
  local.quality_status = "needs_review";
  local.quality_reasons = ["duplicate_text"];
  rows.textbook_system_certification_chunks![0]!.quality_status = "needs_review";
  rows.textbook_system_certification_chunks![0]!.quality_reasons = ["duplicate_text"];
  rows.textbook_pages!.push({
    id: ids.canonicalPage,edition_id: ids.edition,file_id: ids.file,ingestion_run_id: ids.run,
    pdf_page_number: 9,content_hash: hash("e"),rendered_image_sha256: hash("8"),
  });
  rows.textbook_ai_prepared_chunks!.push({
    ...local,id: ids.canonicalPreparedChunk,chunk_index: 0,source_page_id: ids.canonicalPage,
    source_page_content_hash: hash("e"),pdf_page_number: 9,quality_status: "clean",
    quality_reasons: [],retrieval_eligible: true,duplicate_of_chunk_index: null,
  });
  rows.textbook_system_certification_duplicate_aliases = [{
    certification_id: ids.certification,
    local_prepared_chunk_id: ids.preparedChunk,
    local_source_page_id: ids.mappedPage,
    local_source_page_content_hash: hash("d"),
    local_content_hash: hash("b"),
    canonical_prepared_chunk_id: ids.canonicalPreparedChunk,
    canonical_source_page_id: ids.canonicalPage,
    canonical_source_page_content_hash: hash("e"),
    canonical_content_hash: hash("b"),
    alias_version: "sgk-system-duplicate-alias-v1",
    alias_validation_hash: hash("7"),
  }];
  return rows;
}

function refreshSystemHashes(rows: Record<string, Row[]>): void {
  const header = rows.textbook_system_lesson_certifications![0]!;
  for (const mapping of rows.textbook_system_certification_pages ?? []) {
    mapping.page_validation_hash = pgHash({
      version: 1, certificationId: mapping.certification_id, pageId: mapping.page_id,
      pageNumber: mapping.page_number, sourceContentSha256: mapping.source_content_sha256,
      renderImageSha256: mapping.render_image_sha256, textQuality: mapping.text_quality,
      ocrEngine: mapping.ocr_engine, ocrModelSha256: mapping.ocr_model_sha256,
      capabilities: mapping.capabilities, validationVersion: mapping.validation_version,
    });
  }
  for (const mapping of rows.textbook_system_certification_chunks ?? []) {
    mapping.chunk_validation_hash = pgHash({
      version: 1, certificationId: mapping.certification_id, preparedChunkId: mapping.prepared_chunk_id,
      sourcePageId: mapping.source_page_id, sourcePageContentHash: mapping.source_page_content_hash,
      evidenceKind: mapping.evidence_kind, sourceCharStart: mapping.source_char_start,
      sourceCharEnd: mapping.source_char_end, contentHash: mapping.content_hash,
      qualityStatus: mapping.quality_status, qualityReasons: mapping.quality_reasons,
      capability: mapping.capability, canonicalContentHash: mapping.canonical_content_hash,
      validationVersion: mapping.validation_version,
    });
  }
  for (const validation of rows.textbook_machine_visual_validations ?? []) {
    validation.validation_hash = pgHash({
      version: 1, pageId: validation.page_id, validationVersion: validation.validation_version,
      sourcePageContentHash: validation.source_page_content_hash,
      sourceRenderedImageSha256: validation.source_rendered_image_sha256,
      status: validation.status, assets: validation.assets,
    });
  }
  for (const mapping of rows.textbook_system_certification_assets ?? []) {
    const validation = rows.textbook_machine_visual_validations!.find((row) => row.id === mapping.machine_validation_id)!;
    mapping.validation_hash = validation.validation_hash;
    mapping.asset_validation_hash = pgHash({
      version: 1, certificationId: mapping.certification_id, sourcePageId: mapping.source_page_id,
      sourceAssetId: mapping.source_asset_id, machineValidationId: mapping.machine_validation_id,
      validationAssetIndex: mapping.validation_asset_index, evidenceKind: mapping.evidence_kind,
      sourcePageContentHash: mapping.source_page_content_hash,
      sourceRenderedImageSha256: mapping.source_rendered_image_sha256, sourceText: mapping.source_text,
      bbox: mapping.bbox, confidence: { __pgNumeric: Number(mapping.confidence).toFixed(5) },
      modelHashes: mapping.model_hashes, assetContentHash: mapping.asset_content_hash,
      capability: mapping.capability, validationVersion: mapping.validation_version,
      validationHash: mapping.validation_hash,
    });
  }
  header.certification_hash = pgHash({
    version: 1, id: header.id, editionId: header.edition_id, lessonId: header.lesson_id,
    fileId: header.file_id, ingestionRunId: header.ingestion_run_id,
    preparationRunId: header.preparation_run_id, lessonTitle: header.lesson_title,
    chapterTitle: header.chapter_title, lessonCode: header.lesson_code,
    pageStart: header.page_start, pageEnd: header.page_end,
    certificationVersion: header.certification_version, sourceFingerprint: header.source_fingerprint,
    capabilities: header.capabilities, qualityReport: header.quality_report,
    pages: [...(rows.textbook_system_certification_pages ?? [])]
      .sort((left, right) => Number(left.page_number) - Number(right.page_number)
        || String(left.page_id).localeCompare(String(right.page_id))).map(withoutCertification),
    chunks: [...(rows.textbook_system_certification_chunks ?? [])]
      .sort((left, right) => String(left.source_page_id).localeCompare(String(right.source_page_id))
        || String(left.prepared_chunk_id).localeCompare(String(right.prepared_chunk_id))).map(withoutCertification),
    assets: [...(rows.textbook_system_certification_assets ?? [])]
      .sort((left, right) => String(left.source_page_id).localeCompare(String(right.source_page_id))
        || String(left.machine_validation_id).localeCompare(String(right.machine_validation_id))
        || Number(left.validation_asset_index) - Number(right.validation_asset_index))
      .map((mapping) => ({ ...withoutCertification(mapping), confidence: { __pgNumeric: Number(mapping.confidence).toFixed(5) } })),
  });
}

function specialistSystemFixture(kind: "formula" | "image" | "table" | "diagram") {
  const rows = systemFixture();
  const capability = kind === "formula" ? "formula" : kind === "table" ? "table" : "visual";
  const validationId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
  const assetContentHash = hash("5");
  const machineAsset = {
    assetType: kind, text: `${kind} source text`, bbox: { x: 1.23, y: 0.0000001, width: 3, height: 4 },
    confidence: 0.99, modelHashes: { layout: hash("6"), specialist: hash("7") }, contentHash: assetContentHash,
  };
  rows.textbook_machine_visual_validations = [{
    id: validationId, page_id: ids.mappedPage, validation_version: "sgk-open-source-visual-v1",
    source_page_content_hash: hash("d"), source_rendered_image_sha256: hash("9"), status: "verified",
    assets: [machineAsset], validation_hash: hash("8"),
  }];
  rows.textbook_system_certification_assets = [{
    certification_id: ids.certification, source_page_id: ids.mappedPage, source_asset_id: null,
    machine_validation_id: validationId, validation_asset_index: 0, evidence_kind: kind,
    source_page_content_hash: hash("d"), source_rendered_image_sha256: hash("9"),
    source_text: machineAsset.text, bbox: machineAsset.bbox, confidence: machineAsset.confidence,
    model_hashes: machineAsset.modelHashes, asset_content_hash: assetContentHash, capability,
    validation_version: "sgk-system-cert-v1", validation_hash: hash("8"),
    asset_validation_hash: hash("9"), created_at: "2026-08-25T00:00:00.000Z",
  }];
  if (kind === "formula") {
    const formulaChunkId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2";
    rows.textbook_ai_prepared_chunks!.push({
      ...rows.textbook_ai_prepared_chunks![0]!, id: formulaChunkId, chunk_index: 1,
      source_char_start: 21, source_char_end: 40, content: "Công thức F(x)=x^2/2",
      content_hash: hash("c"), quality_reasons: ["formula_source_unreviewed"],
    });
    rows.textbook_system_certification_chunks!.push({
      ...rows.textbook_system_certification_chunks![0]!, prepared_chunk_id: formulaChunkId,
      evidence_kind: "formula", source_char_start: 21, source_char_end: 40,
      content_hash: hash("c"), canonical_content_hash: hash("c"),
      quality_reasons: ["formula_source_unreviewed"], capability: "formula",
    });
  }
  rows.textbook_system_lesson_certifications![0]!.capabilities = [capability, "text"].sort();
  rows.textbook_system_certification_pages![0]!.capabilities = [capability, "text"].sort();
  refreshSystemHashes(rows);
  return rows;
}

const scope = {
  gradeId: 12,
  subjectId: "99999999-9999-4999-8999-999999999999",
  editionId: ids.edition,
  textbookLessonId: ids.lesson,
};

describe("published SGK lesson grounding boundary", () => {
  it("deduplicates repeated exact page locators in human chunk provenance", async () => {
    const pack = await resolveGroundingPack(makeDb(fixture({ multiPageChunk: true, duplicateSourcePageLocator: true }), []), {
      scope,
      query: "tích phân",
    });

    expect(pack.evidence).toEqual(expect.arrayContaining([expect.objectContaining({
      ref: "T1",
      pageStart: 10,
      pageEnd: 11,
      contentHash: hash("b"),
    })]));
  });

  it("loads an assignment-backed textbook only through its canonical subject scope", async () => {
    const rows = fixture();
    const canonicalSubjectId = "11111111-1111-1111-1111-111111111111";
    rows.textbook_catalog_subject_assignments = [{
      textbook_id: ids.textbook,
      source_subject_id: scope.subjectId,
      canonical_subject_id: canonicalSubjectId,
      evidence_kind: "lesson_catalog",
      evidence_hash: hash("9"),
    }];

    await expect(resolveGroundingPack(makeDb(rows, []), {
      scope: { ...scope, subjectId: canonicalSubjectId },
      query: "tích phân",
    })).resolves.toMatchObject({ lessonTitle: "Bài tích phân" });

    await expect(resolveGroundingPack(makeDb(rows, []), {
      scope: { ...scope, subjectId: "13131313-1313-4313-8313-131313131313" },
      query: "tích phân",
    })).rejects.toMatchObject({ code: "scope_mismatch" });
  });

  it("returns the same GroundingPackV1 contract for a human publication and a system certification", async () => {
    const human = await resolveGroundingPack(makeDb(fixture(), []), {
      scope,
      query: "tích phân",
      requiredTerms: ["tích", "phân"],
    });
    const system = await resolveGroundingPack(makeDb(systemFixture(), []), {
      scope,
      query: "tích phân",
      requiredTerms: ["tích", "phân"],
      allowSystemGrounding: true,
    });

    expect(system).toEqual({
      ...human,
      evidence: [expect.objectContaining({
        ref: "T1",
        kind: "text",
        sourceId: ids.mappedPage,
        chunkId: ids.preparedChunk,
        assetId: null,
        editionId: ids.edition,
        pageStart: 10,
        pageEnd: 10,
        contentHash: hash("b"),
        text: "Tích phân xác định",
        label: null,
        caption: null,
      })],
    });
  });

  it("retrieves canonical duplicate text while retaining the exact local citation page and chunk", async () => {
    const calls: Array<{ table: string; operation: string; value?: unknown }> = [];
    const pack = await resolveGroundingPack(makeDb(duplicateAliasSystemFixture(), calls), {
      scope,
      query: "tích phân",
      requiredTerms: ["tích", "phân"],
      allowSystemGrounding: true,
    });
    expect(pack.evidence).toEqual([expect.objectContaining({
      ref: "T1",
      sourceId: ids.mappedPage,
      chunkId: ids.preparedChunk,
      contentHash: hash("b"),
      text: "Tích phân xác định",
      pageStart: 10,
      pageEnd: 10,
    })]);
    expect(calls.filter((call) => call.table
      === "rpc:list_textbook_system_certification_duplicate_aliases")).toHaveLength(2);
  });

  it.each([
    ["missing binding", (rows: Record<string, Row[]>) => {
      rows.textbook_system_certification_duplicate_aliases = [];
    }],
    ["canonical content drift", (rows: Record<string, Row[]>) => {
      rows.textbook_system_certification_duplicate_aliases![0]!.canonical_content_hash = hash("c");
    }],
    ["canonical page drift", (rows: Record<string, Row[]>) => {
      rows.textbook_pages!.find((page) => page.id === ids.canonicalPage)!.content_hash = hash("f");
    }],
    ["canonical chain", (rows: Record<string, Row[]>) => {
      rows.textbook_ai_prepared_chunks!.find((chunk) => chunk.id === ids.canonicalPreparedChunk)!
        .duplicate_of_chunk_index = 1;
    }],
  ])("rejects duplicate alias evidence with %s", async (_label, mutate) => {
    const rows = duplicateAliasSystemFixture();
    mutate(rows);
    await expect(resolveGroundingPack(makeDb(rows, []), {
      scope,
      query: "tích phân",
      requiredTerms: ["tích", "phân"],
      allowSystemGrounding: true,
    })).rejects.toThrow("lesson_not_published");
  });

  it("keeps human publication available while denying system fallback by default", async () => {
    await expect(resolveGroundingPack(makeDb(fixture(), []), { scope, query: "tích phân" }))
      .resolves.toMatchObject({ lessonTitle: "Bài tích phân" });
    const calls: Array<{ table: string; operation: string; value?: unknown }> = [];
    await expect(resolveGroundingPack(makeDb(systemFixture(), calls), { scope, query: "tích phân" }))
      .rejects.toMatchObject({ code: "lesson_not_published" });
    expect(calls.some((call) => call.table === "textbook_system_lesson_certifications")).toBe(false);
  });

  it("hydrates a valid 121-chunk human package through deterministic bounded UUID batches", async () => {
    const calls: Array<{ table: string; operation: string; value?: unknown }> = [];

    const pack = await resolveGroundingPack(makeDb(fixture({ humanChunkCount: 121 }), calls), {
      scope,
      query: "tích phân",
      requiredTerms: ["tích", "phân"],
    });

    expect(pack.evidence.length).toBeGreaterThan(0);
    const batches = calls.filter((call) => call.table === "textbook_chunks" && call.operation === "in:id")
      .map((call) => call.value as string[]);
    expect(batches.map((batch) => batch.length)).toEqual([100, 21]);
    expect(batches.flat()).toEqual(Array.from({ length: 121 }, (_, index) => humanChunkId(index)));
  });

  it("rejects a human package over the 999-chunk operational maximum before raw chunk hydration", async () => {
    const calls: Array<{ table: string; operation: string; value?: unknown }> = [];

    await expect(resolveGroundingPack(makeDb(fixture({ humanChunkCount: 1_000 }), calls), {
      scope,
      query: "tích phân",
    })).rejects.toMatchObject({ code: "lesson_not_published" });

    expect(calls.some((call) => call.table === "textbook_chunks")).toBe(false);
  });

  it("accepts the exact 999-chunk human package boundary without a max_rows-sized query", async () => {
    const calls: Array<{ table: string; operation: string; value?: unknown }> = [];

    const pack = await resolveGroundingPack(makeDb(fixture({ humanChunkCount: 999 }), calls), {
      scope,
      query: "tích phân",
    });

    expect(pack.evidence.length).toBeGreaterThan(0);
    const batchSizes = calls.filter((call) => call.table === "textbook_chunks" && call.operation === "in:id")
      .map((call) => (call.value as string[]).length);
    expect(batchSizes).toEqual([...Array.from({ length: 9 }, () => 100), 99]);
  });

  it("propagates a later human chunk-batch database error fail-closed", async () => {
    const marker = new Error("human chunk batch failed");
    const rows = fixture({ humanChunkCount: 121 });
    const db = makeDb(rows, [], {
      beforeRead(table, readCount) {
        if (table === "textbook_chunks" && readCount === 2) throw marker;
      },
    });

    await expect(resolveGroundingPack(db, { scope, query: "tích phân" })).rejects.toBe(marker);
  });

  it.each([
    ["missing", (rows: Record<string, Row[]>) => rows.textbook_chunks!.splice(50, 1)],
    ["duplicate", (rows: Record<string, Row[]>) => rows.textbook_chunks!.push({ ...rows.textbook_chunks![0]! })],
  ])("rejects a 121-chunk human package with a %s current chunk identity", async (_label, mutate) => {
    const rows = fixture({ humanChunkCount: 121 });
    mutate(rows);

    await expect(resolveGroundingPack(makeDb(rows, []), { scope, query: "tích phân" }))
      .rejects.toMatchObject({ code: "lesson_not_published" });
  });

  it("rejects a system package without text capability before prepared-chunk or asset hydration", async () => {
    const rows = systemFixture();
    rows.textbook_system_lesson_certifications![0]!.capabilities = [];
    const calls: Array<{ table: string; operation: string; value?: unknown }> = [];

    await expect(resolveGroundingPack(makeDb(rows, calls), { scope, query: "tích phân" }))
      .rejects.toMatchObject({ code: "lesson_not_published" });

    expect(calls.some((call) => call.table === "textbook_ai_prepared_chunks")).toBe(false);
    expect(calls.some((call) => call.table === "textbook_system_certification_assets")).toBe(false);
  });

  it("fails closed on ambiguous current system packages before any mapped evidence query", async () => {
    const rows = systemFixture();
    rows.textbook_system_lesson_certifications!.push({
      ...rows.textbook_system_lesson_certifications![0]!,
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5",
    });
    const calls: Array<{ table: string; operation: string; value?: unknown }> = [];

    await expect(resolveGroundingPack(makeDb(rows, calls), { scope, query: "tích phân" }))
      .rejects.toMatchObject({ code: "lesson_not_published" });

    expect(calls.some((call) => call.table === "textbook_system_certification_pages")).toBe(false);
    expect(calls.some((call) => call.table === "textbook_ai_prepared_chunks")).toBe(false);
  });

  it("ignores a stale historical certification when exactly one package matches the current preparation source", async () => {
    const rows = systemFixture();
    const stalePreparationId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6";
    rows.textbook_ai_preparation_runs!.push({
      ...rows.textbook_ai_preparation_runs![0]!, id: stalePreparationId,
      source_revision: 2, source_fingerprint: hash("8"),
    });
    rows.textbook_system_lesson_certifications!.push({
      ...rows.textbook_system_lesson_certifications![0]!,
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa7",
      preparation_run_id: stalePreparationId,
      source_fingerprint: hash("8"),
      certification_hash: hash("9"),
    });

    const pack = await resolveGroundingPack(makeDb(rows, []), { scope, query: "tích phân", allowSystemGrounding: true });

    expect(pack.evidence).toEqual([expect.objectContaining({ chunkId: ids.preparedChunk })]);
  });

  it("accepts one legacy generation only when both 0067 columns and the 0068 alias RPC are absent", async () => {
    const rows = systemFixture();
    delete rows.textbook_system_lesson_certifications![0]!.attempt_generation;
    delete rows.textbook_system_lesson_certifications![0]!.retry_of_certification_id;

    const pack = await resolveGroundingPack(makeDb(rows, [], {
      unavailableSystemCertificationColumns: new Set(["attempt_generation", "retry_of_certification_id"]),
      missingDuplicateAliasRpc: true,
    }), { scope, query: "tích phân", allowSystemGrounding: true });

    expect(pack.evidence).toEqual([expect.objectContaining({ chunkId: ids.preparedChunk })]);
  });

  it("fails closed when only one 0067 attempt identity column is unavailable", async () => {
    const rows = systemFixture();
    delete rows.textbook_system_lesson_certifications![0]!.attempt_generation;

    await expect(resolveGroundingPack(makeDb(rows, [], {
      unavailableSystemCertificationColumns: new Set(["attempt_generation"]),
    }), { scope, query: "tích phân", allowSystemGrounding: true }))
      .rejects.toMatchObject({ code: "42703" });
  });

  it("keeps duplicate-alias evidence fail-closed when the 0068 RPC is unavailable", async () => {
    await expect(resolveGroundingPack(makeDb(duplicateAliasSystemFixture(), [], {
      missingDuplicateAliasRpc: true,
    }), { scope, query: "tích phân", allowSystemGrounding: true }))
      .rejects.toMatchObject({ code: "lesson_not_published" });
  });

  it("prefers one valid human package and never unions its evidence with a system package", async () => {
    const rows = systemFixture();
    const human = fixture();
    for (const table of [
      "textbook_lesson_publications", "textbook_lesson_scope_reviews",
      "textbook_lesson_publication_pages", "textbook_lesson_publication_chunks",
      "textbook_chunks", "textbook_page_asset_reviews", "textbook_assets",
      "textbook_files", "textbook_ingestion_runs",
    ]) rows[table] = human[table]!;
    const calls: Array<{ table: string; operation: string; value?: unknown }> = [];

    const pack = await resolveGroundingPack(makeDb(rows, calls), { scope, query: "tích phân" });

    expect(pack.evidence.map((item) => item.chunkId)).toEqual([ids.mappedChunk]);
    expect(calls.some((call) => call.table === "textbook_system_lesson_certifications")).toBe(false);
    expect(calls.some((call) => call.table === "textbook_ai_prepared_chunks")).toBe(false);
  });

  it("falls back to one valid system package when the human publication mappings are stale", async () => {
    const rows = systemFixture();
    const human = fixture({ staleChunk: true });
    for (const table of [
      "textbook_lesson_publications", "textbook_lesson_scope_reviews",
      "textbook_lesson_publication_pages", "textbook_lesson_publication_chunks",
      "textbook_chunks", "textbook_page_asset_reviews", "textbook_assets",
      "textbook_files", "textbook_ingestion_runs",
    ]) rows[table] = human[table]!;

    const pack = await resolveGroundingPack(makeDb(rows, []), { scope, query: "tích phân", allowSystemGrounding: true });

    expect(pack.evidence.map((item) => item.chunkId)).toEqual([ids.preparedChunk]);
  });

  it("rejects a page capability that is unsupported by the selected system package", async () => {
    const rows = systemFixture();
    rows.textbook_system_certification_pages![0]!.capabilities = ["text", "formula"];

    await expect(resolveGroundingPack(makeDb(rows, []), { scope, query: "tích phân" }))
      .rejects.toMatchObject({ code: "lesson_not_published" });
  });

  it.each([
    ["text", null],
    ["formula", "formula"],
    ["image", "image"],
    ["table", "table"],
    ["diagram", "diagram"],
  ] as const)("rejects hash-valid %s evidence when the exact source page does not declare its capability", async (_label, kind) => {
    const rows = kind === null ? systemFixture() : specialistSystemFixture(kind);
    rows.textbook_system_certification_pages![0]!.capabilities = [];
    refreshSystemHashes(rows);

    await expect(resolveGroundingPack(makeDb(rows, []), { scope, query: "tích phân" }))
      .rejects.toMatchObject({ code: "lesson_not_published" });
  });

  it.each([
    ["formula", "T", "formula"],
    ["image", "V", "image"],
    ["table", "V", "table"],
    ["diagram", "V", "diagram"],
  ] as const)("hydrates %s evidence only when its exact page declares the matching capability", async (kind, prefix, expectedKind) => {
    const rows = specialistSystemFixture(kind);

    const pack = await resolveGroundingPack(makeDb(rows, []), { scope, query: "tích phân", allowSystemGrounding: true });

    expect(pack.evidence).toEqual(expect.arrayContaining([
      expect.objectContaining({ ref: expect.stringMatching(new RegExp(`^${prefix}\\d+$`, "u")), kind: expectedKind }),
    ]));
  });

  it("rejects a certification hash that does not cover the hydrated mapped arrays", async () => {
    const rows = systemFixture();
    rows.textbook_system_lesson_certifications![0]!.certification_hash = hash("f");

    await expect(resolveGroundingPack(makeDb(rows, [], { systemHashValid: false }), { scope, query: "tích phân" }))
      .rejects.toMatchObject({ code: "lesson_not_published" });
  });

  it("rechecks human edition content status after hydration", async () => {
    const rows = fixture();
    const db = makeDb(rows, [], {
      beforeRead(table, readCount, currentRows) {
        if (table === "textbook_editions" && readCount === 2) {
          currentRows.textbook_editions![0]!.content_status = "processing";
        }
      },
    });

    await expect(resolveGroundingPack(db, { scope, query: "tích phân" }))
      .rejects.toMatchObject({ code: "lesson_not_published" });
  });

  it("rechecks the exact selected system chunk mapping after hydration", async () => {
    const rows = systemFixture();
    const db = makeDb(rows, [], {
      beforeRead(table, readCount, currentRows) {
        if (table === "textbook_system_certification_chunks" && readCount === 2) {
          currentRows.textbook_system_certification_chunks![0]!.chunk_validation_hash = hash("f");
        }
      },
    });

    await expect(resolveGroundingPack(db, { scope, query: "tích phân" }))
      .rejects.toMatchObject({ code: "lesson_not_published" });
  });

  it.each([
    ["stale preparation identity", (rows: Record<string, Row[]>) => {
      rows.textbook_ai_preparation_runs![0]!.source_revision = 4;
    }],
    ["mixed package page mapping", (rows: Record<string, Row[]>) => {
      rows.textbook_system_certification_pages![0]!.certification_id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5";
    }],
    ["cross-range prepared chunk", (rows: Record<string, Row[]>) => {
      rows.textbook_ai_prepared_chunks![0]!.pdf_page_number = 11;
    }],
    ["stale current page hash", (rows: Record<string, Row[]>) => {
      rows.textbook_pages![0]!.content_hash = hash("e");
    }],
    ["stale current render hash", (rows: Record<string, Row[]>) => {
      rows.textbook_pages![0]!.rendered_image_sha256 = hash("8");
    }],
    ["declared page count mismatch", (rows: Record<string, Row[]>) => {
      rows.textbook_system_certification_pages = [];
    }],
  ])("rejects %s", async (_label, mutate) => {
    const rows = systemFixture();
    mutate(rows);

    await expect(resolveGroundingPack(makeDb(rows, []), { scope, query: "tích phân" }))
      .rejects.toMatchObject({ code: "lesson_not_published" });
  });

  it("allows a review-status edition only through its released lesson package and excludes raw published chunks", async () => {
    const calls: Array<{ table: string; operation: string; value?: unknown }> = [];
    const pack = await resolveGroundingPack(makeDb(fixture(), calls), {
      scope,
      query: "tích phân",
      requiredTerms: ["tích", "phân"],
    });

    expect(pack.evidence).toEqual([expect.objectContaining({ chunkId: ids.mappedChunk, sourceId: ids.mappedPage })]);
    expect(pack.evidence).not.toEqual(expect.arrayContaining([expect.objectContaining({ chunkId: ids.unlistedChunk })]));
    expect(calls).toContainEqual({ table: "textbook_chunks", operation: "in:id", value: [ids.mappedChunk] });
  });

  it("fails closed before raw-chunk retrieval when the selected lesson has no released package", async () => {
    const calls: Array<{ table: string; operation: string; value?: unknown }> = [];

    await expect(resolveGroundingPack(makeDb(fixture({ publication: false }), calls), {
      scope,
      query: "tích phân",
    })).rejects.toMatchObject({ code: "lesson_not_published" });

    expect(calls.some((call) => call.table === "textbook_chunks")).toBe(false);
  });

  it("never promotes an unreviewed machine visual candidate into strict grounding evidence", async () => {
    const calls: Array<{ table: string; operation: string; value?: unknown }> = [];
    const pack = await resolveGroundingPack(makeDb(fixture(), calls), {
      scope,
      query: "tích phân",
      requiredTerms: ["tích", "phân"],
    });

    expect(pack.evidence.every((evidence) => evidence.assetId === null)).toBe(true);
    expect(calls.some((call) => call.table === "textbook_machine_visual_validations")).toBe(false);
  });

  it("loads reviewed visual evidence from every source page of a multi-page chunk", async () => {
    const pack = await resolveGroundingPack(makeDb(fixture({ multiPageChunk: true }), []), {
      scope,
      query: "tích phân",
      requiredTerms: ["tích", "phân"],
    });

    expect(pack.evidence).toEqual(expect.arrayContaining([
      expect.objectContaining({ chunkId: ids.mappedChunk, pageStart: 10, pageEnd: 11 }),
      expect.objectContaining({ assetId: ids.page2Asset, sourceId: ids.mappedPage2, pageStart: 11, pageEnd: 11 }),
    ]));
  });

  it("preserves human visual page-id ordering and maxVisualEvidence ref allocation", async () => {
    const rows = fixture({ multiPageChunk: true });
    const highPageId = "f6666666-6666-4666-8666-666666666666";
    const lowPageId = "06666666-6666-4666-8666-666666666667";
    const serialized = JSON.stringify(rows)
      .replaceAll(ids.mappedPage, highPageId)
      .replaceAll(ids.mappedPage2, lowPageId);
    const orderedRows = JSON.parse(serialized) as Record<string, Row[]>;
    orderedRows.textbook_assets!.push({
      id: "99999999-9999-4999-8999-999999999997", page_id: highPageId,
      asset_type: "diagram", label: "Hình trang 10", caption_text: "Hình trên trang 10.",
      extracted_text: "Đồ thị trang 10", content_hash: hash("3"), reviewed_page_content_hash: hash("d"),
      reviewed_by_user_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", review_hash: hash("2"),
      review_status: "reviewed",
    });
    const publication = orderedRows.textbook_lesson_publications![0]!;
    publication.publication_hash = pgHash({
      version: 2, editionId: ids.edition, lessonId: ids.lesson, fileId: ids.file,
      ingestionRunId: ids.run, lessonTitle: "Bài tích phân", pageStart: 10, pageEnd: 11,
      lessonScopeReviewHash: publication.lesson_scope_review_hash,
      sourceFingerprint: publication.source_fingerprint,
      pages: orderedRows.textbook_lesson_publication_pages!.map((mapping) => ({
        pageId: mapping.page_id, pageContentHash: mapping.page_content_hash,
        renderedImageSha256: mapping.rendered_image_sha256, pageReviewHash: mapping.page_review_hash,
      })),
      chunks: orderedRows.textbook_lesson_publication_chunks!.map((mapping) => ({
        chunkId: mapping.chunk_id, sourcePageId: mapping.source_page_id,
        chunkContentHash: mapping.chunk_content_hash,
      })),
    });

    const pack = await resolveGroundingPack(makeDb(orderedRows, []), {
      scope, query: "tích phân", maxVisualEvidence: 1,
    });

    expect(pack.evidence.filter((item) => item.ref.startsWith("V"))).toEqual([
      expect.objectContaining({ ref: "V1", assetId: ids.page2Asset, sourceId: lowPageId }),
    ]);
  });

  it("keeps human visual evidence limited to source pages of the ranked selected chunks", async () => {
    const rows = fixture({ multiPageChunk: true });
    rows.textbook_chunks![0]!.page_end = 10;
    rows.textbook_chunks![0]!.source_provenance = [
      { pageId: ids.mappedPage, pdfPageNumber: 10, pageContentHash: hash("d") },
    ];

    const pack = await resolveGroundingPack(makeDb(rows, []), {
      scope, query: "tích phân", maxVisualEvidence: 4,
    });

    expect(pack.evidence.some((item) => item.assetId === ids.page2Asset)).toBe(false);
  });

  it("fails closed when any source locator in a released multi-page chunk is stale", async () => {
    await expect(resolveGroundingPack(makeDb(fixture({ multiPageChunk: true, staleSecondLocator: true }), []), {
      scope,
      query: "tích phân",
      requiredTerms: ["tích", "phân"],
    })).rejects.toMatchObject({ code: "lesson_not_published" });
  });

  it("fails closed when a released package has no reviewer-confirmed scope hash", async () => {
    const calls: Array<{ table: string; operation: string; value?: unknown }> = [];

    await expect(resolveGroundingPack(makeDb(fixture({ scopeReview: false }), calls), {
      scope,
      query: "tích phân",
    })).rejects.toMatchObject({ code: "lesson_not_published" });

    expect(calls.some((call) => call.table === "textbook_chunks")).toBe(false);
  });

  it("fails closed when a released mapping no longer matches its current chunk hash", async () => {
    await expect(resolveGroundingPack(makeDb(fixture({ staleChunk: true }), []), {
      scope,
      query: "tích phân",
    })).rejects.toMatchObject({ code: "lesson_not_published" });
  });

  it("fails closed when a released page snapshot is stale", async () => {
    await expect(resolveGroundingPack(makeDb(fixture({ stalePage: true }), []), {
      scope,
      query: "tích phân",
    })).rejects.toMatchObject({ code: "lesson_not_published" });
  });
});
