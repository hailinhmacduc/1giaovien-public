/** Content-free, source-bound PDF /PageLabels audit. */
import { createHash } from "node:crypto";
import { isAbsolute, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import pg from "pg";
import { readSystemCertificationCorpusFingerprint } from "@soanday/db";

import { createServiceSupabase } from "../src/supabase.js";
import {
  extractVerifiedPdfPageLabels,
  probeQpdfPageLabelsReadiness,
  type PdfPageLabelParseResult,
} from "../src/textbooks/catalog-pdf-page-labels.js";
import {
  listPendingCatalogRemediationScopes,
  loadCatalogRemediationInventory,
  loadCatalogRemediationScope,
  type CatalogRemediationScope,
} from "../src/textbooks/catalog-remediation-operator.js";
import { extractPdfLayoutLines } from "../src/textbooks/catalog-remediation-source.js";
import { inferCatalogRemediation, type CatalogRemediationPage } from "../src/textbooks/catalog-remediation-parser.js";
import {
  assertLocalRemediationDatabaseTarget,
  assertLocalRemediationSupabaseTarget,
  assertResolvedLocalRemediationDatabaseTarget,
} from "../src/textbooks/system-remediation.js";
import {
  assertOperatorAuthorization,
  assertRemoteConnectionEndpoint,
  assertRemoteSupabaseEndpoint,
  connectVerifiedRemotePostgresClient,
  contentFreeOperatorError,
  resolveAndPinRemoteHttpsOrigin,
  resolveAndPinRemotePostgresEndpoint,
  splitOperatorTargetArgs,
} from "../src/textbooks/operator-target.js";

const BUCKET = "textbooks";
const SHA256 = /^[a-f0-9]{64}$/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export type PdfPageLabelAuditArgs = {
  mode: "exact" | "inventory";
  editionId?: string;
  ingestionRunId?: string;
  expectedSourceFingerprint?: string;
  expectedAuditFingerprint: string;
  offset: number;
  limit: number;
  privateRoot: string;
};

export function parsePdfPageLabelAuditArgs(argv: string[]): PdfPageLabelAuditArgs {
  const values = new Map<string, string>();
  const allowed = new Set([
    "mode", "edition-id", "ingestion-run-id", "expected-source-fingerprint",
    "expected-audit-fingerprint", "offset", "limit", "private-root",
  ]);
  for (const flag of argv) {
    const match = /^--([a-z-]+)=(.+)$/u.exec(flag);
    if (!match || !allowed.has(match[1]!) || values.has(match[1]!)) {
      throw new Error("pdf_page_label_audit_arguments_invalid");
    }
    values.set(match[1]!, match[2]!);
  }
  const mode = values.get("mode") ?? "inventory";
  const editionId = values.get("edition-id");
  const ingestionRunId = values.get("ingestion-run-id");
  const expectedSourceFingerprint = values.get("expected-source-fingerprint");
  const expectedAuditFingerprint = values.get("expected-audit-fingerprint");
  const offset = parseInteger(values.get("offset") ?? "0");
  const limit = parseInteger(values.get("limit") ?? "25");
  const privateRoot = values.get("private-root");
  if ((mode !== "exact" && mode !== "inventory") || !SHA256.test(expectedAuditFingerprint ?? "")
    || offset === null || offset < 0 || limit === null || limit < 1 || limit > 25
    || !privateRoot || !isAbsolute(privateRoot) || resolve(privateRoot) !== privateRoot) {
    throw new Error("pdf_page_label_audit_scope_invalid");
  }
  if (mode === "exact") {
    if (!UUID.test(editionId ?? "") || !UUID.test(ingestionRunId ?? "")
      || !SHA256.test(expectedSourceFingerprint ?? "") || offset !== 0) {
      throw new Error("pdf_page_label_audit_exact_scope_required");
    }
  } else if (editionId || ingestionRunId || expectedSourceFingerprint) {
    throw new Error("pdf_page_label_audit_inventory_scope_invalid");
  }
  return { mode, ...(editionId ? { editionId } : {}), ...(ingestionRunId ? { ingestionRunId } : {}),
    ...(expectedSourceFingerprint ? { expectedSourceFingerprint } : {}),
    expectedAuditFingerprint: expectedAuditFingerprint!, offset, limit, privateRoot };
}

export function applyAuthoritativePdfPageLabels(
  pages: CatalogRemediationPage[],
  evidence: Extract<PdfPageLabelParseResult, { status: "usable" }>,
): CatalogRemediationPage[] {
  if (pages.some((page, index) => page.pageNumber !== index + 1)
    || new Set(pages.map((page) => page.id)).size !== pages.length) {
    throw new Error("pdf_page_label_evidence_inventory_invalid");
  }
  const mapped = new Map(evidence.labels.map((label) => [label.physicalPageNumber, label.printedPage]));
  if (mapped.size !== evidence.labels.length || evidence.labels.some((label) => !pages[label.physicalPageNumber - 1])) {
    throw new Error("pdf_page_label_evidence_inventory_invalid");
  }
  return pages.map((page) => {
    const printed = mapped.get(page.pageNumber);
    if (printed === undefined) return page;
    const existing = page.printedPageLabel?.trim();
    if (existing && existing !== String(printed)) throw new Error("pdf_page_label_evidence_conflict");
    return { ...page, printedPageLabel: String(printed) };
  });
}

async function main(): Promise<void> {
  const split = splitOperatorTargetArgs(process.argv.slice(2), { requireSupabase: true });
  const args = parsePdfPageLabelAuditArgs(split.remaining);
  assertOperatorAuthorization(split.target, { mutates: false,
    expectedAuditFingerprint: args.expectedAuditFingerprint,
    expectedSourceFingerprint: args.expectedSourceFingerprint });
  const databaseUrl = process.env.DATABASE_URL;
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!databaseUrl || !supabaseUrl || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("operator_environment_required");
  }
  if (split.target.target === "local") {
    assertLocalRemediationDatabaseTarget(databaseUrl);
    assertLocalRemediationSupabaseTarget(supabaseUrl);
  } else {
    assertRemoteConnectionEndpoint(databaseUrl, split.target);
    assertRemoteSupabaseEndpoint(supabaseUrl, split.target);
  }
  const remoteDatabase = split.target.target === "remote"
    ? await resolveAndPinRemotePostgresEndpoint(databaseUrl, split.target)
    : undefined;
  const database = remoteDatabase
    ? await connectVerifiedRemotePostgresClient(remoteDatabase.connectionConfig, split.target as Extract<typeof split.target, { target: "remote" }>)
    : new pg.Client({ connectionString: databaseUrl });
  if (!remoteDatabase) await database.connect();
  try {
    if (split.target.target === "local") {
      const connection = (database as unknown as { connectionParameters: { host: string; port: number; database: string } })
        .connectionParameters;
      assertResolvedLocalRemediationDatabaseTarget(connection);
    }
    const auditFingerprint = await readSystemCertificationCorpusFingerprint(database);
    if (auditFingerprint !== args.expectedAuditFingerprint) throw new Error("operator_expected_audit_fingerprint_changed");
    const qpdf = await probeQpdfPageLabelsReadiness();
    const pinned = split.target.target === "remote" ? await resolveAndPinRemoteHttpsOrigin(supabaseUrl) : undefined;
    const service = createServiceSupabase(pinned ? { fetch: pinned.fetch } : {});
    let total: number;
    let scopes: CatalogRemediationScope[];
    if (args.mode === "exact") {
      const scope = await loadCatalogRemediationScope(database, args.editionId!, args.ingestionRunId!);
      if (scope.sourceFingerprint !== args.expectedSourceFingerprint) throw new Error("operator_expected_source_fingerprint_changed");
      total = 1;
      scopes = [scope];
    } else {
      ({ total, scopes } = await listPendingCatalogRemediationScopes(database, { offset: args.offset, limit: args.limit }));
    }
    const statusCounts = { complete: 0, partial: 0, absent: 0, unusable: 0, invalid: 0, failed: 0 };
    const reasonCounts: Record<string, number> = {};
    let labelCount = 0;
    const aggregate: Array<{ sourceFingerprint: string; metadataHash: string; status: string; labelCount: number }> = [];
    let exactMapping: { status: string; reasonCode: string | null; rangeCount: number } | null = null;
    for (const listedScope of scopes) {
      try {
        const scope = await loadCatalogRemediationScope(database, listedScope.editionId, listedScope.ingestionRunId);
        if (stableJson(scope) !== stableJson(listedScope)) throw new Error("pdf_page_label_source_identity_changed");
        const source = await service.storage.from(BUCKET).download(scope.sourceStoragePath);
        if (source.error || !source.data) throw new Error("catalog_source_pdf_download_failed");
        const sourcePdf = Buffer.from(await source.data.arrayBuffer());
        const result = await extractVerifiedPdfPageLabels(sourcePdf, {
          expectedBytes: exactSafeByteCount(scope.sourceFileSizeBytes), expectedSha256: scope.sourceFileSha256,
          pageCount: scope.pageCount, privateRoot: args.privateRoot,
          expectedQpdfVersionHash: qpdf.qpdfVersionHash, readiness: qpdf,
        });
        const status = result.status === "usable" ? result.coverage : result.status;
        statusCounts[status] += 1;
        labelCount += result.labelCount;
        if (result.status === "invalid") reasonCounts[result.reasonCode] = (reasonCounts[result.reasonCode] ?? 0) + 1;
        aggregate.push({ sourceFingerprint: scope.sourceFingerprint, metadataHash: result.metadataHash,
          status, labelCount: result.labelCount });
        if (args.mode === "exact" && result.status === "usable") {
          const inventory = await loadCatalogRemediationInventory(database, scope);
          const extracted = await extractPdfLayoutLines(sourcePdf, {
            expectedBytes: exactSafeByteCount(scope.sourceFileSizeBytes), expectedSha256: scope.sourceFileSha256,
            pageCount: scope.pageCount, privateRoot: args.privateRoot,
          });
          const pages = applyAuthoritativePdfPageLabels(inventory.pages.map((page, index) => ({
            id: page.id, pageNumber: page.pageNumber, printedPageLabel: page.printedPageLabel,
            contentHash: page.contentHash, trustedText: page.trustedText,
            lines: (extracted.pageLines[index] ?? []).map((text) => ({ text, source: "pdf_text" as const })),
          })), result);
          const mapped = inferCatalogRemediation({ pageCount: scope.pageCount, pages, lessons: inventory.lessons,
            instructionalPageEnd: inventory.instructionalPageEnd });
          exactMapping = { status: mapped.status,
            reasonCode: mapped.status === "ambiguous" ? mapped.reasonCode : null,
            rangeCount: mapped.status === "accepted" ? mapped.ranges.length : 0 };
        }
      } catch (error) {
        if (args.mode === "exact") throw error;
        statusCounts.failed += 1;
        const reason = contentFreeOperatorError(error, "pdf_page_label_source_failed");
        reasonCounts[reason] = (reasonCounts[reason] ?? 0) + 1;
      }
    }
    console.log(JSON.stringify({ mode: args.mode, offset: args.offset, requestedLimit: args.limit,
      pendingTotal: total, processedCount: scopes.length, statusCounts, labelCount,
      reasonCounts, aggregateHash: sha256(stableJson(aggregate)),
      qpdfVersion: qpdf.qpdfVersion, qpdfBinarySha256: qpdf.qpdfBinarySha256,
      qpdfVersionHash: qpdf.qpdfVersionHash, ...(exactMapping ? { exactMapping } : {}), targetIdentityVerified: true }));
  } finally {
    await database.end();
  }
}

function exactSafeByteCount(value: string): number {
  if (!/^[1-9][0-9]*$/u.test(value)) throw new Error("catalog_remediation_byte_count_invalid");
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new Error("catalog_remediation_byte_count_invalid");
  return parsed;
}

function parseInteger(value: string): number | null {
  if (!/^[0-9]+$/u.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(",")}}`;
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  void main().catch((error) => {
    console.error(contentFreeOperatorError(error, "audit_sgk_pdf_page_labels_failed"));
    process.exitCode = 1;
  });
}
