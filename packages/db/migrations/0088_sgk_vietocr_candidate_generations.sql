-- Build VietOCR generations beside the active SGK source. Candidate evidence
-- may be certified, but remains invisible to serving until an atomic,
-- no-regression edition pointer switch. The previous source remains intact for
-- an exact rollback.

create table private.textbook_vietocr_candidate_generations (
  id uuid primary key,
  edition_id uuid not null references public.textbook_editions(id),
  baseline_file_id uuid not null references public.textbook_files(id),
  baseline_ingestion_run_id uuid not null references public.textbook_ingestion_runs(id),
  baseline_source_revision bigint not null check (baseline_source_revision > 0),
  baseline_source_sha256 text not null check (baseline_source_sha256 ~ '^[a-f0-9]{64}$'),
  baseline_certified_lesson_ids uuid[] not null,
  baseline_certified_lesson_count integer not null check (baseline_certified_lesson_count >= 0),
  candidate_file_id uuid unique,
  candidate_ingestion_run_id uuid unique,
  candidate_preparation_run_id uuid unique references public.textbook_ai_preparation_runs(id),
  ocr_engine_version text not null check (char_length(ocr_engine_version) between 1 and 160),
  ocr_model_sha256 text not null check (ocr_model_sha256 ~ '^[a-f0-9]{64}$'),
  ocr_config_hash text not null check (ocr_config_hash ~ '^[a-f0-9]{64}$'),
  state text not null check (state in (
    'reserved','ingesting','ingested','prepared','certifying','ready','active','failed','rolled_back'
  )),
  candidate_certified_lesson_count integer check (candidate_certified_lesson_count >= 0),
  recovered_lesson_count integer check (recovered_lesson_count >= 0),
  evaluation_digest text check (evaluation_digest is null or evaluation_digest ~ '^[a-f0-9]{64}$'),
  failure_code text check (failure_code is null or failure_code ~ '^[a-z0-9_]{3,80}$'),
  created_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp(),
  activated_at timestamptz,
  rolled_back_at timestamptz,
  unique (edition_id, id),
  check (cardinality(baseline_certified_lesson_ids) = baseline_certified_lesson_count),
  check ((state = 'failed') = (failure_code is not null)),
  check ((state in ('ready','active','rolled_back')) =
    (candidate_certified_lesson_count is not null and recovered_lesson_count is not null
      and evaluation_digest is not null)),
  check ((state in ('active','rolled_back')) = (activated_at is not null)),
  check ((state = 'rolled_back') = (rolled_back_at is not null))
);

revoke all on private.textbook_vietocr_candidate_generations
from public, anon, authenticated, service_role;

alter table public.textbook_files
  add column vietocr_candidate_generation_id uuid
    references private.textbook_vietocr_candidate_generations(id);

alter table private.textbook_vietocr_candidate_generations
  add constraint textbook_vietocr_candidate_file_fk
    foreign key (candidate_file_id) references public.textbook_files(id),
  add constraint textbook_vietocr_candidate_run_fk
    foreign key (candidate_ingestion_run_id) references public.textbook_ingestion_runs(id);

create unique index textbook_files_vietocr_candidate_generation_idx
  on public.textbook_files (vietocr_candidate_generation_id)
  where vietocr_candidate_generation_id is not null;

drop index public.textbook_files_active_sha256_idx;
create unique index textbook_files_active_sha256_idx on public.textbook_files (sha256)
  where upload_state <> 'abandoned' and vietocr_candidate_generation_id is null;
create index textbook_files_vietocr_candidate_sha256_idx
  on public.textbook_files (sha256, vietocr_candidate_generation_id)
  where upload_state <> 'abandoned' and vietocr_candidate_generation_id is not null;

create or replace function private.reserve_textbook_vietocr_candidate_generation(
  requested_candidate_id uuid,
  requested_edition_id uuid,
  expected_baseline_file_id uuid,
  expected_baseline_ingestion_run_id uuid,
  expected_baseline_source_revision bigint,
  expected_source_sha256 text,
  requested_candidate_file_id uuid,
  requested_candidate_ingestion_run_id uuid,
  requested_candidate_storage_path text,
  requested_engine_version text,
  requested_model_sha256 text,
  requested_config_hash text
)
returns table(candidate_id uuid, candidate_file_id uuid, candidate_ingestion_run_id uuid)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  source_file public.textbook_files%rowtype;
  baseline_lessons uuid[];
