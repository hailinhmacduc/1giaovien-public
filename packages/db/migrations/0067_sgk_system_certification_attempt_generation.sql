-- Preserve immutable terminal certification history while allowing one
-- fail-closed, source-identical retry attempt for narrowly allowlisted failures.

alter table public.textbook_system_lesson_certifications
  add column attempt_generation integer not null default 1
    check (attempt_generation between 1 and 100),
  add column retry_of_certification_id uuid
    references public.textbook_system_lesson_certifications(id) on delete restrict;

do $migration$
declare
  old_unique name;
begin
  select constraint_name.conname into old_unique
    from pg_catalog.pg_constraint constraint_name
   where constraint_name.conrelid = 'public.textbook_system_lesson_certifications'::pg_catalog.regclass
     and constraint_name.contype = 'u'
     and pg_catalog.pg_get_constraintdef(constraint_name.oid)
       = 'UNIQUE (lesson_id, ingestion_run_id, preparation_run_id, certification_version)';
  if old_unique is null then
    raise exception 'textbook_system_certification_attempt_old_unique_missing';
  end if;
  execute pg_catalog.format(
    'alter table public.textbook_system_lesson_certifications drop constraint %I',
    old_unique
  );
end
$migration$;

alter table public.textbook_system_lesson_certifications
  add constraint textbook_system_certification_attempt_generation_unique
    unique (lesson_id, ingestion_run_id, preparation_run_id, certification_version, attempt_generation),
  add constraint textbook_system_certification_retry_parent_unique
    unique (retry_of_certification_id),
  add constraint textbook_system_certification_retry_shape
    check (
      (attempt_generation = 1 and retry_of_certification_id is null)
      or (attempt_generation > 1 and retry_of_certification_id is not null)
    );

create unique index textbook_system_certification_one_active_attempt
  on public.textbook_system_lesson_certifications
    (lesson_id, ingestion_run_id, preparation_run_id, certification_version)
  where status in ('draft','processing','certified');

create index textbook_system_certification_retry_parent_idx
  on public.textbook_system_lesson_certifications (retry_of_certification_id)
  where retry_of_certification_id is not null;

-- machine_evidence_invalid previously covered both deterministic content
-- rejection and one fixed historical worker bug. Snapshot only terminal rows
-- that predate this migration so future content failures never inherit a
-- generic retry bypass. Transient/operator failure codes remain allowlisted by
-- the content-free helper below.
create table private.textbook_system_certification_retry_eligibility (
  certification_id uuid primary key
    references public.textbook_system_lesson_certifications(id) on delete restrict,
  failure_reason text not null check (failure_reason = 'machine_evidence_invalid'),
  source_fingerprint text not null check (source_fingerprint ~ '^[a-f0-9]{64}$'),
  attempt_generation integer not null check (attempt_generation = 1),
  captured_at timestamptz not null default clock_timestamp()
);

alter table private.textbook_system_certification_retry_eligibility enable row level security;
revoke all on table private.textbook_system_certification_retry_eligibility
from public, anon, authenticated, service_role;

insert into private.textbook_system_certification_retry_eligibility
  (certification_id, failure_reason, source_fingerprint, attempt_generation)
select header.id, header.error_code, header.source_fingerprint, header.attempt_generation
  from public.textbook_system_lesson_certifications header
  join public.textbook_system_certification_jobs job on job.certification_id = header.id
 where header.status = 'failed'
   and job.status = 'failed'
   and header.error_code = 'machine_evidence_invalid'
   and job.error_code = header.error_code
   and header.attempt_generation = 1;

alter table private.textbook_system_certification_retry_eligibility force row level security;
create policy textbook_system_certification_retry_eligibility_owner_read
  on private.textbook_system_certification_retry_eligibility
  for select to postgres using (true);

