import { pathToFileURL } from "node:url";

import pg from "pg";

const KNOWN_QUALITY_REASONS = [
  "empty_text",
  "very_short_text",
  "replacement_character",
  "formula_source_unreviewed",
  "visual_source_unreviewed",
  "soft_hyphen_removed",
  "invisible_characters_removed",
  "control_characters_removed",
  "duplicate_text",
];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const MAX_SYSTEM_VERIFIER_CANDIDATES = 5_000;
const MAX_SYSTEM_VERIFIER_RAW_HEADERS = 10_000;
const SYSTEM_VERIFIER_PAGE_SIZE = 25;
const SYSTEM_VERIFIER_STATEMENT_TIMEOUT_MS = 60_000;
const CURRENT_SYSTEM_CANDIDATE_FROM = `from public.textbook_system_lesson_certifications header
  join licensed_lessons lesson on lesson.id = header.lesson_id and lesson.edition_id = header.edition_id
  join public.textbook_editions edition on edition.id = header.edition_id
  join public.textbook_files file on file.id = header.file_id and file.edition_id = edition.id
  join public.textbook_ai_preparation_runs preparation on preparation.id = header.preparation_run_id
    and preparation.edition_id = header.edition_id
    and preparation.file_id = header.file_id
    and preparation.ingestion_run_id = header.ingestion_run_id`;
const CURRENT_SYSTEM_CANDIDATE_WHERE = `where header.status = 'certified'
  and header.lesson_title = lesson.lesson_title
  and header.chapter_title is not distinct from lesson.chapter_title
  and header.lesson_code is not distinct from lesson.lesson_code
  and header.page_start = lesson.page_start and header.page_end = lesson.page_end
  and lesson.page_start is not null and lesson.page_end is not null
  and lesson.page_start >= 1 and lesson.page_end >= lesson.page_start
  and file.page_count is not null and lesson.page_end <= file.page_count
  and private.textbook_system_certification_source_is_current(
    header.edition_id, header.lesson_id, header.file_id, header.ingestion_run_id,
    header.preparation_run_id, header.source_fingerprint, header.certification_version
  )`;

function number(value) {
  return typeof value === "number" ? value : Number(value ?? 0);
}

export function buildSystemCertificationAuditReport(snapshot) {
  const systemSchema = snapshot.system_schema ?? "deployed";
  const catalog = {
    textbooks: number(snapshot.catalog?.textbooks),
    editions: number(snapshot.catalog?.editions),
    lessonBearingEditions: number(snapshot.catalog?.lessonBearingEditions),
    nonLessonSources: number(snapshot.catalog?.nonLessonSources),
    lessons: number(snapshot.catalog?.lessons),
    fullyRangedLessons: number(snapshot.catalog?.fullyRangedLessons),
  };
  const preparation = {
    completedRuns: number(snapshot.preparation?.completedRuns),
    pagesWithText: number(snapshot.preparation?.pagesWithText),
    cleanChunks: number(snapshot.preparation?.cleanChunks),
    trustedTextChunks: number(snapshot.preparation?.trustedTextChunks),
    blockedReasons: snapshot.preparation?.blockedReasons ?? {},
  };
  const certification = {
    current: number(snapshot.certification?.current),
    currentHuman: number(snapshot.certification?.currentHuman),
    stale: number(snapshot.certification?.stale),
    failed: number(snapshot.certification?.failed),
    lessonsWithoutCurrentSource: number(snapshot.certification?.lessonsWithoutCurrentSource),
    invalidReferences: number(snapshot.certification?.invalidReferences),
    verifierCandidates: number(snapshot.certification?.verifierCandidates),
    verifierFalse: number(snapshot.certification?.verifierFalse),
    verifierErrors: number(snapshot.certification?.verifierErrors),
  };
  const capabilities = {
    text: number(snapshot.capabilities?.text),
    formula: number(snapshot.capabilities?.formula),
    visual: number(snapshot.capabilities?.visual),
    table: number(snapshot.capabilities?.table),
  };
  const failures = [];
  if (systemSchema !== "deployed") failures.push("system_certification_schema_not_deployed");
  const multipleCurrent = number(snapshot.certification?.lessonsWithMultipleCurrentSources);
  const withoutTrustedText = number(snapshot.certification?.lessonsWithoutTrustedText);
  const outOfRange = number(snapshot.certification?.outOfRangeReferences);
  if (catalog.lessons === 0) failures.push("licensed_lesson_catalog_empty");
  if (certification.lessonsWithoutCurrentSource > 0) {
    failures.push(`lessons_without_exactly_one_current_source:${certification.lessonsWithoutCurrentSource}`);
  }
  if (multipleCurrent > 0) failures.push(`lessons_with_multiple_current_sources:${multipleCurrent}`);
  if (withoutTrustedText > 0) failures.push(`lessons_without_trusted_text:${withoutTrustedText}`);
  if (certification.stale > 0) failures.push(`stale_certifications:${certification.stale}`);
  if (certification.invalidReferences > 0) failures.push(`invalid_references:${certification.invalidReferences}`);
  if (certification.verifierFalse > 0) {
    failures.push(`system_package_verifier_false:${certification.verifierFalse}`);
  }
  if (certification.verifierErrors > 0) {
    failures.push(`system_package_verifier_errors:${certification.verifierErrors}`);
  }
  if (outOfRange > 0) failures.push(`out_of_range_references:${outOfRange}`);
  if (catalog.lessons !== catalog.fullyRangedLessons) {
    failures.push(`lessons_without_valid_page_range:${catalog.lessons - catalog.fullyRangedLessons}`);
  }
  return {
    system_schema: systemSchema,
    catalog,
    preparation,
    certification,
    capabilities,
    releaseGate: { passed: failures.length === 0, failures },
  };
}