begin
  if requested_candidate_id is null or requested_edition_id is null
    or expected_baseline_file_id is null or expected_baseline_ingestion_run_id is null
    or requested_candidate_file_id is null or requested_candidate_ingestion_run_id is null
    or expected_baseline_source_revision is null or expected_baseline_source_revision < 1
    or expected_source_sha256 !~ '^[a-f0-9]{64}$'
    or requested_model_sha256 !~ '^[a-f0-9]{64}$'
    or requested_config_hash !~ '^[a-f0-9]{64}$'
    or char_length(requested_engine_version) not between 1 and 160 then
    raise exception 'textbook_vietocr_candidate_identity_invalid';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(requested_edition_id::text || '|vietocr-candidate', 88)
  );

  select file.* into source_file
    from public.textbook_editions edition
    join public.textbook_files file
      on file.id = expected_baseline_file_id and file.edition_id = edition.id
    join public.textbook_ingestion_runs ingestion
      on ingestion.id = expected_baseline_ingestion_run_id and ingestion.file_id = file.id
   where edition.id = requested_edition_id
     and edition.rights_status = 'licensed'::public.textbook_rights_status
     and edition.active_ingestion_run_id = ingestion.id
     and file.current_ingestion_run_id = ingestion.id
     and file.ai_source_revision = expected_baseline_source_revision
     and file.sha256 = expected_source_sha256
     and file.upload_state = 'uploaded'
     and ingestion.status in (
       'review'::public.textbook_ingestion_status,
       'completed'::public.textbook_ingestion_status
     )
   for share of edition, file, ingestion;
  if not found then
    raise exception 'textbook_vietocr_candidate_baseline_drift';
  end if;

  if exists (
    select 1 from private.textbook_vietocr_candidate_generations candidate
     where candidate.edition_id = requested_edition_id
       and candidate.state not in ('failed','rolled_back')
  ) then
    raise exception 'textbook_vietocr_candidate_active_exists';
  end if;

  select coalesce(pg_catalog.array_agg(distinct header.lesson_id order by header.lesson_id), array[]::uuid[])
    into baseline_lessons
    from public.textbook_system_lesson_certifications header
   where header.edition_id = requested_edition_id
     and header.file_id = expected_baseline_file_id
     and header.ingestion_run_id = expected_baseline_ingestion_run_id
     and header.status = 'certified'
     and public.verify_textbook_system_grounding_package(header.id);

  insert into private.textbook_vietocr_candidate_generations (
    id, edition_id, baseline_file_id, baseline_ingestion_run_id,
    baseline_source_revision, baseline_source_sha256,
    baseline_certified_lesson_ids, baseline_certified_lesson_count,
    ocr_engine_version, ocr_model_sha256, ocr_config_hash, state
  ) values (
    requested_candidate_id, requested_edition_id, expected_baseline_file_id,
    expected_baseline_ingestion_run_id, expected_baseline_source_revision,
    expected_source_sha256, baseline_lessons, cardinality(baseline_lessons),
    requested_engine_version, requested_model_sha256, requested_config_hash, 'reserved'
  );

  insert into public.textbook_files (
    id, edition_id, storage_path, original_filename, mime_type, size_bytes, sha256,
    page_count, has_text_layer, extraction_status, extraction_version,
    current_ingestion_run_id, error_code, reservation_key, reservation_expires_at,
    upload_state, uploaded_at, ai_source_revision, vietocr_candidate_generation_id
  ) values (
    requested_candidate_file_id, requested_edition_id, requested_candidate_storage_path,
    source_file.original_filename, source_file.mime_type, source_file.size_bytes,
    source_file.sha256, source_file.page_count, source_file.has_text_layer,
    'pending', 'textbook-vietocr-blue-green-v1', null, null,
    'vietocr:' || requested_candidate_id::text, statement_timestamp() + interval '7 days',
    'uploaded', statement_timestamp(), 1, requested_candidate_id
  );

  insert into public.textbook_ingestion_runs (
    id, file_id, pipeline_version, status, stage, job_id
  ) values (
    requested_candidate_ingestion_run_id, requested_candidate_file_id,
    'textbook-vietocr-blue-green-v1', 'queued', 'queued',
    'vietocr-candidate:' || requested_candidate_id::text
  );

  update public.textbook_files
     set current_ingestion_run_id = requested_candidate_ingestion_run_id,
         updated_at = statement_timestamp()
   where id = requested_candidate_file_id;

  update private.textbook_vietocr_candidate_generations
     set candidate_file_id = requested_candidate_file_id,
         candidate_ingestion_run_id = requested_candidate_ingestion_run_id,
         updated_at = statement_timestamp()
   where id = requested_candidate_id;

  return query select requested_candidate_id, requested_candidate_file_id,
    requested_candidate_ingestion_run_id;