create function private.textbook_system_certification_retry_failure_is_allowlisted(
  requested_certification_id uuid,
  requested_failure_reason text,
  requested_source_fingerprint text,
  requested_attempt_generation integer
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select case
    when requested_failure_reason in (
      'certification_transient_failure',
      'dispatch_attempts_exhausted'
    ) then true
    when requested_failure_reason = 'machine_evidence_invalid' then exists (
      select 1
        from private.textbook_system_certification_retry_eligibility eligible
       where eligible.certification_id = requested_certification_id
         and eligible.failure_reason = requested_failure_reason
         and eligible.source_fingerprint = requested_source_fingerprint
         and eligible.attempt_generation = requested_attempt_generation
    )
    else false
  end;
$function$;

revoke all on function private.textbook_system_certification_retry_failure_is_allowlisted(
  uuid, text, text, integer
) from public, anon, authenticated, service_role;
grant execute on function private.textbook_system_certification_retry_failure_is_allowlisted(
  uuid, text, text, integer
) to service_role;

create or replace function private.textbook_system_certification_attempt_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  previous public.textbook_system_lesson_certifications%rowtype;
  previous_job public.textbook_system_certification_jobs%rowtype;
begin
  if tg_op = 'UPDATE' then
    if (new.attempt_generation, new.retry_of_certification_id)
      is distinct from (old.attempt_generation, old.retry_of_certification_id) then
      raise exception 'textbook_system_certification_attempt_identity_immutable';
    end if;
    return new;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    new.lesson_id::text || '|' || new.ingestion_run_id::text || '|'
      || new.preparation_run_id::text || '|' || new.certification_version,
    67
  ));

  select header.* into previous
    from public.textbook_system_lesson_certifications header
   where header.lesson_id = new.lesson_id
     and header.ingestion_run_id = new.ingestion_run_id
     and header.preparation_run_id = new.preparation_run_id
     and header.certification_version = new.certification_version
   order by header.attempt_generation desc
   limit 1
   for update;

  if not found then
    if new.attempt_generation <> 1 or new.retry_of_certification_id is not null then
      raise exception 'textbook_system_certification_attempt_generation_invalid';
    end if;
    return new;
  end if;

  if exists (
    select 1 from public.textbook_system_lesson_certifications active
     where active.lesson_id = new.lesson_id
       and active.ingestion_run_id = new.ingestion_run_id
       and active.preparation_run_id = new.preparation_run_id
       and active.certification_version = new.certification_version
       and active.status in ('draft','processing','certified')
  ) then
    raise exception 'textbook_system_certification_active_attempt_exists';
  end if;
  if new.attempt_generation <> previous.attempt_generation + 1
    or new.retry_of_certification_id is distinct from previous.id then
    raise exception 'textbook_system_certification_attempt_generation_invalid';
  end if;
  if previous.status <> 'failed'
    or not private.textbook_system_certification_retry_failure_is_allowlisted(
      previous.id, previous.error_code, previous.source_fingerprint,
      previous.attempt_generation
    ) then
    raise exception 'textbook_system_certification_retry_reason_ineligible';
  end if;
  select job.* into previous_job
    from public.textbook_system_certification_jobs job
   where job.certification_id = previous.id
   for update;
  if not found or previous_job.status <> 'failed'
    or previous_job.error_code is distinct from previous.error_code then
    raise exception 'textbook_system_certification_retry_terminal_state_invalid';
  end if;
  if (new.edition_id, new.lesson_id, new.file_id, new.ingestion_run_id,
      new.preparation_run_id, new.lesson_title, new.chapter_title, new.lesson_code,
      new.page_start, new.page_end, new.certification_version, new.source_fingerprint)
    is distinct from
     (previous.edition_id, previous.lesson_id, previous.file_id, previous.ingestion_run_id,
      previous.preparation_run_id, previous.lesson_title, previous.chapter_title, previous.lesson_code,
      previous.page_start, previous.page_end, previous.certification_version, previous.source_fingerprint) then
    raise exception 'textbook_system_certification_retry_source_mismatch';
  end if;
  if not private.textbook_system_certification_source_is_current(
    new.edition_id, new.lesson_id, new.file_id, new.ingestion_run_id,
    new.preparation_run_id, new.source_fingerprint, new.certification_version
  ) then
    raise exception 'textbook_system_certification_retry_source_stale';
  end if;
  if not exists (
    select 1
      from public.textbook_ai_prepared_chunks chunk
      join public.textbook_pages page on page.id = chunk.source_page_id
     where chunk.preparation_run_id = new.preparation_run_id
       and page.edition_id = new.edition_id
       and page.file_id = new.file_id
       and page.ingestion_run_id = new.ingestion_run_id
       and page.pdf_page_number between new.page_start and new.page_end
       and chunk.source_page_content_hash = page.content_hash
       and chunk.content_hash = pg_catalog.encode(extensions.digest(
         pg_catalog.convert_to(chunk.content, 'utf8'), 'sha256'), 'hex')
       and chunk.retrieval_eligible
       and chunk.duplicate_of_chunk_index is null
       and not exists (
         select 1 from pg_catalog.unnest(chunk.quality_reasons) reason
          where reason not in (
            'formula_source_unreviewed','visual_source_unreviewed',
            'soft_hyphen_removed','invisible_characters_removed','control_characters_removed'
          )
       )
  ) then
    raise exception 'textbook_system_certification_retry_trusted_text_missing';
  end if;
  if exists (
    select 1
      from public.textbook_lesson_publications publication
      join public.textbook_editions edition on edition.id = publication.edition_id
      join public.textbook_lessons lesson on lesson.id = publication.lesson_id
        and lesson.edition_id = publication.edition_id
      join public.textbook_files file on file.id = publication.file_id
        and file.edition_id = publication.edition_id
      join public.textbook_ingestion_runs ingestion on ingestion.id = publication.ingestion_run_id
        and ingestion.file_id = publication.file_id
     where publication.lesson_id = new.lesson_id
       and publication.edition_id = new.edition_id
       and publication.status = 'published'
       and publication.lesson_title = lesson.lesson_title
       and publication.page_start = lesson.page_start
       and publication.page_end = lesson.page_end
       and publication.source_fingerprint = pg_catalog.encode(extensions.digest(
         pg_catalog.convert_to(file.sha256 || '|' || ingestion.approved_source_hash || '|'
           || lesson.id::text || '|' || lesson.page_start::text || '|'
           || lesson.page_end::text || '|' || publication.lesson_scope_review_hash,
           'utf8'), 'sha256'), 'hex')
       and edition.active_ingestion_run_id = publication.ingestion_run_id
       and file.current_ingestion_run_id = publication.ingestion_run_id
  ) then
    raise exception 'textbook_system_certification_retry_current_human_exists';
  end if;
  return new;
