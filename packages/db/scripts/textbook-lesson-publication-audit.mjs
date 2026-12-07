import { pathToFileURL } from "node:url";
import pg from "pg";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

/**
 * Converts read-only database counts into the same stable readiness language
 * used by the content-admin publisher. It intentionally accepts no raw SGK
 * text, image path, or Storage metadata.
 */
export function summarizeLessonPublicationAudit(snapshot) {
  const checks = [];
  if (!snapshot.schemaApplied || !snapshot.scope
    || snapshot.scope.contentStatus !== "review"
    || snapshot.scope.pageStart == null
    || snapshot.scope.pageEnd == null
    || snapshot.scope.pageEnd < snapshot.scope.pageStart) {
    checks.push("lesson_not_ready");
  }
  if (snapshot.scope?.rightsStatus !== "licensed") checks.push("rights_not_licensed");
  if (snapshot.scope?.runStatus !== "completed" || snapshot.scope?.approvedAt == null) checks.push("active_run_not_completed");
  const expectedPageCount = snapshot.scope ? snapshot.scope.pageEnd - snapshot.scope.pageStart + 1 : 0;
  if (!snapshot.pages || snapshot.pages.total !== expectedPageCount || snapshot.pages.reviewed !== expectedPageCount) {
    checks.push("page_reviews_incomplete");
  }
  if (!snapshot.chunks || snapshot.chunks.contained === 0) checks.push("chunks_missing");
  if (snapshot.chunks?.escaping > 0) checks.push("chunk_range_not_closed");
  if (snapshot.chunks?.invalidProvenance > 0) checks.push("chunk_provenance_invalid");
  if (snapshot.publication?.status === "draft") checks.push("draft_publication_exists");

  return {
    auditVersion: 1,
    editionId: snapshot.editionId,
    lessonId: snapshot.lessonId,
    schemaApplied: snapshot.schemaApplied,
    ready: checks.length === 0,
    checks,
    scope: snapshot.scope ? {
      ingestionRunId: snapshot.scope.runId,
      lessonTitle: snapshot.scope.lessonTitle,
      pageStart: snapshot.scope.pageStart,
      pageEnd: snapshot.scope.pageEnd,
      rightsStatus: snapshot.scope.rightsStatus,
      contentStatus: snapshot.scope.contentStatus,
      runStatus: snapshot.scope.runStatus,
      approvedAt: snapshot.scope.approvedAt,
      sourceHashes: {
        fileSha256: snapshot.scope.fileSha256,
        approvedSourceHash: snapshot.scope.approvedSourceHash,
      },
    } : null,
    pages: snapshot.pages,
    chunks: snapshot.chunks,
    publication: snapshot.publication,
  };
}