end
$function$;

revoke all on function private.reserve_textbook_vietocr_candidate_generation(
  uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,text,text,text,text
) from public, anon, authenticated;
grant execute on function private.reserve_textbook_vietocr_candidate_generation(
  uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,text,text,text,text
) to service_role;

create or replace function private.textbook_system_certification_source_is_certifiable(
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
  select private.textbook_system_certification_source_is_eligible(
    requested_edition_id, requested_file_id, requested_ingestion_run_id,
    requested_preparation_run_id, requested_source_fingerprint
  ) or exists (
    select 1
      from private.textbook_vietocr_candidate_generations candidate
      join public.textbook_editions edition on edition.id = candidate.edition_id
      join public.textbook_files file
        on file.id = candidate.candidate_file_id and file.edition_id = edition.id
      join public.textbook_ingestion_runs ingestion
        on ingestion.id = candidate.candidate_ingestion_run_id and ingestion.file_id = file.id
      join public.textbook_ai_preparation_runs preparation
        on preparation.id = candidate.candidate_preparation_run_id
       and preparation.edition_id = edition.id
       and preparation.file_id = file.id
       and preparation.ingestion_run_id = ingestion.id
     where candidate.edition_id = requested_edition_id
       and candidate.candidate_file_id = requested_file_id
       and candidate.candidate_ingestion_run_id = requested_ingestion_run_id
       and candidate.candidate_preparation_run_id = requested_preparation_run_id
       and candidate.state in ('prepared','certifying','ready','active')
       and edition.rights_status = 'licensed'::public.textbook_rights_status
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
              or pg_catalog.substr(page.raw_text, chunk.source_char_start + 1,
                   chunk.source_char_end - chunk.source_char_start) is distinct from chunk.source_text
              or chunk.content_hash <> pg_catalog.encode(extensions.digest(
                   pg_catalog.convert_to(chunk.content, 'utf8'), 'sha256'
                 ), 'hex')
            )
       )
  );
$function$;

