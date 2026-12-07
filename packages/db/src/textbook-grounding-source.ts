import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  SYSTEM_CERTIFICATION_VERSION,
  isTrustedSystemTextChunk,
  parseTextbookScopeV1,
  type GroundingEvidenceKind,
  type SystemEvidenceCapability,
  type TextbookScopeV1,
} from "@soanday/domain";
import { isSystemCertificationLifecycleEligible } from "./textbook-system-source-eligibility.js";
import {
  resolveTextbookCatalogSubjects,
  type TextbookCatalogSubjectResolution,
} from "./textbook-catalog-subject.js";

export type GroundingUnavailableCode =
  | "scope_mismatch"
  | "edition_not_published"
  | "lesson_not_published"
  | "lesson_range_missing"
  | "no_published_chunks"
  | "evidence_not_covered";

export class GroundingUnavailableError extends Error {
  constructor(readonly code: GroundingUnavailableCode, options?: ErrorOptions) {
    super(code, options);
    this.name = "GroundingUnavailableError";
  }
}

export type ClosedGroundingPage = {
  pageId: string;
  pageNumber: number;
  contentHash: string;
  renderedImageSha256: string | null;
};

export type ClosedGroundingChunk = {
  id: string;
  sourcePageId: string;
  sourcePages: Array<{ pageId: string; pageNumber: number; contentHash: string }>;
  pageStart: number;
  pageEnd: number;
  chunkIndex: number;
  content: string;
  contentHash: string;
  kind: "text" | "formula";
  headingPath: string[];
};

export type ClosedGroundingAsset = {
  id: string;
  sourcePageId: string;
  pageNumber: number;
  contentHash: string;
  kind: Exclude<GroundingEvidenceKind, "text">;
  text: string;
  label: string | null;
  caption: string | null;
};

export type ClosedGroundingSource = {
  sourceKind: "human_publication" | "system_certification";
  sourcePackageId: string;
  editionId: string;
  lessonId: string;
  fileId: string;
  ingestionRunId: string;
  preparationRunId: string | null;
  sourceFingerprint: string;
  pageStart: number;
  pageEnd: number;
  packageHash: string;
  capabilities: SystemEvidenceCapability[];
  textbookTitle: string;
  textbookVolume: string | null;
  editionLabel: string;
  lessonTitle: string;
  pages: ClosedGroundingPage[];
  chunks: ClosedGroundingChunk[];
  assets: ClosedGroundingAsset[];
  systemMappingBinding: {
    chunks: string[];
    assets: string[];
    aliases: string[];
  } | null;
};

export type GroundingCatalogEditionIdentity = {
  id: string;
  content_status: unknown;
  rights_status: unknown;
  active_ingestion_run_id: unknown;
};

export type GroundingCatalogLessonIdentity = {
  id: string;
  edition_id: string;
  chapter_title: string | null;
  lesson_code: string | null;
  lesson_title: string;
  page_start: number;
  page_end: number;
};

type Row = Record<string, unknown>;
type EditionContext = {
  edition: Row;
  textbook: Row;
  lesson: Row;
  catalogSubject: TextbookCatalogSubjectResolution;
};

const HASH_RE = /^[a-f0-9]{64}$/u;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CAPABILITIES = new Set<SystemEvidenceCapability>(["text", "formula", "visual", "table"]);
const HUMAN_ASSET_KINDS = new Set<GroundingEvidenceKind>(["formula", "image", "table", "diagram", "callout"]);
export const HUMAN_PUBLICATION_CHUNK_MAX = 999;
const MAX_CONTENT_FREE_CATALOG_PACKAGES = 999;
const POSTGREST_LOOKAHEAD_ROWS = 1_000;
const POSTGREST_FILTER_BATCH = 100;
const POSTGREST_UUID_BATCH = 100;
const SYSTEM_CERTIFICATION_HEADER_COLUMNS = "id, edition_id, lesson_id, file_id, ingestion_run_id, preparation_run_id, lesson_title, chapter_title, lesson_code, page_start, page_end, certification_version, source_fingerprint, capabilities, quality_report, status, certification_hash, certified_at, created_at";
const SYSTEM_CERTIFICATION_ATTEMPT_COLUMNS = ["attempt_generation", "retry_of_certification_id"] as const;

/**
 * Resolve bounded catalog candidates without hydrating SGK evidence or
 * running the expensive per-package cryptographic verifier. This validates
 * all immutable header identity available in the list query; the selected
 * package is fully resolved and verified by the generation preflight before
 * quota is consumed.
 */
export async function resolveCurrentGroundingCatalogLessonIds(
  db: SupabaseClient,
  editions: GroundingCatalogEditionIdentity[],
  lessons: GroundingCatalogLessonIdentity[],
  sourceCandidateLimit = MAX_CONTENT_FREE_CATALOG_PACKAGES,
  allowSystemGrounding = false,
): Promise<Set<string>> {
  if (!integer(sourceCandidateLimit) || sourceCandidateLimit < 1
    || sourceCandidateLimit > MAX_CONTENT_FREE_CATALOG_PACKAGES) throw new Error("invalid_source_candidate_limit");
  const editionIds = editions.map((edition) => edition.id);
  if (editionIds.length === 0 || lessons.length === 0) return new Set();
  if (editionIds.length > MAX_CONTENT_FREE_CATALOG_PACKAGES || lessons.length > MAX_CONTENT_FREE_CATALOG_PACKAGES) {
    throw new Error("catalog_operational_limit_exceeded");
  }
  const lessonById = new Map(lessons.map((lesson) => [lesson.id, lesson]));
  const editionById = new Map(editions.map((edition) => [edition.id, edition]));
  const publications = await queryBoundedCatalogRows(db, "textbook_lesson_publications", editionIds,
    sourceCandidateLimit, (query, batch) => query
      .select("id, edition_id, lesson_id, file_id, ingestion_run_id, lesson_title, page_start, page_end, source_fingerprint, status, publication_hash, lesson_scope_review_hash, published_at")
      .in("edition_id", batch).eq("status", "published")
      .order("lesson_id", { ascending: true }).order("id", { ascending: true }));
  const humanCandidates = publications.filter((publication) => {
    const edition = editionById.get(publication.edition_id as string);
    const lesson = lessonById.get(publication.lesson_id as string);
    return edition !== undefined && lesson !== undefined
      && isCurrentCatalogHumanHeader(publication, edition, lesson);
  });
  const currentHumanByLesson = groupRowsByLesson(humanCandidates);
  const humanEligible = new Set<string>();
  const humanAmbiguous = new Set<string>();
  for (const [lessonId, candidates] of currentHumanByLesson) {
    if (candidates.length > 1) {
      humanAmbiguous.add(lessonId);
      continue;
    }
    humanEligible.add(lessonId);
  }

  if (!allowSystemGrounding) return humanEligible;

  const headers = await queryBoundedCatalogRows(db, "textbook_system_lesson_certifications", editionIds,
    sourceCandidateLimit, (query, batch) => query
      .select(SYSTEM_CERTIFICATION_HEADER_COLUMNS)
      .in("edition_id", batch).eq("status", "certified")
      .eq("certification_version", SYSTEM_CERTIFICATION_VERSION)
      .order("lesson_id", { ascending: true }).order("id", { ascending: true }));
  const candidates = headers.filter((header) => {
    const edition = editionById.get(header.edition_id as string);
    const lesson = lessonById.get(header.lesson_id as string);
    return edition !== undefined && lesson !== undefined
      && !humanEligible.has(lesson.id) && !humanAmbiguous.has(lesson.id)
      && isCurrentCatalogSystemHeader(header, edition, lesson);
  });
  const currentSystemByLesson = groupRowsByLesson(candidates);
  const eligible = new Set(humanEligible);
  for (const [lessonId, current] of currentSystemByLesson) {
    if (current.length === 1) eligible.add(lessonId);
  }
  return eligible;
}