export async function readLessonPublicationAudit(client, editionId, lessonId) {
  const schema = await client.query("select to_regclass('public.textbook_lesson_publications') is not null as applied");
  const schemaApplied = schema.rows[0]?.applied === true;
  const scopeResult = await client.query(
    `select edition.id as "editionId", lesson.id as "lessonId", lesson.lesson_title as "lessonTitle",
            lesson.page_start as "pageStart", lesson.page_end as "pageEnd", file.id as "fileId",
            run.id as "runId", edition.content_status as "contentStatus", edition.rights_status as "rightsStatus",
            run.status as "runStatus", run.approved_at as "approvedAt", file.sha256 as "fileSha256",
            run.approved_source_hash as "approvedSourceHash"
       from public.textbook_editions edition
       join public.textbook_lessons lesson on lesson.id = $2 and lesson.edition_id = edition.id
       join public.textbook_ingestion_runs run on run.id = edition.active_ingestion_run_id
       join public.textbook_files file on file.id = run.file_id and file.edition_id = edition.id
      where edition.id = $1`,
    [editionId, lessonId],
  );
  const scope = scopeResult.rows[0] ?? null;
  let pages = null;
  let chunks = null;
  let publication = null;
  if (scope) {
    const pageResult = await client.query(
      `select count(*)::int as total,
              count(review.page_id)::int as reviewed
         from public.textbook_pages page
         left join public.textbook_page_asset_reviews review
           on review.page_id = page.id
          and review.reviewed_page_content_hash = page.content_hash
          and review.reviewed_rendered_image_sha256 is not distinct from page.rendered_image_sha256
        where page.edition_id = $1 and page.file_id = $2 and page.ingestion_run_id = $3
          and page.pdf_page_number between $4 and $5`,
      [scope.editionId, scope.fileId, scope.runId, scope.pageStart, scope.pageEnd],
    );
    pages = pageResult.rows[0] ?? { total: 0, reviewed: 0 };
    const chunkResult = await client.query(
      `select
         count(*) filter (where chunk.page_start >= $4 and chunk.page_end <= $5)::int as contained,
         count(*) filter (where chunk.page_start <= $5 and chunk.page_end >= $4
                             and (chunk.page_start < $4 or chunk.page_end > $5))::int as escaping,
         count(*) filter (where chunk.page_start >= $4 and chunk.page_end <= $5 and not (
           jsonb_typeof(chunk.source_provenance) = 'array'
           and jsonb_array_length(chunk.source_provenance) > 0
           and (select count(*) = count(distinct locator.value)
                  from jsonb_array_elements(chunk.source_provenance) locator(value))
           and not exists (
             select 1 from jsonb_array_elements(chunk.source_provenance) locator(value)
              where jsonb_typeof(locator.value) <> 'object'
                 or jsonb_typeof(locator.value -> 'pageId') <> 'string'
                 or jsonb_typeof(locator.value -> 'pdfPageNumber') <> 'number'
                 or jsonb_typeof(locator.value -> 'pageContentHash') <> 'string'
                 or not exists (
                   select 1 from public.textbook_pages source_page
                    where source_page.id::text = locator.value ->> 'pageId'
                      and source_page.edition_id = $1 and source_page.file_id = $2
                      and source_page.ingestion_run_id = $3
                      and source_page.pdf_page_number between $4 and $5
                      and source_page.pdf_page_number::text = locator.value ->> 'pdfPageNumber'
                      and source_page.content_hash = locator.value ->> 'pageContentHash'
                 )
           )
         ))::int as "invalidProvenance",
         count(*) filter (where chunk.published)::int as published
       from public.textbook_chunks chunk
      where chunk.edition_id = $1 and chunk.ingestion_run_id = $3
        and chunk.page_start <= $5 and chunk.page_end >= $4`,
      [scope.editionId, scope.fileId, scope.runId, scope.pageStart, scope.pageEnd],
    );
    chunks = chunkResult.rows[0] ?? { contained: 0, escaping: 0, invalidProvenance: 0, published: 0 };
    if (schemaApplied) {
      const publicationResult = await client.query(
        `select publication.status, publication.publication_hash as "publicationHash", publication.published_at as "publishedAt",
                (select count(*)::int from public.textbook_lesson_publication_pages page where page.publication_id = publication.id) as "mappedPages",
                (select count(*)::int from public.textbook_lesson_publication_chunks chunk where chunk.publication_id = publication.id) as "mappedChunks"
           from public.textbook_lesson_publications publication
          where publication.lesson_id = $1 and publication.ingestion_run_id = $2`,
        [scope.lessonId, scope.runId],
      );
      publication = publicationResult.rows[0] ?? null;
    }
  }
  return summarizeLessonPublicationAudit({ editionId, lessonId, schemaApplied, scope, pages, chunks, publication });
}

async function main() {
  const [editionId, lessonId] = process.argv.slice(2);
  if (!UUID_RE.test(editionId ?? "") || !UUID_RE.test(lessonId ?? "")) {
    throw new Error("usage: DATABASE_URL=<read-only-postgres-url> node textbook-lesson-publication-audit.mjs <edition-id> <lesson-id>");
  }
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required");
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    const report = await readLessonPublicationAudit(client, editionId, lessonId);
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
