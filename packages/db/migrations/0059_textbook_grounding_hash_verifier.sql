-- Revalidate a closed system-certified grounding package with PostgreSQL's
-- native jsonb/numeric rendering. PostgREST parses jsonb numbers into
-- JavaScript numbers, so application-side hash reconstruction is not exact.
-- This RPC returns one boolean only and grants no corpus read or mutation
-- capability to browser roles.

create or replace function public.verify_textbook_system_grounding_package(
  target_certification_id uuid
)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $function$
  select exists (
    select 1
      from public.textbook_system_lesson_certifications header
      join public.textbook_editions edition
        on edition.id = header.edition_id
       and edition.rights_status = 'licensed'::public.textbook_rights_status
       and edition.active_ingestion_run_id = header.ingestion_run_id
      join public.textbook_lessons lesson
        on lesson.id = header.lesson_id
       and lesson.edition_id = header.edition_id
       and lesson.lesson_title = header.lesson_title
       and lesson.chapter_title is not distinct from header.chapter_title
       and lesson.lesson_code is not distinct from header.lesson_code
       and lesson.page_start = header.page_start
       and lesson.page_end = header.page_end
      join public.textbook_files file
        on file.id = header.file_id
       and file.edition_id = header.edition_id
       and file.current_ingestion_run_id = header.ingestion_run_id
      join public.textbook_ingestion_runs ingestion
        on ingestion.id = header.ingestion_run_id
       and ingestion.file_id = header.file_id
       and ingestion.status = 'completed'::public.textbook_ingestion_status
      join public.textbook_ai_preparation_runs preparation
        on preparation.id = header.preparation_run_id
       and preparation.edition_id = header.edition_id
       and preparation.file_id = header.file_id
       and preparation.ingestion_run_id = header.ingestion_run_id
       and preparation.status = 'completed'
       and preparation.normalization_version = 'sgk-ai-prep-v1'
       and preparation.source_revision = file.ai_source_revision
       and preparation.source_fingerprint = header.source_fingerprint
      join public.textbook_system_source_classifications classification
        on classification.edition_id = header.edition_id
       and classification.file_id = header.file_id
       and classification.ingestion_run_id = header.ingestion_run_id
       and classification.source_fingerprint = header.source_fingerprint
       and classification.source_kind = 'lesson_book'
       and classification.classification_version = header.certification_version
     where header.id = target_certification_id
       and header.status = 'certified'
       and header.certification_version = 'sgk-system-cert-v1'
       and header.capabilities = (
         select coalesce(pg_catalog.array_agg(distinct evidence.capability order by evidence.capability), '{}'::text[])
           from (
             select mapped.capability
               from public.textbook_system_certification_chunks mapped
              where mapped.certification_id = header.id
             union all
             select mapped.capability
               from public.textbook_system_certification_assets mapped
              where mapped.certification_id = header.id
           ) evidence
       )
       and 'text' = any(header.capabilities)
       and classification.classification_hash = pg_catalog.encode(extensions.digest(
         pg_catalog.convert_to(pg_catalog.jsonb_build_object(
           'version', 1,
           'editionId', classification.edition_id,
           'fileId', classification.file_id,
           'ingestionRunId', classification.ingestion_run_id,
           'sourceFingerprint', classification.source_fingerprint,
           'sourceKind', classification.source_kind,
           'reasonCode', classification.reason_code,
           'classificationVersion', classification.classification_version
         )::text, 'utf8'), 'sha256'), 'hex')
       and (select count(*) from public.textbook_system_certification_pages mapped
             where mapped.certification_id = header.id) = header.page_end - header.page_start + 1
       and (select count(*) from public.textbook_pages page
             where page.edition_id = header.edition_id
               and page.file_id = header.file_id
               and page.ingestion_run_id = header.ingestion_run_id
               and page.pdf_page_number between header.page_start and header.page_end)
           = header.page_end - header.page_start + 1
       and not exists (
         select 1
           from public.textbook_system_certification_pages mapped
           left join public.textbook_pages page
             on page.id = mapped.page_id
            and page.edition_id = header.edition_id
            and page.file_id = header.file_id
            and page.ingestion_run_id = header.ingestion_run_id
          where mapped.certification_id = header.id
            and (
              page.id is null
              or mapped.page_number <> page.pdf_page_number
              or mapped.page_number not between header.page_start and header.page_end
              or mapped.source_content_sha256 <> page.content_hash
              or mapped.render_image_sha256 is distinct from page.rendered_image_sha256
              or mapped.validation_version <> header.certification_version
              or mapped.capabilities is distinct from (
                select coalesce(pg_catalog.array_agg(distinct capability order by capability), '{}'::text[])
                  from unnest(mapped.capabilities) capability
              )
              or not (mapped.capabilities <@ header.capabilities)
              or mapped.page_validation_hash <> pg_catalog.encode(extensions.digest(
                pg_catalog.convert_to(pg_catalog.jsonb_build_object(
                  'version', 1,
                  'certificationId', mapped.certification_id,
                  'pageId', mapped.page_id,
                  'pageNumber', mapped.page_number,
                  'sourceContentSha256', mapped.source_content_sha256,
                  'renderImageSha256', mapped.render_image_sha256,
                  'textQuality', mapped.text_quality,
                  'ocrEngine', mapped.ocr_engine,
                  'ocrModelSha256', mapped.ocr_model_sha256,
                  'capabilities', mapped.capabilities,
                  'validationVersion', mapped.validation_version
                )::text, 'utf8'), 'sha256'), 'hex')
            )
       )
       and not exists (
         select 1
           from public.textbook_pages page
          where page.edition_id = header.edition_id
            and page.file_id = header.file_id
            and page.ingestion_run_id = header.ingestion_run_id
            and page.pdf_page_number between header.page_start and header.page_end
            and not exists (
              select 1
                from public.textbook_system_certification_pages mapped
               where mapped.certification_id = header.id
                 and mapped.page_id = page.id
                 and mapped.page_number = page.pdf_page_number
                 and mapped.source_content_sha256 = page.content_hash
                 and mapped.render_image_sha256 is not distinct from page.rendered_image_sha256
            )
       )
       and exists (
         select 1 from public.textbook_system_certification_chunks mapped
          where mapped.certification_id = header.id and mapped.capability = 'text'
       )
       and not exists (
         select 1
           from public.textbook_system_certification_chunks mapped
           left join public.textbook_ai_prepared_chunks chunk on chunk.id = mapped.prepared_chunk_id
           left join public.textbook_pages page on page.id = mapped.source_page_id
          where mapped.certification_id = header.id
            and (
              chunk.id is null or page.id is null
              or chunk.preparation_run_id <> header.preparation_run_id
              or chunk.source_page_id <> mapped.source_page_id
              or chunk.source_page_content_hash <> mapped.source_page_content_hash
              or page.edition_id <> header.edition_id
              or page.file_id <> header.file_id
              or page.ingestion_run_id <> header.ingestion_run_id
              or page.pdf_page_number <> chunk.pdf_page_number
              or page.pdf_page_number not between header.page_start and header.page_end
              or page.content_hash <> mapped.source_page_content_hash
              or chunk.source_char_start <> mapped.source_char_start
              or chunk.source_char_end <> mapped.source_char_end
              or chunk.content_hash <> mapped.content_hash
              or chunk.content_hash <> mapped.canonical_content_hash
              or chunk.quality_status <> mapped.quality_status
              or chunk.quality_reasons is distinct from mapped.quality_reasons
              or not chunk.retrieval_eligible
              or chunk.duplicate_of_chunk_index is not null
              or mapped.validation_version <> header.certification_version
              or exists (
                select 1 from unnest(chunk.quality_reasons) reason
                 where reason not in (
                   'formula_source_unreviewed','visual_source_unreviewed','soft_hyphen_removed',
                   'invisible_characters_removed','control_characters_removed'
                 )
              )
              or mapped.chunk_validation_hash <> pg_catalog.encode(extensions.digest(
                pg_catalog.convert_to(pg_catalog.jsonb_build_object(
                  'version', 1,
                  'certificationId', mapped.certification_id,
                  'preparedChunkId', mapped.prepared_chunk_id,
                  'sourcePageId', mapped.source_page_id,
                  'sourcePageContentHash', mapped.source_page_content_hash,
                  'evidenceKind', mapped.evidence_kind,
                  'sourceCharStart', mapped.source_char_start,
                  'sourceCharEnd', mapped.source_char_end,
                  'contentHash', mapped.content_hash,
                  'qualityStatus', mapped.quality_status,
                  'qualityReasons', mapped.quality_reasons,
                  'capability', mapped.capability,
                  'canonicalContentHash', mapped.canonical_content_hash,
                  'validationVersion', mapped.validation_version
                )::text, 'utf8'), 'sha256'), 'hex')
              or not exists (
                select 1 from public.textbook_system_certification_pages mapped_page
                 where mapped_page.certification_id = header.id
                   and mapped_page.page_id = mapped.source_page_id
                   and mapped.capability = any(mapped_page.capabilities)
              )
            )
       )
       and not exists (
         select 1
           from public.textbook_system_certification_chunks mapped_chunk
          where mapped_chunk.certification_id = header.id
            and mapped_chunk.capability <> 'text'
            and not exists (
              select 1 from public.textbook_system_certification_assets mapped_asset
               where mapped_asset.certification_id = header.id
                 and mapped_asset.source_page_id = mapped_chunk.source_page_id
                 and mapped_asset.capability = mapped_chunk.capability
                 and (
                   (mapped_chunk.capability = 'formula' and mapped_asset.evidence_kind = 'formula')
                   or (mapped_chunk.capability = 'table' and mapped_asset.evidence_kind = 'table')
                   or (mapped_chunk.capability = 'visual' and mapped_asset.evidence_kind in ('image','diagram','callout'))
                 )
            )
       )
       and not exists (
         select 1
           from public.textbook_system_certification_assets mapped
           left join public.textbook_machine_visual_validations validation
             on validation.id = mapped.machine_validation_id
           left join public.textbook_pages page on page.id = mapped.source_page_id
           left join public.textbook_assets source_asset on source_asset.id = mapped.source_asset_id
          where mapped.certification_id = header.id
            and (
              validation.id is null or page.id is null
              or validation.page_id <> mapped.source_page_id
              or validation.status <> 'verified'
              or page.edition_id <> header.edition_id
              or page.file_id <> header.file_id
              or page.ingestion_run_id <> header.ingestion_run_id
              or page.pdf_page_number not between header.page_start and header.page_end
              or validation.source_page_content_hash <> page.content_hash
              or validation.source_rendered_image_sha256 is distinct from page.rendered_image_sha256
              or mapped.source_page_content_hash <> page.content_hash
              or mapped.source_rendered_image_sha256 is distinct from page.rendered_image_sha256
              or mapped.validation_version <> header.certification_version
              or mapped.validation_hash <> validation.validation_hash
              or validation.validation_hash <> pg_catalog.encode(extensions.digest(
                pg_catalog.convert_to(pg_catalog.jsonb_build_object(
                  'version', 1,
                  'pageId', validation.page_id,
                  'validationVersion', validation.validation_version,
                  'sourcePageContentHash', validation.source_page_content_hash,
                  'sourceRenderedImageSha256', validation.source_rendered_image_sha256,
                  'status', validation.status,
                  'assets', validation.assets
                )::text, 'utf8'), 'sha256'), 'hex')
              or pg_catalog.jsonb_typeof(validation.assets -> mapped.validation_asset_index) <> 'object'
              or validation.assets -> mapped.validation_asset_index ->> 'assetType' <> mapped.evidence_kind
              or validation.assets -> mapped.validation_asset_index ->> 'text' <> mapped.source_text
              or validation.assets -> mapped.validation_asset_index -> 'bbox' <> mapped.bbox
              or case
                when pg_catalog.jsonb_typeof(validation.assets -> mapped.validation_asset_index -> 'confidence') = 'number'
                  then (validation.assets -> mapped.validation_asset_index ->> 'confidence')::numeric <> mapped.confidence
                else true
              end
              or validation.assets -> mapped.validation_asset_index -> 'modelHashes' <> mapped.model_hashes
              or validation.assets -> mapped.validation_asset_index ->> 'contentHash' <> mapped.asset_content_hash
              or mapped.asset_validation_hash <> pg_catalog.encode(extensions.digest(
                pg_catalog.convert_to(pg_catalog.jsonb_build_object(
                  'version', 1,
                  'certificationId', mapped.certification_id,
                  'sourcePageId', mapped.source_page_id,
                  'sourceAssetId', mapped.source_asset_id,
                  'machineValidationId', mapped.machine_validation_id,
                  'validationAssetIndex', mapped.validation_asset_index,
                  'evidenceKind', mapped.evidence_kind,
                  'sourcePageContentHash', mapped.source_page_content_hash,
                  'sourceRenderedImageSha256', mapped.source_rendered_image_sha256,
                  'sourceText', mapped.source_text,
                  'bbox', mapped.bbox,
                  'confidence', mapped.confidence,
                  'modelHashes', mapped.model_hashes,
                  'assetContentHash', mapped.asset_content_hash,
                  'capability', mapped.capability,
                  'validationVersion', mapped.validation_version,
                  'validationHash', mapped.validation_hash
                )::text, 'utf8'), 'sha256'), 'hex')
              or not exists (
                select 1 from public.textbook_system_certification_pages mapped_page
                 where mapped_page.certification_id = header.id
                   and mapped_page.page_id = mapped.source_page_id
                   and mapped.capability = any(mapped_page.capabilities)
              )
              or not (
                (mapped.capability = 'formula' and mapped.evidence_kind = 'formula')
                or (mapped.capability = 'table' and mapped.evidence_kind = 'table')
                or (mapped.capability = 'visual' and mapped.evidence_kind in ('image','diagram','callout'))
              )
              or (mapped.source_asset_id is not null and (
                source_asset.id is null
                or source_asset.page_id <> mapped.source_page_id
                or source_asset.asset_type <> mapped.evidence_kind
                or source_asset.content_hash <> mapped.asset_content_hash
              ))
            )
       )
       and not exists (
         select 1
           from public.textbook_system_certification_pages mapped_page
           cross join lateral unnest(mapped_page.capabilities) declared(capability)
          where mapped_page.certification_id = header.id
            and (
              (declared.capability = 'text' and not exists (
                select 1 from public.textbook_system_certification_chunks mapped_chunk
                 where mapped_chunk.certification_id = header.id
                   and mapped_chunk.source_page_id = mapped_page.page_id
                   and mapped_chunk.capability = 'text'
              ))
              or (declared.capability <> 'text' and not exists (
                select 1 from public.textbook_system_certification_assets mapped_asset
                 where mapped_asset.certification_id = header.id
                   and mapped_asset.source_page_id = mapped_page.page_id
                   and mapped_asset.capability = declared.capability
                   and (
                     (declared.capability = 'formula' and mapped_asset.evidence_kind = 'formula')
                     or (declared.capability = 'table' and mapped_asset.evidence_kind = 'table')
                     or (declared.capability = 'visual' and mapped_asset.evidence_kind in ('image','diagram','callout'))
                   )
              ))
            )
       )
       and header.certification_hash = pg_catalog.encode(extensions.digest(
         pg_catalog.convert_to(pg_catalog.jsonb_build_object(
           'version', 1,
           'id', header.id,
           'editionId', header.edition_id,
           'lessonId', header.lesson_id,
           'fileId', header.file_id,
           'ingestionRunId', header.ingestion_run_id,
           'preparationRunId', header.preparation_run_id,
           'lessonTitle', header.lesson_title,
           'chapterTitle', header.chapter_title,
           'lessonCode', header.lesson_code,
           'pageStart', header.page_start,
           'pageEnd', header.page_end,
           'certificationVersion', header.certification_version,
           'sourceFingerprint', header.source_fingerprint,
           'capabilities', header.capabilities,
           'qualityReport', header.quality_report,
           'pages', (
             select coalesce(pg_catalog.jsonb_agg(
               pg_catalog.to_jsonb(mapped) - 'certification_id'
               order by mapped.page_number, mapped.page_id
             ), '[]'::jsonb)
               from public.textbook_system_certification_pages mapped
              where mapped.certification_id = header.id
           ),
           'chunks', (
             select coalesce(pg_catalog.jsonb_agg(
               pg_catalog.to_jsonb(mapped) - 'certification_id'
               order by mapped.source_page_id, mapped.prepared_chunk_id
             ), '[]'::jsonb)
               from public.textbook_system_certification_chunks mapped
              where mapped.certification_id = header.id
           ),
           'assets', (
             select coalesce(pg_catalog.jsonb_agg(
               pg_catalog.to_jsonb(mapped) - 'certification_id'
               order by mapped.source_page_id, mapped.machine_validation_id, mapped.validation_asset_index
             ), '[]'::jsonb)
               from public.textbook_system_certification_assets mapped
              where mapped.certification_id = header.id
           )
         )::text, 'utf8'), 'sha256'), 'hex')
  );
$function$;

revoke all on function public.verify_textbook_system_grounding_package(uuid)
from public, anon, authenticated, service_role;
grant execute on function public.verify_textbook_system_grounding_package(uuid)
to service_role;

comment on function public.verify_textbook_system_grounding_package(uuid) is
  'Content-free exact-current and PostgreSQL-native hash verifier for one closed system grounding package.';

notify pgrst, 'reload schema';
