-- Content-free catalog authorities. Browser roles cannot call these functions;
-- the service role receives only package/lesson UUIDs after PostgreSQL-native
-- validation of the complete immutable source package.

create or replace function public.verify_textbook_human_grounding_package(
  target_publication_id uuid
)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $function$
  select exists (
    select 1
      from public.textbook_lesson_publications header
      join public.textbook_editions edition
        on edition.id = header.edition_id
       and edition.rights_status = 'licensed'::public.textbook_rights_status
       and edition.content_status = 'review'::public.textbook_content_status
       and edition.active_ingestion_run_id = header.ingestion_run_id
      join public.textbook_lessons lesson
        on lesson.id = header.lesson_id
       and lesson.edition_id = header.edition_id
       and lesson.lesson_title = header.lesson_title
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
       and ingestion.approved_at is not null
       and ingestion.approved_source_hash ~ '^[a-f0-9]{64}$'
      join public.textbook_lesson_scope_reviews scope_review
        on scope_review.edition_id = header.edition_id
       and scope_review.lesson_id = header.lesson_id
       and scope_review.file_id = header.file_id
       and scope_review.ingestion_run_id = header.ingestion_run_id
       and scope_review.lesson_title = lesson.lesson_title
       and scope_review.chapter_title is not distinct from lesson.chapter_title
       and scope_review.lesson_code is not distinct from lesson.lesson_code
       and scope_review.page_start = lesson.page_start
       and scope_review.page_end = lesson.page_end
       and scope_review.review_hash = header.lesson_scope_review_hash
     where header.id = target_publication_id
       and header.status = 'published'
       and header.published_at is not null
       and header.page_start >= 1
       and header.page_end >= header.page_start
       and scope_review.review_hash = pg_catalog.encode(extensions.digest(
         pg_catalog.convert_to(pg_catalog.jsonb_build_object(
           'version', 1,
           'editionId', scope_review.edition_id,
           'lessonId', scope_review.lesson_id,
           'fileId', scope_review.file_id,
           'ingestionRunId', scope_review.ingestion_run_id,
           'lessonTitle', scope_review.lesson_title,
           'chapterTitle', scope_review.chapter_title,
           'lessonCode', scope_review.lesson_code,
           'pageStart', scope_review.page_start,
           'pageEnd', scope_review.page_end
         )::text, 'utf8'), 'sha256'), 'hex')
       and header.source_fingerprint = pg_catalog.encode(extensions.digest(
         pg_catalog.convert_to(
           file.sha256 || '|' || ingestion.approved_source_hash || '|' || header.lesson_id::text
             || '|' || header.page_start::text || '|' || header.page_end::text
             || '|' || header.lesson_scope_review_hash,
           'utf8'
         ), 'sha256'), 'hex')
       and (select count(*) from public.textbook_lesson_publication_pages mapped
             where mapped.publication_id = header.id) = header.page_end - header.page_start + 1
       and (select count(*) from public.textbook_pages page
             where page.edition_id = header.edition_id
               and page.file_id = header.file_id
               and page.ingestion_run_id = header.ingestion_run_id
               and page.pdf_page_number between header.page_start and header.page_end)
           = header.page_end - header.page_start + 1
       and not exists (
         select 1
           from public.textbook_lesson_publication_pages mapped
           left join public.textbook_pages page
             on page.id = mapped.page_id
            and page.edition_id = header.edition_id
            and page.file_id = header.file_id
            and page.ingestion_run_id = header.ingestion_run_id
           left join public.textbook_page_asset_reviews page_review
             on page_review.page_id = mapped.page_id
          where mapped.publication_id = header.id
            and (
              page.id is null
              or page.pdf_page_number not between header.page_start and header.page_end
              or mapped.page_content_hash <> page.content_hash
              or mapped.rendered_image_sha256 is distinct from page.rendered_image_sha256
              or page_review.page_id is null
              or page_review.review_hash <> mapped.page_review_hash
              or page_review.reviewed_page_content_hash <> page.content_hash
              or page_review.reviewed_rendered_image_sha256 is distinct from page.rendered_image_sha256
              or page_review.reviewed_asset_count <> (
                select count(*)::integer from public.textbook_assets asset
                 where asset.page_id = page.id and asset.review_status = 'reviewed'
              )
              or page_review.review_hash <> pg_catalog.encode(extensions.digest(
                pg_catalog.convert_to(pg_catalog.jsonb_build_object(
                  'version', 1,
                  'pageId', page_review.page_id,
                  'pageContentHash', page_review.reviewed_page_content_hash,
                  'pageRenderedImageSha256', page_review.reviewed_rendered_image_sha256,
                  'assetCount', page_review.reviewed_asset_count
                )::text, 'utf8'), 'sha256'), 'hex')
            )
       )
       and not exists (
         select 1 from public.textbook_pages page
          where page.edition_id = header.edition_id
            and page.file_id = header.file_id
            and page.ingestion_run_id = header.ingestion_run_id
            and page.pdf_page_number between header.page_start and header.page_end
            and not exists (
              select 1 from public.textbook_lesson_publication_pages mapped
               where mapped.publication_id = header.id
                 and mapped.page_id = page.id
                 and mapped.page_content_hash = page.content_hash
                 and mapped.rendered_image_sha256 is not distinct from page.rendered_image_sha256
            )
       )
       -- Must match HUMAN_PUBLICATION_CHUNK_MAX in the Task 7 loader. This
       -- stays below PostgREST max_rows=1000 so the runtime can detect the
       -- lookahead row and hydrate every accepted mapping without truncation.
       and (select count(*) from public.textbook_lesson_publication_chunks mapped
             where mapped.publication_id = header.id) between 1 and 999
       and not exists (
         select 1
           from public.textbook_lesson_publication_chunks mapped
           left join public.textbook_chunks chunk on chunk.id = mapped.chunk_id
          where mapped.publication_id = header.id
            and (
              chunk.id is null
              or chunk.edition_id <> header.edition_id
              or chunk.ingestion_run_id <> header.ingestion_run_id
              or not chunk.published
              or chunk.page_start < header.page_start
              or chunk.page_end > header.page_end
              or chunk.page_end < chunk.page_start
              or chunk.content_hash <> mapped.chunk_content_hash
              or pg_catalog.jsonb_typeof(chunk.source_provenance) <> 'array'
              or pg_catalog.jsonb_array_length(chunk.source_provenance) = 0
              or mapped.source_page_id::text <> chunk.source_provenance -> 0 ->> 'pageId'
              or (select count(*) from pg_catalog.jsonb_array_elements(chunk.source_provenance))
                 <> (select count(distinct locator.value) from pg_catalog.jsonb_array_elements(chunk.source_provenance) locator)
              or exists (
                select 1
                  from pg_catalog.jsonb_array_elements(chunk.source_provenance) locator
                 where pg_catalog.jsonb_typeof(locator.value) <> 'object'
                    or pg_catalog.jsonb_typeof(locator.value -> 'pageId') <> 'string'
                    or pg_catalog.jsonb_typeof(locator.value -> 'pdfPageNumber') <> 'number'
                    or pg_catalog.jsonb_typeof(locator.value -> 'pageContentHash') <> 'string'
                    or not exists (
                      select 1
                        from public.textbook_lesson_publication_pages mapped_page
                        join public.textbook_pages page on page.id = mapped_page.page_id
                       where mapped_page.publication_id = header.id
                         and mapped_page.page_id::text = locator.value ->> 'pageId'
                         and page.edition_id = header.edition_id
                         and page.file_id = header.file_id
                         and page.ingestion_run_id = header.ingestion_run_id
                         and page.pdf_page_number::text = locator.value ->> 'pdfPageNumber'
                         and page.content_hash = locator.value ->> 'pageContentHash'
                         and mapped_page.page_content_hash = page.content_hash
                    )
              )
            )
       )
       and header.publication_hash = pg_catalog.encode(extensions.digest(
         pg_catalog.convert_to(pg_catalog.jsonb_build_object(
           'version', 2,
           'editionId', header.edition_id,
           'lessonId', header.lesson_id,
           'fileId', header.file_id,
           'ingestionRunId', header.ingestion_run_id,
           'lessonTitle', header.lesson_title,
           'pageStart', header.page_start,
           'pageEnd', header.page_end,
           'lessonScopeReviewHash', header.lesson_scope_review_hash,
           'sourceFingerprint', header.source_fingerprint,
           'pages', (
             select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'pageId', mapped.page_id,
               'pageContentHash', mapped.page_content_hash,
               'renderedImageSha256', mapped.rendered_image_sha256,
               'pageReviewHash', mapped.page_review_hash
             ) order by page.pdf_page_number, mapped.page_id), '[]'::jsonb)
               from public.textbook_lesson_publication_pages mapped
               join public.textbook_pages page on page.id = mapped.page_id
              where mapped.publication_id = header.id
           ),
           'chunks', (
             select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'chunkId', mapped.chunk_id,
               'sourcePageId', mapped.source_page_id,
               'chunkContentHash', mapped.chunk_content_hash
             ) order by chunk.chunk_index, mapped.chunk_id), '[]'::jsonb)
               from public.textbook_lesson_publication_chunks mapped
               join public.textbook_chunks chunk on chunk.id = mapped.chunk_id
              where mapped.publication_id = header.id
           )
         )::text, 'utf8'), 'sha256'), 'hex')
  );
