import { describe, expect, it } from "vitest";

import {
  type CatalogPaddlePrintedPageLineAnchor,
  collectExistingCatalogLocatorEvidence,
  inferCatalogRemediation,
  inferExistingCatalogFromLocatorEvidence,
  mergeExistingCatalogLocatorEvidence,
} from "../src/textbooks/catalog-remediation-parser.js";
import {
  collectPrintedPageAnchorDiagnostic,
  type CatalogPrintedPageAnchor,
} from "../src/textbooks/catalog-printed-page-anchors.js";

const hash = (digit: number) => String(digit % 10).repeat(64);
const page = (
  pageNumber: number,
  lines: Array<{
    text: string;
    source?: "pdf_text" | "native_ocr";
    confidence?: number;
    topRatio?: number;
    heightRatioToPageMedian?: number;
    rightRatio?: number;
  }>,
  printedPageLabel: string | null = String(pageNumber),
  trustedText = true,
) => ({
  id: `00000000-0000-4000-8000-${String(pageNumber).padStart(12, "0")}`,
  pageNumber,
  printedPageLabel,
  contentHash: hash(pageNumber),
  trustedText,
  lines: lines.map((line) => ({
    source: line.source ?? "pdf_text" as const,
    text: line.text,
    ...((line.source ?? "pdf_text") !== "native_ocr" ? {} : {
      confidence: line.confidence ?? 0.95,
      topRatio: line.topRatio ?? 0.10,
      heightRatioToPageMedian: line.heightRatioToPageMedian ?? 1,
      rightRatio: line.rightRatio ?? 0.9,
    }),
  })),
});

const lessons = [
  { id: "l1", title: "Bài 1. Hàm số", chapterTitle: "Chương I", lessonCode: "Bài 1", sortOrder: 1, pageStart: null, pageEnd: null },
  { id: "l2", title: "Bài 2. Đạo hàm", chapterTitle: "Chương I", lessonCode: "Bài 2", sortOrder: 2, pageStart: null, pageEnd: null },
];

const anchor = (physicalPageNumber: number, printedPage: number): CatalogPrintedPageAnchor => ({
  physicalPageNumber,
  pageId: `00000000-0000-4000-8000-${String(physicalPageNumber).padStart(12, "0")}`,
  pageContentHash: hash(physicalPageNumber),
  renderImageSha256: hash(7), printedPage, confidenceBucket: "high",
  cropBand: "footer_right", cropSha256: hash(6), cropperVersionHash: hash(5), ocrModelSha256: hash(4),
});

const lineAnchor = (
  physicalPageNumber: number,
  printedPage: number,
  evidenceDigit: number,
): CatalogPaddlePrintedPageLineAnchor => ({
  physicalPageNumber,
  pageId: `00000000-0000-4000-8000-${String(physicalPageNumber).padStart(12, "0")}`,
  pageContentHash: hash(physicalPageNumber),
  renderImageSha256: hash(7),
  printedPage,
  confidenceBucket: "high",
  lineBand: "bottom",
  lineEvidenceHash: hash(evidenceDigit),
  lineAnchorVersionHash: hash(3),
  ocrModelManifestHash: hash(2),
});