function isCurrentCatalogHumanHeader(
  header: Row,
  edition: GroundingCatalogEditionIdentity,
  lesson: GroundingCatalogLessonIdentity,
): boolean {
  return edition.rights_status === "licensed" && edition.content_status === "review"
    && header.status === "published" && isUuid(header.id) && isUuid(header.file_id)
    && header.edition_id === edition.id && header.lesson_id === lesson.id
    && lesson.edition_id === edition.id && header.ingestion_run_id === edition.active_ingestion_run_id
    && header.lesson_title === lesson.lesson_title
    && header.page_start === lesson.page_start && header.page_end === lesson.page_end
    && isHash(header.source_fingerprint) && isHash(header.publication_hash)
    && isHash(header.lesson_scope_review_hash) && nonEmpty(header.published_at);
}

function isCurrentCatalogSystemHeader(
  header: Row,
  edition: GroundingCatalogEditionIdentity,
  lesson: GroundingCatalogLessonIdentity,
): boolean {
  return edition.rights_status === "licensed"
    && (edition.content_status === "processing" || edition.content_status === "review")
    && header.status === "certified" && header.certification_version === SYSTEM_CERTIFICATION_VERSION
    && isUuid(header.id) && isUuid(header.file_id) && isUuid(header.preparation_run_id)
    && header.edition_id === edition.id && header.lesson_id === lesson.id
    && lesson.edition_id === edition.id && header.ingestion_run_id === edition.active_ingestion_run_id
    && header.lesson_title === lesson.lesson_title
    && header.chapter_title === lesson.chapter_title && header.lesson_code === lesson.lesson_code
    && header.page_start === lesson.page_start && header.page_end === lesson.page_end
    && isHash(header.source_fingerprint) && isHash(header.certification_hash)
    && nonEmpty(header.certified_at)
    && Array.isArray(header.capabilities) && header.capabilities.includes("text");
}

/** Load and completely hydrate exactly one current immutable source package. */
export async function loadCurrentGroundingSource(
  db: SupabaseClient,
  scopeInput: TextbookScopeV1,
  allowSystemGrounding = false,
): Promise<ClosedGroundingSource> {
  const scope = parseTextbookScopeV1(scopeInput);
  const initial = await loadEditionContext(db, scope);
  const humanCandidates = await queryRows(db, "textbook_lesson_publications", (query) => query
    .select("id, edition_id, lesson_id, file_id, ingestion_run_id, lesson_title, page_start, page_end, source_fingerprint, status, publication_hash, lesson_scope_review_hash, published_at")
    .eq("edition_id", scope.editionId)
    .eq("lesson_id", scope.textbookLessonId)
    .eq("ingestion_run_id", initial.edition.active_ingestion_run_id)
    .eq("status", "published")
    .limit(2));
  if (humanCandidates.length > 1) unavailable();

  let selected: ClosedGroundingSource | null = null;
  if (humanCandidates.length === 1 && isCurrentHumanHeader(humanCandidates[0]!, initial)) {
    try {
      selected = await hydrateHumanSource(db, initial, humanCandidates[0]!);
    } catch (error) {
      if (!(error instanceof GroundingUnavailableError)) throw error;
      if (!allowSystemGrounding) unavailable();
      selected = await hydrateSystemSource(db, initial);
    }
  } else {
    if (!allowSystemGrounding) unavailable();
    selected = await hydrateSystemSource(db, initial);
  }

  await revalidateSelectedSource(db, scope, initial, selected);
  return selected;
}

async function loadEditionContext(db: SupabaseClient, scope: TextbookScopeV1): Promise<EditionContext> {
  const edition = await queryMaybeSingle(db, "textbook_editions", (query) => query
    .select("id, textbook_id, edition_label, content_status, rights_status, active_ingestion_run_id")
    .eq("id", scope.editionId));
  if (!edition || edition.id !== scope.editionId) throw new GroundingUnavailableError("scope_mismatch");
  if (edition.rights_status !== "licensed") unavailable();
  if (!isUuid(edition.active_ingestion_run_id)) unavailable();

  const textbook = await queryMaybeSingle(db, "textbooks", (query) => query
    .select("id, grade_id, subject_id, title, volume")
    .eq("id", edition.textbook_id));
  const catalogSubjects = isUuid(edition.textbook_id)
    ? await resolveTextbookCatalogSubjects(db, [edition.textbook_id])
    : new Map<string, TextbookCatalogSubjectResolution>();
  const catalogSubject = isUuid(edition.textbook_id) ? catalogSubjects.get(edition.textbook_id) : undefined;
  if (!textbook || textbook.id !== edition.textbook_id
    || !catalogSubject || catalogSubject.sourceSubjectId !== textbook.subject_id
    || textbook.grade_id !== scope.gradeId || catalogSubject.canonicalSubjectId !== scope.subjectId
    || !nonEmpty(textbook.title)) {
    throw new GroundingUnavailableError("scope_mismatch");
  }
  const lesson = await queryMaybeSingle(db, "textbook_lessons", (query) => query
    .select("id, edition_id, lesson_title, chapter_title, lesson_code, page_start, page_end")
    .eq("id", scope.textbookLessonId)
    .eq("edition_id", scope.editionId));
  if (!lesson || lesson.id !== scope.textbookLessonId || lesson.edition_id !== scope.editionId) {
    throw new GroundingUnavailableError("scope_mismatch");
  }
  if (!nonEmpty(lesson.lesson_title) || !integer(lesson.page_start) || !integer(lesson.page_end)
    || (lesson.page_start as number) < 1 || (lesson.page_end as number) < (lesson.page_start as number)) {
    throw new GroundingUnavailableError("lesson_range_missing");
  }
  return { edition, textbook, lesson, catalogSubject };
}

function isCurrentHumanHeader(header: Row, context: EditionContext): boolean {
  return isUuid(header.id) && header.status === "published" && context.edition.content_status === "review"
    && header.edition_id === context.edition.id && header.lesson_id === context.lesson.id
    && header.ingestion_run_id === context.edition.active_ingestion_run_id
    && isUuid(header.file_id) && header.lesson_title === context.lesson.lesson_title
    && header.page_start === context.lesson.page_start && header.page_end === context.lesson.page_end
    && isHash(header.source_fingerprint) && isHash(header.publication_hash)
    && isHash(header.lesson_scope_review_hash) && nonEmpty(header.published_at);
}

function hasValidSystemAttemptIdentity(header: Row): boolean {
  return integer(header.attempt_generation)
    && (header.attempt_generation as number) >= 1
    && (header.attempt_generation as number) <= 100
    && ((header.attempt_generation === 1 && header.retry_of_certification_id === null)
      || ((header.attempt_generation as number) > 1 && isUuid(header.retry_of_certification_id)));
}

async function queryBoundedCatalogRows(
  db: SupabaseClient,
  table: string,
  values: string[],
  operationalLimit: number,
  build: (query: any, batch: string[]) => any,
): Promise<Row[]> {
  const result: Row[] = [];
  for (let cursor = 0; cursor < values.length; cursor += POSTGREST_FILTER_BATCH) {
    const batch = values.slice(cursor, cursor + POSTGREST_FILTER_BATCH);
    const rows = await queryRows(db, table, (query) => build(query, batch)
      .limit(Math.min(operationalLimit + 1, POSTGREST_LOOKAHEAD_ROWS)));
    if (rows.length > operationalLimit || result.length + rows.length > operationalLimit) {
      throw new Error("catalog_operational_limit_exceeded");
    }
    result.push(...rows);
  }
  return result;
}

function groupRowsByLesson(rows: Row[]): Map<string, Row[]> {
  const grouped = new Map<string, Row[]>();
  for (const row of rows) {
    if (!isUuid(row.lesson_id)) continue;
    const current = grouped.get(row.lesson_id) ?? [];
    current.push(row);
    grouped.set(row.lesson_id, current);
  }
  return grouped;
}

