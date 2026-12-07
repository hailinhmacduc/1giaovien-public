-- System certification is an independent, machine-verifiable publication
-- boundary. It may use the active structure-review source without mutating or
-- impersonating human approval, but only while an exact completed preparation
-- snapshot remains current.

create or replace function private.textbook_system_certification_source_is_eligible(
  requested_edition_id uuid,
  requested_file_id uuid,
  requested_ingestion_run_id uuid,
  requested_preparation_run_id uuid,
  requested_source_fingerprint text
)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1
      from public.textbook_editions edition
      join public.textbook_files file
        on file.id = requested_file_id and file.edition_id = edition.id
      join public.textbook_ingestion_runs ingestion
        on ingestion.id = requested_ingestion_run_id and ingestion.file_id = file.id
      join public.textbook_ai_preparation_runs preparation
        on preparation.id = requested_preparation_run_id
       and preparation.edition_id = edition.id
       and preparation.file_id = file.id
       and preparation.ingestion_run_id = ingestion.id
     where edition.id = requested_edition_id
       and edition.rights_status = 'licensed'::public.textbook_rights_status
       and edition.active_ingestion_run_id = ingestion.id
       and file.current_ingestion_run_id = ingestion.id
       and (
         (edition.content_status = 'processing'::public.textbook_content_status
           and ingestion.status = 'review'::public.textbook_ingestion_status
           and ingestion.stage = 'structure_review')
         or
         (edition.content_status = 'review'::public.textbook_content_status
           and ingestion.status = 'completed'::public.textbook_ingestion_status
           and ingestion.stage = 'completed')
       )
       and preparation.status = 'completed'
       and preparation.completed_at is not null
       and preparation.normalization_version = 'sgk-ai-prep-v1'
       and preparation.source_revision = file.ai_source_revision
       and preparation.source_fingerprint = requested_source_fingerprint
       and preparation.source_fingerprint = private.textbook_ai_preparation_revision_fingerprint(
         file.id, ingestion.id, file.ai_source_revision
       )
       and not exists (
         select 1
           from public.textbook_ai_prepared_chunks chunk
           left join public.textbook_pages page
             on page.id = chunk.source_page_id
            and page.edition_id = edition.id
            and page.file_id = file.id
            and page.ingestion_run_id = ingestion.id
          where chunk.preparation_run_id = preparation.id
            and (
              page.id is null
              or chunk.pdf_page_number <> page.pdf_page_number
              or chunk.source_page_content_hash <> page.content_hash
              or chunk.source_char_end > pg_catalog.char_length(page.raw_text)
              or pg_catalog.substr(
                page.raw_text,
                chunk.source_char_start + 1,
                chunk.source_char_end - chunk.source_char_start
              ) is distinct from chunk.source_text
              or chunk.content_hash <> pg_catalog.encode(extensions.digest(
                pg_catalog.convert_to(chunk.content, 'utf8'), 'sha256'
              ), 'hex')
            )
       )
  );
$$;

revoke all on function private.textbook_system_certification_source_is_eligible(
  uuid, uuid, uuid, uuid, text
) from public, anon, authenticated, service_role;
grant execute on function private.textbook_system_certification_source_is_eligible(
  uuid, uuid, uuid, uuid, text
) to service_role;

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
as $$
  select private.textbook_system_certification_source_is_eligible(
    requested_edition_id,
    requested_file_id,
    requested_ingestion_run_id,
    requested_preparation_run_id,
    requested_source_fingerprint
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
  );
$$;

revoke all on function private.textbook_system_certification_source_is_current(
  uuid, uuid, uuid, uuid, uuid, text, text
) from public, anon, authenticated, service_role;
grant execute on function private.textbook_system_certification_source_is_current(
  uuid, uuid, uuid, uuid, uuid, text, text
) to service_role;

