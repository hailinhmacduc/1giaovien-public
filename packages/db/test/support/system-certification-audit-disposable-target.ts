export const SYSTEM_CERTIFICATION_AUDIT_DISPOSABLE_DATABASE = "sgk_task13_0069_compat_20260827";
export const SYSTEM_CERTIFICATION_AUDIT_DISPOSABLE_PORT = 55_001;
export const SYSTEM_CERTIFICATION_AUDIT_DISPOSABLE_TARGET_ID =
  "sgk-task13-db-audit-page-20260827/sgk_task13_0069_compat_20260827";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export function assertSystemCertificationAuditDisposableTarget(
  connectionString: string,
  resolved: Record<string, unknown>,
  targetId: string | undefined,
): void {
  if (targetId !== SYSTEM_CERTIFICATION_AUDIT_DISPOSABLE_TARGET_ID) {
    throw new Error("system_certification_audit_disposable_target_identity_required");
  }
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch (error) {
    throw new Error("system_certification_audit_disposable_url_invalid", { cause: error });
  }
  if (!new Set(["postgres:","postgresql:"]).has(url.protocol)
    || url.search || url.hash || !LOOPBACK_HOSTS.has(url.hostname)
    || Number(url.port) !== SYSTEM_CERTIFICATION_AUDIT_DISPOSABLE_PORT
    || decodeURIComponent(url.pathname.slice(1)) !== SYSTEM_CERTIFICATION_AUDIT_DISPOSABLE_DATABASE) {
    throw new Error("system_certification_audit_disposable_url_mismatch");
  }
  if (!LOOPBACK_HOSTS.has(String(resolved.host ?? ""))
    || Number(resolved.port) !== SYSTEM_CERTIFICATION_AUDIT_DISPOSABLE_PORT
    || String(resolved.database ?? "") !== SYSTEM_CERTIFICATION_AUDIT_DISPOSABLE_DATABASE
    || String(resolved.host) !== url.hostname) {
    throw new Error("system_certification_audit_disposable_resolved_target_mismatch");
  }
}

export type SystemCertificationAuditDisposablePreflight = {
  database: string;
  ledgerCount: number;
  ledgerTail: string;
  migrationChecksum: string;
  requiredTables: number;
  headers: number;
  certifiedHeaders: number;
  aliases: number;
  verifiedHeaders: number;
};

export function assertSystemCertificationAuditDisposablePreflight(
  value: SystemCertificationAuditDisposablePreflight,
  expectedMigrationChecksum: string,
): void {
  if (value.database !== SYSTEM_CERTIFICATION_AUDIT_DISPOSABLE_DATABASE
    || value.ledgerCount !== 72
    || value.ledgerTail !== "0071_sgk_system_verifier_execution_boundary.sql"
    || value.migrationChecksum !== expectedMigrationChecksum
    || !/^[a-f0-9]{64}$/u.test(expectedMigrationChecksum)
    || value.requiredTables !== 7
    || value.headers !== 3
    || value.certifiedHeaders !== 3
    || value.aliases !== 2
    || value.verifiedHeaders !== 3) {
    throw new Error("system_certification_audit_disposable_preflight_mismatch");
  }
}
