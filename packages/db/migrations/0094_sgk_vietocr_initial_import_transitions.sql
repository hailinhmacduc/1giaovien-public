-- Exact state transitions for first-time VietOCR sources after OCR persistence.

create or replace function private.mark_textbook_vietocr_initial_prepared(
  requested_import_id uuid,
  requested_preparation_run_id uuid
)
returns table(edition_id uuid,file_id uuid,ingestion_run_id uuid,preparation_run_id uuid)
language plpgsql
security definer
set search_path = ''
as $function$
declare candidate private.textbook_vietocr_initial_imports%rowtype;
begin
  select row.* into candidate from private.textbook_vietocr_initial_imports row
   where row.id=requested_import_id for update;
  if not found or candidate.state <> 'ingested' or candidate.preparation_run_id is not null then
    raise exception 'textbook_vietocr_initial_prepare_state_invalid';
  end if;
  if not exists (
    select 1 from public.textbook_ai_preparation_runs preparation
     join public.textbook_files file on file.id=preparation.file_id
    where preparation.id=requested_preparation_run_id
      and preparation.edition_id=candidate.edition_id
      and preparation.file_id=candidate.file_id
      and preparation.ingestion_run_id=candidate.ingestion_run_id
      and preparation.status='completed' and preparation.completed_at is not null
      and preparation.normalization_version='sgk-ai-prep-v1'
      and preparation.source_revision=file.ai_source_revision
      and preparation.source_fingerprint=private.textbook_ai_preparation_revision_fingerprint(
        candidate.file_id,candidate.ingestion_run_id,file.ai_source_revision
      )
  ) then raise exception 'textbook_vietocr_initial_prepare_fence_failed'; end if;
  update private.textbook_vietocr_initial_imports
     set preparation_run_id=requested_preparation_run_id,state='prepared',updated_at=statement_timestamp()
   where id=requested_import_id;
  return query select candidate.edition_id,candidate.file_id,candidate.ingestion_run_id,
    requested_preparation_run_id;
end
$function$;

create or replace function private.mark_textbook_vietocr_initial_cataloged(requested_import_id uuid)
returns table(lesson_count integer)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  candidate private.textbook_vietocr_initial_imports%rowtype;
  lessons integer;
begin
  select row.* into candidate from private.textbook_vietocr_initial_imports row
   where row.id=requested_import_id for update;
  if not found or candidate.state <> 'prepared' or candidate.preparation_run_id is null then
    raise exception 'textbook_vietocr_initial_catalog_state_invalid';
  end if;
  select count(*)::int into lessons
    from public.textbook_lessons lesson
    join public.textbook_files file on file.id=candidate.file_id
   where lesson.edition_id=candidate.edition_id
     and lesson.page_start is not null and lesson.page_end is not null
     and lesson.page_start>=1 and lesson.page_end>=lesson.page_start
     and lesson.page_end<=file.page_count;
  if lessons < 1 or exists (
    select 1 from public.textbook_lessons lesson
     where lesson.edition_id=candidate.edition_id
       and (lesson.page_start is null or lesson.page_end is null)
  ) or not exists (
    select 1 from public.textbook_system_source_classifications classification
    join public.textbook_ai_preparation_runs preparation
      on preparation.id=candidate.preparation_run_id
   where classification.edition_id=candidate.edition_id
     and classification.file_id=candidate.file_id
     and classification.ingestion_run_id=candidate.ingestion_run_id
     and classification.source_fingerprint=preparation.source_fingerprint
     and classification.source_kind='lesson_book'
     and classification.classification_version='sgk-system-cert-v1'
  ) then raise exception 'textbook_vietocr_initial_catalog_fence_failed'; end if;
  update private.textbook_vietocr_initial_imports
     set state='cataloged',lesson_count=lessons,updated_at=statement_timestamp()
   where id=requested_import_id;
  return query select lessons;
end
$function$;

create or replace function private.mark_textbook_vietocr_initial_certifying(requested_import_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  update private.textbook_vietocr_initial_imports
     set state='certifying',updated_at=statement_timestamp()
   where id=requested_import_id and state='cataloged' and lesson_count>0
     and preparation_run_id is not null;
  if not found then raise exception 'textbook_vietocr_initial_certifying_fence_failed'; end if;
end
$function$;

revoke all on function private.mark_textbook_vietocr_initial_prepared(uuid,uuid)
from public,anon,authenticated;
revoke all on function private.mark_textbook_vietocr_initial_cataloged(uuid)
from public,anon,authenticated;
revoke all on function private.mark_textbook_vietocr_initial_certifying(uuid)
from public,anon,authenticated;
grant execute on function private.mark_textbook_vietocr_initial_prepared(uuid,uuid) to service_role;
grant execute on function private.mark_textbook_vietocr_initial_cataloged(uuid) to service_role;
grant execute on function private.mark_textbook_vietocr_initial_certifying(uuid) to service_role;

notify pgrst, 'reload schema';