async function hydrateHumanSource(
  db: SupabaseClient,
  context: EditionContext,
  publication: Row,
): Promise<ClosedGroundingSource> {
  const authority = await assertCurrentFileAndRun(db, context, publication.file_id as string, null,
    publication.source_fingerprint as string, false);
  const scopeReview = await queryMaybeSingle(db, "textbook_lesson_scope_reviews", (query) => query
    .select("edition_id, lesson_id, file_id, ingestion_run_id, lesson_title, chapter_title, lesson_code, page_start, page_end, review_hash")
    .eq("edition_id", context.edition.id)
    .eq("lesson_id", context.lesson.id)
    .eq("file_id", publication.file_id)
    .eq("ingestion_run_id", publication.ingestion_run_id));
  if (!scopeReview || scopeReview.review_hash !== publication.lesson_scope_review_hash
    || scopeReview.lesson_title !== context.lesson.lesson_title
    || scopeReview.page_start !== context.lesson.page_start || scopeReview.page_end !== context.lesson.page_end) unavailable();
  if (publication.source_fingerprint !== createHash("sha256").update(
    `${authority.file.sha256}|${authority.run.approved_source_hash}|${publication.lesson_id}`
      + `|${publication.page_start}|${publication.page_end}|${publication.lesson_scope_review_hash}`,
  ).digest("hex")) unavailable();

  const pageMappings = await queryRows(db, "textbook_lesson_publication_pages", (query) => query
    .select("publication_id, page_id, page_content_hash, rendered_image_sha256, page_review_hash")
    .eq("publication_id", publication.id));
  const pageIds = uniqueIds(pageMappings, "page_id");
  const expectedPageCount = (publication.page_end as number) - (publication.page_start as number) + 1;
  if (pageMappings.length !== expectedPageCount || pageIds.length !== pageMappings.length
    || pageMappings.some((row) => row.publication_id !== publication.id || !isHash(row.page_content_hash)
      || !nullableHash(row.rendered_image_sha256) || !isHash(row.page_review_hash))) unavailable();
  const currentPages = await queryRows(db, "textbook_pages", (query) => query
    .select("id, edition_id, file_id, ingestion_run_id, pdf_page_number, content_hash, rendered_image_sha256")
    .eq("edition_id", context.edition.id)
    .eq("file_id", publication.file_id)
    .eq("ingestion_run_id", publication.ingestion_run_id)
    .in("id", pageIds));
  const pages = validatePages(pageMappings, currentPages, publication, "page_content_hash", "rendered_image_sha256");

  const pageReviews = await queryRows(db, "textbook_page_asset_reviews", (query) => query
    .select("page_id, reviewed_page_content_hash, reviewed_rendered_image_sha256, review_hash")
    .in("page_id", pageIds));
  const reviewsByPage = exactMap(pageReviews, "page_id", pageIds.length);
  const pageMappingById = exactMap(pageMappings, "page_id", pageIds.length);
  for (const page of pages) {
    const mapping = pageMappingById.get(page.pageId)!;
    const review = reviewsByPage.get(page.pageId);
    if (!review || review.review_hash !== mapping.page_review_hash
      || review.reviewed_page_content_hash !== page.contentHash
      || review.reviewed_rendered_image_sha256 !== page.renderedImageSha256) unavailable();
  }

  const chunkMappings = await queryRows(db, "textbook_lesson_publication_chunks", (query) => query
    .select("publication_id, chunk_id, source_page_id, chunk_content_hash")
    .eq("publication_id", publication.id)
    .order("chunk_id", { ascending: true })
    .limit(POSTGREST_LOOKAHEAD_ROWS));
  const chunkIds = uniqueIds(chunkMappings, "chunk_id");
  if (chunkIds.length === 0 || chunkMappings.length > HUMAN_PUBLICATION_CHUNK_MAX
    || chunkIds.length !== chunkMappings.length
    || chunkMappings.some((row) => row.publication_id !== publication.id || !pageIds.includes(row.source_page_id as string)
      || !isHash(row.chunk_content_hash))) unavailable();
  const rawChunks = await queryRowsByUuidBatches(db, "textbook_chunks", chunkIds, (query, batch) => query
    .select("id, edition_id, ingestion_run_id, chunk_index, page_start, page_end, heading_path, content, content_hash, content_kind, source_provenance, published")
    .eq("edition_id", context.edition.id)
    .eq("ingestion_run_id", publication.ingestion_run_id)
    .eq("published", true)
    .in("id", batch)
    .order("id", { ascending: true })
    .limit(batch.length + 1));
  const rawById = exactMap(rawChunks, "id", chunkIds.length);
  const pageById = new Map(pages.map((page) => [page.pageId, page]));
  const chunks = chunkMappings.map((mapping) => {
    const row = rawById.get(mapping.chunk_id as string);
    if (!row || row.content_hash !== mapping.chunk_content_hash || !nonEmpty(row.content)
      || !integer(row.chunk_index) || !integer(row.page_start) || !integer(row.page_end)
      || (row.page_start as number) < (publication.page_start as number)
      || (row.page_end as number) > (publication.page_end as number)
      || (row.page_end as number) < (row.page_start as number)) unavailable();
    const sourcePages = parseHumanSourcePages(row.source_provenance, mapping.source_page_id, pageById);
    return {
      id: row.id as string,
      sourcePageId: mapping.source_page_id as string,
      sourcePages,
      pageStart: row.page_start as number,
      pageEnd: row.page_end as number,
      chunkIndex: row.chunk_index as number,
      content: row.content as string,
      contentHash: row.content_hash as string,
      kind: row.content_kind === "formula" ? "formula" as const : "text" as const,
      headingPath: stringArray(row.heading_path).length > 0 ? stringArray(row.heading_path) : ["SGK"],
    };
  });

  const assetRows = await queryRows(db, "textbook_assets", (query) => query
    .select("id, page_id, asset_type, label, caption_text, extracted_text, content_hash, reviewed_page_content_hash, reviewed_by_user_id, review_hash")
    .eq("review_status", "reviewed")
    .in("page_id", pageIds));
  const assets = assetRows.flatMap((asset): ClosedGroundingAsset[] => {
    const page = pageById.get(asset.page_id as string);
    const review = reviewsByPage.get(asset.page_id as string);
    if (!page || !review || !isUuid(asset.id) || !HUMAN_ASSET_KINDS.has(asset.asset_type as GroundingEvidenceKind)
      || !isHash(asset.content_hash) || !isHash(asset.review_hash) || !isUuid(asset.reviewed_by_user_id)
      || asset.reviewed_page_content_hash !== page.contentHash
      || review.reviewed_page_content_hash !== page.contentHash
      || review.reviewed_rendered_image_sha256 !== page.renderedImageSha256) return [];
    const text = firstNonEmpty(asset.extracted_text, asset.caption_text, asset.label);
    if (!text) return [];
    return [{ id: asset.id as string, sourcePageId: page.pageId, pageNumber: page.pageNumber,
      contentHash: asset.review_hash as string, kind: asset.asset_type as ClosedGroundingAsset["kind"],
      text, label: optionalText(asset.label), caption: optionalText(asset.caption_text) }];
  });
  const capabilities = normalizeCapabilities([
    "text",
    ...chunks.filter((chunk) => chunk.kind === "formula").map(() => "formula" as const),
    ...assets.map((asset) => capabilityForKind(asset.kind)),
  ]);
  const expectedPublicationHash = postgresJsonbHash({
    version: 2,
    editionId: publication.edition_id,
    lessonId: publication.lesson_id,
    fileId: publication.file_id,
    ingestionRunId: publication.ingestion_run_id,
    lessonTitle: publication.lesson_title,
    pageStart: publication.page_start,
    pageEnd: publication.page_end,
    lessonScopeReviewHash: publication.lesson_scope_review_hash,
    sourceFingerprint: publication.source_fingerprint,
    pages: [...pageMappings].sort((left, right) => {
      const leftPage = pageById.get(left.page_id as string)!;
      const rightPage = pageById.get(right.page_id as string)!;
      return leftPage.pageNumber - rightPage.pageNumber || leftPage.pageId.localeCompare(rightPage.pageId);
    }).map((mapping) => ({
      pageId: mapping.page_id,
      pageContentHash: mapping.page_content_hash,
      renderedImageSha256: mapping.rendered_image_sha256,
      pageReviewHash: mapping.page_review_hash,
    })),
    chunks: [...chunkMappings].sort((left, right) => {
      const leftChunk = rawById.get(left.chunk_id as string)!;
      const rightChunk = rawById.get(right.chunk_id as string)!;
      return (leftChunk.chunk_index as number) - (rightChunk.chunk_index as number)
        || (left.chunk_id as string).localeCompare(right.chunk_id as string);
    }).map((mapping) => ({
      chunkId: mapping.chunk_id,
      sourcePageId: mapping.source_page_id,
      chunkContentHash: mapping.chunk_content_hash,
    })),
  });
  if (publication.publication_hash !== expectedPublicationHash) unavailable();
  return closedSource(context, publication, "human_publication", null, capabilities, pages, chunks, assets, null);
}

