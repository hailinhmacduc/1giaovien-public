import { pathToFileURL } from "node:url";
import pg from "pg";
import { assertLocalPostgresTarget } from "./local-target-safety.mjs";

export const EXPECTED_TEXTBOOK_TABLES = Object.freeze([
  "platform_user_roles",
  "textbook_assets",
  "textbook_chunks",
  "textbook_chunk_builds",
  "textbook_catalog_subject_assignments",
  "textbook_editions",
  "textbook_files",
  "textbook_ingestion_runs",
  "textbook_job_outbox",
  "textbook_lesson_publication_chunks",
  "textbook_lesson_publication_pages",
  "textbook_lesson_publications",
  "textbook_lesson_scope_reviews",
  "textbook_outcome_links",
  "textbook_pages",
  "textbook_page_asset_reviews",
  "textbook_series",
  "textbook_storage_objects",
  "textbook_system_certification_assets",
  "textbook_system_certification_chunks",
  "textbook_system_certification_jobs",
  "textbook_system_certification_pages",
  "textbook_system_lesson_certifications",
  "textbook_system_source_classifications",
  "textbook_units",
  "textbooks",
]);

export const EXPECTED_TEXTBOOK_INTEGRITY_TRIGGERS = Object.freeze([
  "a_textbook_editions_approved_delete",
  "a_textbook_files_approved_delete",
  "a_textbook_runs_approved_delete",
  "q_textbook_assets_storage_identity",
  "q_textbook_files_storage_identity",
  "q_textbook_pages_storage_identity",
  "q_textbook_storage_registry_identity",
  "r_textbook_ingestion_runs_approval_guard",
  "r_textbook_job_outbox_work_key",
  "s_textbook_chunk_locator_order",
  "s_textbook_ingestion_run_execution_state",
  "s_textbook_job_outbox_transition",
  "t_textbook_catalog_subject_assignments_integrity",
  "u_textbook_assets_storage_owner",
  "u_textbook_files_storage_owner",
  "u_textbook_pages_storage_owner",
  "v_textbook_files_reservation_lifecycle",
  "z_textbook_assets_review_integrity",
  "z_textbook_lesson_publication_chunks_integrity",
  "z_textbook_lesson_publication_pages_integrity",
  "z_textbook_lesson_publications_integrity",
  "z_textbook_lesson_scope_reviews_integrity",
  "z_textbook_page_asset_reviews_integrity",
  "z_textbook_system_certification_assets_integrity",
  "z_textbook_system_certification_chunks_integrity",
  "z_textbook_system_certification_jobs_integrity",
  "z_textbook_system_certification_pages_integrity",
  "z_textbook_system_lesson_certifications_integrity",
  "z_textbook_system_source_classifications_integrity",
  "zz_textbook_lesson_publications_scope_review_integrity",
]);

export const EXPECTED_AUTHENTICATED_GRANTS = Object.freeze([
  ["platform_user_roles", "SELECT"],
  ["textbook_editions", "SELECT"],
  ["textbook_series", "DELETE"],
  ["textbook_series", "INSERT"],
  ["textbook_series", "SELECT"],
  ["textbook_series", "UPDATE"],
  ["textbooks", "SELECT"],
]);

export const EXPECTED_SECURITY_DEFINER_SIGNATURES = Object.freeze([
  // 0053 source-revision invalidation internals are trigger-only. They retain
  // explicit empty ACLs and are not directly callable by browser/server roles.
  "private.bump_textbook_ai_source_revision(uuid)",
  "private.bump_textbook_ai_source_revisions(uuid[])",
  "private.invalidate_textbook_ai_preparation(uuid, bigint)",
  "private.revise_deleted_textbook_assets()",
  "private.revise_deleted_textbook_page_asset_reviews()",
  "private.revise_deleted_textbook_pages()",
  "private.revise_inserted_textbook_assets()",
  "private.revise_inserted_textbook_page_asset_reviews()",
  "private.revise_inserted_textbook_pages()",
  "private.revise_textbook_file_ai_source()",
  "private.revise_updated_textbook_assets()",
  "private.revise_updated_textbook_page_asset_reviews()",
  "private.revise_updated_textbook_pages()",
  "private.textbook_ai_preparation_legacy_source_fingerprint(uuid, uuid)",
  // Exact worker-only source-fence surface.
  "private.clear_textbook_ai_prepared_chunks(uuid, uuid, bigint, uuid)",
  "private.insert_textbook_ai_prepared_chunks(uuid, uuid, bigint, uuid, jsonb)",
  "private.textbook_ai_preparation_revision_fingerprint(uuid, uuid, bigint)",
  "private.textbook_ai_preparation_source_fingerprint(uuid, uuid)",
  "private.textbook_ai_preparation_source_fingerprint_matches(uuid, uuid, text, text)",
  "private.textbook_ai_preparation_source_snapshot(uuid, uuid)",
  "private.textbook_ai_preparation_v2_source_fingerprint(uuid, uuid)",
  "private.has_org_role(uuid, org_role[])",
  "private.has_platform_role(platform_role)",
  "private.is_org_member(uuid)",
  // Homeroom RLS predicates and pre-membership student insertion must bypass
  // self-referential RLS. They are fixed-search-path private helpers with the
  // separately audited authenticated-only schema USAGE below; public homeroom
  // RPCs remain SECURITY INVOKER.
  "private.homeroom_can_manage_class(uuid)",
  "private.homeroom_can_read_class(uuid)",
  "private.homeroom_insert_student_for_managed_class(uuid, jsonb)",
  // This is the only public RPC exception: 0025 locks its search_path, object
  // references, execute ACL, and actor to the authenticated owner.
  "public.save_teacher_settings(jsonb)",
]);

