-- Bind native OCR catalog locators to an exact prepared render or to an
-- exact source-PDF render produced by a pinned local open-source renderer.
-- Hashes and identities only; no image or OCR text is stored.

alter table private.textbook_system_catalog_entries
  add column if not exists locator_render_source text,
  add column if not exists locator_render_sha256 text,
  add column if not exists renderer_version_hash text;

do $migration$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
     where conrelid = 'private.textbook_system_catalog_entries'::regclass
       and conname = 'textbook_system_catalog_entries_render_source_check'
  ) then
    alter table private.textbook_system_catalog_entries
      add constraint textbook_system_catalog_entries_render_source_check
      check (locator_render_source is null or locator_render_source in ('prepared_page','local_source_pdf'))
      not valid;
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint
     where conrelid = 'private.textbook_system_catalog_entries'::regclass
       and conname = 'textbook_system_catalog_entries_render_sha_check'
  ) then
    alter table private.textbook_system_catalog_entries
      add constraint textbook_system_catalog_entries_render_sha_check
      check (locator_render_sha256 is null or locator_render_sha256 ~ '^[a-f0-9]{64}$')
      not valid;
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint
     where conrelid = 'private.textbook_system_catalog_entries'::regclass
       and conname = 'textbook_system_catalog_entries_renderer_hash_check'
  ) then
    alter table private.textbook_system_catalog_entries
      add constraint textbook_system_catalog_entries_renderer_hash_check
      check (renderer_version_hash is null or renderer_version_hash ~ '^[a-f0-9]{64}$')
      not valid;
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint
     where conrelid = 'private.textbook_system_catalog_entries'::regclass
       and conname = 'textbook_system_catalog_entries_render_provenance_check'
  ) then
    alter table private.textbook_system_catalog_entries
      add constraint textbook_system_catalog_entries_render_provenance_check
      check (
        (locator_kind like 'pdf_text_%'
          and locator_render_source is null
          and locator_render_sha256 is null
          and renderer_version_hash is null)
        or
        (locator_kind like 'native_ocr_%'
          and locator_render_source = 'prepared_page'
          and locator_render_sha256 is not null
          and renderer_version_hash is null)
        or
        (locator_kind like 'native_ocr_%'
          and locator_render_source = 'local_source_pdf'
          and locator_render_sha256 is not null
          and renderer_version_hash is not null)
      ) not valid;
  end if;
end
$migration$;

create or replace function private.enforce_textbook_system_catalog_entry()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare
  current_scope record;
begin
  if tg_op <> 'INSERT' then
    raise exception 'textbook_system_catalog_entry_immutable';
  end if;

  select file.sha256 as file_sha256,
         lesson.page_start, lesson.page_end,
         page.id as page_id, page.pdf_page_number, page.content_hash,
         page.rendered_image_sha256
    into current_scope
    from public.textbook_editions edition
    join public.textbook_files file
      on file.id = new.file_id and file.edition_id = edition.id
    join public.textbook_ingestion_runs ingestion
      on ingestion.id = new.ingestion_run_id and ingestion.file_id = file.id
    join public.textbook_ai_preparation_runs preparation
      on preparation.id = new.preparation_run_id
     and preparation.edition_id = edition.id
     and preparation.file_id = file.id
     and preparation.ingestion_run_id = ingestion.id
    join public.textbook_lessons lesson
      on lesson.id = new.lesson_id and lesson.edition_id = edition.id
    join public.textbook_pages page
      on page.id = new.locator_page_id
     and page.edition_id = edition.id
     and page.file_id = file.id
     and page.ingestion_run_id = ingestion.id
    join public.textbook_system_source_classifications classification
      on classification.edition_id = edition.id
     and classification.file_id = file.id
     and classification.ingestion_run_id = ingestion.id
     and classification.source_fingerprint = new.source_fingerprint
     and classification.source_kind = 'lesson_book'
     and classification.classification_version = 'sgk-system-cert-v1'
   where edition.id = new.edition_id
     and private.textbook_system_certification_source_is_eligible(
       edition.id, file.id, ingestion.id, preparation.id, new.source_fingerprint
     )
   for share of edition, file, ingestion, preparation, lesson, page, classification;

  if not found then
    raise exception 'textbook_system_catalog_entry_scope_invalid';
  end if;
  if current_scope.file_sha256 <> new.source_file_sha256
     or current_scope.page_id <> new.locator_page_id
     or current_scope.pdf_page_number <> new.locator_page_number
     or current_scope.content_hash <> new.locator_page_content_hash
     or current_scope.page_start <> new.page_start
     or current_scope.page_end <> new.page_end
     or new.locator_page_number <> new.page_start then
    raise exception 'textbook_system_catalog_entry_identity_invalid';
  end if;
  if new.locator_render_source = 'prepared_page'
     and current_scope.rendered_image_sha256 is distinct from new.locator_render_sha256 then
    raise exception 'textbook_system_catalog_entry_prepared_render_invalid';
  end if;

  new.catalog_entry_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(pg_catalog.jsonb_build_object(
      'version', 2,
      'editionId', new.edition_id,
      'fileId', new.file_id,
      'ingestionRunId', new.ingestion_run_id,
      'preparationRunId', new.preparation_run_id,
      'lessonId', new.lesson_id,
      'sourceFingerprint', new.source_fingerprint,
      'sourceFileSha256', new.source_file_sha256,
      'locatorKind', new.locator_kind,
      'locatorPageId', new.locator_page_id,
      'locatorPageNumber', new.locator_page_number,
      'locatorPageContentHash', new.locator_page_content_hash,
      'pageStart', new.page_start,
      'pageEnd', new.page_end,
      'extractorVersionHash', new.extractor_version_hash,
      'ocrModelSha256', new.ocr_model_sha256,
      'resultHash', new.result_hash,
      'locatorRenderSource', new.locator_render_source,
      'locatorRenderSha256', new.locator_render_sha256,
      'rendererVersionHash', new.renderer_version_hash,
      'catalogVersion', new.catalog_version
    )::text, 'utf8'), 'sha256'), 'hex');
  return new;
end
$function$;

revoke all on table private.textbook_system_catalog_entries
from public, anon, authenticated, service_role;
revoke all on function private.enforce_textbook_system_catalog_entry()
from public, anon, authenticated, service_role;

comment on column private.textbook_system_catalog_entries.locator_render_source is
  'Content-free origin of the exact native OCR locator render.';
comment on column private.textbook_system_catalog_entries.locator_render_sha256 is
  'SHA-256 of the exact native OCR locator image; image bytes are never persisted here.';
comment on column private.textbook_system_catalog_entries.renderer_version_hash is
  'Pinned pdfinfo plus pdftocairo command/version hash for local source-PDF renders.';

notify pgrst, 'reload schema';