describe("catalog remediation parser", () => {
  it("derives exact existing-lesson ranges from unique source headings and an explicit terminal heading", () => {
    const result = inferCatalogRemediation({
      pageCount: 8,
      pages: [
        page(1, []), page(2, [{ text: "Bài 1. Hàm số" }]), page(3, []), page(4, []),
        page(5, [{ text: "Bài 2. Đạo hàm" }]), page(6, []), page(7, []), page(8, [{ text: "Phụ lục" }]),
      ],
      lessons,
    });
    expect(result).toMatchObject({
      status: "accepted",
      mode: "existing_lessons",
      ranges: [
        { lessonId: "l1", pageStart: 2, pageEnd: 4, locatorKind: "pdf_text_heading" },
        { lessonId: "l2", pageStart: 5, pageEnd: 7, locatorKind: "pdf_text_heading" },
      ],
      finalBoundaryKind: "explicit_terminal_heading",
    });
  });

  it("uses accent-insensitive native OCR only as a unique fallback", () => {
    const result = inferCatalogRemediation({
      pageCount: 5,
      pages: [page(1, []), page(2, [{ text: "Bai 1 Ham so", source: "native_ocr" }]),
        page(3, [{ text: "Bai 2 Dao ham", source: "native_ocr" }]), page(4, [{ text: "Phu luc", source: "native_ocr" }]), page(5, [])],
      lessons,
    });
    expect(result).toMatchObject({
      status: "accepted",
      ranges: [
        { pageStart: 2, locatorKind: "native_ocr_accentless_heading" },
        { pageStart: 3, pageEnd: 3, locatorKind: "native_ocr_accentless_heading" },
      ],
    });
  });

  it("rejects duplicate and out-of-order locators", () => {
    expect(inferCatalogRemediation({
      pageCount: 6,
      pages: [page(1, [{ text: "Bài 1. Hàm số" }]), page(2, [{ text: "Bài 1. Hàm số" }]),
        page(3, [{ text: "Bài 2. Đạo hàm" }]), page(4, [{ text: "Phụ lục" }]), page(5, []), page(6, [])],
      lessons,
    })).toMatchObject({ status: "ambiguous", reasonCode: "lesson_locator_duplicate" });

    expect(inferCatalogRemediation({
      pageCount: 6,
      pages: [page(1, []), page(2, [{ text: "Bài 2. Đạo hàm" }]),
        page(3, [{ text: "Bài 1. Hàm số" }]), page(4, [{ text: "Phụ lục" }]), page(5, []), page(6, [])],
      lessons,
    })).toMatchObject({ status: "ambiguous", reasonCode: "lesson_locator_non_monotonic" });
  });

  it("joins one wrapped heading but rejects a body mention", () => {
    expect(inferCatalogRemediation({
      pageCount: 5,
      pages: [page(1, []), page(2, [{ text: "Bài 1." }, { text: "Hàm số" }]),
        page(3, [{ text: "Bài 2. Đạo hàm" }]), page(4, [{ text: "Phụ lục" }]), page(5, [])],
      lessons,
    })).toMatchObject({ status: "accepted", ranges: [{ pageStart: 2 }, { pageStart: 3 }] });

    expect(inferCatalogRemediation({
      pageCount: 5,
      pages: [page(1, []), page(2, [{ text: "Trong Bài 1. Hàm số chúng ta đã học nhiều ví dụ." }]),
        page(3, [{ text: "Bài 2. Đạo hàm" }]), page(4, [{ text: "Phụ lục" }]), page(5, [])],
      lessons,
    })).toMatchObject({ status: "ambiguous", reasonCode: "lesson_locator_missing" });
  });

  it("maps an explicit TOC printed page to one physical page", () => {
    const result = inferCatalogRemediation({
      pageCount: 7,
      pages: [page(1, [{ text: "Bài 1. Hàm số 3" }, { text: "Bài 2. Đạo hàm 5" }, { text: "Phụ lục 7" }], "i"),
        page(2, [], "1"), page(3, [], "2"), page(4, [{ text: "Nội dung" }], "3"),
        page(5, [], "4"), page(6, [{ text: "Nội dung" }], "5"), page(7, [{ text: "Phụ lục" }], "7")],
      lessons,
    });
    expect(result).toMatchObject({
      status: "accepted",
      ranges: [
        { pageStart: 4, locatorKind: "pdf_text_toc" },
        { pageStart: 6, pageEnd: 6, locatorKind: "pdf_text_toc" },
      ],
    });
  });

  it("maps an OCR TOC only through source-bound anchors on a qualified TOC page", () => {
    const result = inferCatalogRemediation({
      pageCount: 9,
      pages: [
        page(1, [
          { text: "Mục lục", source: "native_ocr", confidence: 0.96, topRatio: 0.04, rightRatio: 0.42 },
          { text: "Bài 1. Hàm số 3", source: "native_ocr", confidence: 0.94, topRatio: 0.10, rightRatio: 0.91 },
          { text: "Bài 2. Đạo hàm 5", source: "native_ocr", confidence: 0.93, topRatio: 0.14, rightRatio: 0.92 },
        ], null),
        ...Array.from({ length: 8 }, (_, index) => page(index + 2, [], null)),
      ],
      lessons,
      instructionalPageEnd: 9,
      printedPageAnchors: [anchor(5, 3), anchor(7, 5)],
    });
    expect(result).toMatchObject({
      status: "accepted",
      ranges: [
        { lessonId: "l1", pageStart: 5, pageEnd: 6, locatorKind: "native_ocr_toc" },
        { lessonId: "l2", pageStart: 7, pageEnd: 9, locatorKind: "native_ocr_toc" },
      ],
    });
  });

  it("resolves content-free TOC candidates after later anchor batches without checkpointing text", () => {
    const toc = collectExistingCatalogLocatorEvidence([
      page(1, [
        { text: "Mục lục", source: "native_ocr", rightRatio: 0.4 },
        { text: "Bài 1. Hàm số 3", source: "native_ocr", rightRatio: 0.92 },
        { text: "Bài 2. Đạo hàm 5", source: "native_ocr", rightRatio: 0.92 },
      ], null), ...Array.from({ length: 8 }, (_, index) => page(index + 2, [], null)),
    ], lessons, "native_ocr");
    expect(toc.lessons.map((lesson) => lesson.matches)).toEqual([[], []]);
    expect(toc.tocCandidates).toHaveLength(2);
    const later = collectExistingCatalogLocatorEvidence(
      Array.from({ length: 9 }, (_, index) => page(index + 1, [], null)),
      lessons, "native_ocr", [anchor(5, 3), anchor(7, 5)],
    );
    const merged = mergeExistingCatalogLocatorEvidence(toc, later);
    expect(merged.lessons.map((lesson) => lesson.matches)).toEqual([
      [{ page: 5, kind: "native_ocr_toc", scoreBucket: "exact" }],
      [{ page: 7, kind: "native_ocr_toc", scoreBucket: "exact" }],
    ]);
    expect(JSON.stringify(merged)).not.toMatch(/Mục lục|Hàm số|Đạo hàm|ocrText|sourceText|imageBytes/u);
    expect(() => mergeExistingCatalogLocatorEvidence({
      ...toc,
      tocCandidates: toc.tocCandidates?.map((candidate, index) => index === 0
        ? { ...candidate, rowHash: hash(9) } : candidate),
    }, later)).toThrow("catalog_toc_candidate_invalid");
  });

  it("fails closed on a printed page claimed by two physical pages instead of aborting the merge", () => {
    const withToc = [
      page(1, [
        { text: "Mục lục", source: "native_ocr", rightRatio: 0.4 },
        { text: "Bài 1. Hàm số 31", source: "native_ocr", rightRatio: 0.92 },
        { text: "Bài 2. Đạo hàm 32", source: "native_ocr", rightRatio: 0.92 },
      ], null),
      ...Array.from({ length: 32 }, (_, index) => page(index + 2, [], null)),
    ];
    const plain = Array.from({ length: 33 }, (_, index) => page(index + 1, [], null));
    // Physical page 5 (front matter) mis-reads its printed number as 31, colliding
    // with physical page 32 whose real printed page is 31. Physical page 33 → printed 32
    // is a clean control that must still resolve.
    const first = collectExistingCatalogLocatorEvidence(withToc, lessons, "native_ocr");
    const second = collectExistingCatalogLocatorEvidence(
      plain, lessons, "native_ocr", [], [],
      [lineAnchor(5, 31, 1), lineAnchor(32, 31, 8), lineAnchor(33, 32, 9)],
    );
    const merged = mergeExistingCatalogLocatorEvidence(first, second);
    // Ambiguous printed page 31 resolves to neither physical page (fail-closed).
    expect(merged.lessons[0]!.matches).toEqual([]);
    // Unique printed page 32 still resolves to its physical page 33.
    expect(merged.lessons[1]!.matches).toEqual([
      { page: 33, kind: "native_ocr_toc", scoreBucket: "exact" },
    ]);
    // Conflicting anchors are retained, never deleted.
    expect(merged.paddlePrintedPageLineAnchors?.map((item) => item.physicalPageNumber)
      .sort((left, right) => left - right)).toEqual([5, 32, 33]);
    expect(JSON.stringify(merged)).not.toMatch(/Hàm số|Đạo hàm|Mục lục|ocrText|sourceText/u);
  });

  it("fails closed on a printed page claimed by three physical pages within one batch", () => {
    const pages = [
      page(1, [
        { text: "Mục lục", source: "native_ocr", rightRatio: 0.4 },
        { text: "Bài 1. Hàm số 31", source: "native_ocr", rightRatio: 0.92 },
        { text: "Bài 2. Đạo hàm 32", source: "native_ocr", rightRatio: 0.92 },
      ], null),
      ...Array.from({ length: 40 }, (_, index) => page(index + 2, [], null)),
    ];
    // Printed page 31 is claimed by three different physical pages (5, 20, 40). The resolver
    // must exclude it, not toggle-then-fabricate a mapping to whichever anchor is processed last.
    const evidence = collectExistingCatalogLocatorEvidence(
      pages, lessons, "native_ocr", [], [],
      [lineAnchor(5, 31, 1), lineAnchor(20, 31, 8), lineAnchor(40, 31, 9), lineAnchor(41, 32, 2)],
    );
    expect(evidence.lessons[0]!.matches).toEqual([]);
    // Unique printed page 32 still resolves to its physical page 41.
    expect(evidence.lessons[1]!.matches).toEqual([
      { page: 41, kind: "native_ocr_toc", scoreBucket: "exact" },
    ]);
  });

  it("fails closed when crop and paddle anchors disagree on a printed page instead of aborting", () => {
    const withToc = [
      page(1, [
        { text: "Mục lục", source: "native_ocr", rightRatio: 0.4 },
        { text: "Bài 1. Hàm số 31", source: "native_ocr", rightRatio: 0.92 },
        { text: "Bài 2. Đạo hàm 32", source: "native_ocr", rightRatio: 0.92 },
      ], null),
      ...Array.from({ length: 32 }, (_, index) => page(index + 2, [], null)),
    ];
    const plain = Array.from({ length: 33 }, (_, index) => page(index + 1, [], null));
    const first = collectExistingCatalogLocatorEvidence(withToc, lessons, "native_ocr");
    // Crop anchor says printed 31 → physical 32; paddle line anchor says printed 31 → physical 5.
    // The two systems disagree: exclude printed 31 fail-closed, do not throw and abort the merge.
    const second = collectExistingCatalogLocatorEvidence(
      plain, lessons, "native_ocr", [anchor(32, 31)], [],
      [lineAnchor(5, 31, 1), lineAnchor(33, 32, 2)],
    );
    const merged = mergeExistingCatalogLocatorEvidence(first, second);
    expect(merged.lessons[0]!.matches).toEqual([]);
    // Unique printed page 32 (paddle) still resolves to physical page 33.
    expect(merged.lessons[1]!.matches).toEqual([
      { page: 33, kind: "native_ocr_toc", scoreBucket: "exact" },
    ]);
  });

  it("fails closed when a printed page is ambiguous by page label yet claimed by a paddle anchor", () => {
    const pages = [
      page(1, [
        { text: "Mục lục", source: "native_ocr", rightRatio: 0.4 },
        { text: "Bài 1. Hàm số 5", source: "native_ocr", rightRatio: 0.92 },
        { text: "Bài 2. Đạo hàm 6", source: "native_ocr", rightRatio: 0.92 },
      ], null),
      // Physical pages 10 and 11 both carry the printed-page label "5" (front-matter mis-read),
      // so the label stage must treat printed 5 as ambiguous and never let a later stage revive it.
      ...Array.from({ length: 30 }, (_, index) => {
        const pageNumber = index + 2;
        return page(pageNumber, [], pageNumber === 10 || pageNumber === 11 ? "5" : null);
      }),
    ];
    const evidence = collectExistingCatalogLocatorEvidence(
      pages, lessons, "native_ocr", [], [],
      [lineAnchor(30, 5, 1), lineAnchor(31, 6, 2)],
    );
    expect(evidence.lessons[0]!.matches).toEqual([]);
    // Control: printed 6 (no label ambiguity, single anchor) resolves to physical 31.
    expect(evidence.lessons[1]!.matches).toEqual([
      { page: 31, kind: "native_ocr_toc", scoreBucket: "exact" },
    ]);
  });

  it("fails closed when a crop/label disagreement is later reclaimed by a paddle anchor", () => {
    const pages = [
      page(1, [
        { text: "Mục lục", source: "native_ocr", rightRatio: 0.4 },
        { text: "Bài 1. Hàm số 5", source: "native_ocr", rightRatio: 0.92 },
        { text: "Bài 2. Đạo hàm 6", source: "native_ocr", rightRatio: 0.92 },
      ], null),
      // Physical page 10 is labeled printed "5"; a crop anchor disagrees (physical 20 → printed 5),
      // so printed 5 is excluded — a later paddle anchor (physical 30) must not resurrect it.
      ...Array.from({ length: 30 }, (_, index) => {
        const pageNumber = index + 2;
        return page(pageNumber, [], pageNumber === 10 ? "5" : null);
      }),
    ];
    const evidence = collectExistingCatalogLocatorEvidence(
      pages, lessons, "native_ocr", [anchor(20, 5)], [],
      [lineAnchor(30, 5, 1), lineAnchor(31, 6, 2)],
    );
    expect(evidence.lessons[0]!.matches).toEqual([]);
    expect(evidence.lessons[1]!.matches).toEqual([
      { page: 31, kind: "native_ocr_toc", scoreBucket: "exact" },
    ]);
  });

  it("fails closed when a leading-zero page label and an anchor name the same printed page", () => {
    const pages = [
      page(1, [
        { text: "Mục lục", source: "native_ocr", rightRatio: 0.4 },
        { text: "Bài 1. Hàm số 7", source: "native_ocr", rightRatio: 0.92 },
        { text: "Bài 2. Đạo hàm 8", source: "native_ocr", rightRatio: 0.92 },
      ], null),
      // Physical page 10 is labeled printed "007"; a crop anchor claims physical 20 for printed 7.
      // "007" and 7 are the same printed page, so the two competing claims must be seen as ambiguous.
      ...Array.from({ length: 21 }, (_, index) => {
        const pageNumber = index + 2;
        return page(pageNumber, [], pageNumber === 10 ? "007" : null);
      }),
    ];
    const evidence = collectExistingCatalogLocatorEvidence(
      pages, lessons, "native_ocr", [anchor(20, 7)], [],
      [lineAnchor(21, 8, 1)],
    );
    expect(evidence.lessons[0]!.matches).toEqual([]);
    // Control: printed 8 (single, unambiguous) resolves to physical 21.
    expect(evidence.lessons[1]!.matches).toEqual([
      { page: 21, kind: "native_ocr_toc", scoreBucket: "exact" },
    ]);
  });

  it("resolves a terminal marker whose printed-page reference is written with a leading zero", () => {
    const pages = [
      ...Array.from({ length: 4 }, (_, index) => page(index + 1, [], null)),
      page(5, [{ text: "Phụ lục 007", source: "native_ocr" }], null),
      ...Array.from({ length: 5 }, (_, index) => page(index + 6, [], null)),
    ];
    // Printed page 7 → physical 9 via a paddle anchor; "Phụ lục 007" must resolve to it, not miss on
    // a raw "007" key that no longer matches the canonical "7" the map now stores.
    const evidence = collectExistingCatalogLocatorEvidence(
      pages, [], "native_ocr", [], [], [lineAnchor(9, 7, 1)],
    );
    expect(evidence.terminalMarkers).toEqual([
      { page: 9, markerHash: expect.any(String), source: "native_ocr" },
    ]);
  });

  it("supports a deterministic wrapped TOC row and minor accentless OCR noise", () => {
    const result = inferCatalogRemediation({
      pageCount: 8,
      pages: [page(1, [
        { text: "MỤC LỤC", source: "native_ocr", confidence: 0.96, topRatio: 0.03, rightRatio: 0.4 },
        { text: "Bai 1 Ham", source: "native_ocr", confidence: 0.93, topRatio: 0.09, rightRatio: 0.45 },
        { text: "so 3", source: "native_ocr", confidence: 0.92, topRatio: 0.12, rightRatio: 0.91 },
        { text: "Bai 2 Dao ham 5", source: "native_ocr", confidence: 0.94, topRatio: 0.16, rightRatio: 0.92 },
      ], null), ...Array.from({ length: 7 }, (_, index) => page(index + 2, [], null))],
      lessons, instructionalPageEnd: 8,
      printedPageAnchors: [anchor(4, 2), anchor(5, 3), anchor(7, 5), anchor(8, 6)],
    });
    expect(result).toMatchObject({ status: "accepted", ranges: [
      { pageStart: 5, locatorKind: "native_ocr_accentless_toc" },
      { pageStart: 7, locatorKind: "native_ocr_accentless_toc" },
    ] });
  });

  it("maps TOC targets only inside a five-page low-confidence sequence", () => {
    const diagnostics = Array.from({ length: 5 }, (_, index) => {
      const physicalPageNumber = index + 8;
      return collectPrintedPageAnchorDiagnostic({
        physicalPageNumber,
        pageId: `00000000-0000-4000-8000-${String(physicalPageNumber).padStart(12, "0")}`,
        pageContentHash: physicalPageNumber.toString(16).padStart(64, "0"), renderImageSha256: hash(7),
        cropperVersionHash: hash(5), ocrModelSha256: hash(4), profiles: [{
          band: physicalPageNumber % 2 === 0 ? "footer_left" : "footer_right",
          cropSha256: hash(6), profileHash: hash(index + 1),
          candidates: [{ text: String(index + 6), confidence: 0.7 }],
        }],
      });
    });
    const result = inferCatalogRemediation({
      pageCount: 12,
      pages: [page(1, [
        { text: "Mục lục", source: "native_ocr", rightRatio: 0.4 },
        { text: "Bài 1. Hàm số 7", source: "native_ocr", rightRatio: 0.92 },
        { text: "Bài 2. Đạo hàm 9", source: "native_ocr", rightRatio: 0.92 },
      ], null), ...Array.from({ length: 11 }, (_, index) => page(index + 2, [], null))]
        .map((value) => ({ ...value, contentHash: value.pageNumber.toString(16).padStart(64, "0") })),
      lessons, instructionalPageEnd: 12, printedPageAnchorDiagnostics: diagnostics,
    });
    expect(result).toMatchObject({ status: "accepted", ranges: [
      { pageStart: 9, pageEnd: 10, locatorKind: "native_ocr_toc" },
      { pageStart: 11, pageEnd: 12, locatorKind: "native_ocr_toc" },
    ] });
    expect(inferCatalogRemediation({
      pageCount: 12, pages: result.status === "accepted"
        ? [page(1, []), ...Array.from({ length: 11 }, (_, index) => page(index + 2, []))]
          .map((value) => ({ ...value, contentHash: value.pageNumber.toString(16).padStart(64, "0") }))
        : [],
      lessons, instructionalPageEnd: 12,
      printedPageAnchorDiagnostics: diagnostics.map((diagnostic, index) => index === 0
        ? { ...diagnostic, pageContentHash: hash(9) } : diagnostic),
    })).toMatchObject({ status: "ambiguous", reasonCode: "physical_page_identity_invalid" });
  });

  it("rejects TOC-like body/table rows, ambiguous columns, duplicate pages and inconsistent anchors", () => {
    const inventory = [page(1, [
      { text: "Bài 1. Hàm số 3", source: "native_ocr", confidence: 0.96, topRatio: 0.4, rightRatio: 0.91 },
    ], null), ...Array.from({ length: 8 }, (_, index) => page(index + 2, [], null))];
    expect(inferCatalogRemediation({ pageCount: 9, pages: inventory, lessons,
      instructionalPageEnd: 9, printedPageAnchors: [anchor(5, 3), anchor(7, 5)] }))
      .toMatchObject({ status: "ambiguous", reasonCode: "lesson_locator_missing" });

    const ambiguous = [page(1, [
      { text: "Mục lục", source: "native_ocr", rightRatio: 0.4 },
      { text: "Bài 1. Hàm số 3 4", source: "native_ocr", rightRatio: 0.92 },
      { text: "Bài 2. Đạo hàm 5", source: "native_ocr", rightRatio: 0.92 },
    ], null), ...inventory.slice(1)];
    expect(inferCatalogRemediation({ pageCount: 9, pages: ambiguous, lessons,
      instructionalPageEnd: 9, printedPageAnchors: [anchor(5, 3), anchor(7, 5)] }))
      .toMatchObject({ status: "ambiguous", reasonCode: "lesson_locator_missing" });

    const duplicatePage = [page(1, [
      { text: "Mục lục", source: "native_ocr", rightRatio: 0.4 },
      { text: "Bài 1. Hàm số 3", source: "native_ocr", rightRatio: 0.92 },
      { text: "Bài 2. Đạo hàm 3", source: "native_ocr", rightRatio: 0.92 },
    ], null), ...inventory.slice(1)];
    expect(inferCatalogRemediation({ pageCount: 9, pages: duplicatePage, lessons,
      instructionalPageEnd: 9, printedPageAnchors: [anchor(5, 3)] }))
      .toMatchObject({ status: "ambiguous", reasonCode: "lesson_locator_non_monotonic" });
  });

  it("never uses file length when the final instructional boundary is absent", () => {
    expect(inferCatalogRemediation({
      pageCount: 5,
      pages: [page(1, []), page(2, [{ text: "Bài 1. Hàm số" }]),
        page(3, [{ text: "Bài 2. Đạo hàm" }]), page(4, []), page(5, [])],
      lessons,
    })).toMatchObject({ status: "ambiguous", reasonCode: "instructional_end_missing" });
  });

  it("builds a zero-lesson catalog only from ordered mapped TOC entries with trusted text and a terminal", () => {
    const result = inferCatalogRemediation({
      pageCount: 8,
      pages: [page(1, [
        { text: "Chương I. Đại số 1" },
        { text: "Bài 1. Hàm số 2" },
        { text: "Bài 2. Đạo hàm 5" },
        { text: "Phụ lục 8" },
      ], "i"), page(2, [], "1"), page(3, [{ text: "Nội dung tin cậy" }], "2"), page(4, [], "3"),
        page(5, [], "4"), page(6, [{ text: "Nội dung tin cậy" }], "5"), page(7, [], "6"), page(8, [{ text: "Phụ lục" }], "8")],
      lessons: [],
    });
    expect(result).toMatchObject({
      status: "accepted",
      mode: "new_lessons_from_toc",
      ranges: [
        { lessonCode: "Bài 1", pageStart: 3, pageEnd: 5, chapterTitle: "Chương I. Đại số" },
        { lessonCode: "Bài 2", pageStart: 6, pageEnd: 7, chapterTitle: "Chương I. Đại số" },
      ],
    });
  });

  it("accepts explicit numbered TOC lesson variants but rejects noisy OCR title drift", () => {
    expect(inferCatalogRemediation({
      pageCount: 6,
      pages: [page(1, [{ text: "1. Hàm số 2" }, { text: "2) Đạo hàm 4" }, { text: "Phụ lục 6" }], "i"),
        page(2, [], "1"), page(3, [{ text: "Nội dung" }], "2"), page(4, [], "3"),
        page(5, [{ text: "Nội dung" }], "4"), page(6, [{ text: "Phụ lục" }], "6")],
      lessons: [],
    })).toMatchObject({
      status: "accepted",
      mode: "new_lessons_from_toc",
      ranges: [{ lessonCode: "Bài 1", pageStart: 3 }, { lessonCode: "Bài 2", pageStart: 5 }],
    });
    expect(inferCatalogRemediation({
      pageCount: 4,
      pages: [page(1, []), page(2, [{ text: "Bai l Ham so", source: "native_ocr" }]),
        page(3, [{ text: "Bai 2 Dao ham", source: "native_ocr" }]), page(4, [{ text: "Phu luc", source: "native_ocr" }])],
      lessons,
    })).toMatchObject({ status: "ambiguous", reasonCode: "lesson_locator_missing" });
  });

  it("rejects zero-lesson TOC entries without trusted text or an explicit terminal", () => {
    const pages = [page(1, [{ text: "Bài 1. Hàm số 2" }], "i"), page(2, [], "1"), page(3, [], "2", false)];
    expect(inferCatalogRemediation({ pageCount: 3, pages, lessons: [] }))
      .toMatchObject({ status: "ambiguous", reasonCode: "toc_terminal_boundary_missing" });
    expect(inferCatalogRemediation({
      pageCount: 4,
      pages: [...pages, page(4, [{ text: "Phụ lục" }], "4")],
      lessons: [],
    })).toMatchObject({ status: "ambiguous", reasonCode: "toc_trusted_text_missing" });
  });

  it("rejects incomplete or repeated physical page identities", () => {
    expect(inferCatalogRemediation({
      pageCount: 2,
      pages: [page(1, []), { ...page(2, []), contentHash: hash(1) }],
      lessons,
    })).toMatchObject({ status: "ambiguous", reasonCode: "physical_page_identity_invalid" });
  });

  it("merges content-free locator evidence across sequential OCR batches", () => {
    const inventory = [page(1, []), page(2, []), page(3, []), page(4, []), page(5, [])];
    const first = collectExistingCatalogLocatorEvidence([
      page(1, []), page(2, [{ text: "Bai 1 Ham so", source: "native_ocr" }]), page(3, []), page(4, []), page(5, []),
    ], lessons, "native_ocr");
    const second = collectExistingCatalogLocatorEvidence([
      page(1, []), page(2, []), page(3, [{ text: "Bai 2 Dao ham", source: "native_ocr" }]),
      page(4, [{ text: "Phu luc", source: "native_ocr" }]), page(5, []),
    ], lessons, "native_ocr");
    const merged = mergeExistingCatalogLocatorEvidence(first, second);
    expect(JSON.stringify(merged)).not.toMatch(/Hàm số|Đạo hàm|Phụ lục|Ham so|Dao ham|Phu luc/u);
    expect(merged.matcherDiagnostics?.lessons.map((lesson) => lesson.bestCandidate?.page)).toEqual([2, 3]);
    expect(inferExistingCatalogFromLocatorEvidence({
      pageCount: 5, pages: inventory, lessons, evidence: merged,
    })).toMatchObject({
      status: "accepted",
      ranges: [
        { lessonId: "l1", pageStart: 2, pageEnd: 2, locatorKind: "native_ocr_accentless_heading" },
        { lessonId: "l2", pageStart: 3, pageEnd: 3, locatorKind: "native_ocr_accentless_heading" },
      ],
    });
  });

  it("keeps cross-batch duplicates ambiguous and fences lesson title drift", () => {
    const first = collectExistingCatalogLocatorEvidence([
      page(1, [{ text: "Bài 1. Hàm số", source: "native_ocr" }]), page(2, []), page(3, []), page(4, []), page(5, []),
    ], lessons, "native_ocr");
    const duplicate = collectExistingCatalogLocatorEvidence([
      page(1, []), page(2, [{ text: "Bài 1. Hàm số", source: "native_ocr" }]),
      page(3, [{ text: "Bài 2. Đạo hàm", source: "native_ocr" }]), page(4, [{ text: "Phụ lục", source: "native_ocr" }]), page(5, []),
    ], lessons, "native_ocr");
    const merged = mergeExistingCatalogLocatorEvidence(first, duplicate);
    expect(inferExistingCatalogFromLocatorEvidence({
      pageCount: 5, pages: [page(1, []), page(2, []), page(3, []), page(4, []), page(5, [])],
      lessons, evidence: merged,
    })).toMatchObject({ status: "ambiguous", reasonCode: "lesson_locator_duplicate" });
    expect(() => mergeExistingCatalogLocatorEvidence(first, {
      ...duplicate,
      lessons: duplicate.lessons.map((lesson, index) => index === 0 ? { ...lesson, titleHash: hash(9) } : lesson),
    })).toThrow("catalog_locator_evidence_lesson_changed");
  });

  it("matches only high-confidence top-region OCR headings across one to three lines", () => {
    const evidence = collectExistingCatalogLocatorEvidence([
      page(1, []),
      page(2, [
        { text: "Bài 1.", source: "native_ocr", confidence: 0.92, topRatio: 0.08 },
        { text: "Hàm sôz", source: "native_ocr", confidence: 0.88, topRatio: 0.12 },
      ]),
      page(3, [{ text: "Bài 2. Đạo hàm", source: "native_ocr", confidence: 0.95, topRatio: 0.09 }]),
      page(4, [{ text: "Phụ lục", source: "native_ocr", confidence: 0.91, topRatio: 0.07 }]),
      page(5, []),
    ], lessons, "native_ocr");

    expect(evidence.lessons).toEqual([
      {
        lessonId: "l1",
        titleHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
        matches: [{ page: 2, kind: "native_ocr_accentless_heading", scoreBucket: "minor_ocr_noise" }],
      },
      {
        lessonId: "l2",
        titleHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
        matches: [{ page: 3, kind: "native_ocr_heading", scoreBucket: "exact" }],
      },
    ]);
  });

  it("does not count exact title strings on a TOC page as lesson starts", () => {
    const evidence = collectExistingCatalogLocatorEvidence([
      page(1, [
        { text: "Mục lục", source: "native_ocr", confidence: 0.96, topRatio: 0.04 },
        { text: "Bài 1. Hàm số", source: "native_ocr", confidence: 0.94, topRatio: 0.10 },
        { text: "Bài 2. Đạo hàm", source: "native_ocr", confidence: 0.93, topRatio: 0.14 },
      ]),
      page(2, [{ text: "Bài 1. Hàm số", source: "native_ocr", confidence: 0.91, topRatio: 0.08 }]),
      page(3, [{ text: "Bài 2. Đạo hàm", source: "native_ocr", confidence: 0.90, topRatio: 0.08 }]),
      page(4, [{ text: "Phụ lục", source: "native_ocr", confidence: 0.90, topRatio: 0.08 }]),
      page(5, []),
    ], lessons, "native_ocr");

    expect(evidence.lessons.map((lesson) => lesson.matches)).toEqual([
      [{ page: 2, kind: "native_ocr_heading", scoreBucket: "exact" }],
      [{ page: 3, kind: "native_ocr_heading", scoreBucket: "exact" }],
    ]);
    expect(evidence.terminalMarkers.map((marker) => marker.page)).toEqual([4]);
  });

  it("rejects a same-page multi-title index even without an explicit TOC label", () => {
    const evidence = collectExistingCatalogLocatorEvidence([
      page(1, [
        { text: "Bài 1. Hàm số", source: "native_ocr", confidence: 0.94, topRatio: 0.10 },
        { text: "Bài 2. Đạo hàm", source: "native_ocr", confidence: 0.93, topRatio: 0.14 },
      ]),
      page(2, []), page(3, []),
    ], lessons, "native_ocr");
    expect(evidence.lessons.map((lesson) => lesson.matches)).toEqual([[], []]);
  });

  it("rejects a single exact title on an explicitly labelled TOC page", () => {
    const evidence = collectExistingCatalogLocatorEvidence([
      page(1, [
        { text: "Mục lục", source: "native_ocr", confidence: 0.96, topRatio: 0.04 },
        { text: "Bài 1. Hàm số", source: "native_ocr", confidence: 0.94, topRatio: 0.10 },
      ]),
      page(2, []), page(3, []),
    ], lessons.slice(0, 1), "native_ocr");
    expect(evidence.lessons[0]!.matches).toEqual([]);
  });

  it("rejects body mentions, low-confidence lines, lower-page text and near-title extra tokens", () => {
    const evidence = collectExistingCatalogLocatorEvidence([
      page(1, [{ text: "Trong Bài 1. Hàm số chúng ta đã học.", source: "native_ocr", confidence: 0.96, topRatio: 0.08 }]),
      page(2, [{ text: "Bài 1. Hàm số", source: "native_ocr", confidence: 0.54, topRatio: 0.09 }]),
      page(3, [{ text: "Bài 1. Hàm số", source: "native_ocr", confidence: 0.95, topRatio: 0.62 }]),
      page(4, [{ text: "Bài 1. Hàm số học", source: "native_ocr", confidence: 0.96, topRatio: 0.07 }]),
      page(5, [{ text: "Bài 2. Đạo hàm nâng cao", source: "native_ocr", confidence: 0.95, topRatio: 0.08 }]),
    ], lessons, "native_ocr");

    expect(evidence.lessons.map((lesson) => lesson.matches)).toEqual([[], []]);
  });

  it("requires a unique later terminal heading when no existing end is authoritative", () => {
    const inventory = [page(1, []), page(2, []), page(3, []), page(4, []), page(5, []), page(6, [])];
    const evidence = collectExistingCatalogLocatorEvidence([
      page(1, []),
      page(2, [{ text: "Bài 1. Hàm số", source: "native_ocr", confidence: 0.95, topRatio: 0.08 }]),
      page(3, [{ text: "Bài 2. Đạo hàm", source: "native_ocr", confidence: 0.95, topRatio: 0.08 }]),
      page(4, [{ text: "Phụ lục", source: "native_ocr", confidence: 0.95, topRatio: 0.08 }]),
      page(5, [{ text: "Đáp án", source: "native_ocr", confidence: 0.95, topRatio: 0.08 }]),
      page(6, []),
    ], lessons, "native_ocr");

    expect(inferExistingCatalogFromLocatorEvidence({
      pageCount: 6, pages: inventory, lessons, evidence,
    })).toMatchObject({ status: "ambiguous", reasonCode: "instructional_end_missing" });
  });

  it("checkpoints only content-free best-candidate diagnostics across one-to-four TSV lines", () => {
    const diagnostic = collectExistingCatalogLocatorEvidence([
      page(1, [{ text: "Trong Bài 1. Hàm số chúng ta đã học.", source: "native_ocr",
        confidence: 0.96, topRatio: 0.08, heightRatioToPageMedian: 1 }]),
      page(2, [
        { text: "(Bài", source: "native_ocr", confidence: 0.93, topRatio: 0.05, heightRatioToPageMedian: 1.8 },
        { text: "1:", source: "native_ocr", confidence: 0.91, topRatio: 0.08, heightRatioToPageMedian: 1.8 },
        { text: "Hàm", source: "native_ocr", confidence: 0.90, topRatio: 0.11, heightRatioToPageMedian: 1.8 },
        { text: "số)", source: "native_ocr", confidence: 0.89, topRatio: 0.14, heightRatioToPageMedian: 1.8 },
      ]),
      page(3, []),
    ], lessons.slice(0, 1), "native_ocr");

    expect(diagnostic.matcherDiagnostics).toEqual({
      version: 1,
      lessons: [{
        lessonId: "l1",
        titleHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
        bestCandidate: {
          page: 2,
          reasonCode: "window_exceeds_matcher_limit",
          editCountBucket: "0",
          editRatioBucket: "0",
          tokenCoverageBucket: "complete",
          numericTokenMatch: true,
          yBucket: "top",
          confidenceBucket: "high",
          lineHeightBucket: "prominent",
          lineCount: 4,
          structuralPrefixKind: "lesson_code",
        },
      }],
    });
    expect(JSON.stringify(diagnostic.matcherDiagnostics)).not.toMatch(/Hàm|số|Trong|candidateText|ocrText|raw/u);
  });

  it("diagnoses arbitrary extra tokens without accepting body prose", () => {
    const diagnostic = collectExistingCatalogLocatorEvidence([
      page(1, [{ text: "Trong Bài 1. Hàm số chúng ta đã học.", source: "native_ocr",
        confidence: 0.96, topRatio: 0.08, heightRatioToPageMedian: 1 }]),
      page(2, []),
    ], lessons.slice(0, 1), "native_ocr");
    expect(diagnostic.matcherDiagnostics?.lessons[0]?.bestCandidate).toMatchObject({
      reasonCode: "arbitrary_extra_tokens",
      tokenCoverageBucket: "complete",
      numericTokenMatch: true,
      structuralPrefixKind: "none",
    });
    expect(diagnostic.lessons[0]!.matches).toEqual([]);
  });

  it("uses lesson_code numbers only when they match the canonical code/order", () => {
    const lessonWithoutPrefix = [{ ...lessons[0]!, title: "Hàm số" }];
    const matching = collectExistingCatalogLocatorEvidence([
      page(1, [{ text: "Bài 1: Hàm số", source: "native_ocr", confidence: 0.95,
        topRatio: 0.08, heightRatioToPageMedian: 1.5 }]),
    ], lessonWithoutPrefix, "native_ocr");
    expect(matching.matcherDiagnostics?.lessons[0]?.bestCandidate).toMatchObject({
      numericTokenMatch: true,
      structuralPrefixKind: "lesson_code",
      reasonCode: "within_current_threshold",
    });

    const mismatched = collectExistingCatalogLocatorEvidence([
      page(1, [{ text: "Bài 2: Hàm số", source: "native_ocr", confidence: 0.95,
        topRatio: 0.08, heightRatioToPageMedian: 1.5 }]),
    ], lessonWithoutPrefix, "native_ocr");
    expect(mismatched.matcherDiagnostics?.lessons[0]?.bestCandidate).toMatchObject({
      numericTokenMatch: false,
      reasonCode: "numeric_token_mismatch",
    });
    expect(mismatched.lessons[0]!.matches).toEqual([]);
  });
});
