-- Replace the 0069 legacy-alias compatibility helper whose 69-byte identifier
-- exceeded PostgreSQL NAMEDATALEN. The stored identifier was truncated to 63
-- bytes and emitted one NOTICE whenever the verifier parsed the call. Hash
-- inputs and verifier compatibility semantics remain byte-identical.

create function private.sgk_cert_legacy_0068_alias_chunk_hash(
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

revoke all on function private.sgk_cert_legacy_0068_alias_chunk_hash(
  uuid,uuid,uuid,text,text,integer,integer,text,text,text[],text,text,text
) from public, anon, authenticated, service_role;

create or replace function private.textbook_system_certification_chunk_validation_hash_is_valid(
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
    ) or requested_validation_hash=private.sgk_cert_legacy_0068_alias_chunk_hash(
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
  obsolete_oid oid;
begin
  obsolete_oid := pg_catalog.to_regprocedure(
    'private.textbook_system_certification_legacy_0068_alias_chunk_validatio(uuid,uuid,uuid,text,text,integer,integer,text,text,text[],text,text,text)'
  )::oid;

  if obsolete_oid is null then
    raise exception 'legacy_0068_truncated_helper_missing';
  end if;
  if exists (select 1 from pg_catalog.pg_depend dependency where dependency.refobjid=obsolete_oid) then
    raise exception 'legacy_0068_truncated_helper_dependency_present';
  end if;
end
$migration$;

revoke all on function private.textbook_system_certification_legacy_0068_alias_chunk_validatio(
  uuid,uuid,uuid,text,text,integer,integer,text,text,text[],text,text,text
) from public, anon, authenticated, service_role;

drop function private.textbook_system_certification_legacy_0068_alias_chunk_validatio(
  uuid,uuid,uuid,text,text,integer,integer,text,text,text[],text,text,text
);

notify pgrst, 'reload schema';