-- Preserve the reviewed trigger body byte-for-byte apart from replacing its
-- two duplicated lifecycle predicates with the single eligibility authority.
do $migration$
declare
  definition text;
  previous_definition text;
  classification_old text := $old$and file.current_ingestion_run_id = ingestion.id
         and ingestion.status = 'completed'::public.textbook_ingestion_status
         and preparation.status = 'completed'
         and preparation.normalization_version = 'sgk-ai-prep-v1'
         and preparation.source_revision = file.ai_source_revision
       for share of edition, file, ingestion, preparation$old$;
  classification_new text := $new$and file.current_ingestion_run_id = ingestion.id
         and private.textbook_system_certification_source_is_eligible(
           edition.id, file.id, ingestion.id, preparation.id, new.source_fingerprint
         )
       for share of edition, file, ingestion, preparation$new$;
  header_old text := $old$and file.current_ingestion_run_id = ingestion.id
       and ingestion.status = 'completed'::public.textbook_ingestion_status
       and preparation.status = 'completed'
       and preparation.normalization_version = 'sgk-ai-prep-v1'
       and preparation.source_revision = file.ai_source_revision
     for share of edition, lesson, file, ingestion, preparation$old$;
  header_new text := $new$and file.current_ingestion_run_id = ingestion.id
       and private.textbook_system_certification_source_is_eligible(
         edition.id, file.id, ingestion.id, new.preparation_run_id, preparation.source_fingerprint
       )
     for share of edition, lesson, file, ingestion, preparation$new$;
begin
  definition := pg_catalog.pg_get_functiondef(
    'private.enforce_textbook_system_certification()'::pg_catalog.regprocedure
  );
  previous_definition := definition;
  definition := pg_catalog.replace(definition, classification_old, classification_new);
  if definition = previous_definition and pg_catalog.strpos(definition, classification_new) = 0 then
    raise exception 'sgk_system_source_eligibility_classification_trigger_patch_failed';
  end if;
  previous_definition := definition;
  definition := pg_catalog.replace(definition, header_old, header_new);
  if definition = previous_definition and pg_catalog.strpos(definition, header_new) = 0 then
    raise exception 'sgk_system_source_eligibility_header_trigger_patch_failed';
  end if;
  execute definition;
end
$migration$;

-- The public verifier remains SECURITY INVOKER and service-role only. Replace
-- its completed-only join with the same source-current authority.
do $migration$
declare
  definition text;
  previous_definition text;
  join_old text := $old$join public.textbook_ingestion_runs ingestion
        on ingestion.id = header.ingestion_run_id
       and ingestion.file_id = header.file_id
       and ingestion.status = 'completed'::public.textbook_ingestion_status$old$;
  join_new text := $new$join public.textbook_ingestion_runs ingestion
        on ingestion.id = header.ingestion_run_id
       and ingestion.file_id = header.file_id$new$;
  where_old text := $old$and header.certification_version = 'sgk-system-cert-v1'
       and header.capabilities =$old$;
  where_new text := $new$and header.certification_version = 'sgk-system-cert-v1'
       and private.textbook_system_certification_source_is_current(
         header.edition_id, header.lesson_id, header.file_id, header.ingestion_run_id,
         header.preparation_run_id, header.source_fingerprint, header.certification_version
       )
       and header.capabilities =$new$;
begin
  definition := pg_catalog.pg_get_functiondef(
    'public.verify_textbook_system_grounding_package(uuid)'::pg_catalog.regprocedure
  );
  previous_definition := definition;
  definition := pg_catalog.replace(definition, join_old, join_new);
  if definition = previous_definition and pg_catalog.strpos(definition, join_new) = 0 then
    raise exception 'sgk_system_source_eligibility_verifier_join_patch_failed';
  end if;
  previous_definition := definition;
  definition := pg_catalog.replace(definition, where_old, where_new);
  if definition = previous_definition and pg_catalog.strpos(definition, where_new) = 0 then
    raise exception 'sgk_system_source_eligibility_verifier_scope_patch_failed';
  end if;
  execute definition;
end
$migration$;

revoke all on function private.enforce_textbook_system_certification()
from public, anon, authenticated, service_role;
revoke all on function public.verify_textbook_system_grounding_package(uuid)
from public, anon, authenticated, service_role;
grant execute on function public.verify_textbook_system_grounding_package(uuid)
to service_role;

comment on function private.textbook_system_certification_source_is_eligible(uuid,uuid,uuid,uuid,text) is
  'Fail-closed system-only eligibility for an active licensed source and exact completed preparation snapshot.';
comment on function private.textbook_system_certification_source_is_current(uuid,uuid,uuid,uuid,uuid,text,text) is
  'Fail-closed current lesson-book system certification source authority.';

notify pgrst, 'reload schema';
