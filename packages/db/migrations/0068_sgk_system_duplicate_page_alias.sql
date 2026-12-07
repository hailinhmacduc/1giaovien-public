-- Append-only, page-bound evidence aliases for exact duplicate prepared text.
-- The local physical page remains the citation source; only a same-source,
-- byte-identical, trusted canonical chunk may supply retrieval text.

create table private.textbook_system_certification_duplicate_aliases (
  certification_id uuid not null
    references public.textbook_system_lesson_certifications(id) on delete restrict,
  preparation_run_id uuid not null
    references public.textbook_ai_preparation_runs(id) on delete restrict,
  source_fingerprint text not null check (source_fingerprint ~ '^[a-f0-9]{64}$'),
  local_prepared_chunk_id uuid not null
    references public.textbook_ai_prepared_chunks(id) on delete restrict,
  local_source_page_id uuid not null references public.textbook_pages(id) on delete restrict,
  local_source_page_content_hash text not null check (local_source_page_content_hash ~ '^[a-f0-9]{64}$'),
  local_content_hash text not null check (local_content_hash ~ '^[a-f0-9]{64}$'),
  canonical_prepared_chunk_id uuid not null
    references public.textbook_ai_prepared_chunks(id) on delete restrict,
  canonical_source_page_id uuid not null references public.textbook_pages(id) on delete restrict,
  canonical_source_page_content_hash text not null
    check (canonical_source_page_content_hash ~ '^[a-f0-9]{64}$'),
  canonical_content_hash text not null check (canonical_content_hash ~ '^[a-f0-9]{64}$'),
  alias_version text not null check (alias_version = 'sgk-system-duplicate-alias-v1'),
  alias_validation_hash text not null check (alias_validation_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  primary key (certification_id, local_prepared_chunk_id),
  check (local_prepared_chunk_id <> canonical_prepared_chunk_id),
  check (local_content_hash = canonical_content_hash)
);

create index textbook_system_duplicate_alias_canonical_idx
  on private.textbook_system_certification_duplicate_aliases
    (canonical_prepared_chunk_id, certification_id);

alter table private.textbook_system_certification_duplicate_aliases enable row level security;
revoke all on table private.textbook_system_certification_duplicate_aliases
from public, anon, authenticated, service_role;
alter table private.textbook_system_certification_duplicate_aliases force row level security;
create policy textbook_system_duplicate_alias_owner_read
  on private.textbook_system_certification_duplicate_aliases
  for select to postgres using (true);

create function private.textbook_system_duplicate_alias_validation_hash(
  requested_certification_id uuid,
  requested_preparation_run_id uuid,
  requested_source_fingerprint text,
  requested_local_prepared_chunk_id uuid,
  requested_local_source_page_id uuid,
  requested_local_source_page_content_hash text,
  requested_local_content_hash text,
  requested_canonical_prepared_chunk_id uuid,
  requested_canonical_source_page_id uuid,
  requested_canonical_source_page_content_hash text,
  requested_canonical_content_hash text,
  requested_alias_version text
)
returns text
language sql
immutable
set search_path = ''
as $function$
  select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'version', 1,
      'certificationId', requested_certification_id,
      'preparationRunId', requested_preparation_run_id,
      'sourceFingerprint', requested_source_fingerprint,
      'localPreparedChunkId', requested_local_prepared_chunk_id,
      'localSourcePageId', requested_local_source_page_id,
      'localSourcePageContentHash', requested_local_source_page_content_hash,
      'localContentHash', requested_local_content_hash,
      'canonicalPreparedChunkId', requested_canonical_prepared_chunk_id,
      'canonicalSourcePageId', requested_canonical_source_page_id,
      'canonicalSourcePageContentHash', requested_canonical_source_page_content_hash,
      'canonicalContentHash', requested_canonical_content_hash,
      'aliasVersion', requested_alias_version
    )::text, 'utf8'), 'sha256'), 'hex');
$function$;

revoke all on function private.textbook_system_duplicate_alias_validation_hash(
  uuid,uuid,text,uuid,uuid,text,text,uuid,uuid,text,text,text
) from public, anon, authenticated, service_role;

