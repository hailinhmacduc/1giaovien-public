-- Private, immutable provenance for deterministic open-source catalog
-- remediation. It contains identities and hashes only, never SGK source text.

create table if not exists private.textbook_system_catalog_entries (
  id uuid primary key default extensions.gen_random_uuid(),
  edition_id uuid not null references public.textbook_editions(id) on delete restrict,
  file_id uuid not null references public.textbook_files(id) on delete restrict,
  ingestion_run_id uuid not null references public.textbook_ingestion_runs(id) on delete restrict,
  preparation_run_id uuid not null references public.textbook_ai_preparation_runs(id) on delete restrict,
  lesson_id uuid not null references public.textbook_lessons(id) on delete restrict,
  source_fingerprint text not null check (source_fingerprint ~ '^[a-f0-9]{64}$'),
  source_file_sha256 text not null check (source_file_sha256 ~ '^[a-f0-9]{64}$'),
  locator_kind text not null check (locator_kind in (
    'pdf_text_heading','pdf_text_accentless_heading','native_ocr_heading',
    'native_ocr_accentless_heading','pdf_text_toc','pdf_text_accentless_toc',
    'native_ocr_toc','native_ocr_accentless_toc'
  )),
  locator_page_id uuid not null references public.textbook_pages(id) on delete restrict,
  locator_page_number integer not null check (locator_page_number >= 1),
  locator_page_content_hash text not null check (locator_page_content_hash ~ '^[a-f0-9]{64}$'),
  page_start integer not null check (page_start >= 1),
  page_end integer not null check (page_end >= page_start),
  extractor_version_hash text not null check (extractor_version_hash ~ '^[a-f0-9]{64}$'),
  ocr_model_sha256 text not null check (ocr_model_sha256 ~ '^[a-f0-9]{64}$'),
  result_hash text not null check (result_hash ~ '^[a-f0-9]{64}$'),
  catalog_version text not null check (catalog_version = 'sgk-system-catalog-v1'),
  catalog_entry_hash text not null check (catalog_entry_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  unique (lesson_id, ingestion_run_id, preparation_run_id, catalog_version)
);

create index if not exists textbook_system_catalog_entries_source_idx
  on private.textbook_system_catalog_entries (edition_id, file_id, ingestion_run_id, preparation_run_id);
create index if not exists textbook_system_catalog_entries_locator_page_idx
  on private.textbook_system_catalog_entries (locator_page_id);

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
         page.id as page_id, page.pdf_page_number, page.content_hash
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

  new.catalog_entry_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(pg_catalog.jsonb_build_object(
      'version', 1,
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
      'catalogVersion', new.catalog_version
    )::text, 'utf8'), 'sha256'), 'hex');
  return new;
end
$function$;

drop trigger if exists z_textbook_system_catalog_entries_integrity
  on private.textbook_system_catalog_entries;
create trigger z_textbook_system_catalog_entries_integrity
before insert or update or delete on private.textbook_system_catalog_entries
for each row execute function private.enforce_textbook_system_catalog_entry();

revoke all on table private.textbook_system_catalog_entries
from public, anon, authenticated, service_role;
revoke all on function private.enforce_textbook_system_catalog_entry()
from public, anon, authenticated, service_role;

comment on table private.textbook_system_catalog_entries is
  'Content-free immutable source and tool provenance for deterministic system-only lesson catalog remediation.';
comment on function private.enforce_textbook_system_catalog_entry() is
  'Fail-closed current-source and lesson-range authority for private catalog provenance.';

notify pgrst, 'reload schema';
