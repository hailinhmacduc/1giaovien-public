-- One bounded recovery for the first large VietOCR import when an operator
-- transport failure exhausted the original run before any page was persisted.

alter table private.textbook_vietocr_initial_imports
  add column previous_ingestion_run_id uuid unique
    references public.textbook_ingestion_runs(id),
  add column recovery_count smallint not null default 0
    check (recovery_count between 0 and 1);

create or replace function private.retry_textbook_vietocr_initial_import(
  requested_import_id uuid,
  expected_source_sha256 text,
  requested_ingestion_run_id uuid
)
returns table(edition_id uuid,file_id uuid,ingestion_run_id uuid)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  candidate private.textbook_vietocr_initial_imports%rowtype;
  run public.textbook_ingestion_runs%rowtype;
begin
  if requested_import_id is null or requested_ingestion_run_id is null
    or expected_source_sha256 !~ '^[a-f0-9]{64}$' then
    raise exception 'textbook_vietocr_initial_recovery_identity_invalid';
  end if;

  select row.* into candidate
    from private.textbook_vietocr_initial_imports row
   where row.id=requested_import_id
   for update;
  if not found or candidate.source_sha256<>expected_source_sha256
    or candidate.state<>'ingesting' or candidate.recovery_count <> 0
    or candidate.previous_ingestion_run_id is not null
    or candidate.ingestion_run_id is null
    or candidate.ingestion_run_id=requested_ingestion_run_id then
    raise exception 'textbook_vietocr_initial_recovery_state_invalid';
  end if;

  select source.* into run
    from public.textbook_ingestion_runs source
   where source.id=candidate.ingestion_run_id
   for update;
  if not found or run.file_id<>candidate.file_id
    or run.attempt_count<>3 or run.ingest_attempt_count <> 3
    or run.chunk_attempt_count<>0
    or not (
      (run.status='processing' and run.stage='download'
        and run.lease_expires_at < clock_timestamp())
      or
      (run.status='failed' and run.stage='failed'
        and run.error_code='attempts_exhausted')
    ) then
    raise exception 'textbook_vietocr_initial_recovery_run_invalid';
  end if;
  if exists (
    select 1 from public.textbook_pages page
     where page.edition_id=candidate.edition_id
       and page.file_id=candidate.file_id
       and page.ingestion_run_id=candidate.ingestion_run_id
  ) then
    raise exception 'textbook_vietocr_initial_recovery_not_empty';
  end if;
  if not exists (
    select 1 from public.textbook_files file
    join public.textbook_editions edition on edition.id=file.edition_id
    where file.id=candidate.file_id and edition.id=candidate.edition_id
      and file.sha256=candidate.source_sha256
      and file.current_ingestion_run_id=candidate.ingestion_run_id
      and edition.active_ingestion_run_id=candidate.ingestion_run_id
      and file.upload_state='uploaded'
  ) then
    raise exception 'textbook_vietocr_initial_recovery_scope_invalid';
  end if;

  if run.status='processing' then
    update public.textbook_ingestion_runs
       set status='failed',stage='failed',error_code='attempts_exhausted',
           completed_at=statement_timestamp(),lease_token=null,lease_expires_at=null
     where id=run.id;
  end if;
  insert into public.textbook_ingestion_runs(
    id,file_id,pipeline_version,status,stage,job_id
  ) values(
    requested_ingestion_run_id,candidate.file_id,'textbook-ingest-v1','queued','queued',
    'vietocr-initial-recovery:' || candidate.id::text
  );
  update public.textbook_files
     set current_ingestion_run_id=requested_ingestion_run_id,
         extraction_status='extracting',error_code=null
   where id=candidate.file_id and current_ingestion_run_id=candidate.ingestion_run_id;
  if not found then raise exception 'textbook_vietocr_initial_recovery_file_changed'; end if;
  update public.textbook_editions
     set active_ingestion_run_id=requested_ingestion_run_id,content_status='processing'
   where id=candidate.edition_id and active_ingestion_run_id=candidate.ingestion_run_id;
  if not found then raise exception 'textbook_vietocr_initial_recovery_edition_changed'; end if;
  update private.textbook_vietocr_initial_imports
     set previous_ingestion_run_id=candidate.ingestion_run_id,
         ingestion_run_id=requested_ingestion_run_id,recovery_count=1,
         updated_at=statement_timestamp()
   where id=candidate.id;

  return query select candidate.edition_id,candidate.file_id,requested_ingestion_run_id;
end
$function$;

revoke all on function private.retry_textbook_vietocr_initial_import(uuid,text,uuid)
from public,anon,authenticated;
grant execute on function private.retry_textbook_vietocr_initial_import(uuid,text,uuid)
to service_role;

notify pgrst, 'reload schema';
