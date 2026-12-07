import { describe, expect, it } from "vitest";

// @ts-ignore The executable audit is plain ESM so Node can run it without a build step.
import { EXPECTED_AUTHENTICATED_GRANTS, EXPECTED_AUTHENTICATED_SECURITY_DEFINERS, EXPECTED_PRIVATE_SCHEMA_PRIVILEGES, EXPECTED_SECURITY_DEFINER_SIGNATURES, EXPECTED_SERVICE_ROLE_SECURITY_DEFINERS, EXPECTED_TEXTBOOK_INTEGRITY_TRIGGERS, EXPECTED_TEXTBOOK_TABLES, auditPlanASecuritySnapshot } from "../scripts/textbook-plan-a-security-audit.mjs";

type Snapshot = {
  tables: Array<{ tableName: string; rlsEnabled: boolean }>;
  effectiveTablePrivileges: Array<{ grantee: string; tableName: string; privilege: string }>;
  columnOnlyPrivileges: Array<{ grantee: string; tableName: string; columnName: string; privilege: string }>;
  allSecurityDefiners: Array<{
    schemaName: string;
    functionName: string;
    signature: string;
    securityDefiner: boolean;
    config: string[] | null;
    proAcl: string | null;
    publicExecute: boolean;
    anonExecute: boolean;
    authenticatedExecute: boolean;
    serviceRoleExecute: boolean;
  }>;
  privateSchemaPrivileges: Array<{ grantee: string; usage: boolean; create: boolean }>;
  missingForeignKeyIndexes: Array<{ constraintName: string; tableName: string; fkColumns: string[] }>;
  bucket: { name: string; public: boolean; allowedMimeTypes: string[] | null; fileSizeLimit: number | null } | null;
  storagePolicies: Array<{ policyName: string }>;
  invalidStorageObjects: Array<{ name: string; mimeType: string | null }>;
  orphanStorageObjects: Array<{ name: string }>;
  missingStorageObjects: Array<{ name: string }>;
  storageProjectBinding: { bindingId: string; projectRef: string; configuredAt: Date } | null;
  storageOwnershipViolationCount: number;
  reservationStateCounts: Array<{ state: string; count: number }>;
  invalidReservationLifecycleCount: number;
  expiredReservedCount: number;
  invalidRunLifecycleCount: number;
  invalidOutboxLifecycleCount: number;
  invalidChunkBuildCount: number;
  invalidAggregateOutboxMismatchCount: number;
  integrityTriggers: string[];
  publishedEditionCount: number;
  publishedAtEditionCount: number;
  publishedUnitCount: number;
  publishedChunkCount: number;
  publishedLessonPublicationCount: number;
  invalidLessonPublicationCount: number;
  unscopedPublishedChunkCount: number;
  resourceViolationCount: number;
};

function secureSnapshot(): Snapshot {
  return {
    tables: EXPECTED_TEXTBOOK_TABLES.map((tableName: string) => ({ tableName, rlsEnabled: true })),
    effectiveTablePrivileges: EXPECTED_AUTHENTICATED_GRANTS.map(([tableName, privilege]: [string, string]) => ({
      grantee: "authenticated",
      tableName,
      privilege,
    })),
    columnOnlyPrivileges: [],
    allSecurityDefiners: EXPECTED_SECURITY_DEFINER_SIGNATURES.map((signature: string) => ({
      schemaName: signature.slice(0, signature.indexOf(".")),
      functionName: signature.slice(signature.indexOf(".") + 1, signature.indexOf("(")),
      signature,
      securityDefiner: true,
      config: ["search_path=\"\""],
      proAcl: "{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}",
      publicExecute: false,
      anonExecute: false,
      authenticatedExecute: EXPECTED_AUTHENTICATED_SECURITY_DEFINERS.includes(signature),
      serviceRoleExecute: EXPECTED_SERVICE_ROLE_SECURITY_DEFINERS.includes(signature),
    })),
    privateSchemaPrivileges: (EXPECTED_PRIVATE_SCHEMA_PRIVILEGES as Array<[string, boolean, boolean]>).map(([grantee, usage, create]) => ({
      grantee,
      usage,
      create,
    })),
    missingForeignKeyIndexes: [],
    bucket: { name: "textbooks", public: false, allowedMimeTypes: ["application/pdf", "image/png"], fileSizeLimit: 67_108_864 },
    storagePolicies: [],
    invalidStorageObjects: [],
    orphanStorageObjects: [],
    missingStorageObjects: [],
    storageProjectBinding: { bindingId: crypto.randomUUID(), projectRef: "local", configuredAt: new Date() },
    storageOwnershipViolationCount: 0,
    reservationStateCounts: [],
    invalidReservationLifecycleCount: 0,
    expiredReservedCount: 0,
    invalidRunLifecycleCount: 0,
    invalidOutboxLifecycleCount: 0,
    invalidChunkBuildCount: 0,
    invalidAggregateOutboxMismatchCount: 0,
    integrityTriggers: [...EXPECTED_TEXTBOOK_INTEGRITY_TRIGGERS],
    publishedEditionCount: 0,
    publishedAtEditionCount: 0,
    publishedUnitCount: 0,
    publishedChunkCount: 0,
    publishedLessonPublicationCount: 0,
    invalidLessonPublicationCount: 0,
    unscopedPublishedChunkCount: 0,
    resourceViolationCount: 0,
  };
}

