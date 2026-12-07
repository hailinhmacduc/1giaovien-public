-- Record additive, content-free v3 revalidation for legacy VietOCR catalog
-- entries. Existing immutable v2 provenance is never rewritten.

create table private.textbook_vietocr_catalog_revalidations (
  id uuid primary key default extensions.gen_random_uuid(),
  catalog_entry_id uuid not null unique
    references private.textbook_system_catalog_entries(id) on delete restrict,
  edition_id uuid not null references public.textbook_editions(id) on delete restrict,
  file_id uuid not null references public.textbook_files(id) on delete restrict,
  ingestion_run_id uuid not null references public.textbook_ingestion_runs(id) on delete restrict,
  preparation_run_id uuid not null references public.textbook_ai_preparation_runs(id) on delete restrict,
  lesson_id uuid not null references public.textbook_lessons(id) on delete restrict,
  locator_page_id uuid not null references public.textbook_pages(id) on delete restrict,
  locator_page_content_hash text not null check (locator_page_content_hash ~ '^[a-f0-9]{64}$'),
  source_file_sha256 text not null check (source_file_sha256 ~ '^[a-f0-9]{64}$'),
  prior_extractor_version_hash text not null check (
    prior_extractor_version_hash = 'c5335ac25978032e79e6cb35dd86095019d9054809ebd1ad2c04a5aeb0b70d6f'
  ),
  verifier_version_hash text not null check (
    verifier_version_hash = '5d7755803fd93f2840bd1ff6e132eade9fabf942dd764d147636285237a782bb'
  ),
  revalidation_hash text not null check (revalidation_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  unique (lesson_id, ingestion_run_id, preparation_run_id, verifier_version_hash)
);

create or replace function private.enforce_textbook_vietocr_catalog_revalidation()
returns trigger
language plpgsql
set search_path=''
as $function$
declare current_scope record;
begin
  if tg_op <> 'INSERT' then
    raise exception 'textbook_vietocr_catalog_revalidation_immutable';
  end if;
  select entry.edition_id,entry.file_id,entry.ingestion_run_id,entry.preparation_run_id,
         entry.lesson_id,entry.locator_page_id,entry.locator_page_content_hash,
         entry.source_file_sha256,entry.extractor_version_hash,entry.catalog_entry_hash,
         entry.locator_kind,entry.locator_render_source,
         page.content_hash as current_page_content_hash,
         lesson.page_start,lesson.page_end,entry.page_start as entry_page_start,
         entry.page_end as entry_page_end
    into current_scope
    from private.textbook_system_catalog_entries entry
    join public.textbook_pages page on page.id=entry.locator_page_id
    join public.textbook_lessons lesson on lesson.id=entry.lesson_id
   where entry.id=new.catalog_entry_id
   for share of entry,page,lesson;
  if not found
    or current_scope.edition_id<>new.edition_id
    or current_scope.file_id<>new.file_id
    or current_scope.ingestion_run_id<>new.ingestion_run_id
    or current_scope.preparation_run_id<>new.preparation_run_id
    or current_scope.lesson_id<>new.lesson_id
    or current_scope.locator_page_id<>new.locator_page_id
    or current_scope.locator_page_content_hash<>new.locator_page_content_hash
    or current_scope.current_page_content_hash<>new.locator_page_content_hash
    or current_scope.source_file_sha256<>new.source_file_sha256
    or current_scope.extractor_version_hash<>new.prior_extractor_version_hash
    or current_scope.locator_kind<>'native_ocr_heading'
    or current_scope.locator_render_source<>'local_source_pdf'
    or current_scope.page_start<>current_scope.entry_page_start
    or current_scope.page_end<>current_scope.entry_page_end then
    raise exception 'textbook_vietocr_catalog_revalidation_identity_invalid';
  end if;
  new.revalidation_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(pg_catalog.jsonb_build_object(
      'version',1,
      'catalogEntryId',new.catalog_entry_id,
      'catalogEntryHash',current_scope.catalog_entry_hash,
      'editionId',new.edition_id,
      'fileId',new.file_id,
      'ingestionRunId',new.ingestion_run_id,
      'preparationRunId',new.preparation_run_id,
      'lessonId',new.lesson_id,
      'locatorPageId',new.locator_page_id,
      'locatorPageContentHash',new.locator_page_content_hash,
      'sourceFileSha256',new.source_file_sha256,
      'priorExtractorVersionHash',new.prior_extractor_version_hash,
      'verifierVersionHash',new.verifier_version_hash
    )::text,'utf8'),'sha256'),'hex');
  return new;
end
$function$;

create trigger z_textbook_vietocr_catalog_revalidation_integrity
before insert or update or delete on private.textbook_vietocr_catalog_revalidations
for each row execute function private.enforce_textbook_vietocr_catalog_revalidation();

revoke all on table private.textbook_vietocr_catalog_revalidations
from public,anon,authenticated,service_role,sgk_vietocr_operator;
revoke all on function private.enforce_textbook_vietocr_catalog_revalidation()
from public,anon,authenticated,service_role,sgk_vietocr_operator;
grant select,insert on table private.textbook_vietocr_catalog_revalidations
to postgres;

notify pgrst,'reload schema';