async function hydrateSystemSource(db: SupabaseClient, context: EditionContext): Promise<ClosedGroundingSource> {
  const currentAuthority = await loadCurrentSystemAuthority(db, context);
  const headers = await querySystemCertificationHeaders(db, (query) => query
    .eq("edition_id", context.edition.id)
    .eq("lesson_id", context.lesson.id)
    .eq("file_id", currentAuthority.file.id)
    .eq("ingestion_run_id", currentAuthority.run.id)
    .eq("preparation_run_id", currentAuthority.preparation.id)
    .eq("source_fingerprint", currentAuthority.preparation.source_fingerprint)
    .eq("certification_version", SYSTEM_CERTIFICATION_VERSION)
    .eq("status", "certified")
    .limit(2));
  if (headers.length !== 1) unavailable();
  const header = headers[0]!;
  const capabilities = validateCapabilities(header.capabilities);
  if (!capabilities.includes("text") || !isUuid(header.id) || !isUuid(header.file_id)
    || !isUuid(header.preparation_run_id) || !isHash(header.source_fingerprint)
    || !isHash(header.certification_hash) || !nonEmpty(header.certified_at)
    || !hasValidSystemAttemptIdentity(header)
    || header.lesson_title !== context.lesson.lesson_title
    || header.chapter_title !== (context.lesson.chapter_title ?? null)
    || header.lesson_code !== (context.lesson.lesson_code ?? null)
    || header.page_start !== context.lesson.page_start || header.page_end !== context.lesson.page_end) unavailable();
  await assertCurrentFileAndRun(db, context, header.file_id as string, header.preparation_run_id as string,
    header.source_fingerprint as string, true);
  if (!isHash(currentAuthority.classification.classification_hash)) unavailable();
  await verifySystemPackage(db, header.id as string);

  const pageMappings = await queryRows(db, "textbook_system_certification_pages", (query) => query
    .select("certification_id, page_id, page_number, source_content_sha256, render_image_sha256, text_quality, ocr_engine, ocr_model_sha256, capabilities, validation_version, page_validation_hash, created_at")
    .eq("certification_id", header.id));
  const pageIds = uniqueIds(pageMappings, "page_id");
  const expectedPageCount = (header.page_end as number) - (header.page_start as number) + 1;
  if (pageMappings.length !== expectedPageCount || pageIds.length !== pageMappings.length
    || pageMappings.some((row) => row.certification_id !== header.id || row.validation_version !== SYSTEM_CERTIFICATION_VERSION
      || !isHash(row.page_validation_hash) || !isHash(row.source_content_sha256)
      || !nullableHash(row.render_image_sha256) || !sameCapabilities(row.capabilities, validateCapabilities(row.capabilities))
      || validateCapabilities(row.capabilities).some((capability) => !capabilities.includes(capability)))) unavailable();
  const currentPages = await queryRows(db, "textbook_pages", (query) => query
    .select("id, edition_id, file_id, ingestion_run_id, pdf_page_number, content_hash, rendered_image_sha256")
    .eq("edition_id", context.edition.id).eq("file_id", header.file_id)
    .eq("ingestion_run_id", header.ingestion_run_id).in("id", pageIds));
  const pages = validatePages(pageMappings, currentPages, header, "source_content_sha256", "render_image_sha256");
  const pageById = new Map(pages.map((page) => [page.pageId, page]));

  const chunkMappings = await queryRows(db, "textbook_system_certification_chunks", (query) => query
    .select("certification_id, prepared_chunk_id, source_page_id, source_page_content_hash, evidence_kind, source_char_start, source_char_end, content_hash, quality_status, quality_reasons, capability, canonical_content_hash, validation_version, chunk_validation_hash, created_at")
    .eq("certification_id", header.id));
  const aliasMappings = await listSystemDuplicateAliases(db, [header.id as string]);
  const aliasByLocal = exactOptionalMap(aliasMappings, "local_prepared_chunk_id");
  if (aliasMappings.some((row) => row.certification_id !== header.id
    || !isValidDuplicateAliasBinding(row))) unavailable();
  const localPreparedIds = uniqueIds(chunkMappings, "prepared_chunk_id");
  const preparedIds = [...new Set([
    ...localPreparedIds,
    ...aliasMappings.map((row) => row.canonical_prepared_chunk_id).filter(isUuid) as string[],
  ])];
  if (localPreparedIds.length === 0 || localPreparedIds.length !== chunkMappings.length
    || chunkMappings.some((row) => row.certification_id !== header.id || !pageIds.includes(row.source_page_id as string)
      || row.validation_version !== SYSTEM_CERTIFICATION_VERSION || !isHash(row.chunk_validation_hash)
      || !isHash(row.content_hash) || row.content_hash !== row.canonical_content_hash
      || !capabilities.includes(row.capability as SystemEvidenceCapability))) unavailable();
  const preparedRows = await queryRows(db, "textbook_ai_prepared_chunks", (query) => query
    .select("id, preparation_run_id, chunk_index, source_page_id, source_page_content_hash, pdf_page_number, source_char_start, source_char_end, content, content_hash, quality_status, quality_reasons, retrieval_eligible, duplicate_of_chunk_index")
    .eq("preparation_run_id", header.preparation_run_id).in("id", preparedIds));
  const preparedById = exactMap(preparedRows, "id", preparedIds.length);
  const canonicalPageIds = [...new Set(aliasMappings
    .map((row) => row.canonical_source_page_id).filter(isUuid))] as string[];
  const canonicalPages = canonicalPageIds.length === 0 ? [] : await queryRows(db, "textbook_pages", (query) => query
    .select("id, edition_id, file_id, ingestion_run_id, pdf_page_number, content_hash")
    .eq("edition_id", context.edition.id).eq("file_id", header.file_id)
    .eq("ingestion_run_id", header.ingestion_run_id).in("id", canonicalPageIds));
  const canonicalPageById = exactMap(canonicalPages, "id", canonicalPageIds.length);
  const chunks = chunkMappings.flatMap((mapping): ClosedGroundingChunk[] => {
    const row = preparedById.get(mapping.prepared_chunk_id as string);
    const page = pageById.get(mapping.source_page_id as string);
    const alias = aliasByLocal.get(mapping.prepared_chunk_id as string);
    if (!row || !page || row.preparation_run_id !== header.preparation_run_id
      || row.source_page_id !== mapping.source_page_id || row.source_page_content_hash !== mapping.source_page_content_hash
      || row.source_page_content_hash !== page.contentHash || row.pdf_page_number !== page.pageNumber
      || row.source_char_start !== mapping.source_char_start || row.source_char_end !== mapping.source_char_end
      || row.content_hash !== mapping.content_hash || row.quality_status !== mapping.quality_status
      || !sameStringArray(row.quality_reasons, mapping.quality_reasons)
      || !nonEmpty(row.content) || !integer(row.chunk_index)) unavailable();
    let retrievalRow = row;
    if (alias) {
      const canonical = preparedById.get(alias.canonical_prepared_chunk_id as string);
      const canonicalPage = canonicalPageById.get(alias.canonical_source_page_id as string);
      const localReasons = stringArray(row.quality_reasons);
      if (!canonical || !canonicalPage || row.retrieval_eligible !== false
        || !integer(row.duplicate_of_chunk_index) || row.duplicate_of_chunk_index !== canonical.chunk_index
        || localReasons.filter((reason) => reason === "duplicate_text").length !== 1
        || !isTrustedSystemTextChunk({ qualityStatus: row.quality_status as "clean" | "needs_review",
          qualityReasons: localReasons.filter((reason) => reason !== "duplicate_text"), retrievalEligible: true })
        || canonical.preparation_run_id !== header.preparation_run_id
        || canonical.source_page_id !== canonicalPage.id
        || canonical.source_page_content_hash !== canonicalPage.content_hash
        || canonicalPage.edition_id !== header.edition_id || canonicalPage.file_id !== header.file_id
        || canonicalPage.ingestion_run_id !== header.ingestion_run_id
        || canonical.retrieval_eligible !== true || canonical.duplicate_of_chunk_index !== null
        || !integer(canonical.chunk_index) || !nonEmpty(canonical.content)
        || !isTrustedSystemTextChunk({ qualityStatus: canonical.quality_status as "clean" | "needs_review",
          qualityReasons: stringArray(canonical.quality_reasons), retrievalEligible: true })
        || row.id === canonical.id || row.content !== canonical.content
        || row.content_hash !== canonical.content_hash
        || alias.local_source_page_id !== row.source_page_id
        || alias.local_source_page_content_hash !== row.source_page_content_hash
        || alias.local_content_hash !== row.content_hash
        || alias.canonical_source_page_id !== canonical.source_page_id
        || alias.canonical_source_page_content_hash !== canonical.source_page_content_hash
        || alias.canonical_content_hash !== canonical.content_hash) unavailable();
      retrievalRow = canonical;
    } else if (row.retrieval_eligible !== true || row.duplicate_of_chunk_index !== null
      || !isTrustedSystemTextChunk({ qualityStatus: row.quality_status as "clean" | "needs_review",
        qualityReasons: stringArray(row.quality_reasons), retrievalEligible: true })) unavailable();
    if (mapping.evidence_kind !== "text" && mapping.evidence_kind !== "formula") return [];
    if ((mapping.evidence_kind === "formula") !== (mapping.capability === "formula")) unavailable();
    return [{ id: row.id as string, sourcePageId: page.pageId,
      sourcePages: [{ pageId: page.pageId, pageNumber: page.pageNumber, contentHash: page.contentHash }],
      pageStart: page.pageNumber, pageEnd: page.pageNumber, chunkIndex: row.chunk_index as number,
      content: retrievalRow.content as string, contentHash: retrievalRow.content_hash as string,
      kind: mapping.evidence_kind as "text" | "formula", headingPath: [context.lesson.lesson_title as string] }];
  });
  if (!chunks.some((chunk) => chunk.kind === "text")) unavailable();

  const assetMappings = await queryRows(db, "textbook_system_certification_assets", (query) => query
    .select("certification_id, source_page_id, source_asset_id, machine_validation_id, validation_asset_index, evidence_kind, source_page_content_hash, source_rendered_image_sha256, source_text, bbox, confidence, model_hashes, asset_content_hash, capability, validation_version, validation_hash, asset_validation_hash, created_at")
    .eq("certification_id", header.id));
  const validationIds = uniqueIds(assetMappings, "machine_validation_id");
  const validations = validationIds.length === 0 ? [] : await queryRows(db, "textbook_machine_visual_validations", (query) => query
    .select("id, page_id, validation_version, source_page_content_hash, source_rendered_image_sha256, status, assets, validation_hash")
    .in("id", validationIds));
  const validationById = exactMap(validations, "id", validationIds.length);
  const sourceAssetIds = [...new Set(assetMappings.map((row) => row.source_asset_id).filter(isUuid))] as string[];
  const sourceAssets = sourceAssetIds.length === 0 ? [] : await queryRows(db, "textbook_assets", (query) => query
    .select("id, page_id, asset_type, content_hash").in("id", sourceAssetIds));
  const sourceAssetById = exactMap(sourceAssets, "id", sourceAssetIds.length);
  const seenValidationIndexes = new Set<string>();
  const assets = assetMappings.map((mapping): ClosedGroundingAsset => {
    const page = pageById.get(mapping.source_page_id as string);
    const validation = validationById.get(mapping.machine_validation_id as string);
    const key = `${mapping.machine_validation_id}:${mapping.validation_asset_index}`;
    if (seenValidationIndexes.has(key)) unavailable();
    seenValidationIndexes.add(key);
    if (!page || !validation || mapping.certification_id !== header.id
      || validation.page_id !== page.pageId || validation.status !== "verified"
      || mapping.validation_version !== SYSTEM_CERTIFICATION_VERSION
      || validation.source_page_content_hash !== page.contentHash
      || validation.source_rendered_image_sha256 !== page.renderedImageSha256
      || mapping.source_page_content_hash !== page.contentHash
      || mapping.source_rendered_image_sha256 !== page.renderedImageSha256
      || mapping.validation_hash !== validation.validation_hash || !isHash(mapping.validation_hash)
      || !isHash(mapping.asset_validation_hash) || !isHash(mapping.asset_content_hash)
      || !integer(mapping.validation_asset_index) || (mapping.validation_asset_index as number) < 0
      || !capabilities.includes(mapping.capability as SystemEvidenceCapability)
      || capabilityForKind(mapping.evidence_kind as ClosedGroundingAsset["kind"]) !== mapping.capability) unavailable();
    const machineAsset = Array.isArray(validation.assets)
      ? validation.assets[mapping.validation_asset_index as number] as Row | undefined : undefined;
    if (!validMachineAsset(machineAsset) || machineAsset!.assetType !== mapping.evidence_kind
      || machineAsset!.text !== mapping.source_text || !deepEqual(machineAsset!.bbox, mapping.bbox)
      || Number(machineAsset!.confidence) !== Number(mapping.confidence)
      || !deepEqual(machineAsset!.modelHashes, mapping.model_hashes)
      || machineAsset!.contentHash !== mapping.asset_content_hash) unavailable();
    if (mapping.source_asset_id !== null) {
      const sourceAsset = sourceAssetById.get(mapping.source_asset_id as string);
      if (!sourceAsset || sourceAsset.page_id !== page.pageId || sourceAsset.asset_type !== mapping.evidence_kind
        || sourceAsset.content_hash !== mapping.asset_content_hash) unavailable();
    }
    return { id: mapping.source_asset_id as string | null ?? deterministicUuid(key),
      sourcePageId: page.pageId, pageNumber: page.pageNumber, contentHash: mapping.asset_validation_hash as string,
      kind: mapping.evidence_kind as ClosedGroundingAsset["kind"], text: mapping.source_text as string,
      label: null, caption: null };
  });
  const derivedCapabilities = normalizeCapabilities([
    ...chunkMappings.map((row) => row.capability as SystemEvidenceCapability),
    ...assetMappings.map((row) => row.capability as SystemEvidenceCapability),
  ]);
  if (!sameCapabilities(capabilities, derivedCapabilities)) unavailable();
  const pageCapabilities = new Map(pageMappings.map((mapping) => [
    mapping.page_id as string,
    validateCapabilities(mapping.capabilities),
  ]));
  for (const chunkMapping of chunkMappings) {
    if (!pageCapabilities.get(chunkMapping.source_page_id as string)
      ?.includes(chunkMapping.capability as SystemEvidenceCapability)) unavailable();
  }
  for (const assetMapping of assetMappings) {
    if (!pageCapabilities.get(assetMapping.source_page_id as string)
      ?.includes(assetMapping.capability as SystemEvidenceCapability)) unavailable();
  }
  for (const pageMapping of pageMappings) {
    for (const capability of validateCapabilities(pageMapping.capabilities)) {
      if (capability === "text") {
        if (!chunkMappings.some((chunk) => chunk.source_page_id === pageMapping.page_id
          && chunk.capability === "text")) unavailable();
      } else if (!assetMappings.some((asset) => asset.source_page_id === pageMapping.page_id
        && asset.capability === capability)) unavailable();
    }
  }
  for (const chunkMapping of chunkMappings) {
    if (chunkMapping.capability !== "text" && !assetMappings.some((asset) => asset.source_page_id === chunkMapping.source_page_id
      && asset.capability === chunkMapping.capability)) unavailable();
  }
  return closedSource(context, header, "system_certification", header.preparation_run_id as string,
    capabilities, pages, chunks, assets, makeSystemMappingBinding(chunkMappings, assetMappings, aliasMappings));
}