export function systemCertificationAuditExitCode(report, requireComplete) {
  return requireComplete && !report.releaseGate.passed ? 1 : 0;
}

const SYSTEM_CERTIFICATION_TABLES = [
  "textbook_system_source_classifications",
  "textbook_system_lesson_certifications",
  "textbook_system_certification_pages",
  "textbook_system_certification_chunks",
  "textbook_system_certification_assets",
  "textbook_system_certification_jobs",
];

async function readSystemCertificationSchemaState(client) {
  const result = await client.query(`select count(*)::int as present
    from (values
      (to_regclass('public.textbook_system_source_classifications')),
      (to_regclass('public.textbook_system_lesson_certifications')),
      (to_regclass('public.textbook_system_certification_pages')),
      (to_regclass('public.textbook_system_certification_chunks')),
      (to_regclass('public.textbook_system_certification_assets')),
      (to_regclass('public.textbook_system_certification_jobs'))
    ) system_table(oid)
    where oid is not null`);
  const present = number(result.rows[0]?.present);
  if (present === 0) return "not_deployed";
  if (present === SYSTEM_CERTIFICATION_TABLES.length) return "deployed";
  throw new Error(`system_certification_schema_partial:${present}/${SYSTEM_CERTIFICATION_TABLES.length}`);
}

export async function readSystemCertificationPreparationAudit(client) {
  return (await client.query(
    `with preparation_stats as (
       select count(*) filter (where preparation.status='completed')::int as "completedRuns"
         from public.textbook_ai_preparation_runs preparation
     ), page_stats as (
       select count(*)::int as "pagesWithText"
         from public.textbook_pages page
        where nullif(btrim(page.normalized_text),'') is not null
          and exists (
            select 1 from public.textbook_ai_preparation_runs preparation
             where preparation.edition_id=page.edition_id
               and preparation.file_id=page.file_id
               and preparation.ingestion_run_id=page.ingestion_run_id
          )
     ), chunk_stats as (
       select count(*) filter (where chunk.quality_status='clean')::int as "cleanChunks",
              count(*) filter (
                where chunk.retrieval_eligible and chunk.duplicate_of_chunk_index is null
                  and not exists (
                    select 1 from unnest(chunk.quality_reasons) reason
                     where reason not in ('formula_source_unreviewed','visual_source_unreviewed',
                       'soft_hyphen_removed','invisible_characters_removed','control_characters_removed')
                  )
              )::int as "trustedTextChunks"
         from public.textbook_ai_prepared_chunks chunk
         join public.textbook_ai_preparation_runs preparation
           on preparation.id=chunk.preparation_run_id
     )
     select preparation_stats."completedRuns",page_stats."pagesWithText",
            chunk_stats."cleanChunks",chunk_stats."trustedTextChunks"
       from preparation_stats cross join page_stats cross join chunk_stats`,
  )).rows[0];
}