describe("Plan A security audit", () => {
  it("audits every private system-certification table and integrity trigger", () => {
    expect(EXPECTED_TEXTBOOK_TABLES).toEqual(expect.arrayContaining([
      "textbook_system_source_classifications",
      "textbook_system_lesson_certifications",
      "textbook_system_certification_pages",
      "textbook_system_certification_chunks",
      "textbook_system_certification_assets",
      "textbook_system_certification_jobs",
    ]));
    expect(EXPECTED_TEXTBOOK_INTEGRITY_TRIGGERS).toEqual(expect.arrayContaining([
      "z_textbook_system_source_classifications_integrity",
      "z_textbook_system_lesson_certifications_integrity",
      "z_textbook_system_certification_pages_integrity",
      "z_textbook_system_certification_chunks_integrity",
      "z_textbook_system_certification_assets_integrity",
      "z_textbook_system_certification_jobs_integrity",
    ]));
  });

  it("audits the private scope-review table and both publication binding triggers", () => {
    expect(EXPECTED_TEXTBOOK_TABLES).toContain("textbook_lesson_scope_reviews");
    expect(EXPECTED_TEXTBOOK_INTEGRITY_TRIGGERS).toEqual(expect.arrayContaining([
      "z_textbook_lesson_scope_reviews_integrity",
      "zz_textbook_lesson_publications_scope_review_integrity",
    ]));
  });

  it("allows only the audited private homeroom helpers and no public homeroom definer RPC", () => {
    expect(EXPECTED_SECURITY_DEFINER_SIGNATURES).toEqual(expect.arrayContaining([
      "private.homeroom_can_manage_class(uuid)",
      "private.homeroom_can_read_class(uuid)",
      "private.homeroom_insert_student_for_managed_class(uuid, jsonb)",
    ]));
    expect(EXPECTED_SECURITY_DEFINER_SIGNATURES).not.toContain("public.homeroom_set_student_photo_path(uuid, uuid, text)");
  });

  it("allows the settings write RPC only as the explicit fixed-search-path public exception", () => {
    expect(EXPECTED_SECURITY_DEFINER_SIGNATURES).toContain("public.save_teacher_settings(jsonb)");
    expect(EXPECTED_SECURITY_DEFINER_SIGNATURES).not.toContain("private.save_teacher_settings(jsonb)");
  });

  it("allows service-role private usage required by the server-only preparation fingerprint", () => {
    expect(EXPECTED_PRIVATE_SCHEMA_PRIVILEGES).toContainEqual(["service_role", true, false]);
    expect(EXPECTED_PRIVATE_SCHEMA_PRIVILEGES).toContainEqual(["anon", false, false]);
  });

  it("distinguishes browser helpers, service-only preparation functions, and trigger-only definers", () => {
    expect(EXPECTED_AUTHENTICATED_SECURITY_DEFINERS).toContain("private.homeroom_can_read_class(uuid)");
    expect(EXPECTED_AUTHENTICATED_SECURITY_DEFINERS).not.toContain(
      "private.textbook_ai_preparation_source_fingerprint(uuid, uuid)",
    );
    expect(EXPECTED_SERVICE_ROLE_SECURITY_DEFINERS).toContain(
      "private.textbook_ai_preparation_source_fingerprint(uuid, uuid)",
    );
    expect(EXPECTED_SERVICE_ROLE_SECURITY_DEFINERS).not.toContain(
      "private.bump_textbook_ai_source_revision(uuid)",
    );
  });

  it("accepts the exact RLS, grant, function, Storage, index, and reviewed lesson-publication contract", () => {
    expect(auditPlanASecuritySnapshot(secureSnapshot())).toEqual({
      authenticatedGrantCount: EXPECTED_AUTHENTICATED_GRANTS.length,
      indexedForeignKeysMissing: 0,
      publishedChunks: 0,
      publishedEditions: 0,
      publishedAtEditions: 0,
      publishedUnits: 0,
      publishedLessonPublications: 0,
      invalidLessonPublications: 0,
      unscopedPublishedChunks: 0,
      resourceViolations: 0,
      storageOwnershipViolations: 0,
      expiredReservations: 0,
      invalidDurableLifecycleRows: 0,
      integrityTriggerCount: EXPECTED_TEXTBOOK_INTEGRITY_TRIGGERS.length,
      textbookTableCount: EXPECTED_TEXTBOOK_TABLES.length,
    });
  });

  const unsafeCases: Array<[string, (snapshot: Snapshot) => void, RegExp]> = [
    ["disabled RLS", (snapshot) => { snapshot.tables[0]!.rlsEnabled = false; }, /RLS disabled/i],
    ["an effective anon grant", (snapshot) => { snapshot.effectiveTablePrivileges.push({ grantee: "anon", tableName: "textbook_chunks", privilege: "SELECT" }); }, /unsafe textbook grant/i],
    ["an authenticated raw-content grant", (snapshot) => { snapshot.effectiveTablePrivileges.push({ grantee: "authenticated", tableName: "textbook_pages", privilege: "SELECT" }); }, /unsafe textbook grant/i],
    ["a column-only raw-content grant", (snapshot) => { snapshot.columnOnlyPrivileges.push({ grantee: "anon", tableName: "textbook_files", columnName: "storage_path", privilege: "SELECT" }); }, /column privilege/i],
    ["a public privileged helper", (snapshot) => { snapshot.allSecurityDefiners[0]!.schemaName = "public"; }, /privileged function/i],
    ["a mutable helper search path", (snapshot) => { snapshot.allSecurityDefiners[0]!.config = ["search_path=public"]; }, /privileged function/i],
    ["an unexpected privileged helper", (snapshot) => { snapshot.allSecurityDefiners.push({ ...snapshot.allSecurityDefiners[0]!, functionName: "extra", signature: "private.extra()" }); }, /signature/i],
    ["PUBLIC function execution", (snapshot) => { snapshot.allSecurityDefiners[0]!.publicExecute = true; }, /function execute/i],
    ["anon function execution", (snapshot) => { snapshot.allSecurityDefiners[0]!.anonExecute = true; }, /function execute/i],
    ["missing authenticated function execution", (snapshot) => {
      snapshot.allSecurityDefiners.find((row) => row.signature === EXPECTED_AUTHENTICATED_SECURITY_DEFINERS[0])!.authenticatedExecute = false;
    }, /function execute/i],
    ["unexpected service execution on an internal trigger helper", (snapshot) => {
      snapshot.allSecurityDefiners.find((row) => row.signature === "private.bump_textbook_ai_source_revision(uuid)")!.serviceRoleExecute = true;
    }, /function execute/i],
    ["a null function ACL", (snapshot) => { snapshot.allSecurityDefiners[0]!.proAcl = null; }, /function ACL/i],
    ["private schema usage", (snapshot) => { snapshot.privateSchemaPrivileges[0]!.usage = true; }, /private schema/i],
    ["a missing foreign-key index", (snapshot) => { snapshot.missingForeignKeyIndexes.push({ constraintName: "file_fk", tableName: "textbook_files", fkColumns: ["edition_id"] }); }, /missing textbook foreign-key indexes/i],
    ["a public Storage bucket", (snapshot) => { snapshot.bucket!.public = true; }, /private/i],
    ["a permissive Storage MIME policy", (snapshot) => { snapshot.bucket!.allowedMimeTypes = null; }, /MIME/i],
    ["a raised Storage size ceiling", (snapshot) => { snapshot.bucket!.fileSizeLimit = 67_108_865; }, /size limit/i],
    ["a PDF-only Storage bucket", (snapshot) => { snapshot.bucket!.allowedMimeTypes = ["application/pdf"]; }, /MIME/i],
    ["a Storage objects policy", (snapshot) => { snapshot.storagePolicies.push({ policyName: "textbook_public_read" }); }, /Storage objects polic/i],
    ["an invalid Storage object", (snapshot) => { snapshot.invalidStorageObjects.push({ name: "../outside.pdf", mimeType: "application/pdf" }); }, /Storage object/i],
    ["an orphan Storage object", (snapshot) => { snapshot.orphanStorageObjects.push({ name: `${crypto.randomUUID()}/${crypto.randomUUID()}/orphan.pdf` }); }, /orphan Storage object/i],
    ["a missing referenced Storage object", (snapshot) => { snapshot.missingStorageObjects.push({ name: `${crypto.randomUUID()}/${crypto.randomUUID()}/missing.pdf` }); }, /missing Storage object/i],
    ["an unconfigured Storage project binding", (snapshot) => { snapshot.storageProjectBinding = null; }, /project binding/i],
    ["a canonical Storage registry mismatch", (snapshot) => { snapshot.storageOwnershipViolationCount = 1; }, /ownership violation/i],
    ["an invalid reservation lifecycle", (snapshot) => { snapshot.invalidReservationLifecycleCount = 1; }, /reservation lifecycle/i],
    ["an expired active reservation", (snapshot) => { snapshot.expiredReservedCount = 1; }, /reservation lifecycle/i],
    ["an invalid run lifecycle", (snapshot) => { snapshot.invalidRunLifecycleCount = 1; }, /durable lifecycle/i],
    ["an invalid outbox lifecycle", (snapshot) => { snapshot.invalidOutboxLifecycleCount = 1; }, /durable lifecycle/i],
    ["an invalid chunk build lifecycle", (snapshot) => { snapshot.invalidChunkBuildCount = 1; }, /durable lifecycle/i],
    ["a permanently failed handoff with a live aggregate", (snapshot) => { snapshot.invalidAggregateOutboxMismatchCount = 1; }, /durable lifecycle/i],
    ["a missing integrity trigger", (snapshot) => { snapshot.integrityTriggers.pop(); }, /integrity triggers/i],
    ["a published edition", (snapshot) => { snapshot.publishedEditionCount = 1; }, /published textbook content/i],
    ["a published_at marker", (snapshot) => { snapshot.publishedAtEditionCount = 1; }, /published textbook content/i],
    ["a published unit", (snapshot) => { snapshot.publishedUnitCount = 1; }, /published textbook content/i],
    ["a published chunk outside a released lesson", (snapshot) => { snapshot.publishedChunkCount = 1; snapshot.unscopedPublishedChunkCount = 1; }, /unscoped published chunk/i],
    ["an invalid published lesson package", (snapshot) => { snapshot.publishedLessonPublicationCount = 1; snapshot.invalidLessonPublicationCount = 1; }, /lesson publication integrity/i],
    ["a resource aggregate violation", (snapshot) => { snapshot.resourceViolationCount = 1; }, /resource ceiling/i],
  ];

  it.each(unsafeCases)("fails closed for %s", (_label, mutate, expected) => {
    const snapshot = secureSnapshot();
    mutate(snapshot);
    expect(() => auditPlanASecuritySnapshot(snapshot)).toThrow(expected);
  });

  it("allows published chunks only when their snapshot belongs to a valid released lesson", () => {
    const snapshot = secureSnapshot();
    snapshot.publishedChunkCount = 1;
    snapshot.publishedLessonPublicationCount = 1;

    expect(auditPlanASecuritySnapshot(snapshot)).toMatchObject({
      publishedChunks: 1,
      publishedLessonPublications: 1,
      unscopedPublishedChunks: 0,
    });
  });
});