async function loadCurrentSystemAuthority(
  db: SupabaseClient,
  context: EditionContext,
): Promise<{ file: Row; run: Row; preparation: Row; classification: Row }> {
  const files = await queryRows(db, "textbook_files", (query) => query
    .select("id, edition_id, current_ingestion_run_id, ai_source_revision")
    .eq("edition_id", context.edition.id)
    .eq("current_ingestion_run_id", context.edition.active_ingestion_run_id)
    .limit(2));
  if (files.length !== 1 || !isUuid(files[0]!.id) || !integer(files[0]!.ai_source_revision)) unavailable();
  const file = files[0]!;
  const runs = await queryRows(db, "textbook_ingestion_runs", (query) => query
    .select("id, file_id, status, stage")
    .eq("id", context.edition.active_ingestion_run_id)
    .eq("file_id", file.id)
    .limit(2));
  if (runs.length !== 1 || runs[0]!.id !== context.edition.active_ingestion_run_id
    || !isSystemCertificationLifecycleEligible({
      editionContentStatus: context.edition.content_status,
      ingestionStatus: runs[0]!.status,
      ingestionStage: runs[0]!.stage,
    })) unavailable();
  const run = runs[0]!;
  const preparations = await queryRows(db, "textbook_ai_preparation_runs", (query) => query
    .select("id, edition_id, file_id, ingestion_run_id, normalization_version, source_revision, source_fingerprint, status")
    .eq("edition_id", context.edition.id)
    .eq("file_id", file.id)
    .eq("ingestion_run_id", run.id)
    .eq("normalization_version", "sgk-ai-prep-v1")
    .eq("source_revision", file.ai_source_revision)
    .eq("status", "completed")
    .limit(2));
  if (preparations.length !== 1 || !isUuid(preparations[0]!.id)
    || !isHash(preparations[0]!.source_fingerprint)) unavailable();
  const preparation = preparations[0]!;
  const classifications = await queryRows(db, "textbook_system_source_classifications", (query) => query
    .select("edition_id, file_id, ingestion_run_id, source_fingerprint, source_kind, reason_code, classification_version, classification_hash")
    .eq("edition_id", context.edition.id)
    .eq("file_id", file.id)
    .eq("ingestion_run_id", run.id)
    .eq("source_fingerprint", preparation.source_fingerprint)
    .eq("classification_version", SYSTEM_CERTIFICATION_VERSION)
    .eq("source_kind", "lesson_book")
    .limit(2));
  if (classifications.length !== 1 || !isHash(classifications[0]!.classification_hash)) unavailable();
  return { file, run, preparation, classification: classifications[0]! };
}