export const EXPECTED_AUTHENTICATED_SECURITY_DEFINERS = Object.freeze([
  "private.has_org_role(uuid, org_role[])",
  "private.has_platform_role(platform_role)",
  "private.is_org_member(uuid)",
  "private.homeroom_can_manage_class(uuid)",
  "private.homeroom_can_read_class(uuid)",
  "private.homeroom_insert_student_for_managed_class(uuid, jsonb)",
  "public.save_teacher_settings(jsonb)",
]);

export const EXPECTED_SERVICE_ROLE_SECURITY_DEFINERS = Object.freeze([
  ...EXPECTED_AUTHENTICATED_SECURITY_DEFINERS,
  "private.clear_textbook_ai_prepared_chunks(uuid, uuid, bigint, uuid)",
  "private.insert_textbook_ai_prepared_chunks(uuid, uuid, bigint, uuid, jsonb)",
  "private.textbook_ai_preparation_revision_fingerprint(uuid, uuid, bigint)",
  "private.textbook_ai_preparation_source_fingerprint(uuid, uuid)",
  "private.textbook_ai_preparation_source_fingerprint_matches(uuid, uuid, text, text)",
  "private.textbook_ai_preparation_source_snapshot(uuid, uuid)",
  "private.textbook_ai_preparation_v2_source_fingerprint(uuid, uuid)",
]);

export const EXPECTED_PRIVATE_SCHEMA_PRIVILEGES = Object.freeze([
  ["anon", false, false],
  // RLS predicates and public SECURITY INVOKER homeroom RPCs resolve only
  // the exact private helper allowlist above; there is no blanket EXECUTE.
  ["authenticated", true, false],
  // 0043 grants this server-only role USAGE for the exact preparation
  // fingerprint function; browser roles still receive no blanket execution.
  ["service_role", true, false],
]);

export const EXPECTED_STORAGE_MIME_TYPES = Object.freeze(["application/pdf", "image/png"]);
export const EXPECTED_STORAGE_FILE_SIZE_LIMIT = 67_108_864;

function stableGrantKey(grant) {
  return `${grant.grantee}:${grant.tableName}:${grant.privilege}`;
}

function hasEmptySearchPath(config) {
  return Array.isArray(config) && config.includes('search_path=""');
}

export async function findMissingForeignKeyIndexes(client, tablePattern = "textbook%") {
  const result = await client.query(
    `select c.conname as "constraintName",
            child.relname as "tableName",
            array(
              select attribute.attname
                from unnest(c.conkey) with ordinality as key(attnum, position)
                join pg_attribute attribute
                  on attribute.attrelid = c.conrelid and attribute.attnum = key.attnum
               order by key.position
            )::text[] as "fkColumns"
       from pg_constraint c
       join pg_class child on child.oid = c.conrelid
       join pg_namespace child_namespace on child_namespace.oid = child.relnamespace
      where c.contype = 'f'
        and child_namespace.nspname = 'public'
        and child.relname like $1
        and not exists (
          select 1
            from pg_index i
           where i.indrelid = c.conrelid
             and i.indisvalid
             and i.indisready
             and i.indpred is null
             and i.indexprs is null
             and i.indnkeyatts >= cardinality(c.conkey)
             and not exists (
               select 1
                 from unnest(c.conkey) with ordinality as fk(attnum, position)
                where (i.indkey::smallint[])[fk.position - 1] <> fk.attnum
             )
        )
      order by child.relname, c.conname`,
    [tablePattern],
  );
  return result.rows;
}

