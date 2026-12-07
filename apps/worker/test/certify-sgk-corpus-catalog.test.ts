import { describe, expect, it, vi } from "vitest";

import { parseCatalogArgs, resolveLocalPostgresTarget, runCatalogOperator, type CatalogQueryClient } from "../scripts/certify-sgk-corpus.js";

const fingerprint = "a".repeat(64);
const scope = {
  editionId: "00000000-0000-4000-8000-000000000001",
  fileId: "00000000-0000-4000-8000-000000000002",
  ingestionRunId: "00000000-0000-4000-8000-000000000003",
  preparationRunId: "00000000-0000-4000-8000-000000000004",
  sourceFingerprint: fingerprint,
  pageCount: 5,
  sourceClassification: null,
  classificationSourceFingerprint: null as string | null,
};

type LessonRow = {
  id: string;
  title: string;
  sortOrder: number;
  pageStart: number | null;
  pageEnd: number | null;
};

const lessons: LessonRow[] = [
  { id: "l1", title: "Bài 1. Hàm số", sortOrder: 1, pageStart: null, pageEnd: null },
  { id: "l2", title: "Bài 2. Đạo hàm", sortOrder: 2, pageStart: null, pageEnd: null },
];
const units = [
  { title: "Bài 1. Hàm số", pageStart: 1, pageEnd: 2, reviewStatus: "machine" },
  { title: "Bài 2. Đạo hàm", pageStart: 3, pageEnd: 4, reviewStatus: "machine" },
];
const pages = [1, 2, 3, 4, 5].map((pageNumber) => ({
  id: `00000000-0000-4000-8000-00000000000${pageNumber + 4}`,
  pageNumber,
  contentHash: String(pageNumber).repeat(64),
  blocks: [],
}));

function operatorClient(input: {
  source?: typeof scope;
  pageRows?: typeof pages;
  blocked?: string;
  lessonRows?: LessonRow[];
}) {
  const query = vi.fn(async (statement: string) => {
    if (/classification\.id as "classificationId"/u.test(statement)) return { rows: [], rowCount: 0 };
    if (/from public\.textbook_editions edition/u.test(statement)) return { rows: [input.source ?? scope], rowCount: 1 };
    if (/from public\.textbook_lesson_scope_reviews/u.test(statement)) return { rows: [{ blocked: input.blocked ?? "0" }], rowCount: 1 };
    if (/from public\.textbook_lessons/u.test(statement)) return { rows: input.lessonRows ?? lessons, rowCount: (input.lessonRows ?? lessons).length };
    if (/from public\.textbook_pages/u.test(statement)) return { rows: input.pageRows ?? pages, rowCount: (input.pageRows ?? pages).length };
    if (/from public\.textbook_units/u.test(statement)) return { rows: units, rowCount: units.length };
    if (/insert into public\.textbook_system_source_classifications/u.test(statement)) return { rows: [], rowCount: 1 };
    if (/select source_fingerprint as "sourceFingerprint"/u.test(statement)) {
      return { rows: [{ sourceFingerprint: fingerprint }], rowCount: 1 };
    }
    if (/^(begin|commit|rollback)$/iu.test(statement)) return { rows: [], rowCount: null };
    throw new Error(`unexpected_query:${statement.slice(0, 30)}`);
  });
  return { query } as unknown as CatalogQueryClient;
}