async function verifySystemPackage(db: SupabaseClient, certificationId: string): Promise<void> {
  const { data, error } = await db.rpc("verify_textbook_system_grounding_package", {
    target_certification_id: certificationId,
  });
  if (error) throw error;
  if (data !== true) unavailable();
}

async function assertCurrentFileAndRun(
  db: SupabaseClient,
  context: EditionContext,
  fileId: string,
  preparationRunId: string | null,
  sourceFingerprint: string,
  system: boolean,
): Promise<{ file: Row; run: Row; preparation: Row | null }> {
  const file = await queryMaybeSingle(db, "textbook_files", (query) => query
    .select("id, edition_id, current_ingestion_run_id, ai_source_revision, sha256")
    .eq("id", fileId));
  const run = await queryMaybeSingle(db, "textbook_ingestion_runs", (query) => query
    .select("id, file_id, status, stage, approved_at, approved_source_hash")
    .eq("id", context.edition.active_ingestion_run_id));
  if (!file || !run || file.edition_id !== context.edition.id
    || file.current_ingestion_run_id !== context.edition.active_ingestion_run_id
    || run.id !== context.edition.active_ingestion_run_id || run.file_id !== fileId) unavailable();
  if (system) {
    if (!isSystemCertificationLifecycleEligible({
      editionContentStatus: context.edition.content_status,
      ingestionStatus: run.status,
      ingestionStage: run.stage,
    })) unavailable();
  } else if (run.status !== "completed" || run.stage !== "completed"
    || !nonEmpty(run.approved_at) || !isHash(run.approved_source_hash) || !isHash(file.sha256)) unavailable();
  let preparation: Row | null = null;
  if (system) {
    const prep = await queryMaybeSingle(db, "textbook_ai_preparation_runs", (query) => query
      .select("id, edition_id, file_id, ingestion_run_id, normalization_version, source_revision, source_fingerprint, status")
      .eq("id", preparationRunId));
    if (!prep || prep.id !== preparationRunId || prep.edition_id !== context.edition.id || prep.file_id !== fileId
      || prep.ingestion_run_id !== run.id || prep.normalization_version !== "sgk-ai-prep-v1"
      || prep.status !== "completed" || prep.source_fingerprint !== sourceFingerprint
      || prep.source_revision !== file.ai_source_revision) unavailable();
    preparation = prep;
  }
  return { file, run, preparation };
}

async function revalidateSelectedSource(
  db: SupabaseClient,
  scope: TextbookScopeV1,
  initial: EditionContext,
  source: ClosedGroundingSource,
): Promise<void> {
  const current = await loadEditionContext(db, scope);
  if (!deepEqual(identitySnapshot(initial), identitySnapshot(current))) unavailable();
  const authority = await assertCurrentFileAndRun(db, current, source.fileId, source.preparationRunId, source.sourceFingerprint,
    source.sourceKind === "system_certification");
  let row: Row | null;
  if (source.sourceKind === "human_publication") {
    row = await queryMaybeSingle(db, "textbook_lesson_publications", (query) => query
      .select("id, edition_id, lesson_id, file_id, ingestion_run_id, status, publication_hash, lesson_scope_review_hash, source_fingerprint, page_start, page_end")
      .eq("id", source.sourcePackageId));
  } else {
    const headers = await querySystemCertificationHeaders(db, (query) => query
      .eq("id", source.sourcePackageId)
      .limit(2));
    if (headers.length !== 1) unavailable();
    row = headers[0]!;
  }
  const hash = source.sourceKind === "human_publication" ? row?.publication_hash : row?.certification_hash;
  if (!row || row.id !== source.sourcePackageId || row.edition_id !== source.editionId || row.lesson_id !== source.lessonId
    || row.file_id !== source.fileId || row.ingestion_run_id !== source.ingestionRunId
    || row.status !== (source.sourceKind === "human_publication" ? "published" : "certified")
    || hash !== source.packageHash || row.source_fingerprint !== source.sourceFingerprint
    || row.page_start !== source.pageStart || row.page_end !== source.pageEnd
    || (source.sourceKind === "system_certification"
      && (row.preparation_run_id !== source.preparationRunId || !sameCapabilities(row.capabilities, source.capabilities)
        || row.certification_version !== SYSTEM_CERTIFICATION_VERSION || !nonEmpty(row.certified_at)
        || !hasValidSystemAttemptIdentity(row)))) unavailable();
  if (source.sourceKind === "human_publication" && row.source_fingerprint !== createHash("sha256").update(
    `${authority.file.sha256}|${authority.run.approved_source_hash}|${source.lessonId}`
      + `|${source.pageStart}|${source.pageEnd}|${row.lesson_scope_review_hash}`,
  ).digest("hex")) unavailable();
  const pageTable = source.sourceKind === "human_publication"
    ? "textbook_lesson_publication_pages" : "textbook_system_certification_pages";
  const pageRows = await queryRows(db, pageTable, (query) => query
    .select(source.sourceKind === "human_publication"
      ? "publication_id, page_id, page_content_hash, rendered_image_sha256"
      : "certification_id, page_id, page_number, source_content_sha256, render_image_sha256")
    .eq(source.sourceKind === "human_publication" ? "publication_id" : "certification_id", source.sourcePackageId));
  if (pageRows.length !== source.pages.length) unavailable();
  const pageSnapshots = new Map(source.pages.map((page) => [page.pageId, page]));
  if (pageRows.some((mapping) => {
    const page = pageSnapshots.get(mapping.page_id as string);
    return !page
      || (source.sourceKind === "system_certification" && mapping.page_number !== page.pageNumber)
      || (source.sourceKind === "human_publication" ? mapping.page_content_hash : mapping.source_content_sha256) !== page.contentHash
      || (source.sourceKind === "human_publication" ? mapping.rendered_image_sha256 : mapping.render_image_sha256) !== page.renderedImageSha256;
  })) unavailable();
  const currentPages = await queryRows(db, "textbook_pages", (query) => query
    .select("id, pdf_page_number, content_hash, rendered_image_sha256")
    .eq("edition_id", source.editionId).eq("file_id", source.fileId).eq("ingestion_run_id", source.ingestionRunId)
    .in("id", [...pageSnapshots.keys()]));
  if (currentPages.length !== source.pages.length || currentPages.some((row) => {
    const page = pageSnapshots.get(row.id as string);
    return !page || row.pdf_page_number !== page.pageNumber || row.content_hash !== page.contentHash
      || row.rendered_image_sha256 !== page.renderedImageSha256;
  })) unavailable();
  if (source.sourceKind === "system_certification") {
    if (!source.systemMappingBinding) unavailable();
    const currentChunkMappings = await queryRows(db, "textbook_system_certification_chunks", (query) => query
      .select("certification_id, prepared_chunk_id, source_page_id, evidence_kind, content_hash, capability, chunk_validation_hash")
      .eq("certification_id", source.sourcePackageId));
    const currentAssetMappings = await queryRows(db, "textbook_system_certification_assets", (query) => query
      .select("certification_id, source_page_id, source_asset_id, machine_validation_id, validation_asset_index, evidence_kind, validation_hash, asset_validation_hash, asset_content_hash, capability")
      .eq("certification_id", source.sourcePackageId));
    const currentAliasMappings = await listSystemDuplicateAliases(db, [source.sourcePackageId]);
    if (!deepEqual(makeSystemMappingBinding(currentChunkMappings, currentAssetMappings, currentAliasMappings),
      source.systemMappingBinding)) unavailable();
    await verifySystemPackage(db, source.sourcePackageId);
  }
}