create function private.textbook_system_certification_duplicate_alias_is_eligible(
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
security definer
set search_path = ''
as $function$
  select private.textbook_system_certification_source_is_current(
      requested_edition_id, requested_lesson_id, requested_file_id,
      requested_ingestion_run_id, requested_preparation_run_id,
      requested_source_fingerprint, requested_certification_version
    ) and exists (
      select 1
        from public.textbook_lessons lesson
        join public.textbook_ai_prepared_chunks local_chunk
          on local_chunk.preparation_run_id = requested_preparation_run_id
        join public.textbook_pages local_page
          on local_page.id = local_chunk.source_page_id
         and local_page.edition_id = requested_edition_id
         and local_page.file_id = requested_file_id
         and local_page.ingestion_run_id = requested_ingestion_run_id
         and local_page.pdf_page_number between lesson.page_start and lesson.page_end
        join public.textbook_ai_prepared_chunks canonical_chunk
          on canonical_chunk.preparation_run_id = local_chunk.preparation_run_id
         and canonical_chunk.chunk_index = local_chunk.duplicate_of_chunk_index
        join public.textbook_pages canonical_page
          on canonical_page.id = canonical_chunk.source_page_id
         and canonical_page.edition_id = requested_edition_id
         and canonical_page.file_id = requested_file_id
         and canonical_page.ingestion_run_id = requested_ingestion_run_id
       where lesson.id = requested_lesson_id
         and lesson.edition_id = requested_edition_id
         and local_chunk.id <> canonical_chunk.id
         and local_chunk.source_page_content_hash = local_page.content_hash
         and local_chunk.content_hash = pg_catalog.encode(extensions.digest(
           pg_catalog.convert_to(local_chunk.content, 'utf8'), 'sha256'), 'hex')
         and not local_chunk.retrieval_eligible
         and local_chunk.duplicate_of_chunk_index is not null
         and 'duplicate_text' = any(local_chunk.quality_reasons)
         and not exists (
           select 1 from pg_catalog.unnest(local_chunk.quality_reasons) reason
            where reason not in (
              'duplicate_text','formula_source_unreviewed','visual_source_unreviewed',
              'soft_hyphen_removed','invisible_characters_removed','control_characters_removed'
            )
         )
         and canonical_chunk.source_page_content_hash = canonical_page.content_hash
         and canonical_chunk.content_hash = pg_catalog.encode(extensions.digest(
           pg_catalog.convert_to(canonical_chunk.content, 'utf8'), 'sha256'), 'hex')
         and canonical_chunk.retrieval_eligible
         and canonical_chunk.duplicate_of_chunk_index is null
         and not exists (
           select 1 from pg_catalog.unnest(canonical_chunk.quality_reasons) reason
            where reason not in (
              'formula_source_unreviewed','visual_source_unreviewed',
              'soft_hyphen_removed','invisible_characters_removed','control_characters_removed'
            )
         )
         and local_chunk.content = canonical_chunk.content
         and local_chunk.content_hash = canonical_chunk.content_hash
    );
$function$;

revoke all on function private.textbook_system_certification_duplicate_alias_is_eligible(
  uuid,uuid,uuid,uuid,uuid,text,text
) from public, anon, authenticated, service_role;
grant execute on function private.textbook_system_certification_duplicate_alias_is_eligible(
  uuid,uuid,uuid,uuid,uuid,text,text
) to service_role;

-- Validate the complete alias relationship from the supplied row values.  This
-- deliberately does not consult the alias table so the table trigger protects
-- even owner/superuser inserts that do not pass through the registration RPC.
create function private.textbook_system_certification_duplicate_alias_values_are_valid(
  requested_certification_id uuid,
  requested_preparation_run_id uuid,
  requested_source_fingerprint text,
  requested_local_prepared_chunk_id uuid,
  requested_local_source_page_id uuid,
  requested_local_source_page_content_hash text,
  requested_local_content_hash text,
  requested_canonical_prepared_chunk_id uuid,
  requested_canonical_source_page_id uuid,
  requested_canonical_source_page_content_hash text,
  requested_canonical_content_hash text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
      from public.textbook_system_lesson_certifications header
      join public.textbook_system_certification_jobs job
        on job.certification_id = header.id
      join public.textbook_ai_prepared_chunks local_chunk
        on local_chunk.id = requested_local_prepared_chunk_id
       and local_chunk.preparation_run_id = header.preparation_run_id
      join public.textbook_pages local_page
        on local_page.id = local_chunk.source_page_id
       and local_page.edition_id = header.edition_id
       and local_page.file_id = header.file_id
       and local_page.ingestion_run_id = header.ingestion_run_id
       and local_page.pdf_page_number between header.page_start and header.page_end
      join public.textbook_ai_prepared_chunks canonical_chunk
        on canonical_chunk.id = requested_canonical_prepared_chunk_id
       and canonical_chunk.preparation_run_id = header.preparation_run_id
       and canonical_chunk.chunk_index = local_chunk.duplicate_of_chunk_index
      join public.textbook_pages canonical_page
        on canonical_page.id = canonical_chunk.source_page_id
       and canonical_page.edition_id = header.edition_id
       and canonical_page.file_id = header.file_id
       and canonical_page.ingestion_run_id = header.ingestion_run_id
     where header.id = requested_certification_id
       and header.status = 'draft'
       and job.status = 'processing'
       and job.lease_token is not null
       and job.lease_expires_at > pg_catalog.clock_timestamp()
       and header.preparation_run_id = requested_preparation_run_id
       and header.source_fingerprint = requested_source_fingerprint
       and private.textbook_system_certification_source_is_current(
         header.edition_id,header.lesson_id,header.file_id,header.ingestion_run_id,
         header.preparation_run_id,header.source_fingerprint,header.certification_version
       )
       and local_chunk.id <> canonical_chunk.id
       and local_page.id = requested_local_source_page_id
       and local_page.content_hash = requested_local_source_page_content_hash
       and local_chunk.source_page_content_hash = local_page.content_hash
       and local_chunk.content_hash = requested_local_content_hash
       and local_chunk.content_hash = pg_catalog.encode(extensions.digest(
         pg_catalog.convert_to(local_chunk.content, 'utf8'), 'sha256'), 'hex')
       and not local_chunk.retrieval_eligible
       and local_chunk.duplicate_of_chunk_index is not null
       and 'duplicate_text' = any(local_chunk.quality_reasons)
       and not exists (
         select 1 from pg_catalog.unnest(local_chunk.quality_reasons) reason
          where reason not in (
            'duplicate_text','formula_source_unreviewed','visual_source_unreviewed',
            'soft_hyphen_removed','invisible_characters_removed','control_characters_removed'
          )
       )
       and canonical_page.id = requested_canonical_source_page_id
       and canonical_page.content_hash = requested_canonical_source_page_content_hash
       and canonical_chunk.source_page_content_hash = canonical_page.content_hash
       and canonical_chunk.content_hash = requested_canonical_content_hash
       and canonical_chunk.content_hash = pg_catalog.encode(extensions.digest(
         pg_catalog.convert_to(canonical_chunk.content, 'utf8'), 'sha256'), 'hex')
       and canonical_chunk.retrieval_eligible
       and canonical_chunk.duplicate_of_chunk_index is null
       and not exists (
         select 1 from pg_catalog.unnest(canonical_chunk.quality_reasons) reason
          where reason not in (
            'formula_source_unreviewed','visual_source_unreviewed',
            'soft_hyphen_removed','invisible_characters_removed','control_characters_removed'
          )
       )
       and local_chunk.content = canonical_chunk.content
       and local_chunk.content_hash = canonical_chunk.content_hash
       and requested_local_content_hash = requested_canonical_content_hash
  );
$function$;

revoke all on function private.textbook_system_certification_duplicate_alias_values_are_valid(
  uuid,uuid,text,uuid,uuid,text,text,uuid,uuid,text,text
) from public, anon, authenticated, service_role;

create function private.textbook_system_certification_chunk_is_trusted(
  requested_certification_id uuid,
  requested_local_prepared_chunk_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
      from public.textbook_system_lesson_certifications header
      join public.textbook_ai_prepared_chunks local_chunk
        on local_chunk.id = requested_local_prepared_chunk_id
       and local_chunk.preparation_run_id = header.preparation_run_id
      join public.textbook_pages local_page
        on local_page.id = local_chunk.source_page_id
       and local_page.edition_id = header.edition_id
       and local_page.file_id = header.file_id
       and local_page.ingestion_run_id = header.ingestion_run_id
       and local_page.pdf_page_number between header.page_start and header.page_end
     where header.id = requested_certification_id
       and local_chunk.source_page_content_hash = local_page.content_hash
       and local_chunk.content_hash = pg_catalog.encode(extensions.digest(
         pg_catalog.convert_to(local_chunk.content, 'utf8'), 'sha256'), 'hex')
       and (
         (
           local_chunk.retrieval_eligible
           and local_chunk.duplicate_of_chunk_index is null
           and not exists (
             select 1 from pg_catalog.unnest(local_chunk.quality_reasons) reason
              where reason not in (
                'formula_source_unreviewed','visual_source_unreviewed',
                'soft_hyphen_removed','invisible_characters_removed','control_characters_removed'
              )
           )
           and not exists (
             select 1 from private.textbook_system_certification_duplicate_aliases alias
              where alias.certification_id = header.id
                and alias.local_prepared_chunk_id = local_chunk.id
           )
         )
         or exists (
           select 1
             from private.textbook_system_certification_duplicate_aliases alias
             join public.textbook_ai_prepared_chunks canonical_chunk
               on canonical_chunk.id = alias.canonical_prepared_chunk_id
              and canonical_chunk.preparation_run_id = header.preparation_run_id
              and canonical_chunk.chunk_index = local_chunk.duplicate_of_chunk_index
             join public.textbook_pages canonical_page
               on canonical_page.id = canonical_chunk.source_page_id
              and canonical_page.edition_id = header.edition_id
              and canonical_page.file_id = header.file_id
              and canonical_page.ingestion_run_id = header.ingestion_run_id
            where alias.certification_id = header.id
              and alias.local_prepared_chunk_id = local_chunk.id
              and alias.preparation_run_id = header.preparation_run_id
              and alias.source_fingerprint = header.source_fingerprint
              and alias.local_source_page_id = local_chunk.source_page_id
              and alias.local_source_page_content_hash = local_page.content_hash
              and alias.local_content_hash = local_chunk.content_hash
              and alias.canonical_source_page_id = canonical_chunk.source_page_id
              and alias.canonical_source_page_content_hash = canonical_page.content_hash
              and alias.canonical_content_hash = canonical_chunk.content_hash
              and alias.local_content_hash = alias.canonical_content_hash
              and local_chunk.id <> canonical_chunk.id
              and not local_chunk.retrieval_eligible
              and local_chunk.duplicate_of_chunk_index is not null
              and 'duplicate_text' = any(local_chunk.quality_reasons)
              and not exists (
                select 1 from pg_catalog.unnest(local_chunk.quality_reasons) reason
                 where reason not in (
                   'duplicate_text','formula_source_unreviewed','visual_source_unreviewed',
                   'soft_hyphen_removed','invisible_characters_removed','control_characters_removed'
                 )
              )
              and canonical_chunk.source_page_content_hash = canonical_page.content_hash
              and canonical_chunk.content_hash = pg_catalog.encode(extensions.digest(
                pg_catalog.convert_to(canonical_chunk.content, 'utf8'), 'sha256'), 'hex')
              and canonical_chunk.retrieval_eligible
              and canonical_chunk.duplicate_of_chunk_index is null
              and not exists (
                select 1 from pg_catalog.unnest(canonical_chunk.quality_reasons) reason
                 where reason not in (
                   'formula_source_unreviewed','visual_source_unreviewed',
                   'soft_hyphen_removed','invisible_characters_removed','control_characters_removed'
                 )
              )
              and local_chunk.content = canonical_chunk.content
              and local_chunk.content_hash = canonical_chunk.content_hash
              and alias.alias_version = 'sgk-system-duplicate-alias-v1'
              and alias.alias_validation_hash =
                private.textbook_system_duplicate_alias_validation_hash(
                  alias.certification_id,alias.preparation_run_id,alias.source_fingerprint,
                  alias.local_prepared_chunk_id,alias.local_source_page_id,
                  alias.local_source_page_content_hash,alias.local_content_hash,
                  alias.canonical_prepared_chunk_id,alias.canonical_source_page_id,
                  alias.canonical_source_page_content_hash,alias.canonical_content_hash,
                  alias.alias_version
                )
         )
       )
  );
$function$;

revoke all on function private.textbook_system_certification_chunk_is_trusted(uuid,uuid)
from public, anon, authenticated, service_role;
grant execute on function private.textbook_system_certification_chunk_is_trusted(uuid,uuid)
to service_role;

create function private.enforce_textbook_system_certification_duplicate_alias()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  expected_hash text;
begin
  if tg_op <> 'INSERT' then
    raise exception 'textbook_system_certification_duplicate_alias_immutable';
  end if;
  if new.alias_version <> 'sgk-system-duplicate-alias-v1'
    or not private.textbook_system_certification_duplicate_alias_values_are_valid(
      new.certification_id,new.preparation_run_id,new.source_fingerprint,
      new.local_prepared_chunk_id,new.local_source_page_id,
      new.local_source_page_content_hash,new.local_content_hash,
      new.canonical_prepared_chunk_id,new.canonical_source_page_id,
      new.canonical_source_page_content_hash,new.canonical_content_hash
    ) then
    raise exception 'textbook_system_certification_duplicate_alias_scope_invalid';
  end if;
  expected_hash := private.textbook_system_duplicate_alias_validation_hash(
    new.certification_id,new.preparation_run_id,new.source_fingerprint,
    new.local_prepared_chunk_id,new.local_source_page_id,
    new.local_source_page_content_hash,new.local_content_hash,
    new.canonical_prepared_chunk_id,new.canonical_source_page_id,
    new.canonical_source_page_content_hash,new.canonical_content_hash,new.alias_version
  );
  new.alias_validation_hash := expected_hash;
  return new;
end;
$function$;

revoke all on function private.enforce_textbook_system_certification_duplicate_alias()
from public, anon, authenticated, service_role;
create trigger z_textbook_system_certification_duplicate_alias_integrity
before insert or update or delete on private.textbook_system_certification_duplicate_aliases
for each row execute function private.enforce_textbook_system_certification_duplicate_alias();

create function private.register_textbook_system_certification_duplicate_alias(
  requested_certification_id uuid,
  requested_job_id uuid,
  requested_lease_token uuid,
  requested_local_prepared_chunk_id uuid,
  requested_local_source_page_id uuid,
  requested_local_source_page_content_hash text,
  requested_local_content_hash text,
  requested_canonical_prepared_chunk_id uuid,
  requested_canonical_source_page_id uuid,
  requested_canonical_source_page_content_hash text,
  requested_canonical_content_hash text,
  requested_source_fingerprint text
)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  existing private.textbook_system_certification_duplicate_aliases%rowtype;
  inserted_hash text;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    requested_certification_id::text || '|' || requested_local_prepared_chunk_id::text, 68
  ));
  if not exists (
    select 1 from public.textbook_system_lesson_certifications header
      join public.textbook_system_certification_jobs job on job.certification_id=header.id
     where header.id=requested_certification_id and job.id=requested_job_id
       and job.lease_token=requested_lease_token and job.status='processing'
       and job.lease_expires_at>pg_catalog.clock_timestamp()
       and header.status='draft' and header.source_fingerprint=requested_source_fingerprint
  ) then raise exception 'textbook_system_certification_duplicate_alias_lease_invalid'; end if;

  select alias.* into existing
    from private.textbook_system_certification_duplicate_aliases alias
   where alias.certification_id=requested_certification_id
     and alias.local_prepared_chunk_id=requested_local_prepared_chunk_id;
  if found then
    if existing.canonical_prepared_chunk_id <> requested_canonical_prepared_chunk_id
      or existing.local_source_page_id <> requested_local_source_page_id
      or existing.local_source_page_content_hash <> requested_local_source_page_content_hash
      or existing.local_content_hash <> requested_local_content_hash
      or existing.canonical_source_page_id <> requested_canonical_source_page_id
      or existing.canonical_source_page_content_hash <> requested_canonical_source_page_content_hash
      or existing.canonical_content_hash <> requested_canonical_content_hash
      or existing.source_fingerprint <> requested_source_fingerprint then
      raise exception 'textbook_system_certification_duplicate_alias_conflict';
    end if;
    return existing.alias_validation_hash;
  end if;

  insert into private.textbook_system_certification_duplicate_aliases
    (certification_id,preparation_run_id,source_fingerprint,
     local_prepared_chunk_id,local_source_page_id,local_source_page_content_hash,local_content_hash,
     canonical_prepared_chunk_id,canonical_source_page_id,
     canonical_source_page_content_hash,canonical_content_hash,
     alias_version,alias_validation_hash)
  select header.id,header.preparation_run_id,header.source_fingerprint,
         local_chunk.id,local_page.id,local_page.content_hash,local_chunk.content_hash,
         canonical_chunk.id,canonical_page.id,canonical_page.content_hash,canonical_chunk.content_hash,
         'sgk-system-duplicate-alias-v1','0'::text || pg_catalog.repeat('0',63)
    from public.textbook_system_lesson_certifications header
    join public.textbook_ai_prepared_chunks local_chunk
      on local_chunk.id=requested_local_prepared_chunk_id
     and local_chunk.preparation_run_id=header.preparation_run_id
    join public.textbook_pages local_page on local_page.id=local_chunk.source_page_id
     and local_page.edition_id=header.edition_id and local_page.file_id=header.file_id
     and local_page.ingestion_run_id=header.ingestion_run_id
     and local_page.pdf_page_number between header.page_start and header.page_end
    join public.textbook_ai_prepared_chunks canonical_chunk
      on canonical_chunk.id=requested_canonical_prepared_chunk_id
     and canonical_chunk.preparation_run_id=header.preparation_run_id
     and canonical_chunk.chunk_index=local_chunk.duplicate_of_chunk_index
    join public.textbook_pages canonical_page on canonical_page.id=canonical_chunk.source_page_id
     and canonical_page.edition_id=header.edition_id and canonical_page.file_id=header.file_id
     and canonical_page.ingestion_run_id=header.ingestion_run_id
   where header.id=requested_certification_id
     and header.source_fingerprint=requested_source_fingerprint
     and local_chunk.id<>canonical_chunk.id
     and local_page.id=requested_local_source_page_id
     and local_page.content_hash=requested_local_source_page_content_hash
     and local_chunk.content_hash=requested_local_content_hash
     and canonical_page.id=requested_canonical_source_page_id
     and canonical_page.content_hash=requested_canonical_source_page_content_hash
     and canonical_chunk.content_hash=requested_canonical_content_hash
     and local_chunk.source_page_content_hash=local_page.content_hash
     and local_chunk.content_hash=pg_catalog.encode(extensions.digest(
       pg_catalog.convert_to(local_chunk.content,'utf8'),'sha256'),'hex')
     and not local_chunk.retrieval_eligible and local_chunk.duplicate_of_chunk_index is not null
     and 'duplicate_text'=any(local_chunk.quality_reasons)
     and not exists (select 1 from pg_catalog.unnest(local_chunk.quality_reasons) reason
       where reason not in ('duplicate_text','formula_source_unreviewed','visual_source_unreviewed',
         'soft_hyphen_removed','invisible_characters_removed','control_characters_removed'))
     and canonical_chunk.source_page_content_hash=canonical_page.content_hash
     and canonical_chunk.content_hash=pg_catalog.encode(extensions.digest(
       pg_catalog.convert_to(canonical_chunk.content,'utf8'),'sha256'),'hex')
     and canonical_chunk.retrieval_eligible and canonical_chunk.duplicate_of_chunk_index is null
     and not exists (select 1 from pg_catalog.unnest(canonical_chunk.quality_reasons) reason
       where reason not in ('formula_source_unreviewed','visual_source_unreviewed',
         'soft_hyphen_removed','invisible_characters_removed','control_characters_removed'))
     and local_chunk.content=canonical_chunk.content
     and local_chunk.content_hash=canonical_chunk.content_hash
  returning alias_validation_hash into inserted_hash;
  if inserted_hash is null then
    raise exception 'textbook_system_certification_duplicate_alias_ineligible';
  end if;
  return inserted_hash;
