import { describe, expect, it } from "vitest";

import {
  applyAuthoritativePdfPageLabels,
  parsePdfPageLabelAuditArgs,
} from "../scripts/audit-sgk-pdf-page-labels.js";

const editionId = "00000000-0000-4000-8000-000000000001";
const ingestionRunId = "00000000-0000-4000-8000-000000000002";
const hash = (digit: string) => digit.repeat(64);

describe("PDF PageLabels operator", () => {
  it("requires exact audit/source fences and bounds inventory batches to 25", () => {
    expect(parsePdfPageLabelAuditArgs([
      "--mode=exact", `--edition-id=${editionId}`, `--ingestion-run-id=${ingestionRunId}`,
      `--expected-source-fingerprint=${hash("a")}`, `--expected-audit-fingerprint=${hash("b")}`,
      "--private-root=/private/page-labels",
    ])).toMatchObject({ mode: "exact", limit: 25, offset: 0 });
    expect(parsePdfPageLabelAuditArgs([
      "--mode=inventory", "--offset=25", "--limit=25", `--expected-audit-fingerprint=${hash("b")}`,
      "--private-root=/private/page-labels",
    ])).toMatchObject({ mode: "inventory", limit: 25, offset: 25 });
    expect(() => parsePdfPageLabelAuditArgs([
      "--mode=inventory", "--limit=26", `--expected-audit-fingerprint=${hash("b")}`,
      "--private-root=/private/page-labels",
    ])).toThrow("pdf_page_label_audit_scope_invalid");
    expect(() => parsePdfPageLabelAuditArgs([
      "--mode=exact", `--edition-id=${editionId}`, `--ingestion-run-id=${ingestionRunId}`,
      `--expected-audit-fingerprint=${hash("b")}`, "--private-root=/private/page-labels",
    ])).toThrow("pdf_page_label_audit_exact_scope_required");
  });

  it("feeds only exact non-conflicting physical labels into the strict parser", () => {
    const pages = Array.from({ length: 3 }, (_, index) => ({
      id: `00000000-0000-4000-8000-${String(index + 3).padStart(12, "0")}`,
      pageNumber: index + 1, printedPageLabel: null, contentHash: hash(String(index + 1)), trustedText: true,
      lines: [],
    }));
    const mapped = applyAuthoritativePdfPageLabels(pages, {
      status: "usable", coverage: "partial", metadataHash: hash("9"), labelCount: 2,
      labels: [{ physicalPageNumber: 2, printedPage: 1 }, { physicalPageNumber: 3, printedPage: 2 }],
    });
    expect(mapped.map((page) => page.printedPageLabel)).toEqual([null, "1", "2"]);
    expect(() => applyAuthoritativePdfPageLabels([{ ...pages[0]!, printedPageLabel: "9" }], {
      status: "usable", coverage: "partial", metadataHash: hash("8"), labelCount: 1,
      labels: [{ physicalPageNumber: 1, printedPage: 1 }],
    })).toThrow("pdf_page_label_evidence_conflict");
  });
});