export function auditPlanASecuritySnapshot(snapshot) {
  const tables = new Map(snapshot.tables.map((row) => [row.tableName, row.rlsEnabled]));
  const missingTables = EXPECTED_TEXTBOOK_TABLES.filter((tableName) => !tables.has(tableName));
  const rlsDisabled = EXPECTED_TEXTBOOK_TABLES.filter((tableName) => tables.get(tableName) !== true);
  if (missingTables.length > 0 || rlsDisabled.length > 0) {
    throw new Error(`RLS disabled or table missing: ${[...missingTables, ...rlsDisabled].join(", ")}`);
  }

  const expectedGrantKeys = new Set(
    EXPECTED_AUTHENTICATED_GRANTS.map(([tableName, privilege]) =>
      stableGrantKey({ grantee: "authenticated", tableName, privilege }),
    ),
  );
  const actualGrantKeys = new Set(snapshot.effectiveTablePrivileges.map(stableGrantKey));
  const unsafeGrants = [...actualGrantKeys].filter((key) => !expectedGrantKeys.has(key));
  const missingGrants = [...expectedGrantKeys].filter((key) => !actualGrantKeys.has(key));
  if (unsafeGrants.length > 0 || missingGrants.length > 0) {
    throw new Error(`Unsafe textbook grant contract: unexpected=${unsafeGrants.join(",")}; missing=${missingGrants.join(",")}`);
  }
  if (snapshot.columnOnlyPrivileges.length > 0) {
    throw new Error(
      `Unsafe textbook column privilege: ${snapshot.columnOnlyPrivileges.map((row) => `${row.grantee}:${row.tableName}.${row.columnName}:${row.privilege}`).join(", ")}`,
    );
  }

  const actualSignatures = snapshot.allSecurityDefiners.map((row) => row.signature).sort();
  const expectedSignatures = [...EXPECTED_SECURITY_DEFINER_SIGNATURES].sort();
  if (actualSignatures.length !== expectedSignatures.length || actualSignatures.some((value, index) => value !== expectedSignatures[index])) {
    throw new Error(`Unsafe security definer signature contract: ${actualSignatures.join(", ")}`);
  }
  const allowedPublicSecurityDefiners = new Set(["public.save_teacher_settings(jsonb)"]);
  const unsafePrivilegedFunctions = snapshot.allSecurityDefiners.filter(
    (row) =>
      row.securityDefiner !== true ||
      !hasEmptySearchPath(row.config) ||
      (row.schemaName !== "private" && !allowedPublicSecurityDefiners.has(row.signature)),
  );
  if (unsafePrivilegedFunctions.length > 0) {
    throw new Error(
      `Unsafe privileged function contract: ${unsafePrivilegedFunctions.map((row) => `${row.schemaName}.${row.functionName}`).join(", ")}`,
    );
  }
  const missingAcl = snapshot.allSecurityDefiners.filter((row) => typeof row.proAcl !== "string" || row.proAcl.length === 0);
  if (missingAcl.length > 0) {
    throw new Error(`Unsafe function ACL contract: ${missingAcl.map((row) => row.signature).join(", ")}`);
  }
  const authenticatedDefiners = new Set(EXPECTED_AUTHENTICATED_SECURITY_DEFINERS);
  const serviceRoleDefiners = new Set(EXPECTED_SERVICE_ROLE_SECURITY_DEFINERS);
  const unsafeFunctionExecute = snapshot.allSecurityDefiners.filter((row) =>
    row.publicExecute
    || row.anonExecute
    || row.authenticatedExecute !== authenticatedDefiners.has(row.signature)
    || row.serviceRoleExecute !== serviceRoleDefiners.has(row.signature));
  if (unsafeFunctionExecute.length > 0) {
    throw new Error(`Unsafe function execute contract: ${unsafeFunctionExecute.map((row) => row.signature).join(", ")}`);
  }

  const expectedPrivateSchemaRoles = EXPECTED_PRIVATE_SCHEMA_PRIVILEGES.map(([role]) => role);
  const privateSchemaByRole = new Map(snapshot.privateSchemaPrivileges.map((row) => [row.grantee, row]));
  const unsafePrivateSchemaRoles = EXPECTED_PRIVATE_SCHEMA_PRIVILEGES.filter(([role, expectedUsage, expectedCreate]) => {
    const privileges = privateSchemaByRole.get(role);
    return !privileges || privileges.usage !== expectedUsage || privileges.create !== expectedCreate;
  });
  if (unsafePrivateSchemaRoles.length > 0 || snapshot.privateSchemaPrivileges.length !== expectedPrivateSchemaRoles.length) {
    throw new Error(`Unsafe private schema exposure: ${unsafePrivateSchemaRoles.map(([role]) => role).join(", ")}`);
  }

  if (snapshot.missingForeignKeyIndexes.length > 0) {
    throw new Error(
      `Missing textbook foreign-key indexes: ${snapshot.missingForeignKeyIndexes.map((row) => `${row.tableName}(${row.fkColumns.join(",")})`).join(", ")}`,
    );
  }

  if (!snapshot.bucket || snapshot.bucket.name !== "textbooks" || snapshot.bucket.public !== false) {
    throw new Error("The textbooks Storage bucket must exist and remain private");
  }
  if (
    !Array.isArray(snapshot.bucket.allowedMimeTypes) ||
    snapshot.bucket.allowedMimeTypes.length !== EXPECTED_STORAGE_MIME_TYPES.length ||
    [...snapshot.bucket.allowedMimeTypes].sort().some((value, index) => value !== EXPECTED_STORAGE_MIME_TYPES[index])
  ) {
    throw new Error(`The textbooks Storage bucket must use the exact MIME allowlist: ${EXPECTED_STORAGE_MIME_TYPES.join(", ")}`);
  }
  if (Number(snapshot.bucket.fileSizeLimit) !== EXPECTED_STORAGE_FILE_SIZE_LIMIT) {
    throw new Error(`The textbooks Storage bucket must use the exact size limit: ${EXPECTED_STORAGE_FILE_SIZE_LIMIT}`);
  }
  if (snapshot.storagePolicies.length > 0) {
    throw new Error(`Unsafe Storage objects policy contract: ${snapshot.storagePolicies.map((row) => row.policyName).join(", ")}`);
  }
  if (snapshot.invalidStorageObjects.length > 0) {
    throw new Error(`Unsafe textbook Storage object contract: ${snapshot.invalidStorageObjects.map((row) => row.name).join(", ")}`);
  }
  if (snapshot.orphanStorageObjects.length > 0) {
    throw new Error(`Orphan Storage object exists without textbook ownership: ${snapshot.orphanStorageObjects.map((row) => row.name).join(", ")}`);
  }
  if (snapshot.missingStorageObjects.length > 0) {
    throw new Error(`Missing Storage object for textbook reference: ${snapshot.missingStorageObjects.map((row) => row.name).join(", ")}`);
  }
  if (!snapshot.storageProjectBinding || snapshot.storageProjectBinding.projectRef == null) {
    throw new Error("Textbook Storage project binding is not configured");
  }
  if (snapshot.storageOwnershipViolationCount !== 0) {
    throw new Error(`Textbook canonical Storage ownership violation count: ${snapshot.storageOwnershipViolationCount}`);
  }
  if (snapshot.invalidReservationLifecycleCount !== 0 || snapshot.expiredReservedCount !== 0) {
    throw new Error(`Textbook reservation lifecycle violation count: invalid=${snapshot.invalidReservationLifecycleCount}, expired=${snapshot.expiredReservedCount}`);
  }
  if (snapshot.invalidRunLifecycleCount !== 0 || snapshot.invalidOutboxLifecycleCount !== 0
    || snapshot.invalidChunkBuildCount !== 0 || snapshot.invalidAggregateOutboxMismatchCount !== 0) {
    throw new Error(`Textbook durable lifecycle violation count: runs=${snapshot.invalidRunLifecycleCount}, outbox=${snapshot.invalidOutboxLifecycleCount}, builds=${snapshot.invalidChunkBuildCount}, mismatches=${snapshot.invalidAggregateOutboxMismatchCount}`);
  }
  const actualTriggers = [...snapshot.integrityTriggers].sort();
  const expectedTriggers = [...EXPECTED_TEXTBOOK_INTEGRITY_TRIGGERS].sort();
  if (actualTriggers.length !== expectedTriggers.length
    || actualTriggers.some((name, index) => name !== expectedTriggers[index])) {
    throw new Error(`Missing or unexpected textbook integrity triggers: ${actualTriggers.join(", ")}`);
  }

  if (snapshot.publishedEditionCount !== 0 || snapshot.publishedAtEditionCount !== 0
    || snapshot.publishedUnitCount !== 0) {
    throw new Error(
      `Published textbook content exists outside lesson publication: editions=${snapshot.publishedEditionCount}, published_at=${snapshot.publishedAtEditionCount}, units=${snapshot.publishedUnitCount}`,
    );
  }
  if (snapshot.invalidLessonPublicationCount !== 0) {
    throw new Error(`Lesson publication integrity violation count: ${snapshot.invalidLessonPublicationCount}`);
  }
  if (snapshot.unscopedPublishedChunkCount !== 0) {
    throw new Error(`Unscoped published chunk count: ${snapshot.unscopedPublishedChunkCount}`);
  }
  if (snapshot.resourceViolationCount !== 0) {
    throw new Error(`Textbook resource ceiling violation count: ${snapshot.resourceViolationCount}`);
  }

  return {
    authenticatedGrantCount: EXPECTED_AUTHENTICATED_GRANTS.length,
    indexedForeignKeysMissing: 0,
    publishedChunks: snapshot.publishedChunkCount,
    publishedEditions: snapshot.publishedEditionCount,
    publishedAtEditions: snapshot.publishedAtEditionCount,
    publishedUnits: snapshot.publishedUnitCount,
    publishedLessonPublications: snapshot.publishedLessonPublicationCount,
    invalidLessonPublications: snapshot.invalidLessonPublicationCount,
    unscopedPublishedChunks: snapshot.unscopedPublishedChunkCount,
    resourceViolations: snapshot.resourceViolationCount,
    storageOwnershipViolations: snapshot.storageOwnershipViolationCount,
    expiredReservations: snapshot.expiredReservedCount,
    invalidDurableLifecycleRows: snapshot.invalidRunLifecycleCount + snapshot.invalidOutboxLifecycleCount
      + snapshot.invalidChunkBuildCount + snapshot.invalidAggregateOutboxMismatchCount,
    integrityTriggerCount: EXPECTED_TEXTBOOK_INTEGRITY_TRIGGERS.length,
    textbookTableCount: EXPECTED_TEXTBOOK_TABLES.length,
  };
}