async function readPreMigrationSystemCertificationAudit(client) {
  const catalog = (await client.query(
    `select
       (select count(*)::int from public.textbooks) as textbooks,
       (select count(*)::int from public.textbook_editions) as editions,
       (select count(distinct edition.id)::int
          from public.textbook_editions edition
         where exists (select 1 from public.textbook_lessons lesson where lesson.edition_id = edition.id)) as "lessonBearingEditions",
       (select count(*)::int from public.textbook_editions edition
         where not exists (select 1 from public.textbook_lessons lesson where lesson.edition_id = edition.id)) as "nonLessonSources",
       (select count(*)::int from public.textbook_lessons lesson
         join public.textbook_editions edition on edition.id = lesson.edition_id
        where edition.rights_status = 'licensed') as lessons,
       (select count(*)::int from public.textbook_lessons lesson
         join public.textbook_editions edition on edition.id = lesson.edition_id
         join public.textbook_ingestion_runs run on run.id = edition.active_ingestion_run_id
         join public.textbook_files file on file.id = run.file_id and file.edition_id = edition.id
        where edition.rights_status = 'licensed' and lesson.page_start is not null
          and lesson.page_end is not null and lesson.page_start >= 1
          and lesson.page_end >= lesson.page_start and file.page_count is not null
          and lesson.page_end <= file.page_count) as "fullyRangedLessons"`,
  )).rows[0];

  const preparationBase = await readSystemCertificationPreparationAudit(client);
  const blockedReasonRows = (await client.query(
    `select safe_reason as reason, count(*)::int as count
       from public.textbook_ai_prepared_chunks chunk
       cross join lateral unnest(chunk.quality_reasons) raw_reason
       cross join lateral (
         select case when raw_reason = any($1::text[])
           then raw_reason else 'unknown_quality_reason' end as safe_reason
       ) safe
      where not chunk.retrieval_eligible or chunk.duplicate_of_chunk_index is not null
         or raw_reason not in ('formula_source_unreviewed','visual_source_unreviewed',
           'soft_hyphen_removed','invisible_characters_removed','control_characters_removed')
      group by safe_reason order by safe_reason`,
    [KNOWN_QUALITY_REASONS],
  )).rows;
  const blockedReasons = Object.fromEntries(blockedReasonRows.map((row) => [row.reason, number(row.count)]));

  const certification = (await client.query(
    `with licensed_lessons as (
       select lesson.id, lesson.edition_id, lesson.lesson_title, lesson.page_start, lesson.page_end
         from public.textbook_lessons lesson
         join public.textbook_editions edition on edition.id = lesson.edition_id
        where edition.rights_status = 'licensed'
     ), current_human as (
       select publication.id, publication.lesson_id, lesson.page_start, lesson.page_end,
              exists (select 1 from public.textbook_lesson_publication_chunks mapped
                       where mapped.publication_id = publication.id) as trusted_text
         from public.textbook_lesson_publications publication
         join licensed_lessons lesson on lesson.id = publication.lesson_id
           and lesson.edition_id = publication.edition_id
         join public.textbook_editions edition on edition.id = publication.edition_id
         join public.textbook_files file on file.id = publication.file_id and file.edition_id = edition.id
         join public.textbook_ingestion_runs run on run.id = publication.ingestion_run_id
           and run.file_id = publication.file_id
        where publication.status = 'published'
          and publication.lesson_title = lesson.lesson_title
          and publication.page_start = lesson.page_start and publication.page_end = lesson.page_end
          and lesson.page_start is not null and lesson.page_end is not null
          and lesson.page_start >= 1 and lesson.page_end >= lesson.page_start
          and file.page_count is not null and lesson.page_end <= file.page_count
          and publication.source_fingerprint = pg_catalog.encode(extensions.digest(
            pg_catalog.convert_to(file.sha256 || '|' || run.approved_source_hash || '|'
              || lesson.id::text || '|' || lesson.page_start::text || '|' || lesson.page_end::text
              || '|' || publication.lesson_scope_review_hash,
              'utf8'), 'sha256'), 'hex')
          and edition.active_ingestion_run_id = publication.ingestion_run_id
          and file.current_ingestion_run_id = publication.ingestion_run_id
     ), coverage as (
       select lesson.id,
              (select count(*) from current_human human where human.lesson_id = lesson.id) as source_count,
              exists (select 1 from current_human human where human.lesson_id = lesson.id and human.trusted_text) as trusted_text
         from licensed_lessons lesson
     ), mapping_violations as (
       select count(*)::int as count
         from public.textbook_lesson_publication_pages mapped
         join public.textbook_lesson_publications publication on publication.id = mapped.publication_id
         join current_human current on current.id = publication.id
         left join public.textbook_pages page on page.id = mapped.page_id
         left join public.textbook_page_asset_reviews review on review.page_id = mapped.page_id
        where page.id is null or page.edition_id <> publication.edition_id
           or page.file_id <> publication.file_id or page.ingestion_run_id <> publication.ingestion_run_id
           or page.pdf_page_number not between current.page_start and current.page_end
           or mapped.page_content_hash <> page.content_hash
           or mapped.rendered_image_sha256 is distinct from page.rendered_image_sha256
           or review.page_id is null or mapped.page_review_hash <> review.review_hash
           or review.reviewed_page_content_hash <> page.content_hash
           or review.reviewed_rendered_image_sha256 is distinct from page.rendered_image_sha256
       union all
       select count(*)::int
         from public.textbook_lesson_publication_chunks mapped
         join public.textbook_lesson_publications publication on publication.id = mapped.publication_id
         join current_human current on current.id = publication.id
         left join public.textbook_chunks chunk on chunk.id = mapped.chunk_id
         left join public.textbook_lesson_publication_pages mapped_page
           on mapped_page.publication_id = mapped.publication_id and mapped_page.page_id = mapped.source_page_id
        where chunk.id is null or chunk.edition_id <> publication.edition_id
           or chunk.ingestion_run_id <> publication.ingestion_run_id
           or not chunk.published or mapped.chunk_content_hash <> chunk.content_hash
           or chunk.page_start < current.page_start or chunk.page_end > current.page_end
           or mapped_page.page_id is null
     ), out_of_range as (
       select count(*)::int as count
         from public.textbook_lesson_publication_pages mapped
         join current_human current on current.id = mapped.publication_id
         join public.textbook_pages page on page.id = mapped.page_id
        where page.pdf_page_number not between current.page_start and current.page_end
       union all
       select count(*)::int
         from public.textbook_lesson_publication_chunks mapped
         join current_human current on current.id = mapped.publication_id
         join public.textbook_chunks chunk on chunk.id = mapped.chunk_id
        where chunk.page_start < current.page_start or chunk.page_end > current.page_end
     )
     select
       0::int as current,
       (select count(*)::int from current_human) as "currentHuman",
       (select count(*)::int from licensed_lessons lesson
         where not exists (select 1 from current_human current where current.lesson_id = lesson.id)
           and exists (select 1 from public.textbook_lesson_publications publication
                        where publication.lesson_id = lesson.id and publication.status = 'published')) as stale,
       0::int as failed,
       (select count(*)::int from coverage where source_count = 0) as "lessonsWithoutCurrentSource",
       (select coalesce(sum(count),0)::int from mapping_violations) as "invalidReferences",
       (select count(*)::int from coverage where source_count > 1) as "lessonsWithMultipleCurrentSources",
       (select count(*)::int from coverage where source_count = 1 and not trusted_text) as "lessonsWithoutTrustedText",
       (select coalesce(sum(count),0)::int from out_of_range) as "outOfRangeReferences"`,
  )).rows[0];

  return buildSystemCertificationAuditReport({
    system_schema: "not_deployed",
    catalog,
    preparation: { ...preparationBase, blockedReasons },
    certification,
    capabilities: { text: 0, formula: 0, visual: 0, table: 0 },
  });
}

