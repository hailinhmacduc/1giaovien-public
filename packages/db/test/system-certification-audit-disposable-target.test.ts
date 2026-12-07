import { describe, expect, it } from "vitest";

import {
  assertSystemCertificationAuditDisposablePreflight,
  assertSystemCertificationAuditDisposableTarget,
  SYSTEM_CERTIFICATION_AUDIT_DISPOSABLE_DATABASE,
  SYSTEM_CERTIFICATION_AUDIT_DISPOSABLE_PORT,
  SYSTEM_CERTIFICATION_AUDIT_DISPOSABLE_TARGET_ID,
} from "./support/system-certification-audit-disposable-target.js";

const safeUrl = `postgresql://operator:secret@127.0.0.1:${SYSTEM_CERTIFICATION_AUDIT_DISPOSABLE_PORT}/${SYSTEM_CERTIFICATION_AUDIT_DISPOSABLE_DATABASE}`;
const safeResolved = {
  host: "127.0.0.1",
  port: SYSTEM_CERTIFICATION_AUDIT_DISPOSABLE_PORT,
  database: SYSTEM_CERTIFICATION_AUDIT_DISPOSABLE_DATABASE,
};
const checksum = "a".repeat(64);

describe("system certification audit disposable target", () => {
  it("requires the exact loopback URL, isolated target identity, and resolved database", () => {
    expect(() => assertSystemCertificationAuditDisposableTarget(
      safeUrl,safeResolved,SYSTEM_CERTIFICATION_AUDIT_DISPOSABLE_TARGET_ID,
    )).not.toThrow();
    for (const [url,resolved,targetId] of [
      [safeUrl.replace("127.0.0.1","db.example.com"),safeResolved,SYSTEM_CERTIFICATION_AUDIT_DISPOSABLE_TARGET_ID],
      [safeUrl.replace(`/${SYSTEM_CERTIFICATION_AUDIT_DISPOSABLE_DATABASE}`,"/postgres"),safeResolved,SYSTEM_CERTIFICATION_AUDIT_DISPOSABLE_TARGET_ID],
      [safeUrl.replace(":55001/",":55000/"),safeResolved,SYSTEM_CERTIFICATION_AUDIT_DISPOSABLE_TARGET_ID],
      [safeUrl,{ ...safeResolved, database: "postgres" },SYSTEM_CERTIFICATION_AUDIT_DISPOSABLE_TARGET_ID],
      [safeUrl,{ ...safeResolved, port: 5432 },SYSTEM_CERTIFICATION_AUDIT_DISPOSABLE_TARGET_ID],
      [safeUrl,safeResolved,"production"],
    ] as const) {
      expect(() => assertSystemCertificationAuditDisposableTarget(url,resolved,targetId)).toThrow(
        /system_certification_audit_disposable_/u,
      );
    }
  });

  it("rejects wrong ledger, schema, cohort cardinality, and verifier readback", () => {
    const valid = {
      database: SYSTEM_CERTIFICATION_AUDIT_DISPOSABLE_DATABASE,
      ledgerCount: 72,
      ledgerTail: "0071_sgk_system_verifier_execution_boundary.sql",
      migrationChecksum: checksum,
      requiredTables: 7,
      headers: 3,
      certifiedHeaders: 3,
      aliases: 2,
      verifiedHeaders: 3,
    };
    expect(() => assertSystemCertificationAuditDisposablePreflight(valid,checksum)).not.toThrow();
    for (const changed of [
      { ledgerCount: 71 },
      { ledgerTail: "0070_sgk_legacy_alias_helper_identifier.sql" },
      { migrationChecksum: "b".repeat(64) },
      { requiredTables: 6 },
      { headers: 4 },
      { certifiedHeaders: 2 },
      { aliases: 1 },
      { verifiedHeaders: 2 },
    ]) {
      expect(() => assertSystemCertificationAuditDisposablePreflight({ ...valid,...changed },checksum))
        .toThrow("system_certification_audit_disposable_preflight_mismatch");
    }
  });
});