export async function readSecuritySnapshot(client) {
  const tables = await client.query(
      `select c.relname as "tableName", c.relrowsecurity as "rlsEnabled"
         from pg_class c
         join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relname = any($1::text[])
        order by c.relname`,
      [EXPECTED_TEXTBOOK_TABLES],
    );
  const effectiveTablePrivileges = await client.query(
    `with client_roles(grantee) as (values ('anon'::name), ('authenticated'::name)),
          privileges(privilege) as (
            values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')
          )
     select client_roles.grantee::text as grantee, table_name as "tableName", privileges.privilege
       from client_roles
       cross join unnest($1::text[]) as tables(table_name)
       cross join privileges
      where has_table_privilege(client_roles.grantee, format('public.%I', table_name), privileges.privilege)
      order by grantee, table_name, privilege`,
    [EXPECTED_TEXTBOOK_TABLES],
  );
  const columnOnlyPrivileges = await client.query(
    `with client_roles(grantee) as (values ('anon'::name), ('authenticated'::name)),
          privileges(privilege) as (values ('SELECT'), ('INSERT'), ('UPDATE'), ('REFERENCES'))
     select client_roles.grantee::text as grantee, table_class.relname as "tableName",
            attribute.attname as "columnName", privileges.privilege
       from client_roles
       join pg_roles role on role.rolname = client_roles.grantee
       cross join privileges
       join pg_class table_class on table_class.relname = any($1::text[])
       join pg_namespace table_namespace on table_namespace.oid = table_class.relnamespace and table_namespace.nspname = 'public'
       join pg_attribute attribute on attribute.attrelid = table_class.oid and attribute.attnum > 0 and not attribute.attisdropped
      where has_column_privilege(client_roles.grantee, table_class.oid, attribute.attnum, privileges.privilege)
        and not has_table_privilege(client_roles.grantee, table_class.oid, privileges.privilege)
      order by grantee, table_class.relname, attribute.attname, privilege`,
    [EXPECTED_TEXTBOOK_TABLES],
  );
  const definers = await client.query(
      `select n.nspname as "schemaName", p.proname as "functionName",
              format('%I.%I(%s)', n.nspname, p.proname, oidvectortypes(p.proargtypes)) as signature,
              p.prosecdef as "securityDefiner", p.proconfig as config, p.proacl::text as "proAcl",
              exists (
                select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) acl
                 where acl.grantee = 0 and acl.privilege_type = 'EXECUTE'
              ) as "publicExecute",
              has_function_privilege('anon', p.oid, 'EXECUTE') as "anonExecute",
              has_function_privilege('authenticated', p.oid, 'EXECUTE') as "authenticatedExecute",
              has_function_privilege('service_role', p.oid, 'EXECUTE') as "serviceRoleExecute"
         from pg_proc p
         join pg_namespace n on n.oid = p.pronamespace
        where n.nspname in ('public', 'private') and p.prosecdef
        order by n.nspname, p.proname`,
    );
  const privateSchemaPrivileges = await client.query(
    `with client_roles(grantee) as (values ('anon'::name), ('authenticated'::name), ('service_role'::name))
     select grantee::text as grantee,
            has_schema_privilege(grantee, 'private', 'USAGE') as usage,
            has_schema_privilege(grantee, 'private', 'CREATE') as create
       from client_roles
      order by grantee`,
  );
  const missingForeignKeyIndexes = await findMissingForeignKeyIndexes(client);
  const bucket = await client.query(
      `select id as name, public, allowed_mime_types as "allowedMimeTypes",
              file_size_limit as "fileSizeLimit"
         from storage.buckets
        where id = 'textbooks'`,
    );
  const storagePolicies = await client.query(
    `select policyname as "policyName", roles::text[] as roles, cmd,
            qual, with_check as "withCheck"
       from pg_policies
      where schemaname = 'storage' and tablename = 'objects'
      order by policyname`,
  );
  const invalidStorageObjects = await client.query(
    `select name, path_tokens as "pathTokens", metadata->>'mimetype' as "mimeType",
            metadata->>'size' as "sizeBytes"
       from storage.objects
      where bucket_id = 'textbooks'
        and not coalesce(
          jsonb_typeof(metadata) = 'object'
          and jsonb_typeof(metadata->'size') = 'number'
          and metadata->>'size' ~ '^[1-9][0-9]*$'
          and path_tokens = string_to_array(name, '/')
          and (
            (metadata->>'mimetype' is not distinct from 'application/pdf'
              and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/[A-Za-z0-9][A-Za-z0-9._-]{0,179}\\.pdf$')
            or
            (metadata->>'mimetype' is not distinct from 'image/png'
              and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/pages/[1-9][0-9]*\\.png$')
          ),
          false
        )
      order by name nulls last`,
  );
  const orphanStorageObjects = await client.query(
    `select object.name
       from storage.objects object
       left join public.textbook_storage_objects owner
         on owner.bucket_id = object.bucket_id and owner.object_name = object.name
      where object.bucket_id = 'textbooks' and (
        owner.object_name is null or owner.state = 'abandoned'
        or (owner.state = 'pending' and owner.pending_expires_at <= clock_timestamp())
      )
      order by object.name`,
  );
  const missingStorageObjects = await client.query(
    `select owner.object_name as name
       from public.textbook_storage_objects owner
      where owner.state = 'bound' and not exists (
        select 1 from storage.objects object
         where object.bucket_id = owner.bucket_id and object.name = owner.object_name
      )
      order by owner.object_name`,
  );
  const storageOwnershipViolations = await client.query(
    `with violations as (
       select owner.object_name
         from public.textbook_storage_objects owner
         left join public.textbook_files file on owner.owner_kind = 'file' and file.id = owner.owner_id
         left join public.textbook_pages page on owner.owner_kind = 'page' and page.id = owner.owner_id
         left join public.textbook_assets asset on owner.owner_kind = 'asset' and asset.id = owner.owner_id
         left join public.textbook_pages asset_page on asset_page.id = asset.page_id
        where (owner.owner_kind = 'file' and (file.id is null or file.storage_path <> owner.object_name
               or file.storage_path !~ ('^' || file.edition_id::text || '/' || file.id::text || '/[A-Za-z0-9][A-Za-z0-9._-]{0,179}\\.pdf$')
               or file.edition_id <> owner.edition_id or owner.ingestion_run_id is not null
               or owner.mime_type <> 'application/pdf' or owner.size_bytes is distinct from file.size_bytes
               or owner.content_sha256 is distinct from file.sha256))
           or (owner.owner_kind = 'page' and (page.id is null or page.rendered_image_path <> owner.object_name
               or page.rendered_image_path <> (page.edition_id::text || '/' || page.ingestion_run_id::text || '/pages/' || page.pdf_page_number::text || '.png')
               or page.edition_id <> owner.edition_id or page.ingestion_run_id <> owner.ingestion_run_id
               or owner.mime_type <> 'image/png' or page.rendered_image_size_bytes is distinct from owner.size_bytes
               or page.rendered_image_sha256 is distinct from owner.content_sha256))
           or (owner.owner_kind = 'asset' and (asset.id is null or asset.storage_path <> owner.object_name
               or asset.storage_path <> (asset_page.edition_id::text || '/' || asset_page.ingestion_run_id::text || '/assets/' || asset.id::text || '.png')
               or asset_page.edition_id <> owner.edition_id or asset_page.ingestion_run_id <> owner.ingestion_run_id
               or owner.mime_type <> 'image/png' or asset.storage_size_bytes is distinct from owner.size_bytes
               or asset.content_hash is distinct from owner.content_sha256))
       union all
       select file.storage_path from public.textbook_files file
        where not exists (select 1 from public.textbook_storage_objects owner
          where owner.owner_kind = 'file' and owner.owner_id = file.id and owner.object_name = file.storage_path)
       union all
       select page.rendered_image_path from public.textbook_pages page where page.rendered_image_path is not null
        and not exists (select 1 from public.textbook_storage_objects owner
          where owner.owner_kind = 'page' and owner.owner_id = page.id and owner.object_name = page.rendered_image_path)
       union all
       select asset.storage_path from public.textbook_assets asset where asset.storage_path is not null
        and not exists (select 1 from public.textbook_storage_objects owner
          where owner.owner_kind = 'asset' and owner.owner_id = asset.id and owner.object_name = asset.storage_path)
       union all
       select object.name from storage.objects object
        join public.textbook_storage_objects owner on owner.bucket_id = object.bucket_id and owner.object_name = object.name
       where (owner.mime_type is distinct from object.metadata ->> 'mimetype')
          or (owner.size_bytes is not null and owner.size_bytes is distinct from (object.metadata ->> 'size')::bigint)
     ) select count(*)::int as count from violations`,
  );
  const storageProjectBinding = await client.query(
    `select binding_id as "bindingId", project_ref as "projectRef", configured_at as "configuredAt"
       from private.textbook_storage_project_binding where singleton = true`,
  );
  const reservationStateCounts = await client.query(
    `select upload_state as state, count(*)::int as count from public.textbook_files group by upload_state order by upload_state`,
  );
  const invalidReservationLifecycle = await client.query(
    `select count(*)::int as count from public.textbook_files file
      where (file.upload_state = 'reserved' and (file.reservation_actor_user_id is null or not exists (
               select 1 from public.platform_user_roles role
                where role.user_id = file.reservation_actor_user_id and role.role = 'content_admin')))
         or (file.upload_state = 'adoption_required' and file.reservation_actor_user_id is not null)
         or (file.upload_state = 'uploaded' and file.uploaded_at is null)
         or (file.upload_state = 'abandoned' and (file.abandoned_at is null or file.abandonment_reason is null))
         or (file.current_ingestion_run_id is not null and file.upload_state <> 'uploaded')`,
  );
  const expiredReserved = await client.query(
    `select count(*)::int as count from public.textbook_files
      where upload_state = 'reserved' and reservation_expires_at <= clock_timestamp()`,
  );
  const invalidRunLifecycle = await client.query(
    `select count(*)::int as count from public.textbook_ingestion_runs run
      where run.attempt_count <> run.ingest_attempt_count + run.chunk_attempt_count
         or (run.status = 'processing') <> (run.lease_token is not null and run.lease_expires_at is not null)
         or (run.status = 'queued' and run.stage <> 'queued')
         or (run.status = 'review' and run.stage <> 'structure_review')
         or (run.status = 'completed' and (run.stage <> 'completed' or run.completed_at is null))
         or (run.status = 'cancelled' and run.stage <> 'cancelled')
         or (run.status = 'failed' and run.stage not in ('failed','chunk_failed'))`,
  );
  const invalidOutboxLifecycle = await client.query(
    `select count(*)::int as count from public.textbook_job_outbox job
      where (not private.textbook_outbox_payload_valid(job.job_kind, job.payload)
              and not (job.status = 'failed' and job.last_error_code in ('invalid_textbook_ingest_job','invalid_textbook_chunk_job')))
         or (job.status = 'dispatching') <> (job.lock_token is not null and job.locked_until is not null)
         or (job.status = 'failed' and job.last_error_code is null)
         or job.work_key <> case when job.job_kind = 'chunk' then job.payload ->> 'chunkingVersion'
                                 else job.payload ->> 'pipelineVersion' end`,
  );
  const invalidChunkBuild = await client.query(
    `select count(*)::int as count from public.textbook_chunk_builds build
      where (build.status = 'processing') <> (build.lease_token is not null and build.lease_expires_at is not null)
         or (build.status = 'completed' and (build.completed_at is null or build.chunk_count is null))
         or (build.status = 'failed' and build.error_code is null)`,
  );
  const invalidAggregateOutboxMismatch = await client.query(
    `select count(*)::int as count from public.textbook_job_outbox job
      join public.textbook_ingestion_runs run on run.id = job.ingestion_run_id
      left join public.textbook_chunk_builds build
        on build.ingestion_run_id = job.ingestion_run_id and build.chunking_version = job.work_key
     where job.status = 'failed'
       and job.last_error_code in ('invalid_textbook_ingest_job','invalid_textbook_chunk_job','dispatch_attempts_exhausted')
       and (
         (job.job_kind = 'ingest' and (run.status <> 'failed' or run.stage <> 'failed'
           or run.error_code is distinct from job.last_error_code))
         or (job.job_kind = 'chunk' and (
           build.status is distinct from 'failed' or build.error_code is distinct from job.last_error_code
           or (run.status <> 'completed' and (run.status <> 'failed' or run.stage <> 'chunk_failed'
             or run.error_code is distinct from job.last_error_code))))
       )`,
  );
  const integrityTriggers = await client.query(
    `select trigger_name as name from information_schema.triggers
      where event_object_schema = 'public' and trigger_name = any($1::text[])
      group by trigger_name order by trigger_name`,
    [EXPECTED_TEXTBOOK_INTEGRITY_TRIGGERS],
  );
  const publishedEditions = await client.query(
    "select count(*)::int as count from public.textbook_editions where content_status = 'published'",
  );
  const publishedChunks = await client.query(
    "select count(*)::int as count from public.textbook_chunks where published",
  );
  const publishedAtEditions = await client.query(
    "select count(*)::int as count from public.textbook_editions where published_at is not null",
  );
  const publishedUnits = await client.query(
    "select count(*)::int as count from public.textbook_units where review_status = 'published'",
  );
  const publishedLessonPublications = await client.query(
    "select count(*)::int as count from public.textbook_lesson_publications where status = 'published'",
  );
  const invalidLessonPublications = await client.query(
    `with published as (
       select publication.*
         from public.textbook_lesson_publications publication
        where publication.status = 'published'
     )
     select count(*)::int as count
       from published publication
      where publication.publication_hash is null
         or publication.published_at is null
         or publication.lesson_scope_review_hash is null
         or not exists (
           select 1
             from public.textbook_lessons lesson
             join public.textbook_editions edition on edition.id = lesson.edition_id
             join public.textbook_files file on file.id = publication.file_id and file.edition_id = edition.id
             join public.textbook_ingestion_runs run on run.id = publication.ingestion_run_id and run.file_id = file.id
             join public.textbook_lesson_scope_reviews review on review.edition_id = publication.edition_id
               and review.lesson_id = publication.lesson_id
               and review.file_id = publication.file_id
               and review.ingestion_run_id = publication.ingestion_run_id
            where lesson.id = publication.lesson_id
              and lesson.edition_id = publication.edition_id
              and lesson.lesson_title = publication.lesson_title
              and lesson.lesson_title = review.lesson_title
              and lesson.chapter_title is not distinct from review.chapter_title
              and lesson.lesson_code is not distinct from review.lesson_code
              and lesson.page_start = publication.page_start
              and lesson.page_end = publication.page_end
              and review.page_start = publication.page_start
              and review.page_end = publication.page_end
              and review.review_hash = publication.lesson_scope_review_hash
              and edition.active_ingestion_run_id = publication.ingestion_run_id
              and file.current_ingestion_run_id = publication.ingestion_run_id
              and edition.content_status = 'review'
              and edition.rights_status = 'licensed'
              and run.status = 'completed'
              and run.approved_at is not null
              and publication.source_fingerprint = encode(extensions.digest(
                convert_to(file.sha256 || '|' || run.approved_source_hash || '|' || publication.lesson_id::text
                  || '|' || lesson.page_start::text || '|' || lesson.page_end::text
                  || '|' || publication.lesson_scope_review_hash, 'utf8'), 'sha256'), 'hex')
         )
         or exists (
           select 1
             from public.textbook_pages page
            where page.edition_id = publication.edition_id
              and page.file_id = publication.file_id
              and page.ingestion_run_id = publication.ingestion_run_id
              and page.pdf_page_number between publication.page_start and publication.page_end
              and not exists (
                select 1
                  from public.textbook_lesson_publication_pages mapped
                  join public.textbook_page_asset_reviews review on review.page_id = mapped.page_id
                 where mapped.publication_id = publication.id
                   and mapped.page_id = page.id
                   and mapped.page_content_hash = page.content_hash
                   and mapped.rendered_image_sha256 is not distinct from page.rendered_image_sha256
                   and mapped.page_review_hash = review.review_hash
                   and review.reviewed_page_content_hash = page.content_hash
                   and review.reviewed_rendered_image_sha256 is not distinct from page.rendered_image_sha256
              )
         )
         or (select count(*) from public.textbook_lesson_publication_pages mapped
              where mapped.publication_id = publication.id) <> (publication.page_end - publication.page_start + 1)
         or (select count(*) from public.textbook_pages page
              where page.edition_id = publication.edition_id
                and page.file_id = publication.file_id
                and page.ingestion_run_id = publication.ingestion_run_id
                and page.pdf_page_number between publication.page_start and publication.page_end
             ) <> (publication.page_end - publication.page_start + 1)
         or (select count(*) from public.textbook_lesson_publication_pages mapped
              where mapped.publication_id = publication.id) <> (
           select count(*) from public.textbook_pages page
            where page.edition_id = publication.edition_id
              and page.file_id = publication.file_id
              and page.ingestion_run_id = publication.ingestion_run_id
              and page.pdf_page_number between publication.page_start and publication.page_end
         )
         or not exists (
           select 1 from public.textbook_lesson_publication_chunks mapped
            where mapped.publication_id = publication.id
         )
         or exists (
           select 1 from public.textbook_chunks chunk
            where chunk.edition_id = publication.edition_id
              and chunk.ingestion_run_id = publication.ingestion_run_id
              and chunk.page_start <= publication.page_end
              and chunk.page_end >= publication.page_start
              and (
                chunk.page_start < publication.page_start
                or chunk.page_end > publication.page_end
                or not exists (
                  select 1 from public.textbook_lesson_publication_chunks mapped
                   where mapped.publication_id = publication.id
                     and mapped.chunk_id = chunk.id
                     and mapped.chunk_content_hash = chunk.content_hash
                     and mapped.source_page_id in (
                       select mapped_page.page_id
                         from public.textbook_lesson_publication_pages mapped_page
                        where mapped_page.publication_id = publication.id
                     )
                )
              )
         )
         or exists (
           select 1
             from public.textbook_lesson_publication_chunks mapped
             join public.textbook_chunks chunk on chunk.id = mapped.chunk_id
            where mapped.publication_id = publication.id
              and (chunk.published = false or mapped.chunk_content_hash <> chunk.content_hash)
         )`,
  );
  const unscopedPublishedChunks = await client.query(
    `select count(*)::int as count
       from public.textbook_chunks chunk
       join public.textbook_editions edition on edition.id = chunk.edition_id
      where chunk.published
        and edition.content_status <> 'published'
        and not exists (
          select 1
            from public.textbook_lesson_publication_chunks mapped
            join public.textbook_lesson_publications publication on publication.id = mapped.publication_id
           where mapped.chunk_id = chunk.id
             and publication.status = 'published'
        )`,
  );
  const resourceViolations = await client.query(
    `select count(*)::int as count
       from (
         select file.id::text as violation
           from public.textbook_files file
          where file.size_bytes > 67108864 or file.page_count > 600
         union all
         select page.id::text
           from public.textbook_pages page
          where page.pdf_page_number > 600
             or octet_length(page.raw_text) > 262144
             or octet_length(page.normalized_text) > 262144
             or (jsonb_typeof(page.layout -> 'blocks') = 'array' and jsonb_array_length(page.layout -> 'blocks') > 4000)
         union all
         select run.id::text
           from public.textbook_ingestion_runs run
           join public.textbook_pages page on page.ingestion_run_id = run.id
          group by run.id
         having count(*) > 600
             or sum(octet_length(page.raw_text)) > 16777216
             or sum(octet_length(page.normalized_text)) > 16777216
             or sum(case when jsonb_typeof(page.layout -> 'blocks') = 'array' then jsonb_array_length(page.layout -> 'blocks') else 0 end) > 250000
       ) violations`,
  );

  const allSecurityDefiners = definers.rows;
  return {
    snapshot: {
      tables: tables.rows,
      effectiveTablePrivileges: effectiveTablePrivileges.rows,
      columnOnlyPrivileges: columnOnlyPrivileges.rows,
      allSecurityDefiners,
      privateSchemaPrivileges: privateSchemaPrivileges.rows,
      missingForeignKeyIndexes,
      bucket: bucket.rows[0] ?? null,
      storagePolicies: storagePolicies.rows,
      invalidStorageObjects: invalidStorageObjects.rows,
      orphanStorageObjects: orphanStorageObjects.rows,
      missingStorageObjects: missingStorageObjects.rows,
      storageOwnershipViolationCount: storageOwnershipViolations.rows[0]?.count ?? -1,
      storageProjectBinding: storageProjectBinding.rows.length === 1 ? storageProjectBinding.rows[0] : null,
      reservationStateCounts: reservationStateCounts.rows,
      invalidReservationLifecycleCount: invalidReservationLifecycle.rows[0]?.count ?? -1,
      expiredReservedCount: expiredReserved.rows[0]?.count ?? -1,
      invalidRunLifecycleCount: invalidRunLifecycle.rows[0]?.count ?? -1,
      invalidOutboxLifecycleCount: invalidOutboxLifecycle.rows[0]?.count ?? -1,
      invalidChunkBuildCount: invalidChunkBuild.rows[0]?.count ?? -1,
      invalidAggregateOutboxMismatchCount: invalidAggregateOutboxMismatch.rows[0]?.count ?? -1,
      integrityTriggers: integrityTriggers.rows.map((row) => row.name),
      publishedEditionCount: publishedEditions.rows[0]?.count ?? -1,
      publishedAtEditionCount: publishedAtEditions.rows[0]?.count ?? -1,
      publishedUnitCount: publishedUnits.rows[0]?.count ?? -1,
      publishedChunkCount: publishedChunks.rows[0]?.count ?? -1,
      publishedLessonPublicationCount: publishedLessonPublications.rows[0]?.count ?? -1,
      invalidLessonPublicationCount: invalidLessonPublications.rows[0]?.count ?? -1,
      unscopedPublishedChunkCount: unscopedPublishedChunks.rows[0]?.count ?? -1,
      resourceViolationCount: resourceViolations.rows[0]?.count ?? -1,
    },
    allSecurityDefiners,
  };
}