async function readSystemCertificationAuditSnapshot(client) {
  const catalog = (await client.query(
    `select
       (select count(*)::int from public.textbooks) as textbooks,
       (select count(*)::int from public.textbook_editions) as editions,
       (select count(distinct edition.id)::int
          from public.textbook_editions edition
         where exists (select 1 from public.textbook_lessons lesson where lesson.edition_id = edition.id)) as "lessonBearingEditions",
       (select count(*)::int from public.textbook_system_source_classifications classification
         where classification.source_kind = 'non_lesson_source') as "nonLessonSources",
       (select count(*)::int from public.textbook_lessons lesson
         join public.textbook_editions edition on edition.id = lesson.edition_id
        where edition.rights_status = 'licensed') as lessons,
       (select count(*)::int from public.textbook_lessons lesson
         join public.textbook_editions edition on edition.id = lesson.edition_id
         join public.textbook_ingestion_runs run on run.id = edition.active_ingestion_run_id
         join public.textbook_files file on file.id = run.file_id and file.edition_id = edition.id
        where edition.rights_status = 'licensed' and lesson.page_start is not null
          and lesson.page_end is not null and lesson.page_start >= 1
          and lesson.page_end >= lesson.page_start and file.page_count is not null
          and lesson.page_end <= file.page_count) as "fullyRangedLessons"`,
  )).rows[0];

  const preparationBase = await readSystemCertificationPreparationAudit(client);
  const blockedReasonRows = (await client.query(
    `select safe_reason as reason, count(*)::int as count
       from public.textbook_ai_prepared_chunks chunk
       cross join lateral unnest(chunk.quality_reasons) raw_reason
       cross join lateral (
         select case when raw_reason = any($1::text[])
           then raw_reason else 'unknown_quality_reason' end as safe_reason
       ) safe
      where not chunk.retrieval_eligible or chunk.duplicate_of_chunk_index is not null
         or raw_reason not in ('formula_source_unreviewed','visual_source_unreviewed',
           'soft_hyphen_removed','invisible_characters_removed','control_characters_removed')
      group by safe_reason order by safe_reason`,
    [KNOWN_QUALITY_REASONS],
  )).rows;
  const blockedReasons = Object.fromEntries(blockedReasonRows.map((row) => [row.reason, number(row.count)]));

  const verifier = await readVerifiedSystemCertificationIds(client);

  const certification = (await client.query(
    `with verified_system_ids as materialized (
       select certification_id
         from pg_catalog.unnest($1::uuid[]) verified(certification_id)
     ), licensed_lessons as (
       select lesson.id, lesson.edition_id, lesson.lesson_title, lesson.chapter_title,
              lesson.lesson_code, lesson.page_start, lesson.page_end
         from public.textbook_lessons lesson
         join public.textbook_editions edition on edition.id = lesson.edition_id
        where edition.rights_status = 'licensed'
     ), current_system as materialized (
       select header.id, header.lesson_id, lesson.page_start, lesson.page_end,
              exists (select 1 from public.textbook_system_certification_chunks mapped
                       where mapped.certification_id = header.id and mapped.capability = 'text'
                         and private.textbook_system_certification_chunk_is_trusted(
                           header.id,mapped.prepared_chunk_id
                         )) as trusted_text
         from verified_system_ids verified
         join public.textbook_system_lesson_certifications header
           on header.id = verified.certification_id
         join licensed_lessons lesson on lesson.id = header.lesson_id
           and lesson.edition_id = header.edition_id
     ), current_human as (
       select publication.id, publication.lesson_id, lesson.page_start, lesson.page_end,
              exists (select 1 from public.textbook_lesson_publication_chunks mapped
                       where mapped.publication_id = publication.id) as trusted_text
         from public.textbook_lesson_publications publication
         join licensed_lessons lesson on lesson.id = publication.lesson_id
           and lesson.edition_id = publication.edition_id
         join public.textbook_editions edition on edition.id = publication.edition_id
         join public.textbook_files file on file.id = publication.file_id and file.edition_id = edition.id
         join public.textbook_ingestion_runs run on run.id = publication.ingestion_run_id
           and run.file_id = publication.file_id
        where publication.status = 'published'
          and publication.lesson_title = lesson.lesson_title
          and publication.page_start = lesson.page_start and publication.page_end = lesson.page_end
          and lesson.page_start is not null and lesson.page_end is not null
          and lesson.page_start >= 1 and lesson.page_end >= lesson.page_start
          and file.page_count is not null and lesson.page_end <= file.page_count
          and publication.source_fingerprint = pg_catalog.encode(extensions.digest(
            pg_catalog.convert_to(file.sha256 || '|' || run.approved_source_hash || '|'
              || lesson.id::text || '|' || lesson.page_start::text || '|' || lesson.page_end::text
              || '|' || publication.lesson_scope_review_hash,
              'utf8'), 'sha256'), 'hex')
          and edition.active_ingestion_run_id = publication.ingestion_run_id
          and file.current_ingestion_run_id = publication.ingestion_run_id
     ), coverage as (
       select lesson.id,
              (select count(*) from current_system system where system.lesson_id = lesson.id)
              + (select count(*) from current_human human where human.lesson_id = lesson.id) as source_count,
              exists (select 1 from current_system system where system.lesson_id = lesson.id and system.trusted_text)
              or exists (select 1 from current_human human where human.lesson_id = lesson.id and human.trusted_text) as trusted_text
         from licensed_lessons lesson
     ), mapping_violations as (
       select count(*)::int as count
         from public.textbook_system_certification_pages mapped
         join public.textbook_system_lesson_certifications header on header.id = mapped.certification_id
         join current_system current on current.id = header.id
         left join public.textbook_pages page on page.id = mapped.page_id
        where page.id is null or page.edition_id <> header.edition_id or page.file_id <> header.file_id
           or page.ingestion_run_id <> header.ingestion_run_id
           or mapped.page_number <> page.pdf_page_number
           or mapped.source_content_sha256 <> page.content_hash
           or mapped.render_image_sha256 is distinct from page.rendered_image_sha256
       union all
       select count(*)::int
         from public.textbook_system_certification_chunks mapped
         join public.textbook_system_lesson_certifications header on header.id = mapped.certification_id
         join current_system current on current.id = header.id
         left join public.textbook_ai_prepared_chunks chunk on chunk.id = mapped.prepared_chunk_id
         left join public.textbook_pages source_page on source_page.id = mapped.source_page_id
        where chunk.id is null or chunk.preparation_run_id <> header.preparation_run_id
           or chunk.source_page_id <> mapped.source_page_id or chunk.content_hash <> mapped.content_hash
           or chunk.source_page_content_hash <> mapped.source_page_content_hash
           or source_page.id is null or source_page.edition_id <> header.edition_id
           or source_page.file_id <> header.file_id or source_page.ingestion_run_id <> header.ingestion_run_id
           or source_page.content_hash <> mapped.source_page_content_hash
           or source_page.pdf_page_number not between current.page_start and current.page_end
           or not private.textbook_system_certification_chunk_is_trusted(
             header.id,mapped.prepared_chunk_id
           )
       union all
       select count(*)::int
         from public.textbook_system_certification_assets mapped
         join current_system current on current.id = mapped.certification_id
         join public.textbook_system_lesson_certifications header on header.id = mapped.certification_id
         left join public.textbook_machine_visual_validations validation
           on validation.id = mapped.machine_validation_id
         left join public.textbook_pages source_page on source_page.id = mapped.source_page_id
        where validation.id is null or validation.page_id <> mapped.source_page_id
           or validation.status <> 'verified' or validation.validation_hash <> mapped.validation_hash
           or source_page.id is null or source_page.edition_id <> header.edition_id
           or source_page.file_id <> header.file_id or source_page.ingestion_run_id <> header.ingestion_run_id
           or validation.source_page_content_hash <> source_page.content_hash
           or validation.source_rendered_image_sha256 is distinct from source_page.rendered_image_sha256
       union all
       select count(*)::int
         from public.textbook_lesson_publication_pages mapped
         join public.textbook_lesson_publications publication on publication.id = mapped.publication_id
         join current_human current on current.id = publication.id
         left join public.textbook_pages page on page.id = mapped.page_id
         left join public.textbook_page_asset_reviews review on review.page_id = mapped.page_id
        where page.id is null or page.edition_id <> publication.edition_id
           or page.file_id <> publication.file_id or page.ingestion_run_id <> publication.ingestion_run_id
           or page.pdf_page_number not between current.page_start and current.page_end
           or mapped.page_content_hash <> page.content_hash
           or mapped.rendered_image_sha256 is distinct from page.rendered_image_sha256
           or review.page_id is null or mapped.page_review_hash <> review.review_hash
           or review.reviewed_page_content_hash <> page.content_hash
           or review.reviewed_rendered_image_sha256 is distinct from page.rendered_image_sha256
       union all
       select count(*)::int
         from public.textbook_lesson_publication_chunks mapped
         join public.textbook_lesson_publications publication on publication.id = mapped.publication_id
         join current_human current on current.id = publication.id
         left join public.textbook_chunks chunk on chunk.id = mapped.chunk_id
         left join public.textbook_lesson_publication_pages mapped_page
           on mapped_page.publication_id = mapped.publication_id and mapped_page.page_id = mapped.source_page_id
        where chunk.id is null or chunk.edition_id <> publication.edition_id
           or chunk.ingestion_run_id <> publication.ingestion_run_id
           or not chunk.published or mapped.chunk_content_hash <> chunk.content_hash
           or chunk.page_start < current.page_start or chunk.page_end > current.page_end
           or mapped_page.page_id is null
           or jsonb_typeof(chunk.source_provenance) <> 'array'
           or mapped.source_page_id::text is distinct from chunk.source_provenance -> 0 ->> 'pageId'
           or exists (
             select 1
               from jsonb_array_elements(case when jsonb_typeof(chunk.source_provenance) = 'array'
                 then chunk.source_provenance else '[]'::jsonb end) locator
              where not exists (
                select 1
                  from public.textbook_lesson_publication_pages provenance_mapping
                  join public.textbook_pages provenance_page on provenance_page.id = provenance_mapping.page_id
                 where provenance_mapping.publication_id = mapped.publication_id
                   and provenance_mapping.page_id::text = locator ->> 'pageId'
                   and provenance_page.pdf_page_number::text = locator ->> 'pdfPageNumber'
                   and provenance_page.content_hash = locator ->> 'pageContentHash'
                   and provenance_page.pdf_page_number between current.page_start and current.page_end
              )
           )
     ), out_of_range as (
       select count(*)::int as count
         from public.textbook_system_certification_pages mapped
         join current_system current on current.id = mapped.certification_id
        where mapped.page_number not between current.page_start and current.page_end
       union all
       select count(*)::int
         from public.textbook_system_certification_chunks mapped
         join current_system current on current.id = mapped.certification_id
         join public.textbook_ai_prepared_chunks chunk on chunk.id = mapped.prepared_chunk_id
        where chunk.pdf_page_number not between current.page_start and current.page_end
       union all
       select count(*)::int
         from public.textbook_lesson_publication_pages mapped
         join current_human current on current.id = mapped.publication_id
         join public.textbook_pages page on page.id = mapped.page_id
        where page.pdf_page_number not between current.page_start and current.page_end
       union all
       select count(*)::int
         from public.textbook_lesson_publication_chunks mapped
         join current_human current on current.id = mapped.publication_id
         join public.textbook_chunks chunk on chunk.id = mapped.chunk_id
        where chunk.page_start < current.page_start or chunk.page_end > current.page_end
     )
     select
       (select count(*)::int from current_system) as current,
       (select count(*)::int from current_human) as "currentHuman",
       (select count(*)::int from licensed_lessons lesson
         where not exists (select 1 from current_system current where current.lesson_id = lesson.id)
           and not exists (select 1 from current_human current where current.lesson_id = lesson.id)
           and (exists (select 1 from public.textbook_system_lesson_certifications header
                         where header.lesson_id = lesson.id and header.status = 'certified')
             or exists (select 1 from public.textbook_lesson_publications publication
                         where publication.lesson_id = lesson.id and publication.status = 'published'))) as stale,
       (select count(*)::int from public.textbook_system_lesson_certifications header
         where header.status = 'failed' or exists (
           select 1 from public.textbook_system_certification_jobs job
            where job.certification_id = header.id and job.status = 'failed'
         )) as failed,
       (select count(*)::int from coverage where source_count = 0) as "lessonsWithoutCurrentSource",
       (select coalesce(sum(count),0)::int from mapping_violations) as "invalidReferences",
       (select count(*)::int from coverage where source_count > 1) as "lessonsWithMultipleCurrentSources",
       (select count(*)::int from coverage where source_count = 1 and not trusted_text) as "lessonsWithoutTrustedText",
       (select coalesce(sum(count),0)::int from out_of_range) as "outOfRangeReferences"`,
    [verifier.verifiedIds],
  )).rows[0];

  const capabilities = (await client.query(
    `with verified_system_ids as materialized (
       select certification_id
         from pg_catalog.unnest($1::uuid[]) verified(certification_id)
     )
     select
       count(*) filter (where header.capabilities @> array['text']::text[])::int as text,
       count(*) filter (where header.capabilities @> array['formula']::text[])::int as formula,
       count(*) filter (where header.capabilities @> array['visual']::text[])::int as visual,
       count(*) filter (where header.capabilities @> array['table']::text[])::int as table
       from verified_system_ids verified
       join public.textbook_system_lesson_certifications header
         on header.id = verified.certification_id`,
    [verifier.verifiedIds],
  )).rows[0];
  return buildSystemCertificationAuditReport({
    catalog,
    preparation: { ...preparationBase, blockedReasons },
    certification: { ...certification,
      verifierCandidates: verifier.candidateCount,
      verifierFalse: verifier.falseCount,
      verifierErrors: verifier.errorCount },
    capabilities,
  });
}

