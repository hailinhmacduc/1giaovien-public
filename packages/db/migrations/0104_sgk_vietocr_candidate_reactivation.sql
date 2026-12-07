-- Re-activate a previously verified VietOCR candidate without bypassing the
-- blue/green lifecycle. A rollback is retained as audit history; reactivation
-- is allowed only when the exact baseline pointer and candidate proof are
-- still intact.

alter table private.textbook_vietocr_candidate_generations
  add column if not exists prior_activated_at timestamptz,
  add column if not exists prior_rolled_back_at timestamptz;

create or replace function private.reactivate_textbook_vietocr_candidate_generation(
  requested_candidate_id uuid,
  expected_evaluation_digest text
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  candidate private.textbook_vietocr_candidate_generations%rowtype;
  candidate_count integer;
begin
  if requested_candidate_id is null
    or expected_evaluation_digest !~ '^[a-f0-9]{64}$' then
    raise exception 'textbook_vietocr_candidate_reactivation_identity_invalid';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(requested_candidate_id::text || '|activate', 88)
  );

  select * into candidate
    from private.textbook_vietocr_candidate_generations
   where id = requested_candidate_id
   for update;
  if not found
    or candidate.state <> 'rolled_back'
    or candidate.activated_at is null
    or candidate.rolled_back_at is null
    or candidate.evaluation_digest is distinct from expected_evaluation_digest then
    raise exception 'textbook_vietocr_candidate_reactivation_state_drift';
  end if;

  -- The edition must still point at the exact baseline that was protected by
  -- the original activation. This also serializes against another candidate.
  if not exists (
    select 1
      from public.textbook_editions edition
     where edition.id = candidate.edition_id
       and edition.rights_status = 'licensed'::public.textbook_rights_status
       and edition.active_ingestion_run_id = candidate.baseline_ingestion_run_id
     for update
  ) then
    raise exception 'textbook_vietocr_candidate_reactivation_baseline_drift';
  end if;

  if exists (
    select 1
      from private.textbook_vietocr_candidate_generations other
     where other.edition_id = candidate.edition_id
       and other.id <> candidate.id
       and other.state not in ('failed', 'rolled_back')
  ) then
    raise exception 'textbook_vietocr_candidate_reactivation_active_exists';
  end if;

  if not exists (
    select 1
      from public.textbook_files file
      join public.textbook_ingestion_runs ingestion
        on ingestion.id = candidate.baseline_ingestion_run_id
       and ingestion.file_id = file.id
     where file.id = candidate.baseline_file_id
       and file.edition_id = candidate.edition_id
       and file.current_ingestion_run_id = ingestion.id
       and file.ai_source_revision = candidate.baseline_source_revision
       and file.sha256 = candidate.baseline_source_sha256
       and file.upload_state = 'uploaded'
       and ingestion.status in (
         'review'::public.textbook_ingestion_status,
         'completed'::public.textbook_ingestion_status
       )
  ) then
    raise exception 'textbook_vietocr_candidate_reactivation_baseline_unavailable';
  end if;

  if not exists (
    select 1
      from public.textbook_files file
      join public.textbook_ingestion_runs ingestion
        on ingestion.id = candidate.candidate_ingestion_run_id
       and ingestion.file_id = file.id
      join public.textbook_ai_preparation_runs preparation
        on preparation.id = candidate.candidate_preparation_run_id
       and preparation.edition_id = candidate.edition_id
       and preparation.file_id = file.id
       and preparation.ingestion_run_id = ingestion.id
     where file.id = candidate.candidate_file_id
       and file.edition_id = candidate.edition_id
       and file.vietocr_candidate_generation_id = candidate.id
       and file.current_ingestion_run_id = ingestion.id
       and ingestion.status in (
         'review'::public.textbook_ingestion_status,
         'completed'::public.textbook_ingestion_status
       )
       and preparation.status = 'completed'
       and preparation.completed_at is not null
       and preparation.normalization_version = 'sgk-ai-prep-v1'
       and preparation.source_revision = file.ai_source_revision
       and preparation.source_fingerprint = private.textbook_ai_preparation_revision_fingerprint(
         file.id, ingestion.id, file.ai_source_revision
       )
  ) then
    raise exception 'textbook_vietocr_candidate_reactivation_candidate_unavailable';
  end if;

  select count(distinct header.lesson_id)::integer into candidate_count
    from public.textbook_system_lesson_certifications header
   where header.edition_id = candidate.edition_id
     and header.file_id = candidate.candidate_file_id
     and header.ingestion_run_id = candidate.candidate_ingestion_run_id
     and header.preparation_run_id = candidate.candidate_preparation_run_id
     and header.status = 'certified';
  if candidate_count <> candidate.candidate_certified_lesson_count
    or candidate_count < candidate.baseline_certified_lesson_count
    or exists (
      select 1
        from pg_catalog.unnest(candidate.baseline_certified_lesson_ids) lesson_id
       where not exists (
         select 1
           from public.textbook_system_lesson_certifications header
          where header.lesson_id = lesson_id
            and header.edition_id = candidate.edition_id
            and header.file_id = candidate.candidate_file_id
            and header.ingestion_run_id = candidate.candidate_ingestion_run_id
            and header.preparation_run_id = candidate.candidate_preparation_run_id
            and header.status = 'certified'
       )
    ) then
    raise exception 'textbook_vietocr_candidate_reactivation_regression';
  end if;

  -- Let the existing activation function perform the guarded pointer switch
  -- and source revalidation. The state change is transactional and rolls back
  -- automatically if any of those checks fail.
  update private.textbook_vietocr_candidate_generations
     set state = 'ready',
         prior_activated_at = candidate.activated_at,
         prior_rolled_back_at = candidate.rolled_back_at,
         -- The state checks require a ready candidate to have neither active
         -- nor rollback timestamps. Both previous values remain in the
         -- dedicated audit columns until the guarded activation completes.
         activated_at = null,
         rolled_back_at = null,
         updated_at = statement_timestamp()
   where id = candidate.id;

  perform private.activate_textbook_vietocr_candidate_generation(
    candidate.id, expected_evaluation_digest
  );
end
$function$;

revoke all on function private.reactivate_textbook_vietocr_candidate_generation(uuid, text)
from public, anon, authenticated, service_role;
grant execute on function private.reactivate_textbook_vietocr_candidate_generation(uuid, text)
to service_role;

comment on function private.reactivate_textbook_vietocr_candidate_generation(uuid, text) is
  'Reactivates a previously verified rolled-back VietOCR candidate only after exact baseline, candidate, and certification regression checks.';

notify pgrst, 'reload schema';