create or replace function private.textbook_system_certification_source_is_certifiable(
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
  select private.textbook_system_certification_source_is_certifiable(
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
  );
$function$;

revoke all on function private.textbook_system_certification_source_is_certifiable(
  uuid,uuid,uuid,uuid,text
) from public, anon, authenticated;
revoke all on function private.textbook_system_certification_source_is_certifiable(
  uuid,uuid,uuid,uuid,uuid,text,text
) from public, anon, authenticated;
grant execute on function private.textbook_system_certification_source_is_certifiable(
  uuid,uuid,uuid,uuid,text
) to service_role;
grant execute on function private.textbook_system_certification_source_is_certifiable(
  uuid,uuid,uuid,uuid,uuid,text,text
) to service_role;

-- Candidate classification/header inserts use the candidate authority. The
-- public serving verifier still calls source_is_current and is unchanged.
do $migration$
declare
  definition text;
  patched text;
begin
  definition := pg_catalog.pg_get_functiondef(
    'private.enforce_textbook_system_certification()'::pg_catalog.regprocedure
  );
  patched := pg_catalog.replace(
    pg_catalog.replace(
      definition,
      'private.textbook_system_certification_source_is_eligible(',
      'private.textbook_system_certification_source_is_certifiable('
    ),
    'private.textbook_system_certification_source_is_current(',
    'private.textbook_system_certification_source_is_certifiable('
  );
  if patched = definition then
    raise exception 'textbook_vietocr_candidate_certification_guard_patch_failed';
  end if;
  execute patched;

  definition := pg_catalog.pg_get_functiondef(
    'private.textbook_system_certification_attempt_guard()'::pg_catalog.regprocedure
  );
  patched := pg_catalog.replace(
    definition,
    'private.textbook_system_certification_source_is_current(',
    'private.textbook_system_certification_source_is_certifiable('
  );
  if patched = definition then
    raise exception 'textbook_vietocr_candidate_retry_guard_patch_failed';
  end if;
  execute patched;
end
$migration$;

create or replace function private.transition_textbook_vietocr_candidate_generation(
  requested_candidate_id uuid,
  expected_state text,
  requested_state text,
  requested_preparation_run_id uuid default null,
  requested_failure_code text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  candidate private.textbook_vietocr_candidate_generations%rowtype;
begin
  select * into candidate
    from private.textbook_vietocr_candidate_generations
   where id = requested_candidate_id
   for update;
  if not found or candidate.state <> expected_state then
    raise exception 'textbook_vietocr_candidate_state_drift';
  end if;
  if not (
    (expected_state = 'reserved' and requested_state = 'ingesting')
    or (expected_state = 'ingesting' and requested_state in ('ingested','failed'))
    or (expected_state = 'ingested' and requested_state in ('prepared','failed'))
    or (expected_state = 'prepared' and requested_state in ('certifying','failed'))
    or (expected_state = 'certifying' and requested_state = 'failed')
  ) then
    raise exception 'textbook_vietocr_candidate_transition_invalid';
  end if;
  if requested_state = 'prepared' and (
    requested_preparation_run_id is null or not exists (
      select 1 from public.textbook_ai_preparation_runs preparation
       where preparation.id = requested_preparation_run_id
         and preparation.edition_id = candidate.edition_id
         and preparation.file_id = candidate.candidate_file_id
         and preparation.ingestion_run_id = candidate.candidate_ingestion_run_id
         and preparation.status = 'completed'
    )
  ) then
    raise exception 'textbook_vietocr_candidate_preparation_invalid';
  end if;
  if (requested_state = 'failed') <> (requested_failure_code is not null)
    or (requested_failure_code is not null and requested_failure_code !~ '^[a-z0-9_]{3,80}$') then
    raise exception 'textbook_vietocr_candidate_failure_invalid';
  end if;

  update private.textbook_vietocr_candidate_generations
     set state = requested_state,
         candidate_preparation_run_id = coalesce(
           requested_preparation_run_id, candidate_preparation_run_id
         ),
         failure_code = requested_failure_code,
         updated_at = statement_timestamp()
   where id = requested_candidate_id;
end
$function$;

revoke all on function private.transition_textbook_vietocr_candidate_generation(
  uuid,text,text,uuid,text
) from public, anon, authenticated;
grant execute on function private.transition_textbook_vietocr_candidate_generation(
  uuid,text,text,uuid,text
) to service_role;

create or replace function private.mark_textbook_vietocr_candidate_ready(
  requested_candidate_id uuid,
  requested_evaluation_digest text
)
returns table(
  baseline_certified_lesson_count integer,
  candidate_certified_lesson_count integer,
  recovered_lesson_count integer
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  candidate private.textbook_vietocr_candidate_generations%rowtype;
  candidate_lessons uuid[];
  candidate_count integer;
  recovered_count integer;
begin
  if requested_evaluation_digest !~ '^[a-f0-9]{64}$' then
    raise exception 'textbook_vietocr_candidate_evaluation_digest_invalid';
  end if;
  select * into candidate
    from private.textbook_vietocr_candidate_generations
   where id = requested_candidate_id
   for update;
  if not found or candidate.state <> 'certifying' then
    raise exception 'textbook_vietocr_candidate_state_drift';
  end if;

  select coalesce(pg_catalog.array_agg(distinct header.lesson_id order by header.lesson_id), array[]::uuid[])
    into candidate_lessons
    from public.textbook_system_lesson_certifications header
   where header.edition_id = candidate.edition_id
     and header.file_id = candidate.candidate_file_id
     and header.ingestion_run_id = candidate.candidate_ingestion_run_id
     and header.preparation_run_id = candidate.candidate_preparation_run_id
     and header.status = 'certified';
  candidate_count := cardinality(candidate_lessons);
  recovered_count := (
    select count(*)::integer
      from pg_catalog.unnest(candidate_lessons) lesson_id
     where not (lesson_id = any(candidate.baseline_certified_lesson_ids))
  );

  if candidate_count < candidate.baseline_certified_lesson_count
    or exists (
      select 1 from pg_catalog.unnest(candidate.baseline_certified_lesson_ids) lesson_id
       where not (lesson_id = any(candidate_lessons))
    ) then
    raise exception 'textbook_vietocr_candidate_regression';
  end if;
  if recovered_count < 1 then
    raise exception 'textbook_vietocr_candidate_no_improvement';
  end if;

  update private.textbook_vietocr_candidate_generations
     set state = 'ready',
         candidate_certified_lesson_count = candidate_count,
         recovered_lesson_count = recovered_count,
         evaluation_digest = requested_evaluation_digest,
         updated_at = statement_timestamp()
   where id = requested_candidate_id;

  return query select candidate.baseline_certified_lesson_count, candidate_count, recovered_count;
end
$function$;

revoke all on function private.mark_textbook_vietocr_candidate_ready(uuid,text)
from public, anon, authenticated;
grant execute on function private.mark_textbook_vietocr_candidate_ready(uuid,text)
to service_role;

create or replace function private.enforce_textbook_approved_pointer_immutability()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare
  old_pointer_approved boolean := false;
  guarded_candidate_id uuid;
  candidate_transition_allowed boolean := false;
begin
  guarded_candidate_id := nullif(
    pg_catalog.current_setting('app.vietocr_candidate_transition_id', true), ''
  )::uuid;
  if old.active_ingestion_run_id is not null then
    select exists (
      select 1 from public.textbook_ingestion_runs run
       where run.id = old.active_ingestion_run_id and run.approved_at is not null
    ) into old_pointer_approved;
  end if;
  if guarded_candidate_id is not null then
    select exists (
      select 1 from private.textbook_vietocr_candidate_generations candidate
       where candidate.id = guarded_candidate_id
         and candidate.edition_id = new.id
         and (
           (candidate.state = 'ready'
             and old.active_ingestion_run_id = candidate.baseline_ingestion_run_id
             and new.active_ingestion_run_id = candidate.candidate_ingestion_run_id)
           or
           (candidate.state = 'active'
             and old.active_ingestion_run_id = candidate.candidate_ingestion_run_id
             and new.active_ingestion_run_id = candidate.baseline_ingestion_run_id)
         )
    ) into candidate_transition_allowed;
  end if;
  if new.active_ingestion_run_id is distinct from old.active_ingestion_run_id
    and exists (
      select 1 from private.textbook_vietocr_candidate_generations candidate
       where candidate.edition_id = new.id
         and (
           candidate.candidate_ingestion_run_id in (
             old.active_ingestion_run_id, new.active_ingestion_run_id
           )
         )
    ) and not candidate_transition_allowed then
    raise exception 'textbook_vietocr_candidate_direct_pointer_forbidden';
  end if;
  if new.active_ingestion_run_id is distinct from old.active_ingestion_run_id
    and (old_pointer_approved or old.content_status in ('review', 'retired'))
    and not candidate_transition_allowed then
    raise exception 'textbook_edition_approved_pointer_immutable';
  end if;
  if new.content_status = 'review' and old.content_status <> 'review' and not exists (
    select 1
      from public.textbook_ingestion_runs run
      join public.textbook_files file on file.id = run.file_id
     where run.id = new.active_ingestion_run_id
       and run.approved_at is not null
       and file.edition_id = new.id
       and file.current_ingestion_run_id = run.id
  ) then
    raise exception 'textbook_edition_review_pointer_invalid';
  end if;
  return new;
end
$function$;

create or replace function private.activate_textbook_vietocr_candidate_generation(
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
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(requested_candidate_id::text || '|activate', 88)
  );
  select * into candidate
    from private.textbook_vietocr_candidate_generations
   where id = requested_candidate_id
   for update;
  if not found or candidate.state <> 'ready'
    or candidate.evaluation_digest is distinct from expected_evaluation_digest then
    raise exception 'textbook_vietocr_candidate_activation_drift';
  end if;
  if not exists (
    select 1 from public.textbook_editions edition
     where edition.id = candidate.edition_id
       and edition.active_ingestion_run_id = candidate.baseline_ingestion_run_id
     for update
  ) or not private.textbook_system_certification_source_is_certifiable(
    candidate.edition_id,
    (select header.lesson_id from public.textbook_system_lesson_certifications header
      where header.file_id = candidate.candidate_file_id
        and header.ingestion_run_id = candidate.candidate_ingestion_run_id
        and header.preparation_run_id = candidate.candidate_preparation_run_id
        and header.status = 'certified' order by header.lesson_id limit 1),
    candidate.candidate_file_id, candidate.candidate_ingestion_run_id,
    candidate.candidate_preparation_run_id,
    (select preparation.source_fingerprint from public.textbook_ai_preparation_runs preparation
      where preparation.id = candidate.candidate_preparation_run_id),
    'sgk-system-cert-v1'
  ) then
    raise exception 'textbook_vietocr_candidate_activation_source_invalid';
  end if;

  select count(distinct header.lesson_id)::integer into candidate_count
    from public.textbook_system_lesson_certifications header
   where header.edition_id = candidate.edition_id
     and header.file_id = candidate.candidate_file_id
     and header.ingestion_run_id = candidate.candidate_ingestion_run_id
     and header.preparation_run_id = candidate.candidate_preparation_run_id
     and header.status = 'certified';
  if candidate_count < candidate.baseline_certified_lesson_count
    or candidate_count <> candidate.candidate_certified_lesson_count
    or exists (
      select 1 from pg_catalog.unnest(candidate.baseline_certified_lesson_ids) lesson_id
       where not exists (
         select 1 from public.textbook_system_lesson_certifications header
          where header.lesson_id = lesson_id
            and header.file_id = candidate.candidate_file_id
            and header.ingestion_run_id = candidate.candidate_ingestion_run_id
            and header.preparation_run_id = candidate.candidate_preparation_run_id
            and header.status = 'certified'
       )
    ) then
    raise exception 'textbook_vietocr_candidate_regression';
  end if;

  perform pg_catalog.set_config(
    'app.vietocr_candidate_transition_id', candidate.id::text, true
  );
  update public.textbook_editions
     set active_ingestion_run_id = candidate.candidate_ingestion_run_id,
         updated_at = statement_timestamp()
   where id = candidate.edition_id;
  update private.textbook_vietocr_candidate_generations
     set state = 'active', activated_at = statement_timestamp(),
         updated_at = statement_timestamp()
   where id = candidate.id;
end
$function$;

revoke all on function private.activate_textbook_vietocr_candidate_generation(uuid,text)
from public, anon, authenticated;
grant execute on function private.activate_textbook_vietocr_candidate_generation(uuid,text)
to service_role;

create or replace function private.rollback_textbook_vietocr_candidate_generation(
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
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(requested_candidate_id::text || '|activate', 88)
  );
  select * into candidate
    from private.textbook_vietocr_candidate_generations
   where id = requested_candidate_id
   for update;
  if not found or candidate.state <> 'active'
    or candidate.evaluation_digest is distinct from expected_evaluation_digest
    or not exists (
      select 1 from public.textbook_editions edition
       where edition.id = candidate.edition_id
         and edition.active_ingestion_run_id = candidate.candidate_ingestion_run_id
       for update
    ) then
    raise exception 'textbook_vietocr_candidate_rollback_drift';
  end if;
  if not exists (
    select 1 from public.textbook_files file
    join public.textbook_ingestion_runs ingestion
      on ingestion.id = candidate.baseline_ingestion_run_id and ingestion.file_id = file.id
   where file.id = candidate.baseline_file_id
     and file.current_ingestion_run_id = ingestion.id
  ) then
    raise exception 'textbook_vietocr_candidate_baseline_unavailable';
  end if;

  perform pg_catalog.set_config(
    'app.vietocr_candidate_transition_id', candidate.id::text, true
  );
  update public.textbook_editions
     set active_ingestion_run_id = candidate.baseline_ingestion_run_id,
         updated_at = statement_timestamp()
   where id = candidate.edition_id;
  update private.textbook_vietocr_candidate_generations
     set state = 'rolled_back', rolled_back_at = statement_timestamp(),
         updated_at = statement_timestamp()
   where id = candidate.id;
end
$function$;

revoke all on function private.rollback_textbook_vietocr_candidate_generation(uuid,text)
from public, anon, authenticated;
grant execute on function private.rollback_textbook_vietocr_candidate_generation(uuid,text)
to service_role;

revoke all on function private.enforce_textbook_approved_pointer_immutability()
from public, anon, authenticated, service_role;
revoke all on function private.enforce_textbook_system_certification()
from public, anon, authenticated, service_role;
revoke all on function private.textbook_system_certification_attempt_guard()
from public, anon, authenticated, service_role;

comment on table private.textbook_vietocr_candidate_generations is
  'Private blue/green VietOCR generations. Candidate evidence is unservable until guarded activation.';
comment on function private.textbook_system_certification_source_is_certifiable(
  uuid,uuid,uuid,uuid,text
) is 'Current-or-registered-candidate certification authority; never use for serving.';
comment on function private.activate_textbook_vietocr_candidate_generation(uuid,text) is
  'Atomically activates a no-regression VietOCR candidate while retaining the exact rollback source.';

notify pgrst, 'reload schema';