export async function readSystemCertificationAudit(client) {
  await beginBoundedAudit(client);
  try {
    const report = await readSystemCertificationAuditSnapshot(client);
    await client.query("commit");
    return report;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  }
}

export async function readVerifiedSystemCertificationIds(client) {
  const verifiedIds = [];
  let falseCount = 0;
  let errorCount = 0;
  let candidateCount = 0;
  let rawHeaderCount = 0;
  let after = null;
  while (rawHeaderCount < MAX_SYSTEM_VERIFIER_RAW_HEADERS) {
    const rows = await readSystemCertificationVerifierPage(
      client, after, MAX_SYSTEM_VERIFIER_CANDIDATES - candidateCount,
    );
    if (!Array.isArray(rows) || rows.length > SYSTEM_VERIFIER_PAGE_SIZE + 1) {
      throw new Error("system_certification_verifier_result_invalid");
    }
    if (rows.length === 0) break;
    const pageTotal = number(rows[0]?.pageTotal);
    let previous = after;
    for (const [index, row] of rows.entries()) {
      const certificationId = row?.certificationId;
      if (typeof certificationId !== "string" || !UUID.test(certificationId)
        || (previous !== null && certificationId.localeCompare(previous) <= 0)
        || number(row?.ordinal) !== index + 1 || number(row?.pageTotal) !== pageTotal
        || pageTotal !== rows.length) {
        throw new Error("system_certification_verifier_candidate_identity_invalid");
      }
      previous = certificationId;
    }
    const hasMore = rows.length === SYSTEM_VERIFIER_PAGE_SIZE + 1;
    if (hasMore && (rows.at(-1)?.eligible !== null || rows.at(-1)?.verified !== null)) {
      throw new Error("system_certification_verifier_result_invalid");
    }
    const acceptedRows = hasMore ? rows.slice(0, SYSTEM_VERIFIER_PAGE_SIZE) : rows;
    if (rawHeaderCount + acceptedRows.length > MAX_SYSTEM_VERIFIER_RAW_HEADERS) {
      throw new Error(`system_certification_verifier_raw_header_limit_exceeded:${MAX_SYSTEM_VERIFIER_RAW_HEADERS + 1}`);
    }
    let pageEligibleCount = 0;
    for (const row of acceptedRows) {
      if (typeof row.eligible !== "boolean") throw new Error("system_certification_verifier_result_invalid");
      if (!row.eligible) {
        if (row.verified !== null) throw new Error("system_certification_verifier_result_invalid");
        continue;
      }
      pageEligibleCount += 1;
      if (candidateCount + pageEligibleCount > MAX_SYSTEM_VERIFIER_CANDIDATES) {
        if (row.verified !== null) throw new Error("system_certification_verifier_result_invalid");
        throw new Error(`system_certification_verifier_candidate_limit_exceeded:${MAX_SYSTEM_VERIFIER_CANDIDATES + 1}`);
      }
      if (row.verified === true) verifiedIds.push(row.certificationId);
      else if (row.verified === false) falseCount += 1;
      else if (row.verified === null) errorCount += 1;
      else throw new Error("system_certification_verifier_result_invalid");
    }
    candidateCount += pageEligibleCount;
    rawHeaderCount += acceptedRows.length;
    after = acceptedRows.at(-1)?.certificationId ?? after;
    if (!hasMore) break;
    if (rawHeaderCount === MAX_SYSTEM_VERIFIER_RAW_HEADERS) {
      throw new Error(`system_certification_verifier_raw_header_limit_exceeded:${MAX_SYSTEM_VERIFIER_RAW_HEADERS + 1}`);
    }
  }
  return { verifiedIds, candidateCount, falseCount, errorCount, rawHeaderCount };
}