end;
$function$;

revoke all on function private.register_textbook_system_certification_duplicate_alias(
  uuid,uuid,uuid,uuid,uuid,text,text,uuid,uuid,text,text,text
) from public, anon, authenticated, service_role;
grant execute on function private.register_textbook_system_certification_duplicate_alias(
  uuid,uuid,uuid,uuid,uuid,text,text,uuid,uuid,text,text,text
) to service_role;

create function private.textbook_system_certification_chunk_validation_hash(
  requested_certification_id uuid,
  requested_prepared_chunk_id uuid,
  requested_source_page_id uuid,
  requested_source_page_content_hash text,
  requested_evidence_kind text,
  requested_source_char_start integer,
  requested_source_char_end integer,
  requested_content_hash text,
  requested_quality_status text,
  requested_quality_reasons text[],
  requested_capability text,
  requested_canonical_content_hash text,
  requested_validation_version text
)
returns text
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'version', case when alias.certification_id is null then 1 else 2 end,
      'certificationId', requested_certification_id,
      'preparedChunkId', requested_prepared_chunk_id,
      'sourcePageId', requested_source_page_id,
      'sourcePageContentHash', requested_source_page_content_hash,
      'evidenceKind', requested_evidence_kind,
      'sourceCharStart', requested_source_char_start,
      'sourceCharEnd', requested_source_char_end,
      'contentHash', requested_content_hash,
      'qualityStatus', requested_quality_status,
      'qualityReasons', requested_quality_reasons,
      'capability', requested_capability,
      'canonicalContentHash', requested_canonical_content_hash,
      'validationVersion', requested_validation_version
    ) || case when alias.certification_id is null then '{}'::jsonb else pg_catalog.jsonb_build_object(
      'duplicateAlias', pg_catalog.jsonb_build_object(
        'localPreparedChunkId',alias.local_prepared_chunk_id,
        'localSourcePageId',alias.local_source_page_id,
        'localSourcePageContentHash',alias.local_source_page_content_hash,
        'localContentHash',alias.local_content_hash,
        'canonicalPreparedChunkId',alias.canonical_prepared_chunk_id,
        'canonicalSourcePageId',alias.canonical_source_page_id,
        'canonicalSourcePageContentHash',alias.canonical_source_page_content_hash,
        'canonicalContentHash',alias.canonical_content_hash,
        'aliasVersion',alias.alias_version,
        'aliasValidationHash',alias.alias_validation_hash
      )
    ) end::text, 'utf8'), 'sha256'), 'hex')
    from (select 1) singleton
    left join private.textbook_system_certification_duplicate_aliases alias
      on alias.certification_id=requested_certification_id
     and alias.local_prepared_chunk_id=requested_prepared_chunk_id;