export async function runPlanASecurityAudit(connectionString, options = {}) {
  assertLocalPostgresTarget(connectionString, {
    allowedDatabase: options.allowedDatabase,
    expectedLocalPort: options.expectedLocalPort,
    isolatedProjectId: options.isolatedProjectId,
  });
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    const { snapshot, allSecurityDefiners } = await readSecuritySnapshot(client);
    return {
      summary: auditPlanASecuritySnapshot(snapshot),
      tables: snapshot.tables,
      effectiveTablePrivileges: snapshot.effectiveTablePrivileges,
      columnOnlyPrivileges: snapshot.columnOnlyPrivileges,
      allSecurityDefiners,
      privateSchemaPrivileges: snapshot.privateSchemaPrivileges,
      missingForeignKeyIndexes: snapshot.missingForeignKeyIndexes,
      bucket: snapshot.bucket,
      storagePolicies: snapshot.storagePolicies,
      invalidStorageObjects: snapshot.invalidStorageObjects,
      orphanStorageObjects: snapshot.orphanStorageObjects,
      missingStorageObjects: snapshot.missingStorageObjects,
      storageProjectBinding: snapshot.storageProjectBinding,
      reservationStateCounts: snapshot.reservationStateCounts,
      storageOwnershipViolationCount: snapshot.storageOwnershipViolationCount,
      expiredReservedCount: snapshot.expiredReservedCount,
      invalidReservationLifecycleCount: snapshot.invalidReservationLifecycleCount,
      invalidRunLifecycleCount: snapshot.invalidRunLifecycleCount,
      invalidOutboxLifecycleCount: snapshot.invalidOutboxLifecycleCount,
      invalidChunkBuildCount: snapshot.invalidChunkBuildCount,
      invalidAggregateOutboxMismatchCount: snapshot.invalidAggregateOutboxMismatchCount,
      integrityTriggers: snapshot.integrityTriggers,
      publishedLessonPublicationCount: snapshot.publishedLessonPublicationCount,
      invalidLessonPublicationCount: snapshot.invalidLessonPublicationCount,
      unscopedPublishedChunkCount: snapshot.unscopedPublishedChunkCount,
    };
  } finally {
    await client.end();
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const connectionString = process.env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
  const evidence = await runPlanASecurityAudit(connectionString, {
    allowedDatabase: process.env.PLAN_A_AUDIT_LOCAL_DATABASE,
    expectedLocalPort: process.env.PLAN_A_AUDIT_LOCAL_PORT,
    isolatedProjectId: process.env.PLAN_A_AUDIT_ISOLATED_PROJECT_ID,
  });
  process.stdout.write(`${JSON.stringify(evidence, null, 2)}\n`);
}