export async function readSystemCertificationVerifierPage(
  client, after = null, remainingCandidateBudget = MAX_SYSTEM_VERIFIER_CANDIDATES,
) {
  if (!Number.isInteger(remainingCandidateBudget)
    || remainingCandidateBudget < 0 || remainingCandidateBudget > MAX_SYSTEM_VERIFIER_CANDIDATES) {
    throw new Error("system_certification_verifier_candidate_budget_invalid");
  }
  return (await client.query(
    `with raw_certified_keys as materialized (
       select header.id as "certificationId"
         from public.textbook_system_lesson_certifications header
        where header.status='certified'
          and ($1::uuid is null or header.id > $1::uuid)
        order by header.id
        limit $2
     ), raw_page as materialized (
       select raw."certificationId",
              row_number() over (order by raw."certificationId")::int as ordinal,
              count(*) over ()::int as "pageTotal"
         from raw_certified_keys raw
     ), accepted_keys as materialized (
       select raw."certificationId",raw.ordinal,raw."pageTotal"
         from raw_page raw where raw.ordinal <= $3
     ), licensed_lessons as (
       select lesson.id, lesson.edition_id, lesson.lesson_title, lesson.chapter_title,
              lesson.lesson_code, lesson.page_start, lesson.page_end
         from public.textbook_lessons lesson
         join public.textbook_editions edition on edition.id = lesson.edition_id
        where edition.rights_status = 'licensed'
     ), eligible_keys as materialized (
       select accepted."certificationId",accepted.ordinal
         from accepted_keys accepted
         join lateral (
           select header.id
             ${CURRENT_SYSTEM_CANDIDATE_FROM}
             ${CURRENT_SYSTEM_CANDIDATE_WHERE}
              and header.id=accepted."certificationId"
            offset 0
         ) current on true
     ), evaluated_keys as materialized (
       select accepted."certificationId",accepted.ordinal,accepted."pageTotal",
              eligible."certificationId" is not null as eligible
         from accepted_keys accepted
         left join eligible_keys eligible using ("certificationId",ordinal)
     ), ranked_keys as (
       select evaluated.*,
              (count(*) filter (where evaluated.eligible)
                over (order by evaluated.ordinal rows unbounded preceding))::int as "eligibleOrdinal"
         from evaluated_keys evaluated
     )
     select raw."certificationId",raw.ordinal,raw."pageTotal",
            ranked.eligible,
            case when ranked.eligible and ranked."eligibleOrdinal" <= $4
              then public.verify_textbook_system_grounding_package(raw."certificationId")
              else null
            end as verified
       from raw_page raw
       left join ranked_keys ranked using ("certificationId",ordinal,"pageTotal")
      order by raw."certificationId"`,
      [after, SYSTEM_VERIFIER_PAGE_SIZE + 1, SYSTEM_VERIFIER_PAGE_SIZE,remainingCandidateBudget],
    )).rows;
}

export async function runSystemCertificationAudit(client) {
  await beginBoundedAudit(client);
  try {
    const schemaState = await readSystemCertificationSchemaState(client);
    const report = schemaState === "deployed"
      ? await readSystemCertificationAuditSnapshot(client)
      : await readPreMigrationSystemCertificationAudit(client);
    await client.query("commit");
    return report;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function beginBoundedAudit(client) {
  await client.query("begin isolation level repeatable read read only");
  await client.query(`set local statement_timeout = '${SYSTEM_VERIFIER_STATEMENT_TIMEOUT_MS}ms'`);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== "--require-complete") || args.filter((arg) => arg === "--require-complete").length > 1) {
    throw new Error("usage: DATABASE_URL=<postgres-url> node textbook-system-certification-audit.mjs [--require-complete]");
  }
  const requireComplete = args.includes("--require-complete");
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required");
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    const report = await runSystemCertificationAudit(client);
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    process.exitCode = systemCertificationAuditExitCode(report, requireComplete);
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