$function$;

revoke all on function private.textbook_system_certification_chunk_validation_hash(
  uuid,uuid,uuid,text,text,integer,integer,text,text,text[],text,text,text
) from public, anon, authenticated, service_role;
grant execute on function private.textbook_system_certification_chunk_validation_hash(
  uuid,uuid,uuid,text,text,integer,integer,text,text,text[],text,text,text
) to service_role;

-- Patch the exact 0058 trigger body in-place. Each replacement is asserted so
-- schema drift aborts the migration instead of weakening the verifier.
do $migration$
declare
  definition text;
  before_patch text;
begin
  select pg_catalog.pg_get_functiondef(
    'private.enforce_textbook_system_certification()'::pg_catalog.regprocedure
  ) into definition;

  before_patch := definition;
  definition := pg_catalog.replace(definition, $old$
           or not chunk.retrieval_eligible
           or chunk.duplicate_of_chunk_index is not null
           or exists (
             select 1 from unnest(chunk.quality_reasons) reason
              where reason not in (
                'formula_source_unreviewed','visual_source_unreviewed','soft_hyphen_removed',
                'invisible_characters_removed','control_characters_removed'
              )
           )
$old$, $new$
           or not private.textbook_system_certification_chunk_is_trusted(new.id, chunk.id)
$new$);
  if definition = before_patch then raise exception 'duplicate_alias_header_guard_patch_missing'; end if;

  before_patch := definition;
  definition := pg_catalog.replace(definition, $old$
    if not current_chunk.retrieval_eligible
      or current_chunk.duplicate_of_chunk_index is not null
      or exists (
        select 1 from unnest(current_chunk.quality_reasons) reason
         where reason not in (
           'formula_source_unreviewed','visual_source_unreviewed','soft_hyphen_removed',
           'invisible_characters_removed','control_characters_removed'
         )
      ) then
      raise exception 'textbook_system_certification_chunk_untrusted';
    end if;
$old$, $new$
    if not private.textbook_system_certification_chunk_is_trusted(
      new.certification_id, new.prepared_chunk_id
    ) then
      raise exception 'textbook_system_certification_chunk_untrusted';
    end if;
$new$);
  if definition = before_patch then raise exception 'duplicate_alias_chunk_guard_patch_missing'; end if;

  before_patch := definition;
  definition := pg_catalog.replace(definition, $old$
    new.chunk_validation_hash := pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(pg_catalog.jsonb_build_object(
        'version', 1, 'certificationId', new.certification_id,
        'preparedChunkId', new.prepared_chunk_id, 'sourcePageId', new.source_page_id,
        'sourcePageContentHash', new.source_page_content_hash, 'evidenceKind', new.evidence_kind,
        'sourceCharStart', new.source_char_start, 'sourceCharEnd', new.source_char_end,
        'contentHash', new.content_hash, 'qualityStatus', new.quality_status,
        'qualityReasons', new.quality_reasons, 'capability', new.capability,
        'canonicalContentHash', new.canonical_content_hash,
        'validationVersion', new.validation_version
      )::text, 'utf8'), 'sha256'), 'hex');
