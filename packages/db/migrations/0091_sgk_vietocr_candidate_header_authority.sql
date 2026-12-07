-- Candidate classification authority also fences the immutable certification
-- header insert. The header guard retained one direct active-edition pointer
-- check after 0089, so an exact private candidate still could not be certified.

create or replace function private.textbook_vietocr_candidate_source_is_authorized(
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
  select exists (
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
  );
$function$;

revoke all on function private.textbook_vietocr_candidate_source_is_authorized(
  uuid,uuid,uuid,uuid,text
) from public, anon, authenticated;
grant execute on function private.textbook_vietocr_candidate_source_is_authorized(
  uuid,uuid,uuid,uuid,text
) to service_role;

create or replace function private.textbook_vietocr_candidate_classification_is_authorized(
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
as $function$
  select private.textbook_vietocr_candidate_source_is_authorized(
    requested_edition_id, requested_file_id, requested_ingestion_run_id,
    requested_preparation_run_id, requested_source_fingerprint
  );
$function$;

do $migration$
declare
  definition text;
  prefix text;
  suffix text;
  patched_prefix text;
  marker constant text := 'raise exception ''textbook_system_certification_scope_invalid'';';
  needle constant text := 'and edition.active_ingestion_run_id = ingestion.id';
  marker_position integer;
begin
  definition := pg_catalog.pg_get_functiondef(
    'private.enforce_textbook_system_certification()'::pg_catalog.regprocedure
  );
  marker_position := pg_catalog.strpos(definition, marker);
  if marker_position = 0 then
    raise exception 'textbook_vietocr_candidate_header_guard_marker_missing';
  end if;

  prefix := pg_catalog.substr(definition, 1, marker_position - 1);
  suffix := pg_catalog.substr(definition, marker_position);
  if (pg_catalog.length(prefix) - pg_catalog.length(pg_catalog.replace(prefix, needle, '')))
       / pg_catalog.length(needle) <> 1 then
    raise exception 'textbook_vietocr_candidate_header_guard_shape_invalid';
  end if;

  patched_prefix := pg_catalog.replace(
    prefix,
    needle,
    'and (edition.active_ingestion_run_id = ingestion.id or '
      || 'private.textbook_vietocr_candidate_source_is_authorized('
      || 'edition.id, file.id, ingestion.id, preparation.id, new.source_fingerprint))'
  );
  execute patched_prefix || suffix;
end
$migration$;

comment on function private.textbook_vietocr_candidate_source_is_authorized(
  uuid,uuid,uuid,uuid,text
) is 'Exact session-scoped authority for one private VietOCR candidate certification source.';

notify pgrst, 'reload schema';