$function$;

create or replace function public.list_valid_textbook_human_grounding_packages(
  target_publication_ids uuid[]
)
returns table(package_id uuid, lesson_id uuid)
language sql
stable
security invoker
set search_path = ''
as $function$
  select distinct header.id, header.lesson_id
    from unnest(coalesce(target_publication_ids, '{}'::uuid[])) requested(id)
    join public.textbook_lesson_publications header on header.id = requested.id
   where pg_catalog.cardinality(target_publication_ids) between 1 and 999
     and public.verify_textbook_human_grounding_package(header.id)
   order by header.lesson_id, header.id;
$function$;

create or replace function public.list_valid_textbook_system_grounding_packages(
  target_certification_ids uuid[]
)
returns table(package_id uuid, lesson_id uuid)
language sql
stable
security invoker
set search_path = ''
as $function$
  select distinct header.id, header.lesson_id
    from unnest(coalesce(target_certification_ids, '{}'::uuid[])) requested(id)
    join public.textbook_system_lesson_certifications header on header.id = requested.id
   where pg_catalog.cardinality(target_certification_ids) between 1 and 999
     and public.verify_textbook_system_grounding_package(header.id)
   order by header.lesson_id, header.id;
$function$;

revoke all on function public.verify_textbook_human_grounding_package(uuid),
  public.list_valid_textbook_human_grounding_packages(uuid[]),
  public.list_valid_textbook_system_grounding_packages(uuid[])
from public, anon, authenticated, service_role;
grant execute on function public.verify_textbook_human_grounding_package(uuid),
  public.list_valid_textbook_human_grounding_packages(uuid[]),
  public.list_valid_textbook_system_grounding_packages(uuid[])
to service_role;

comment on function public.verify_textbook_human_grounding_package(uuid) is
  'Content-free exact-current validator for one closed human grounding package.';
comment on function public.list_valid_textbook_human_grounding_packages(uuid[]) is
  'Bounded content-free list of exact-current human package and lesson UUIDs.';
comment on function public.list_valid_textbook_system_grounding_packages(uuid[]) is
  'Bounded content-free list delegating exact-current validation to the 0056 system verifier.';

notify pgrst, 'reload schema';