end
$function$;

revoke all on function private.textbook_system_certification_attempt_guard()
from public, anon, authenticated, service_role;

create trigger a_textbook_system_certification_attempt_guard
before insert or update on public.textbook_system_lesson_certifications
for each row execute function private.textbook_system_certification_attempt_guard();

-- Keep the proven v1 package verifier intact, then layer the immutable retry
-- chain check around it. Browser roles retain no execution permission.
alter function public.verify_textbook_system_grounding_package(uuid)
  set schema private;

create function public.verify_textbook_system_grounding_package(
  target_certification_id uuid
)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $function$
  select private.verify_textbook_system_grounding_package(target_certification_id)
    and exists (
      select 1
        from public.textbook_system_lesson_certifications header
       where header.id = target_certification_id
         and (
           (header.attempt_generation = 1 and header.retry_of_certification_id is null)
           or (
             header.attempt_generation > 1
             and exists (
               select 1
                 from public.textbook_system_lesson_certifications previous
                 join public.textbook_system_certification_jobs previous_job
                   on previous_job.certification_id = previous.id
                where previous.id = header.retry_of_certification_id
                  and previous.attempt_generation = header.attempt_generation - 1
                  and previous.status = 'failed'
                  and private.textbook_system_certification_retry_failure_is_allowlisted(
                    previous.id, previous.error_code, previous.source_fingerprint,
                    previous.attempt_generation
                  )
                  and previous_job.status = 'failed'
                  and previous_job.error_code = previous.error_code
                  and (previous.edition_id, previous.lesson_id, previous.file_id,
                       previous.ingestion_run_id, previous.preparation_run_id,
                       previous.lesson_title, previous.chapter_title, previous.lesson_code,
                       previous.page_start, previous.page_end, previous.certification_version,
                       previous.source_fingerprint)
                    is not distinct from
                      (header.edition_id, header.lesson_id, header.file_id,
                       header.ingestion_run_id, header.preparation_run_id,
                       header.lesson_title, header.chapter_title, header.lesson_code,
                       header.page_start, header.page_end, header.certification_version,
                       header.source_fingerprint)
             )
           )
         )
         and not exists (
           select 1
             from public.textbook_system_lesson_certifications competing
            where competing.id <> header.id
              and competing.lesson_id = header.lesson_id
              and competing.ingestion_run_id = header.ingestion_run_id
              and competing.preparation_run_id = header.preparation_run_id
              and competing.certification_version = header.certification_version
              and competing.status in ('draft','processing','certified')
         )
    );
$function$;

revoke all on function private.verify_textbook_system_grounding_package(uuid)
from public, anon, authenticated, service_role;
grant execute on function private.verify_textbook_system_grounding_package(uuid)
to service_role;
revoke all on function public.verify_textbook_system_grounding_package(uuid)
from public, anon, authenticated, service_role;
grant execute on function public.verify_textbook_system_grounding_package(uuid)
to service_role;

comment on column public.textbook_system_lesson_certifications.attempt_generation is
  'Monotonic immutable generation within one exact lesson/source/certification-version identity.';
comment on column public.textbook_system_lesson_certifications.retry_of_certification_id is
  'Immediate immutable failed parent for an allowlisted exact-source retry attempt.';
comment on table private.textbook_system_certification_retry_eligibility is
  'Private content-free migration-time snapshot of fixed historical machine-evidence failures eligible for exact-source retry.';
comment on function public.verify_textbook_system_grounding_package(uuid) is
  'Exact-current package verifier plus immutable monotonic retry-chain validation.';

notify pgrst, 'reload schema';
