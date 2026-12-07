-- Correct the 0068 JSONB/text cast precedence bug without rewriting immutable
-- certified mappings. Direct v1 mappings use the byte-identical pre-0068 hash;
-- new alias mappings use canonical merged JSON v2. The verifier alone accepts
-- the deterministic legacy 0068 alias concat hash when the exact immutable
-- alias provenance remains fully trusted.

create or replace function private.textbook_system_certification_chunk_validation_hash(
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
  select pg_catalog.encode(extensions.digest(pg_catalog.convert_to((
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
    ) end)::text, 'utf8'), 'sha256'), 'hex')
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

create function private.textbook_system_certification_legacy_0068_alias_chunk_validation_hash(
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
      'version', 2,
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
    )::text || pg_catalog.jsonb_build_object(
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
    )::text, 'utf8'), 'sha256'), 'hex')
    from private.textbook_system_certification_duplicate_aliases alias
   where alias.certification_id=requested_certification_id
     and alias.local_prepared_chunk_id=requested_prepared_chunk_id
     and alias.local_source_page_id=requested_source_page_id
     and alias.local_source_page_content_hash=requested_source_page_content_hash
     and alias.local_content_hash=requested_content_hash
     and alias.canonical_content_hash=requested_canonical_content_hash
     and alias.alias_version='sgk-system-duplicate-alias-v1'
     and alias.alias_validation_hash=private.textbook_system_duplicate_alias_validation_hash(
       alias.certification_id,alias.preparation_run_id,alias.source_fingerprint,
       alias.local_prepared_chunk_id,alias.local_source_page_id,
       alias.local_source_page_content_hash,alias.local_content_hash,
       alias.canonical_prepared_chunk_id,alias.canonical_source_page_id,
       alias.canonical_source_page_content_hash,alias.canonical_content_hash,
       alias.alias_version
     )
     and private.textbook_system_certification_chunk_is_trusted(
       requested_certification_id,requested_prepared_chunk_id
     );
$function$;

revoke all on function private.textbook_system_certification_legacy_0068_alias_chunk_validation_hash(
  uuid,uuid,uuid,text,text,integer,integer,text,text,text[],text,text,text
) from public, anon, authenticated, service_role;

create function private.textbook_system_certification_chunk_validation_hash_is_valid(
  requested_validation_hash text,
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
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(
    requested_validation_hash=private.textbook_system_certification_chunk_validation_hash(
      requested_certification_id,requested_prepared_chunk_id,requested_source_page_id,
      requested_source_page_content_hash,requested_evidence_kind,requested_source_char_start,
      requested_source_char_end,requested_content_hash,requested_quality_status,
      requested_quality_reasons,requested_capability,requested_canonical_content_hash,
      requested_validation_version
    ) or requested_validation_hash=
      private.textbook_system_certification_legacy_0068_alias_chunk_validation_hash(
        requested_certification_id,requested_prepared_chunk_id,requested_source_page_id,
        requested_source_page_content_hash,requested_evidence_kind,requested_source_char_start,
        requested_source_char_end,requested_content_hash,requested_quality_status,
        requested_quality_reasons,requested_capability,requested_canonical_content_hash,
        requested_validation_version
      ), false
  );
$function$;

revoke all on function private.textbook_system_certification_chunk_validation_hash_is_valid(
  text,uuid,uuid,uuid,text,text,integer,integer,text,text,text[],text,text,text
) from public, anon, authenticated, service_role;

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
              or mapped.chunk_validation_hash <>
                private.textbook_system_certification_chunk_validation_hash(
                  mapped.certification_id,mapped.prepared_chunk_id,mapped.source_page_id,
                  mapped.source_page_content_hash,mapped.evidence_kind,mapped.source_char_start,
                  mapped.source_char_end,mapped.content_hash,mapped.quality_status,
                  mapped.quality_reasons,mapped.capability,mapped.canonical_content_hash,
                  mapped.validation_version
                )
$old$, $new$
              or not private.textbook_system_certification_chunk_validation_hash_is_valid(
                mapped.chunk_validation_hash,mapped.certification_id,mapped.prepared_chunk_id,
                mapped.source_page_id,mapped.source_page_content_hash,mapped.evidence_kind,
                mapped.source_char_start,mapped.source_char_end,mapped.content_hash,
                mapped.quality_status,mapped.quality_reasons,mapped.capability,
                mapped.canonical_content_hash,mapped.validation_version
              )
$new$);
  if definition=before_patch then raise exception 'chunk_hash_compatibility_verifier_patch_missing'; end if;
  execute definition;
end
$migration$;

notify pgrst, 'reload schema';