function closedSource(
  context: EditionContext,
  header: Row,
  kind: ClosedGroundingSource["sourceKind"],
  preparationRunId: string | null,
  capabilities: SystemEvidenceCapability[],
  pages: ClosedGroundingPage[],
  chunks: ClosedGroundingChunk[],
  assets: ClosedGroundingAsset[],
  systemMappingBinding: ClosedGroundingSource["systemMappingBinding"],
): ClosedGroundingSource {
  return {
    sourceKind: kind, sourcePackageId: header.id as string, editionId: context.edition.id as string,
    lessonId: context.lesson.id as string, fileId: header.file_id as string,
    ingestionRunId: header.ingestion_run_id as string, preparationRunId,
    sourceFingerprint: header.source_fingerprint as string,
    pageStart: header.page_start as number, pageEnd: header.page_end as number,
    packageHash: (kind === "human_publication" ? header.publication_hash : header.certification_hash) as string,
    capabilities, textbookTitle: context.textbook.title as string,
    textbookVolume: optionalText(context.textbook.volume), editionLabel: String(context.edition.edition_label ?? ""),
    lessonTitle: context.lesson.lesson_title as string, pages, chunks, assets, systemMappingBinding,
  };
}

function makeSystemMappingBinding(
  chunkMappings: Row[],
  assetMappings: Row[],
  aliasMappings: Row[] = [],
): NonNullable<ClosedGroundingSource["systemMappingBinding"]> {
  return {
    chunks: chunkMappings.map((mapping) => [
      mapping.certification_id, mapping.prepared_chunk_id, mapping.source_page_id,
      mapping.evidence_kind, mapping.content_hash, mapping.capability, mapping.chunk_validation_hash,
    ].join("|")).sort(),
    assets: assetMappings.map((mapping) => [
      mapping.certification_id, mapping.source_page_id, mapping.source_asset_id ?? "",
      mapping.machine_validation_id, mapping.validation_asset_index, mapping.evidence_kind,
      mapping.validation_hash, mapping.asset_validation_hash, mapping.asset_content_hash, mapping.capability,
    ].join("|")).sort(),
    aliases: aliasMappings.map((alias) => [
      alias.certification_id,alias.local_prepared_chunk_id,alias.local_source_page_id,
      alias.local_source_page_content_hash,alias.local_content_hash,
      alias.canonical_prepared_chunk_id,alias.canonical_source_page_id,
      alias.canonical_source_page_content_hash,alias.canonical_content_hash,
      alias.alias_version,alias.alias_validation_hash,
    ].join("|")).sort(),
  };
}

function validatePages(
  mappings: Row[],
  currentRows: Row[],
  header: Row,
  contentKey: string,
  renderKey: string,
): ClosedGroundingPage[] {
  const byId = exactMap(currentRows, "id", mappings.length);
  const pages = mappings.map((mapping) => {
    const page = byId.get(mapping.page_id as string);
    const mappedNumber = mapping.page_number ?? page?.pdf_page_number;
    if (!page || page.edition_id !== header.edition_id || page.file_id !== header.file_id
      || page.ingestion_run_id !== header.ingestion_run_id || page.pdf_page_number !== mappedNumber
      || page.content_hash !== mapping[contentKey] || page.rendered_image_sha256 !== mapping[renderKey]
      || !integer(page.pdf_page_number)) unavailable();
    return { pageId: page.id as string, pageNumber: page.pdf_page_number as number,
      contentHash: page.content_hash as string, renderedImageSha256: page.rendered_image_sha256 as string | null };
  }).sort((a, b) => a.pageNumber - b.pageNumber || a.pageId.localeCompare(b.pageId));
  for (let index = 0; index < pages.length; index += 1) {
    if (pages[index]!.pageNumber !== (header.page_start as number) + index) unavailable();
  }
  return pages;
}

function parseHumanSourcePages(value: unknown, representative: unknown, pages: Map<string, ClosedGroundingPage>) {
  if (!Array.isArray(value) || value.length === 0 || !isUuid(representative)) unavailable();
  const seen = new Set<string>();
  const result: Array<{ pageId: string; pageNumber: number; contentHash: string }> = [];
  for (const candidate of value) {
    if (!candidate || typeof candidate !== "object") unavailable();
    const row = candidate as Row;
    const page = pages.get(row.pageId as string);
    // Some ingestion runs emitted the same exact page locator more than once
    // for a chunk. Repeated identical locators carry no extra evidence and are
    // safe to collapse, while a conflicting locator still fails closed.
    if (!page || row.pdfPageNumber !== page.pageNumber || row.pageContentHash !== page.contentHash) unavailable();
    if (seen.has(page.pageId)) continue;
    seen.add(page.pageId);
    result.push({ pageId: page.pageId, pageNumber: page.pageNumber, contentHash: page.contentHash });
  }
  if (result[0]?.pageId !== representative) unavailable();
  return result;
}

function validateCapabilities(value: unknown): SystemEvidenceCapability[] {
  if (!Array.isArray(value) || value.some((item) => !CAPABILITIES.has(item as SystemEvidenceCapability))) unavailable();
  const normalized = normalizeCapabilities(value as SystemEvidenceCapability[]);
  if (!sameCapabilities(value, normalized)) unavailable();
  return normalized;
}

function normalizeCapabilities(values: SystemEvidenceCapability[]): SystemEvidenceCapability[] {
  return [...new Set(values)].sort() as SystemEvidenceCapability[];
}

function capabilityForKind(kind: ClosedGroundingAsset["kind"]): SystemEvidenceCapability {
  if (kind === "formula") return "formula";
  if (kind === "table") return "table";
  return "visual";
}

function validMachineAsset(value: Row | undefined): boolean {
  if (!value || !nonEmpty(value.text) || !isHash(value.contentHash)
    || typeof value.confidence !== "number" || value.confidence < 0 || value.confidence > 1
    || !value.bbox || typeof value.bbox !== "object" || !value.modelHashes || typeof value.modelHashes !== "object") return false;
  const bbox = value.bbox as Row;
  if (![bbox.x, bbox.y, bbox.width, bbox.height].every((item) => typeof item === "number" && Number.isFinite(item))
    || (bbox.width as number) <= 0 || (bbox.height as number) <= 0) return false;
  const hashes = Object.values(value.modelHashes as Row);
  return hashes.length > 0 && hashes.every(isHash);
}

function exactMap(rows: Row[], key: string, expected: number): Map<string, Row> {
  const result = new Map<string, Row>();
  for (const row of rows) {
    if (!isUuid(row[key]) || result.has(row[key] as string)) unavailable();
    result.set(row[key] as string, row);
  }
  if (rows.length !== expected || result.size !== expected) unavailable();
  return result;
}

function exactOptionalMap(rows: Row[], key: string): Map<string, Row> {
  const result = new Map<string, Row>();
  for (const row of rows) {
    if (!isUuid(row[key]) || result.has(row[key] as string)) unavailable();
    result.set(row[key] as string, row);
  }
  return result;
}

