-- Certification workers normally accept only the active source. A blue/green
-- VietOCR operator may process one exact registered candidate by setting a
-- session-local candidate UUID. Ordinary API/RPC sessions do not set it, so
-- candidates remain unservable until activation changes the edition pointer.

create or replace function private.textbook_system_certification_source_is_current(
  requested_edition_id uuid,
  requested_lesson_id uuid,
  requested_file_id uuid,
  requested_ingestion_run_id uuid,
  requested_preparation_run_id uuid,
  requested_source_fingerprint text,
  requested_certification_version text
)
returns boolean
language sql
stable
set search_path = ''
as $function$
  with operator as (
    select case
      when coalesce(pg_catalog.current_setting(
        'app.vietocr_candidate_certification_id', true
      ), '') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then pg_catalog.current_setting(
        'app.vietocr_candidate_certification_id', true
      )::uuid
      else null::uuid
    end as candidate_id
  )
  select (
    private.textbook_system_certification_source_is_eligible(
      requested_edition_id, requested_file_id, requested_ingestion_run_id,
      requested_preparation_run_id, requested_source_fingerprint
    ) and exists (
      select 1
        from public.textbook_lessons lesson
        join public.textbook_system_source_classifications classification
          on classification.edition_id = lesson.edition_id
         and classification.file_id = requested_file_id
         and classification.ingestion_run_id = requested_ingestion_run_id
         and classification.source_fingerprint = requested_source_fingerprint
         and classification.classification_version = requested_certification_version
         and classification.source_kind = 'lesson_book'
       where lesson.id = requested_lesson_id
         and lesson.edition_id = requested_edition_id
    )
  ) or exists (
    select 1
      from operator
      join private.textbook_vietocr_candidate_generations candidate
        on candidate.id = operator.candidate_id
     where operator.candidate_id is not null
       and candidate.edition_id = requested_edition_id
       and candidate.candidate_file_id = requested_file_id
       and candidate.candidate_ingestion_run_id = requested_ingestion_run_id
       and candidate.candidate_preparation_run_id = requested_preparation_run_id
       and candidate.state in ('prepared','certifying','ready','active')
       and private.textbook_system_certification_source_is_certifiable(
         requested_edition_id, requested_file_id, requested_ingestion_run_id,
         requested_preparation_run_id, requested_source_fingerprint
       )
       and exists (
         select 1
           from public.textbook_lessons lesson
           join public.textbook_system_source_classifications classification
             on classification.edition_id = lesson.edition_id
            and classification.file_id = requested_file_id
            and classification.ingestion_run_id = requested_ingestion_run_id
            and classification.source_fingerprint = requested_source_fingerprint
            and classification.classification_version = requested_certification_version
            and classification.source_kind = 'lesson_book'
          where lesson.id = requested_lesson_id
            and lesson.edition_id = requested_edition_id
       )
  );
$function$;

revoke all on function private.textbook_system_certification_source_is_current(
  uuid,uuid,uuid,uuid,uuid,text,text
) from public, anon, authenticated;
grant execute on function private.textbook_system_certification_source_is_current(
  uuid,uuid,uuid,uuid,uuid,text,text
) to service_role;

comment on function private.textbook_system_certification_source_is_current(
  uuid,uuid,uuid,uuid,uuid,text,text
) is 'Current serving authority, plus one exact session-scoped VietOCR candidate for offline certification only.';

notify pgrst, 'reload schema';
