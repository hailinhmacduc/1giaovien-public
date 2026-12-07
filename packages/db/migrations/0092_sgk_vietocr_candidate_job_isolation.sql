-- Candidate certification jobs are owned by the local, exact-fence operator.
-- Mark them explicitly so the ordinary global reconciler does not interpret a
-- private (not-yet-active) source as stale and terminalize the jobs.

alter table public.textbook_system_certification_jobs
  add column vietocr_candidate_generation_id uuid
    references private.textbook_vietocr_candidate_generations(id);

create index textbook_system_certification_jobs_vietocr_candidate_idx
  on public.textbook_system_certification_jobs(vietocr_candidate_generation_id, created_at)
  where vietocr_candidate_generation_id is not null;

create or replace function private.enforce_textbook_vietocr_candidate_job_scope()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare
  header record;
begin
  if tg_op = 'UPDATE' then
    if new.vietocr_candidate_generation_id is distinct from old.vietocr_candidate_generation_id then
      raise exception 'textbook_vietocr_candidate_job_identity_immutable';
    end if;
    return new;
  end if;

  if new.vietocr_candidate_generation_id is null then
    return new;
  end if;

  select certification.edition_id, certification.file_id,
         certification.ingestion_run_id, certification.preparation_run_id,
         certification.source_fingerprint
    into header
    from public.textbook_system_lesson_certifications certification
   where certification.id = new.certification_id;
  if not found or not private.textbook_vietocr_candidate_source_is_authorized(
    header.edition_id, header.file_id, header.ingestion_run_id,
    header.preparation_run_id, header.source_fingerprint
  ) or new.vietocr_candidate_generation_id::text is distinct from
    pg_catalog.current_setting('app.vietocr_candidate_certification_id', true) then
    raise exception 'textbook_vietocr_candidate_job_scope_invalid';
  end if;
  return new;
end
$function$;

revoke all on function private.enforce_textbook_vietocr_candidate_job_scope()
from public, anon, authenticated, service_role;

create trigger a_textbook_system_certification_jobs_vietocr_scope
  before insert or update of vietocr_candidate_generation_id
  on public.textbook_system_certification_jobs
  for each row execute function private.enforce_textbook_vietocr_candidate_job_scope();

notify pgrst, 'reload schema';