describe("certify-sgk-corpus catalog operator", () => {
  it("defaults an omitted mode to dry-run and makes no write transaction", async () => {
    const client = operatorClient({});
    const result = await runCatalogOperator(client, parseCatalogArgs(["catalog"]));

    expect(result).toMatchObject({ mode: "dry-run", reports: [{ status: "accepted", rangeCount: 2 }] });
    expect(client.query).not.toHaveBeenCalledWith("begin");
  });

  it("rejects malformed and incomplete apply arguments", () => {
    expect(() => parseCatalogArgs(["catalog", "--mode=apply"])).toThrow("catalog_apply_requires_exact_edition_and_source_fingerprint");
    expect(() => parseCatalogArgs(["catalog", "--mode=wat"])).toThrow("catalog_mode_invalid");
    expect(() => parseCatalogArgs(["catalog", "--expected-audit-fingerprint=not-a-hash"]))
      .toThrow("catalog_audit_fingerprint_invalid");
  });

  it("fails apply when the immutable classification belongs to another fingerprint", async () => {
    const client = operatorClient({ source: { ...scope, classificationSourceFingerprint: "b".repeat(64) } });

    await expect(runCatalogOperator(client, parseCatalogArgs([
      "catalog", "--mode=apply", `--edition-id=${scope.editionId}`, `--expected-source-fingerprint=${fingerprint}`,
    ]))).rejects.toThrow("catalog_apply_source_classification_stale_or_conflicting");
    expect(client.query).not.toHaveBeenCalledWith(expect.stringContaining("update public.textbook_lessons"), expect.anything());
  });

  it.each([
    ["missing outside-range page", pages.slice(0, 4)],
    ["duplicate physical page", [...pages, pages[4]!]],
    ["reused immutable page identity", [...pages.slice(0, 4), { ...pages[4]!, id: pages[0]!.id }]],
    ["reused immutable content hash", [...pages.slice(0, 4), { ...pages[4]!, contentHash: pages[0]!.contentHash }]],
  ])("reports %s from the physical page inventory", async (_label, pageRows) => {
    const result = await runCatalogOperator(operatorClient({ pageRows }), parseCatalogArgs(["catalog"]));
    expect(result).toMatchObject({ reports: [{ status: "ambiguous", reasonCode: "physical_page_missing" }] });
  });

  it("rejects apply before range writes when human scope review or publication exists", async () => {
    const client = operatorClient({ blocked: "1" });
    await expect(runCatalogOperator(client, parseCatalogArgs([
      "catalog", "--mode=apply", `--edition-id=${scope.editionId}`, `--expected-source-fingerprint=${fingerprint}`,
    ]))).rejects.toThrow("catalog_apply_would_invalidate_human_scope_review_or_publication");
    expect(client.query).not.toHaveBeenCalledWith(expect.stringContaining("update public.textbook_lessons"), expect.anything());
  });

  it("preserves exact human evidence when inferred catalog ranges are already identical", async () => {
    const exactLessons = [
      { ...lessons[0]!, pageStart: 1, pageEnd: 2 },
      { ...lessons[1]!, pageStart: 3, pageEnd: 4 },
    ];
    const client = operatorClient({ blocked: "2", lessonRows: exactLessons });

    await expect(runCatalogOperator(client, parseCatalogArgs([
      "catalog", "--mode=apply", `--edition-id=${scope.editionId}`, `--expected-source-fingerprint=${fingerprint}`,
    ]))).resolves.toMatchObject({
      mode: "apply",
      reports: [{
        status: "accepted",
        provenance: "existing_catalog",
        classificationReasonCode: "lesson_catalog_present",
        lessonCount: 2,
        rangeCount: 2,
      }],
      nextAuditFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/u),
    });
    expect(client.query).not.toHaveBeenCalledWith(
      expect.stringContaining("update public.textbook_lessons"),
      expect.anything(),
    );
    expect(client.query).toHaveBeenCalledWith(expect.stringContaining(
      "insert into public.textbook_system_source_classifications",
    ), expect.arrayContaining(["lesson_catalog_present"]));
    const statements = (client.query as ReturnType<typeof vi.fn>).mock.calls.map(([statement]) => String(statement));
    expect(statements.findIndex((statement) => statement === "commit")).toBeLessThan(
      statements.findIndex((statement) => /classification\.id as "classificationId"/u.test(statement)),
    );
    expect(statements.findIndex((statement) => /select source_fingerprint as "sourceFingerprint"/u.test(statement))).toBeLessThan(
      statements.findIndex((statement) => /classification\.id as "classificationId"/u.test(statement)),
    );
  });

  it("returns no chained fingerprint when apply rolls back", async () => {
    const client = operatorClient({ blocked: "1" });
    await expect(runCatalogOperator(client, parseCatalogArgs([
      "catalog", "--mode=apply", `--edition-id=${scope.editionId}`, `--expected-source-fingerprint=${fingerprint}`,
    ]))).rejects.toThrow("catalog_apply_would_invalidate_human_scope_review_or_publication");
    expect(client.query).not.toHaveBeenCalledWith(expect.stringContaining('classification.id as "classificationId"'));
  });

  it("preserves PostgreSQL's default port in the pre-connect local-target check", () => {
    expect(resolveLocalPostgresTarget("postgresql://user:pass@127.0.0.1/postgres")).toEqual({
      host: "127.0.0.1",
      port: 5432,
      database: "postgres",
    });
  });
});