$old$, $new$
    new.chunk_validation_hash := private.textbook_system_certification_chunk_validation_hash(
      new.certification_id,new.prepared_chunk_id,new.source_page_id,
      new.source_page_content_hash,new.evidence_kind,new.source_char_start,
      new.source_char_end,new.content_hash,new.quality_status,new.quality_reasons,
      new.capability,new.canonical_content_hash,new.validation_version
    );
$new$);
  if definition = before_patch then raise exception 'duplicate_alias_chunk_hash_patch_missing'; end if;
  execute definition;
end
$migration$;

-- Patch the 0059 verifier now stored in private by 0067. Existing direct
-- packages retain the byte-identical v1 chunk hash; alias rows use v2.
do $migration$
declare
  definition text;
  before_patch text;
begin
  select pg_catalog.pg_get_functiondef(
    'private.verify_textbook_system_grounding_package(uuid)'::pg_catalog.regprocedure
  ) into definition;
  before_patch := definition;
  definition := pg_catalog.replace(definition, $old$
              or not chunk.retrieval_eligible
              or chunk.duplicate_of_chunk_index is not null
              or mapped.validation_version <> header.certification_version
              or exists (
                select 1 from unnest(chunk.quality_reasons) reason
                 where reason not in (
                   'formula_source_unreviewed','visual_source_unreviewed','soft_hyphen_removed',
                   'invisible_characters_removed','control_characters_removed'
                 )
              )
$old$, $new$
              or not private.textbook_system_certification_chunk_is_trusted(header.id, chunk.id)
              or mapped.validation_version <> header.certification_version
$new$);
  if definition = before_patch then raise exception 'duplicate_alias_verifier_guard_patch_missing'; end if;

  before_patch := definition;
  definition := pg_catalog.replace(definition, $old$
              or mapped.chunk_validation_hash <> pg_catalog.encode(extensions.digest(
                pg_catalog.convert_to(pg_catalog.jsonb_build_object(
                  'version', 1,
                  'certificationId', mapped.certification_id,
                  'preparedChunkId', mapped.prepared_chunk_id,
                  'sourcePageId', mapped.source_page_id,
                  'sourcePageContentHash', mapped.source_page_content_hash,
                  'evidenceKind', mapped.evidence_kind,
                  'sourceCharStart', mapped.source_char_start,
                  'sourceCharEnd', mapped.source_char_end,
                  'contentHash', mapped.content_hash,
                  'qualityStatus', mapped.quality_status,
                  'qualityReasons', mapped.quality_reasons,
                  'capability', mapped.capability,
                  'canonicalContentHash', mapped.canonical_content_hash,
                  'validationVersion', mapped.validation_version
                )::text, 'utf8'), 'sha256'), 'hex')
$old$, $new$
              or mapped.chunk_validation_hash <>
                private.textbook_system_certification_chunk_validation_hash(
                  mapped.certification_id,mapped.prepared_chunk_id,mapped.source_page_id,
                  mapped.source_page_content_hash,mapped.evidence_kind,mapped.source_char_start,
                  mapped.source_char_end,mapped.content_hash,mapped.quality_status,
                  mapped.quality_reasons,mapped.capability,mapped.canonical_content_hash,
                  mapped.validation_version
                )
$new$);
  if definition = before_patch then raise exception 'duplicate_alias_verifier_hash_patch_missing'; end if;
  execute definition;