function isValidDuplicateAliasBinding(row: Row): boolean {
  return isUuid(row.certification_id) && isUuid(row.local_prepared_chunk_id)
    && isUuid(row.local_source_page_id) && isHash(row.local_source_page_content_hash)
    && isHash(row.local_content_hash) && isUuid(row.canonical_prepared_chunk_id)
    && isUuid(row.canonical_source_page_id) && isHash(row.canonical_source_page_content_hash)
    && isHash(row.canonical_content_hash) && row.local_prepared_chunk_id !== row.canonical_prepared_chunk_id
    && row.local_content_hash === row.canonical_content_hash
    && row.alias_version === "sgk-system-duplicate-alias-v1" && isHash(row.alias_validation_hash);
}

function uniqueIds(rows: Row[], key: string): string[] {
  const values = rows.map((row) => row[key]);
  if (values.some((value) => !isUuid(value))) unavailable();
  return [...new Set(values as string[])];
}

async function queryRows(
  db: SupabaseClient,
  table: string,
  build: (query: any) => any,
): Promise<Row[]> {
  const { data, error } = await build(db.from(table));
  if (error) throw error;
  if (!Array.isArray(data)) unavailable();
  return data as Row[];
}

async function querySystemCertificationHeaders(
  db: SupabaseClient,
  build: (query: any) => any,
): Promise<Row[]> {
  const execute = async (columns: string): Promise<{ data: unknown; error: unknown }> => (
    await build(db.from("textbook_system_lesson_certifications").select(columns))
  );
  const currentColumns = `${SYSTEM_CERTIFICATION_HEADER_COLUMNS}, ${SYSTEM_CERTIFICATION_ATTEMPT_COLUMNS.join(", ")}`;
  const current = await execute(currentColumns);
  if (!current.error) return systemCertificationRows(current.data, false);
  if (!SYSTEM_CERTIFICATION_ATTEMPT_COLUMNS.some((column) => isUndefinedColumnError(current.error, column))) {
    throw current.error;
  }

  // 0067 is transactional: both columns must independently be absent before treating the old unique header as generation one.
  for (const column of SYSTEM_CERTIFICATION_ATTEMPT_COLUMNS) {
    const probe = await execute(column);
    if (!isUndefinedColumnError(probe.error, column)) throw current.error;
  }
  const legacy = await execute(SYSTEM_CERTIFICATION_HEADER_COLUMNS);
  if (legacy.error) throw legacy.error;
  return systemCertificationRows(legacy.data, true);
}

function systemCertificationRows(data: unknown, legacyAttemptIdentity: boolean): Row[] {
  if (!Array.isArray(data)) unavailable();
  return (data as Row[]).map((row) => legacyAttemptIdentity
    ? { ...row, attempt_generation: 1, retry_of_certification_id: null }
    : row);
}

function isUndefinedColumnError(error: unknown, column: string): boolean {
  if (!error || typeof error !== "object") return false;
  const row = error as Row;
  const message = [row.message, row.details, row.hint]
    .filter((value): value is string => typeof value === "string")
    .join(" ");
  return row.code === "42703" && message.includes(column) && message.includes("does not exist");
}

async function listSystemDuplicateAliases(db: SupabaseClient, certificationIds: string[]): Promise<Row[]> {
  if (certificationIds.length < 1 || certificationIds.length > MAX_CONTENT_FREE_CATALOG_PACKAGES
    || certificationIds.some((id) => !isUuid(id))) unavailable();
  const { data, error } = await db.rpc("list_textbook_system_certification_duplicate_aliases", {
    target_certification_ids: certificationIds,
  });
  if (error) {
    // A pre-0068 schema cannot contain alias bindings; an empty list keeps alias-dependent evidence unavailable.
    if (isMissingDuplicateAliasRpc(error)) return [];
    throw error;
  }
  if (!Array.isArray(data)) unavailable();
  return data as Row[];
}

function isMissingDuplicateAliasRpc(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const row = error as Row;
  const message = [row.message, row.details, row.hint]
    .filter((value): value is string => typeof value === "string")
    .join(" ");
  return row.code === "PGRST202"
    && message.includes("list_textbook_system_certification_duplicate_aliases")
    && message.includes("Could not find the function");
}

async function queryRowsByUuidBatches(
  db: SupabaseClient,
  table: string,
  ids: string[],
  build: (query: any, batch: string[]) => any,
): Promise<Row[]> {
  const result: Row[] = [];
  const orderedIds = [...ids].sort((left, right) => left.localeCompare(right));
  for (let cursor = 0; cursor < orderedIds.length; cursor += POSTGREST_UUID_BATCH) {
    const batch = orderedIds.slice(cursor, cursor + POSTGREST_UUID_BATCH);
    const rows = await queryRows(db, table, (query) => build(query, batch));
    if (rows.length > batch.length) unavailable();
    result.push(...rows);
  }
  return result;
}

async function queryMaybeSingle(
  db: SupabaseClient,
  table: string,
  build: (query: any) => any,
): Promise<Row | null> {
  const { data, error } = await build(db.from(table)).maybeSingle();
  if (error) throw error;
  if (Array.isArray(data)) return data.length === 1 ? data[0] as Row : null;
  return data as Row | null;
}

function identitySnapshot(context: EditionContext): unknown {
  return {
    edition: [context.edition.id, context.edition.textbook_id, context.edition.rights_status,
      context.edition.content_status, context.edition.active_ingestion_run_id],
    textbook: [context.textbook.id, context.textbook.grade_id, context.textbook.subject_id],
    catalogSubject: [context.catalogSubject.sourceSubjectId, context.catalogSubject.canonicalSubjectId,
      context.catalogSubject.assignment?.evidenceKind ?? null,
      context.catalogSubject.assignment?.evidenceHash ?? null],
    lesson: [context.lesson.id, context.lesson.edition_id, context.lesson.lesson_title,
      context.lesson.chapter_title ?? null, context.lesson.lesson_code ?? null,
      context.lesson.page_start, context.lesson.page_end],
  };
}

function deterministicUuid(value: string): string {
  const hex = createHash("sha256").update(value).digest("hex").slice(0, 32).split("");
  hex[12] = "5";
  hex[16] = ((Number.parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8).join("")}-${hex.slice(8, 12).join("")}-${hex.slice(12, 16).join("")}-${hex.slice(16, 20).join("")}-${hex.slice(20).join("")}`;
}

function postgresJsonbHash(value: unknown): string {
  return createHash("sha256").update(postgresJsonbText(value)).digest("hex");
}
function postgresJsonbText(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "number") return JSON.stringify(value);
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(postgresJsonbText).join(", ")}]`;
  if (!value || typeof value !== "object") throw new GroundingUnavailableError("lesson_not_published");
  const row = value as Row;
  const keys = Object.keys(row).sort((left, right) => Buffer.byteLength(left) - Buffer.byteLength(right)
    || Buffer.from(left).compare(Buffer.from(right)));
  return `{${keys.map((key) => `${JSON.stringify(key)}: ${postgresJsonbText(row[key])}`).join(", ")}}`;
}

function sameCapabilities(left: unknown, right: unknown): boolean {
  return sameStringArray(left, right);
}
function sameStringArray(left: unknown, right: unknown): boolean {
  return Array.isArray(left) && Array.isArray(right) && left.length === right.length
    && left.every((item, index) => typeof item === "string" && item === right[index]);
}
function stringArray(value: unknown): string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string") ? value : [];
}
function deepEqual(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}
function isHash(value: unknown): value is string { return typeof value === "string" && HASH_RE.test(value); }
function nullableHash(value: unknown): boolean { return value === null || isHash(value); }
function isUuid(value: unknown): value is string { return typeof value === "string" && UUID_RE.test(value); }
function integer(value: unknown): value is number { return Number.isInteger(value); }
function nonEmpty(value: unknown): value is string { return typeof value === "string" && value.trim().length > 0; }
function optionalText(value: unknown): string | null { return nonEmpty(value) ? value : null; }
function firstNonEmpty(...values: unknown[]): string | null { return values.map(optionalText).find((value) => value !== null) ?? null; }
function unavailable(): never { throw new GroundingUnavailableError("lesson_not_published"); }