end
$migration$;

create function public.list_textbook_system_certification_duplicate_aliases(
  target_certification_ids uuid[]
)
returns table(
  certification_id uuid,
  local_prepared_chunk_id uuid,
  local_source_page_id uuid,
  local_source_page_content_hash text,
  local_content_hash text,
  canonical_prepared_chunk_id uuid,
  canonical_source_page_id uuid,
  canonical_source_page_content_hash text,
  canonical_content_hash text,
  alias_version text,
  alias_validation_hash text
)
language sql
stable
security definer
set search_path = ''
as $function$
  select alias.certification_id,alias.local_prepared_chunk_id,alias.local_source_page_id,
         alias.local_source_page_content_hash,alias.local_content_hash,
         alias.canonical_prepared_chunk_id,alias.canonical_source_page_id,
         alias.canonical_source_page_content_hash,alias.canonical_content_hash,
         alias.alias_version,alias.alias_validation_hash
    from private.textbook_system_certification_duplicate_aliases alias
   where pg_catalog.cardinality(target_certification_ids) between 1 and 999
     and alias.certification_id=any(target_certification_ids)
     and private.textbook_system_certification_chunk_is_trusted(
       alias.certification_id,alias.local_prepared_chunk_id
     )
   order by alias.certification_id,alias.local_prepared_chunk_id;
$function$;

revoke all on function public.list_textbook_system_certification_duplicate_aliases(uuid[])
from public, anon, authenticated, service_role;
grant execute on function public.list_textbook_system_certification_duplicate_aliases(uuid[])
to service_role;

comment on table private.textbook_system_certification_duplicate_aliases is
  'Immutable local-page to trusted canonical-chunk aliases for exact duplicate text; contains no corpus text.';
comment on function public.list_textbook_system_certification_duplicate_aliases(uuid[]) is
  'Bounded service-only content-free alias bindings for verified system package loading.';

notify pgrst, 'reload schema';
