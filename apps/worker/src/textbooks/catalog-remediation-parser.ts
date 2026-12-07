import { createHash } from "node:crypto";
import {
  buildPrintedPageAnchorMap,
  type CatalogPrintedPageAnchor,
  type CatalogPrintedPageAnchorDiagnostic,
} from "./catalog-printed-page-anchors.js";

export type CatalogRemediationLineSource = "pdf_text" | "native_ocr";

export type CatalogRemediationPage = {
  id: string;
  pageNumber: number;
  printedPageLabel: string | null;
  contentHash: string;
  trustedText: boolean;
  lines: Array<{
    text: string;
    source: CatalogRemediationLineSource;
    /** Native TSV line confidence. Required for native OCR heading evidence. */
    confidence?: number;
    /** Top-origin line position divided by page height. */
    topRatio?: number;
    /** TSV line height divided by the median positive line height on the page. */
    heightRatioToPageMedian?: number;
    /** Right edge of a native TSV line divided by page width. */
    rightRatio?: number;
  }>;
};

export type CatalogRemediationLesson = {
  id: string;
  title: string;
  chapterTitle: string | null;
  lessonCode: string | null;
  sortOrder: number;
  pageStart: number | null;
  pageEnd: number | null;
};

export type CatalogLocatorKind =
  | "pdf_text_heading"
  | "pdf_text_accentless_heading"
  | "native_ocr_heading"
  | "native_ocr_accentless_heading"
  | "pdf_text_toc"
  | "pdf_text_accentless_toc"
  | "native_ocr_toc"
  | "native_ocr_accentless_toc";

export type CatalogRemediationReasonCode =
  | "physical_page_identity_invalid"
  | "lesson_sort_order_duplicate"
  | "lesson_locator_missing"
  | "lesson_locator_duplicate"
  | "lesson_locator_non_monotonic"
  | "instructional_end_missing"
  | "toc_entries_missing"
  | "toc_entries_ambiguous"
  | "toc_terminal_boundary_missing"
  | "toc_trusted_text_missing";

export type CatalogRemediationRange = {
  lessonId?: string;
  lessonTitle?: string;
  chapterTitle?: string | null;
  lessonCode?: string;
  sortOrder?: number;
  pageStart: number;
  pageEnd: number;
  locatorKind: CatalogLocatorKind;
};

export type CatalogRemediationResult =
  | {
      status: "accepted";
      mode: "existing_lessons" | "new_lessons_from_toc";
      ranges: CatalogRemediationRange[];
      finalBoundaryKind: "existing_last_lesson_end" | "instructional_marker" | "explicit_terminal_heading";
    }
  | { status: "ambiguous"; reasonCode: CatalogRemediationReasonCode };

export type CatalogRemediationInput = {
  pageCount: number;
  pages: CatalogRemediationPage[];
  lessons: CatalogRemediationLesson[];
  instructionalPageEnd?: number | null;
  /** Content-free, source-bound anchors. Never mutates textbook_pages labels. */
  printedPageAnchors?: CatalogPrintedPageAnchor[];
  printedPageAnchorDiagnostics?: CatalogPrintedPageAnchorDiagnostic[];
};

export type CatalogExistingLocatorEvidence = {
  version: 1;
  lessons: Array<{
    lessonId: string;
    titleHash: string;
    matches: Array<{
      page: number;
      kind: CatalogLocatorKind;
      scoreBucket: "exact" | "minor_ocr_noise";
    }>;
  }>;
  terminalMarkers: Array<{
    page: number;
    markerHash: string;
    source: CatalogRemediationLineSource;
  }>;
  tocCandidates?: CatalogTocCandidateEvidence[];
  printedPageAnchors?: CatalogPrintedPageAnchor[];
  printedPageAnchorDiagnostics?: CatalogPrintedPageAnchorDiagnostic[];
  paddlePrintedPageLineAnchors?: CatalogPaddlePrintedPageLineAnchor[];
  matcherDiagnostics?: CatalogOcrMatcherDiagnostics;
};

/** Paddle line evidence is bound to the full render; it never claims a crop was produced or hashed. */
export type CatalogPaddlePrintedPageLineAnchor = {
  physicalPageNumber: number;
  pageId: string;
  pageContentHash: string;
  renderImageSha256: string;
  printedPage: number;
  confidenceBucket: "accepted" | "high";
  lineBand: "top" | "bottom";
  lineEvidenceHash: string;
  lineAnchorVersionHash: string;
  ocrModelManifestHash: string;
};

export type CatalogTocCandidateEvidence = {
  lessonId: string;
  tocPage: number;
  printedPage: number;
  kind: Extract<CatalogLocatorKind,
    "pdf_text_toc" | "pdf_text_accentless_toc" | "native_ocr_toc" | "native_ocr_accentless_toc">;
  scoreBucket: "exact" | "minor_ocr_noise";
  rowHash: string;
};

export type CatalogOcrMatcherDiagnostics = {
  version: 1;
  lessons: Array<{
    lessonId: string;
    titleHash: string;
    bestCandidate: CatalogOcrMatcherDiagnosticCandidate | null;
  }>;
};

export type CatalogOcrMatcherDiagnosticCandidate = {
  page: number;
  reasonCode:
    | "within_current_threshold"
    | "window_exceeds_matcher_limit"
    | "deterministic_prefix_variant"
    | "toc_or_multi_title_page"
    | "arbitrary_extra_tokens"
    | "numeric_token_mismatch"
    | "token_coverage_insufficient"
    | "edit_threshold_exceeded"
    | "outside_top_region"
    | "confidence_below_threshold";
  editCountBucket: "0" | "1" | "2" | "3_plus";
  editRatioBucket: "0" | "le_0_08" | "le_0_15" | "gt_0_15";
  tokenCoverageBucket: "complete" | "high" | "medium" | "low";
  numericTokenMatch: boolean;
  yBucket: "top" | "middle" | "lower";
  confidenceBucket: "high" | "accepted" | "low" | "very_low";
  lineHeightBucket: "small" | "typical" | "elevated" | "prominent";
  lineCount: 1 | 2 | 3 | 4;
  structuralPrefixKind: "none" | "bai_number" | "bai" | "chu_de_number" | "lesson_code";
};

type LineCandidate = {
  page: number;
  source: CatalogRemediationLineSource;
  text: string;
  wrapped: boolean;
  confidence: number | null;
  topRatio: number | null;
  heightRatioToPageMedian: number | null;
  rightRatio: number | null;
  lineCount: number;
};
type Located = {
  page: number;
  kind: CatalogLocatorKind;
  scoreBucket: "exact" | "minor_ocr_noise";
};
type InternalLocated = Located & { sourcePage: number };
type TocLesson = {
  chapterTitle: string | null;
  codeNumber: number;
  lessonCode: string;
  lessonTitle: string;
  page: number;
  source: CatalogRemediationLineSource;
};

const TERMINAL_MARKERS = [
  "phụ lục",
  "tài liệu tham khảo",
  "bảng tra cứu",
  "đáp án",
  "hướng dẫn giải",
] as const;
const OCR_HEADING_MAX_TOP_RATIO = 0.38;
const OCR_HEADING_MIN_CONFIDENCE = 0.70;
const TOC_PAGE_MARKERS = ["mục lục"] as const;
export const CATALOG_OCR_HEADING_MATCHER_VERSION_HASH = sha256(
  "catalog-ocr-heading-v2-unchanged|toc-anchor-v1|paddle-line-anchor-v1-direct-only|toc-qualified:marker-or-two-titles|toc-right:0.72|toc-window:1-2|anchor:direct-or-3-bracketed-offset|nfkc-accentless|top:0.38|confidence:0.70|match-windows:1-3|diagnostic-windows:1-4|edit:8pct-cap2|numeric-exact|toc-page-rejected|content-free-best-candidate-v1",
);

export function inferCatalogRemediation(input: CatalogRemediationInput): CatalogRemediationResult {
  if (!validPhysicalInventory(input) || !validPrintedPageEvidence(
    input.pages, input.printedPageAnchors ?? [], input.printedPageAnchorDiagnostics ?? [],
  )) return ambiguous("physical_page_identity_invalid");
  const lessons = [...input.lessons].sort((left, right) => left.sortOrder - right.sortOrder || left.id.localeCompare(right.id));
  if (lessons.some((lesson, index) => index > 0 && lessons[index - 1]!.sortOrder === lesson.sortOrder)) {
    return ambiguous("lesson_sort_order_duplicate");
  }
  const printedPages = printedPageMap(input.pages, input.printedPageAnchors ?? [], input.printedPageAnchorDiagnostics ?? []);
  const lines = lineCandidates(input.pages);
  if (lessons.length === 0) return inferNewLessons(input, lines, printedPages);

  const located = locateExistingLessons(lessons, lines, printedPages);
  if (located.some((matches) => matches.length === 0)) return ambiguous("lesson_locator_missing");
  if (located.some((matches) => matches.length !== 1)) return ambiguous("lesson_locator_duplicate");
  if (located.some((matches, index) => index > 0 && located[index - 1]![0]!.page >= matches[0]!.page)) {
    return ambiguous("lesson_locator_non_monotonic");
  }
  const starts = located.map((matches) => matches[0]!.page);
  const boundary = finalBoundary(input, lines, printedPages, starts.at(-1)!, lessons.at(-1)?.pageEnd ?? null);
  if (!boundary) return ambiguous("instructional_end_missing");
  return {
    status: "accepted",
    mode: "existing_lessons",
    finalBoundaryKind: boundary.kind,
    ranges: lessons.map((lesson, index) => ({
      lessonId: lesson.id,
      pageStart: starts[index]!,
      pageEnd: starts[index + 1] ? starts[index + 1]! - 1 : boundary.pageEnd,
      locatorKind: located[index]![0]!.kind,
    })),
  };
}

export function collectExistingCatalogLocatorEvidence(
  pages: CatalogRemediationPage[],
  lessons: CatalogRemediationLesson[],
  source: CatalogRemediationLineSource,
  printedPageAnchors: CatalogPrintedPageAnchor[] = [],
  printedPageAnchorDiagnostics: CatalogPrintedPageAnchorDiagnostic[] = [],
  paddlePrintedPageLineAnchors: CatalogPaddlePrintedPageLineAnchor[] = [],
): CatalogExistingLocatorEvidence {
  if (!validPrintedPageEvidence(pages, printedPageAnchors, printedPageAnchorDiagnostics)
    || !validPaddlePrintedPageLineEvidence(pages, paddlePrintedPageLineAnchors)) {
    throw new Error("catalog_printed_page_evidence_identity_changed");
  }
  const normalizedPaddleLineAnchors = mergePaddlePrintedPageLineAnchors(paddlePrintedPageLineAnchors);
  const sourcePages = pages.map((page) => ({
    ...page,
    lines: page.lines.filter((line) => line.source === source),
  }));
  const printedPages = printedPageMap(sourcePages, printedPageAnchors,
    printedPageAnchorDiagnostics, normalizedPaddleLineAnchors);
  const lines = lineCandidates(sourcePages);
  const sortedLessons = [...lessons]
    .sort((left, right) => left.sortOrder - right.sortOrder || left.id.localeCompare(right.id));
  const located = locateExistingLessons(sortedLessons, lines, printedPages);
  const blockedPages = blockedHeadingPages(sortedLessons, lines, printedPages);
  return {
    version: 1,
    lessons: sortedLessons.map((lesson, index) => ({
        lessonId: lesson.id,
        titleHash: sha256(lesson.title.normalize("NFKC")),
        matches: located[index]!,
      })),
    terminalMarkers: collectTerminalMarkerEvidence(lines, printedPages, blockedPages),
    tocCandidates: collectTocCandidateEvidence(sortedLessons, lines),
    printedPageAnchors,
    printedPageAnchorDiagnostics,
    paddlePrintedPageLineAnchors: normalizedPaddleLineAnchors,
    ...(source === "native_ocr" ? {
      matcherDiagnostics: collectOcrMatcherDiagnostics(sourcePages, sortedLessons, blockedPages),
    } : {}),
  };
}

export function mergeExistingCatalogLocatorEvidence(
  ...inputs: CatalogExistingLocatorEvidence[]
): CatalogExistingLocatorEvidence {
  if (inputs.length === 0) return { version: 1, lessons: [], terminalMarkers: [] };
  const first = inputs[0]!;
  if (inputs.some((input) => input.version !== 1 || input.lessons.length !== first.lessons.length
    || input.lessons.some((lesson, index) => lesson.lessonId !== first.lessons[index]!.lessonId
      || lesson.titleHash !== first.lessons[index]!.titleHash))) {
    throw new Error("catalog_locator_evidence_lesson_changed");
  }
  const diagnostics = mergeOcrMatcherDiagnostics(...inputs
    .map((input) => input.matcherDiagnostics).filter((input) => input !== undefined));
  const printedPageAnchors = mergePrintedPageAnchors(inputs.flatMap((input) => input.printedPageAnchors ?? []));
  const printedPageAnchorDiagnostics = mergePrintedPageDiagnostics(
    inputs.flatMap((input) => input.printedPageAnchorDiagnostics ?? []),
  );
  const paddlePrintedPageLineAnchors = mergePaddlePrintedPageLineAnchors(
    inputs.flatMap((input) => input.paddlePrintedPageLineAnchors ?? []),
  );
  const tocCandidates = mergeTocCandidates(inputs.flatMap((input) => input.tocCandidates ?? []));
  const mappedToc = materializeTocCandidates(tocCandidates, printedPageAnchors,
    printedPageAnchorDiagnostics, paddlePrintedPageLineAnchors);
  return {
    version: 1,
    lessons: first.lessons.map((lesson, index) => ({
      lessonId: lesson.lessonId,
      titleHash: lesson.titleHash,
      matches: mergeLocated([
        ...inputs.flatMap((input) => input.lessons[index]!.matches),
        ...mappedToc.filter((match) => match.lessonId === lesson.lessonId).map(({ lessonId: _lessonId, ...match }) => match),
      ]),
    })),
    terminalMarkers: [...new Map(inputs.flatMap((input) => input.terminalMarkers).map((marker) => [
      `${marker.page}|${marker.markerHash}|${marker.source}`,
      marker,
    ])).values()].sort((left, right) => left.page - right.page
      || left.markerHash.localeCompare(right.markerHash) || left.source.localeCompare(right.source)),
    tocCandidates,
    printedPageAnchors,
    printedPageAnchorDiagnostics,
    paddlePrintedPageLineAnchors,
    ...(diagnostics ? { matcherDiagnostics: diagnostics } : {}),
  };
}

function collectTocCandidateEvidence(
  lessons: CatalogRemediationLesson[],
  lines: LineCandidate[],
): CatalogTocCandidateEvidence[] {
  const tocPages = qualifiedTocPages(lessons, lines);
  const candidates: CatalogTocCandidateEvidence[] = [];
  for (const lesson of lessons) {
    for (const line of lines) {
      if (!tocPages.has(line.page)) continue;
      const match = matchExistingLessonTocRow(lesson, line);
      if (!match) continue;
      const kind = locatorKind(line.source, "toc", match.withoutAccents) as CatalogTocCandidateEvidence["kind"];
      candidates.push({
        lessonId: lesson.id,
        tocPage: line.page,
        printedPage: match.printedPage,
        kind,
        scoreBucket: match.scoreBucket,
        rowHash: sha256(`${lesson.id}|${line.page}|${match.printedPage}|${kind}|${match.scoreBucket}`),
      });
    }
  }
  return mergeTocCandidates(candidates);
}

function mergeTocCandidates(candidates: CatalogTocCandidateEvidence[]): CatalogTocCandidateEvidence[] {
  const unique = new Map<string, CatalogTocCandidateEvidence>();
  for (const candidate of candidates) {
    if (!positivePage(candidate.tocPage) || !positivePage(candidate.printedPage) || candidate.printedPage > 600
      || !/^[a-f0-9]{64}$/u.test(candidate.rowHash) || !candidate.kind.includes("_toc")
      || candidate.rowHash !== sha256(`${candidate.lessonId}|${candidate.tocPage}|${candidate.printedPage}|${candidate.kind}|${candidate.scoreBucket}`)) {
      throw new Error("catalog_toc_candidate_invalid");
    }
    const key = `${candidate.lessonId}|${candidate.tocPage}|${candidate.printedPage}|${candidate.kind}|${candidate.scoreBucket}`;
    if (unique.has(key)) throw new Error("catalog_toc_candidate_duplicate");
    unique.set(key, candidate);
  }
  return [...unique.values()].sort((left, right) => left.lessonId.localeCompare(right.lessonId)
    || left.tocPage - right.tocPage || left.printedPage - right.printedPage || left.kind.localeCompare(right.kind));
}

function mergePrintedPageAnchors(anchors: CatalogPrintedPageAnchor[]): CatalogPrintedPageAnchor[] {
  if (new Set(anchors.map((anchor) => anchor.cropperVersionHash)).size > 1
    || new Set(anchors.map((anchor) => anchor.ocrModelSha256)).size > 1) {
    throw new Error("catalog_printed_page_anchor_tool_changed");
  }
  const unique = new Map<string, CatalogPrintedPageAnchor>();
  for (const anchor of anchors) {
    const key = `${anchor.physicalPageNumber}|${anchor.pageId}|${anchor.printedPage}|${anchor.cropSha256}`;
    unique.set(key, anchor);
  }
  const merged = [...unique.values()].sort((left, right) => left.physicalPageNumber - right.physicalPageNumber
    || left.printedPage - right.printedPage || left.cropSha256.localeCompare(right.cropSha256));
  buildPrintedPageAnchorMap(merged);
  return merged;
}

function mergePrintedPageDiagnostics(
  diagnostics: CatalogPrintedPageAnchorDiagnostic[],
): CatalogPrintedPageAnchorDiagnostic[] {
  const byPage = new Map<number, CatalogPrintedPageAnchorDiagnostic>();
  for (const diagnostic of diagnostics) {
    if (byPage.has(diagnostic.physicalPageNumber)) {
      throw new Error("catalog_printed_page_diagnostic_duplicate");
    }
    byPage.set(diagnostic.physicalPageNumber, diagnostic);
  }
  const merged = [...byPage.values()].sort((left, right) => left.physicalPageNumber - right.physicalPageNumber);
  buildPrintedPageAnchorMap([], merged);
  return merged;
}

function mergePaddlePrintedPageLineAnchors(
  anchors: CatalogPaddlePrintedPageLineAnchor[],
): CatalogPaddlePrintedPageLineAnchor[] {
  if (new Set(anchors.map((anchor) => anchor.lineAnchorVersionHash)).size > 1
    || new Set(anchors.map((anchor) => anchor.ocrModelManifestHash)).size > 1) {
    throw new Error("catalog_paddle_line_anchor_tool_changed");
  }
  const physicalPages = new Set<number>();
  const merged = [...anchors].sort((left, right) => left.physicalPageNumber - right.physicalPageNumber
    || left.printedPage - right.printedPage || left.lineEvidenceHash.localeCompare(right.lineEvidenceHash));
  for (const anchor of merged) {
    if (!positivePage(anchor.physicalPageNumber) || !positivePage(anchor.printedPage) || anchor.printedPage > 600
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(anchor.pageId)
      || !/^[a-f0-9]{64}$/u.test(anchor.pageContentHash)
      || !/^[a-f0-9]{64}$/u.test(anchor.lineEvidenceHash)
      || !/^[a-f0-9]{64}$/u.test(anchor.lineAnchorVersionHash)
      || !/^[a-f0-9]{64}$/u.test(anchor.ocrModelManifestHash)
      || !/^[a-f0-9]{64}$/u.test(anchor.renderImageSha256)
      || (anchor.lineBand !== "top" && anchor.lineBand !== "bottom")
      || (anchor.confidenceBucket !== "accepted" && anchor.confidenceBucket !== "high")) {
      throw new Error("catalog_paddle_line_anchor_invalid");
    }
    // A physical page yields at most one line anchor; a repeat is a genuine integrity fault.
    // Two *different* physical pages that claim the same printed page or line evidence are an
    // ambiguity, not a fabricated mapping: keep both anchors and let the printed-page resolvers
    // (printedPageMap, materializeTocCandidates) exclude that printed page fail-closed.
    if (physicalPages.has(anchor.physicalPageNumber)) {
      throw new Error("catalog_paddle_line_anchor_conflict");
    }
    physicalPages.add(anchor.physicalPageNumber);
  }
  return merged;
}

function materializeTocCandidates(
  candidates: CatalogTocCandidateEvidence[],
  anchors: CatalogPrintedPageAnchor[],
  diagnostics: CatalogPrintedPageAnchorDiagnostic[],
  paddleLineAnchors: CatalogPaddlePrintedPageLineAnchor[],
): Array<Located & { lessonId: string }> {
  const map = buildPrintedPageAnchorMap(anchors, diagnostics);
  // A printed page claimed by two different physical pages is ambiguous; drop it fail-closed
  // rather than silently keeping whichever anchor sorted last.
  const lineMap = new Map<number, number>();
  const lineConflicts = new Set<number>();
  for (const anchor of paddleLineAnchors) {
    const existing = lineMap.get(anchor.printedPage);
    if (existing !== undefined && existing !== anchor.physicalPageNumber) {
      lineConflicts.add(anchor.printedPage);
    } else {
      lineMap.set(anchor.printedPage, anchor.physicalPageNumber);
    }
  }
  for (const printed of lineConflicts) lineMap.delete(printed);
  return candidates.flatMap((candidate) => {
    const cropResolved = map.resolve(candidate.printedPage)?.physicalPageNumber;
    const lineResolved = lineMap.get(candidate.printedPage);
    // Crop-anchor and line-anchor systems disagreeing on a printed page is an ambiguity, not a fatal
    // error: exclude that printed page fail-closed rather than aborting the whole merge.
    if (cropResolved !== undefined && lineResolved !== undefined && cropResolved !== lineResolved) {
      return [];
    }
    const resolved = cropResolved ?? lineResolved;
    return resolved !== undefined && resolved > candidate.tocPage ? [{
      lessonId: candidate.lessonId,
      page: resolved,
      kind: candidate.kind,
      scoreBucket: candidate.scoreBucket,
    }] : [];
  });
}

export function inferExistingCatalogFromLocatorEvidence(
  input: Omit<CatalogRemediationInput, "instructionalPageEnd"> & {
    instructionalPageEnd?: number | null;
    evidence: CatalogExistingLocatorEvidence;
  },
): CatalogRemediationResult {
  if (!validPhysicalInventory(input) || !validPrintedPageEvidence(
    input.pages, input.evidence.printedPageAnchors ?? [], input.evidence.printedPageAnchorDiagnostics ?? [],
  ) || !validPaddlePrintedPageLineEvidence(
    input.pages, input.evidence.paddlePrintedPageLineAnchors ?? [],
  )) return ambiguous("physical_page_identity_invalid");
  const lessons = [...input.lessons].sort((left, right) => left.sortOrder - right.sortOrder || left.id.localeCompare(right.id));
  if (lessons.some((lesson, index) => index > 0 && lessons[index - 1]!.sortOrder === lesson.sortOrder)) {
    return ambiguous("lesson_sort_order_duplicate");
  }
  if (input.evidence.version !== 1 || input.evidence.lessons.length !== lessons.length
    || input.evidence.lessons.some((evidence, index) => evidence.lessonId !== lessons[index]!.id
      || evidence.titleHash !== sha256(lessons[index]!.title.normalize("NFKC")))) {
    throw new Error("catalog_locator_evidence_lesson_changed");
  }
  const located = input.evidence.lessons.map((lesson) => mergeLocated(lesson.matches));
  if (located.some((matches) => matches.length === 0)) return ambiguous("lesson_locator_missing");
  if (located.some((matches) => matches.length !== 1)) return ambiguous("lesson_locator_duplicate");
  if (located.some((matches, index) => index > 0 && located[index - 1]![0]!.page >= matches[0]!.page)) {
    return ambiguous("lesson_locator_non_monotonic");
  }
  const starts = located.map((matches) => matches[0]!.page);
  const lastStart = starts.at(-1)!;
  const authoritativeEnd = positivePage(input.instructionalPageEnd)
    && input.instructionalPageEnd >= lastStart && input.instructionalPageEnd <= input.pageCount
    ? { pageEnd: input.instructionalPageEnd, kind: "instructional_marker" as const }
    : positivePage(lessons.at(-1)?.pageEnd) && lessons.at(-1)!.pageEnd! >= lastStart
      && lessons.at(-1)!.pageEnd! <= input.pageCount
      ? { pageEnd: lessons.at(-1)!.pageEnd!, kind: "existing_last_lesson_end" as const }
      : (() => {
          const terminals = [...new Set(input.evidence.terminalMarkers
            .map((marker) => marker.page).filter((page) => page > lastStart))]
            .sort((left, right) => left - right);
          const terminal = terminals.length === 1 ? terminals[0] : undefined;
          return terminal && terminal - 1 >= lastStart
            ? { pageEnd: terminal - 1, kind: "explicit_terminal_heading" as const }
            : null;
        })();
  if (!authoritativeEnd) return ambiguous("instructional_end_missing");
  return {
    status: "accepted",
    mode: "existing_lessons",
    finalBoundaryKind: authoritativeEnd.kind,
    ranges: lessons.map((lesson, index) => ({
      lessonId: lesson.id,
      pageStart: starts[index]!,
      pageEnd: starts[index + 1] ? starts[index + 1]! - 1 : authoritativeEnd.pageEnd,
      locatorKind: located[index]![0]!.kind,
    })),
  };
}

function inferNewLessons(
  input: CatalogRemediationInput,
  lines: LineCandidate[],
  printedPages: Map<string, number>,
): CatalogRemediationResult {
  const chapters = parseTocChapters(lines, printedPages);
  const parsed = parseTocLessons(lines, printedPages).map((lesson) => ({
    ...lesson,
    chapterTitle: chapters.filter((chapter) => chapter.page <= lesson.page).at(-1)?.title ?? null,
  }));
  const deduplicated = [...new Map(parsed.map((lesson) => [
    `${lesson.lessonCode}|${normalize(lesson.lessonTitle)}|${lesson.page}`,
    lesson,
  ])).values()].sort((left, right) => left.codeNumber - right.codeNumber || left.page - right.page);
  if (deduplicated.length === 0) return ambiguous("toc_entries_missing");
  if (new Set(deduplicated.map((lesson) => lesson.codeNumber)).size !== deduplicated.length
    || deduplicated.some((lesson, index) => index > 0 && deduplicated[index - 1]!.page >= lesson.page)) {
    return ambiguous("toc_entries_ambiguous");
  }
  const boundary = finalBoundary(input, lines, printedPages, deduplicated.at(-1)!.page, null);
  if (!boundary) return ambiguous("toc_terminal_boundary_missing");
  const ranges = deduplicated.map((lesson, index): CatalogRemediationRange => ({
    lessonTitle: lesson.lessonTitle,
    chapterTitle: lesson.chapterTitle,
    lessonCode: lesson.lessonCode,
    sortOrder: index + 1,
    pageStart: lesson.page,
    pageEnd: deduplicated[index + 1]?.page ? deduplicated[index + 1]!.page - 1 : boundary.pageEnd,
    locatorKind: `${lesson.source}_toc` as CatalogLocatorKind,
  }));
  if (ranges.some((range) => !input.pages.some((page) => (
    page.pageNumber >= range.pageStart && page.pageNumber <= range.pageEnd && page.trustedText
  )))) return ambiguous("toc_trusted_text_missing");
  return {
    status: "accepted",
    mode: "new_lessons_from_toc",
    finalBoundaryKind: boundary.kind,
    ranges,
  };
}

function locateExistingLessons(
  lessons: CatalogRemediationLesson[],
  lines: LineCandidate[],
  printedPages: Map<string, number>,
): Located[][] {
  const tocPages = qualifiedTocPages(lessons, lines);
  const candidates = lessons.map((lesson) => locateLessonCandidates(lesson, lines, printedPages, tocPages));
  const blockedPages = blockedPagesFromCandidates(lessons, lines, candidates);
  return candidates.map((matches) => {
    const allowed = matches.filter((match) => !isHeading(match.kind) || !blockedPages.has(match.sourcePage));
    if (allowed.length === 0) return [];
    const bestRank = Math.min(...allowed.map(matchScoreRank));
    return mergeLocated(allowed.filter((match) => matchScoreRank(match) === bestRank));
  });
}

function blockedHeadingPages(
  lessons: CatalogRemediationLesson[],
  lines: LineCandidate[],
  printedPages: Map<string, number>,
): Set<number> {
  return blockedPagesFromCandidates(
    lessons,
    lines,
    lessons.map((lesson) => locateLessonCandidates(lesson, lines, printedPages, qualifiedTocPages(lessons, lines))),
  );
}

function locateLessonCandidates(
  lesson: CatalogRemediationLesson,
  lines: LineCandidate[],
  printedPages: Map<string, number>,
  tocPages: Set<number> = qualifiedTocPages([lesson], lines),
): InternalLocated[] {
  const forms = lessonForms(lesson);
  const located: InternalLocated[] = [];
  for (const line of lines) {
    const normalized = normalize(line.text);
    const plain = accentless(line.text);
    for (const form of forms) {
      const normalizedForm = normalize(form);
      const plainForm = accentless(form);
      if (validHeadingLine(line) && normalized === normalizedForm) {
        located.push({ page: line.page, sourcePage: line.page,
          kind: locatorKind(line.source, "heading", false), scoreBucket: "exact" });
      }
      if (validHeadingLine(line) && plain === plainForm && normalized !== normalizedForm) {
        located.push({ page: line.page, sourcePage: line.page,
          kind: locatorKind(line.source, "heading", true), scoreBucket: "exact" });
      } else if (validHeadingLine(line) && line.source === "native_ocr"
        && plain !== plainForm && minorOcrNoise(plain, plainForm)) {
        located.push({ page: line.page, sourcePage: line.page,
          kind: locatorKind(line.source, "heading", true), scoreBucket: "minor_ocr_noise" });
      }
    }
    if (!tocPages.has(line.page)) continue;
    const toc = matchExistingLessonTocRow(lesson, line);
    if (!toc) continue;
    const page = printedPages.get(String(toc.printedPage));
    if (page !== undefined && page > line.page) {
      located.push({ page, sourcePage: line.page,
        kind: locatorKind(line.source, "toc", toc.withoutAccents), scoreBucket: toc.scoreBucket });
    }
  }
  return mergeInternalLocated(located);
}

function qualifiedTocPages(lessons: CatalogRemediationLesson[], lines: LineCandidate[]): Set<number> {
  const qualified = new Set<number>();
  for (const line of lines) {
    if (line.lineCount !== 1) continue;
    const exact = normalize(line.text);
    const plain = accentless(line.text);
    if (TOC_PAGE_MARKERS.some((marker) => exact === normalize(marker) || plain === accentless(marker))) {
      qualified.add(line.page);
    }
  }
  const matches = new Map<number, Set<string>>();
  for (const lesson of lessons) {
    for (const line of lines) {
      if (!matchExistingLessonTocRow(lesson, line)) continue;
      const current = matches.get(line.page) ?? new Set<string>();
      current.add(lesson.id);
      matches.set(line.page, current);
    }
  }
  for (const [page, pageLessons] of matches) if (pageLessons.size >= 2) qualified.add(page);
  return qualified;
}

function matchExistingLessonTocRow(
  lesson: CatalogRemediationLesson,
  line: LineCandidate,
): { printedPage: number; withoutAccents: boolean; scoreBucket: "exact" | "minor_ocr_noise" } | null {
  if (line.lineCount > 2 || (line.source === "native_ocr"
    && (line.confidence === null || line.confidence < OCR_HEADING_MIN_CONFIDENCE
      || line.rightRatio === null || line.rightRatio < 0.72))) return null;
  const row = /^(.+?)\s+(\d{1,3})\s*$/u.exec(line.text.normalize("NFKC").trim());
  if (!row) return null;
  const printedPage = Number(row[2]);
  if (!Number.isSafeInteger(printedPage) || printedPage < 1 || printedPage > 600) return null;
  const candidate = normalize(row[1]!);
  const plainCandidate = accentless(row[1]!);
  for (const form of lessonForms(lesson)) {
    const expected = normalize(form);
    const plainExpected = accentless(form);
    if (candidate === expected) return { printedPage, withoutAccents: false, scoreBucket: "exact" };
    if (plainCandidate === plainExpected) {
      return { printedPage, withoutAccents: candidate !== expected, scoreBucket: "exact" };
    }
    if (line.source === "native_ocr" && minorOcrNoise(plainCandidate, plainExpected)) {
      return { printedPage, withoutAccents: true, scoreBucket: "minor_ocr_noise" };
    }
  }
  return null;
}

function blockedPagesFromCandidates(
  lessons: CatalogRemediationLesson[],
  lines: LineCandidate[],
  candidates: InternalLocated[][],
): Set<number> {
  const blocked = new Set<number>();
  for (const line of lines) {
    if (!validHeadingLine(line)) continue;
    const exact = normalize(line.text);
    const plain = accentless(line.text);
    if (TOC_PAGE_MARKERS.some((marker) => exact === normalize(marker) || plain === accentless(marker))) {
      blocked.add(line.page);
    }
  }
  const matchedLessons = new Map<number, Set<string>>();
  for (const [index, matches] of candidates.entries()) {
    for (const match of matches) {
      if (!isHeading(match.kind)) blocked.add(match.sourcePage);
      const pageLessons = matchedLessons.get(match.sourcePage) ?? new Set<string>();
      pageLessons.add(lessons[index]!.id);
      matchedLessons.set(match.sourcePage, pageLessons);
    }
  }
  for (const [page, matched] of matchedLessons) {
    if (matched.size >= 2) blocked.add(page);
  }
  return blocked;
}

function validHeadingLine(line: LineCandidate): boolean {
  return line.source !== "native_ocr"
    || (line.confidence !== null && line.confidence >= OCR_HEADING_MIN_CONFIDENCE
      && line.topRatio !== null && line.topRatio >= 0 && line.topRatio <= OCR_HEADING_MAX_TOP_RATIO);
}

function minorOcrNoise(candidate: string, expected: string): boolean {
  if (!candidate || !expected || candidate === expected) return false;
  const candidateTokens = candidate.split(" ");
  const expectedTokens = expected.split(" ");
  if (candidateTokens.length !== expectedTokens.length) return false;
  const candidateNumbers = candidateTokens.filter((token) => /^\d+$/u.test(token));
  const expectedNumbers = expectedTokens.filter((token) => /^\d+$/u.test(token));
  if (JSON.stringify(candidateNumbers) !== JSON.stringify(expectedNumbers)) return false;
  const maximumDistance = Math.min(2, Math.max(1, Math.floor(expected.length * 0.08)));
  const distance = boundedEditDistance(candidate, expected, maximumDistance);
  return distance >= 1 && distance <= maximumDistance;
}

function boundedEditDistance(left: string, right: string, maximum: number): number {
  if (Math.abs(left.length - right.length) > maximum) return maximum + 1;
  let previous = Array.from({ length: right.length + 1 }, (_value, index) => index);
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    const current = [leftIndex];
    let rowMinimum = current[0]!;
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      const substitution = previous[rightIndex - 1]! + (left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1);
      const value = Math.min(previous[rightIndex]! + 1, current[rightIndex - 1]! + 1, substitution);
      current.push(value);
      rowMinimum = Math.min(rowMinimum, value);
    }
    if (rowMinimum > maximum) return maximum + 1;
    previous = current;
  }
  return previous[right.length]!;
}

function isHeading(kind: CatalogLocatorKind): boolean {
  return kind.endsWith("_heading");
}

function matchScoreRank(match: Located): number {
  return (match.scoreBucket === "minor_ocr_noise" ? 100 : 0) + locatorRank(match.kind);
}

function mergeInternalLocated(matches: InternalLocated[]): InternalLocated[] {
  const unique = new Map<string, InternalLocated>();
  for (const match of matches) {
    unique.set(`${match.sourcePage}|${match.page}|${match.kind}|${match.scoreBucket}`, match);
  }
  return [...unique.values()].sort((left, right) => left.page - right.page
    || matchScoreRank(left) - matchScoreRank(right) || left.sourcePage - right.sourcePage);
}

function lessonForms(lesson: CatalogRemediationLesson): string[] {
  const title = normalize(lesson.title);
  const code = normalize(lesson.lessonCode ?? "");
  const forms = new Set([title]);
  if (code && !title.startsWith(`${code} `) && title !== code) forms.add(`${code} ${title}`);
  return [...forms].filter(Boolean);
}

function lineCandidates(pages: CatalogRemediationPage[], nativeWindowLimit = 3): LineCandidate[] {
  return pages.flatMap((page) => {
    const singles = page.lines.filter((line) => normalize(line.text)).map((line) => ({
      page: page.pageNumber,
      source: line.source,
      text: line.text,
      wrapped: false,
      confidence: line.confidence ?? null,
      topRatio: line.topRatio ?? null,
      heightRatioToPageMedian: line.heightRatioToPageMedian ?? null,
      rightRatio: line.rightRatio ?? null,
      lineCount: 1,
    }));
    const wrapped = page.lines.flatMap((line, index) => {
      const maximum = line.source === "native_ocr" ? nativeWindowLimit : 2;
      const candidates: LineCandidate[] = [];
      for (let length = 2; length <= maximum && index + length <= page.lines.length; length += 1) {
        const window = page.lines.slice(index, index + length);
        if (window.some((part) => part.source !== line.source || !normalize(part.text))) continue;
        candidates.push({
          page: page.pageNumber,
          source: line.source,
          text: window.map((part) => part.text).join(" "),
          wrapped: true,
          confidence: window.every((part) => part.confidence !== undefined)
            ? Math.min(...window.map((part) => part.confidence!)) : null,
          topRatio: window.every((part) => part.topRatio !== undefined)
            ? Math.max(...window.map((part) => part.topRatio!)) : null,
          heightRatioToPageMedian: window.every((part) => part.heightRatioToPageMedian !== undefined)
            ? Math.max(...window.map((part) => part.heightRatioToPageMedian!)) : null,
          rightRatio: window.at(-1)?.rightRatio ?? null,
          lineCount: length,
        });
      }
      return candidates;
    });
    return [...singles, ...wrapped];
  });
}

function collectOcrMatcherDiagnostics(
  pages: CatalogRemediationPage[],
  lessons: CatalogRemediationLesson[],
  blockedPages: Set<number>,
): CatalogOcrMatcherDiagnostics {
  const candidates = lineCandidates(pages, 4).filter((line) => line.source === "native_ocr");
  return {
    version: 1,
    lessons: lessons.map((lesson) => {
      const evaluated = candidates.map((line) => evaluateOcrDiagnosticCandidate(lesson, line, blockedPages))
        .filter((candidate) => candidate !== null)
        .sort(compareDiagnosticCandidates);
      return {
        lessonId: lesson.id,
        titleHash: sha256(lesson.title.normalize("NFKC")),
        bestCandidate: evaluated[0] ?? null,
      };
    }),
  };
}

function evaluateOcrDiagnosticCandidate(
  lesson: CatalogRemediationLesson,
  line: LineCandidate,
  blockedPages: Set<number>,
): CatalogOcrMatcherDiagnosticCandidate | null {
  const expectedFull = accentless(lesson.title);
  const expectedNumber = expectedLessonNumber(lesson);
  const expectedBody = stripCanonicalLessonPrefix(expectedFull, lesson, expectedNumber);
  const parsed = parseDiagnosticPrefix(accentless(line.text), lesson, expectedNumber);
  const expectedTokens = expectedBody.split(" ").filter(Boolean);
  const candidateTokens = parsed.body.split(" ").filter(Boolean);
  if (expectedTokens.length === 0 || candidateTokens.length === 0) return null;
  const coverage = orderedTokenCoverage(expectedTokens, candidateTokens);
  const canonicalNumbers = expectedFull.split(" ").filter((token) => /^\d+$/u.test(token));
  const expectedNumbers = canonicalNumbers.length === 0 && expectedNumber !== null
    && new Set(["lesson_code", "bai_number", "chu_de_number"]).has(parsed.kind)
    ? [String(expectedNumber)] : canonicalNumbers;
  const candidateNumbers = accentless(line.text).split(" ").filter((token) => /^\d+$/u.test(token));
  const numericTokenMatch = parsed.numericPrefixMatch
    && JSON.stringify(expectedNumbers) === JSON.stringify(candidateNumbers);
  const editLimit15 = Math.max(3, Math.min(16, Math.ceil(expectedBody.length * 0.15)));
  const editDistance = boundedEditDistance(parsed.body, expectedBody, editLimit15);
  if (coverage === 0 && parsed.kind === "none" && editDistance > editLimit15) return null;
  const editRatio = editDistance > editLimit15 ? Number.POSITIVE_INFINITY
    : editDistance / Math.max(1, expectedBody.length);
  const extraTokens = candidateTokens.length > expectedTokens.length && coverage === 1;
  const currentThreshold = Math.min(2, Math.max(1, Math.floor(expectedBody.length * 0.08)));
  const currentFormMatch = line.lineCount <= 3
    && locateLessonCandidates(lesson, [line], new Map()).some((match) => isHeading(match.kind));

  let reasonCode: CatalogOcrMatcherDiagnosticCandidate["reasonCode"];
  if (!numericTokenMatch) reasonCode = "numeric_token_mismatch";
  else if (coverage < 0.5) reasonCode = "token_coverage_insufficient";
  else if (extraTokens) reasonCode = "arbitrary_extra_tokens";
  else if (line.topRatio === null || line.topRatio < 0 || line.topRatio > OCR_HEADING_MAX_TOP_RATIO) {
    reasonCode = "outside_top_region";
  } else if (line.confidence === null || line.confidence < OCR_HEADING_MIN_CONFIDENCE) {
    reasonCode = "confidence_below_threshold";
  } else if (editDistance > currentThreshold) reasonCode = "edit_threshold_exceeded";
  else if (blockedPages.has(line.page)) reasonCode = "toc_or_multi_title_page";
  else if (line.lineCount === 4) reasonCode = "window_exceeds_matcher_limit";
  else if (!currentFormMatch && parsed.kind !== "none") reasonCode = "deterministic_prefix_variant";
  else reasonCode = "within_current_threshold";

  return {
    page: line.page,
    reasonCode,
    editCountBucket: editDistance === 0 ? "0" : editDistance === 1 ? "1" : editDistance === 2 ? "2" : "3_plus",
    editRatioBucket: editDistance === 0 ? "0" : editRatio <= 0.08 ? "le_0_08"
      : editRatio <= 0.15 ? "le_0_15" : "gt_0_15",
    tokenCoverageBucket: coverage === 1 ? "complete" : coverage >= 0.8 ? "high"
      : coverage >= 0.5 ? "medium" : "low",
    numericTokenMatch,
    yBucket: line.topRatio !== null && line.topRatio <= OCR_HEADING_MAX_TOP_RATIO ? "top"
      : line.topRatio !== null && line.topRatio <= 0.65 ? "middle" : "lower",
    confidenceBucket: line.confidence !== null && line.confidence >= 0.85 ? "high"
      : line.confidence !== null && line.confidence >= OCR_HEADING_MIN_CONFIDENCE ? "accepted"
        : line.confidence !== null && line.confidence >= 0.5 ? "low" : "very_low",
    lineHeightBucket: line.heightRatioToPageMedian !== null && line.heightRatioToPageMedian >= 1.75 ? "prominent"
      : line.heightRatioToPageMedian !== null && line.heightRatioToPageMedian >= 1.25 ? "elevated"
        : line.heightRatioToPageMedian !== null && line.heightRatioToPageMedian >= 0.9 ? "typical" : "small",
    lineCount: line.lineCount as 1 | 2 | 3 | 4,
    structuralPrefixKind: parsed.kind,
  };
}

function expectedLessonNumber(lesson: CatalogRemediationLesson): number | null {
  const code = accentless(lesson.lessonCode ?? "");
  const match = /^(?:bai|chu de)\s+(\d{1,3})(?:\s|$)/u.exec(code);
  if (match) return Number(match[1]);
  return Number.isSafeInteger(lesson.sortOrder) && lesson.sortOrder >= 1 && lesson.sortOrder <= 999
    ? lesson.sortOrder : null;
}

function stripCanonicalLessonPrefix(
  value: string,
  lesson: CatalogRemediationLesson,
  expectedNumber: number | null,
): string {
  const code = accentless(lesson.lessonCode ?? "");
  if (code && prefixMatchesExpectedCode(code, expectedNumber) && value.startsWith(`${code} `)) {
    return value.slice(code.length + 1);
  }
  const numbered = /^(?:bai|chu de)\s+(\d{1,3})\s+(.+)$/u.exec(value);
  if (numbered && expectedNumber !== null && Number(numbered[1]) === expectedNumber) return numbered[2]!;
  const bare = /^bai\s+(.+)$/u.exec(value);
  return bare?.[1] ?? value;
}

function parseDiagnosticPrefix(
  value: string,
  lesson: CatalogRemediationLesson,
  expectedNumber: number | null,
): { body: string; kind: CatalogOcrMatcherDiagnosticCandidate["structuralPrefixKind"]; numericPrefixMatch: boolean } {
  const code = accentless(lesson.lessonCode ?? "");
  if (code && value.startsWith(`${code} `)) {
    return { body: value.slice(code.length + 1), kind: "lesson_code",
      numericPrefixMatch: prefixMatchesExpectedCode(code, expectedNumber) };
  }
  const topic = /^chu de\s+(\d{1,3})\s+(.+)$/u.exec(value);
  if (topic) return { body: topic[2]!, kind: "chu_de_number",
    numericPrefixMatch: expectedNumber !== null && Number(topic[1]) === expectedNumber };
  const numbered = /^bai\s+(\d{1,3})\s+(.+)$/u.exec(value);
  if (numbered) return { body: numbered[2]!, kind: "bai_number",
    numericPrefixMatch: expectedNumber !== null && Number(numbered[1]) === expectedNumber };
  const bare = /^bai\s+(.+)$/u.exec(value);
  if (bare) return { body: bare[1]!, kind: "bai", numericPrefixMatch: true };
  return { body: value, kind: "none", numericPrefixMatch: true };
}

function prefixMatchesExpectedCode(code: string, expectedNumber: number | null): boolean {
  const match = /^(?:bai|chu de)\s+(\d{1,3})(?:\s|$)/u.exec(code);
  return !match || (expectedNumber !== null && Number(match[1]) === expectedNumber);
}

function orderedTokenCoverage(expected: string[], candidate: string[]): number {
  const rows = Array.from({ length: expected.length + 1 }, () => Array<number>(candidate.length + 1).fill(0));
  for (let left = 1; left <= expected.length; left += 1) {
    for (let right = 1; right <= candidate.length; right += 1) {
      rows[left]![right] = expected[left - 1] === candidate[right - 1]
        ? rows[left - 1]![right - 1]! + 1
        : Math.max(rows[left - 1]![right]!, rows[left]![right - 1]!);
    }
  }
  return rows[expected.length]![candidate.length]! / expected.length;
}

function compareDiagnosticCandidates(
  left: CatalogOcrMatcherDiagnosticCandidate,
  right: CatalogOcrMatcherDiagnosticCandidate,
): number {
  const leftRank = diagnosticRank(left);
  const rightRank = diagnosticRank(right);
  for (let index = 0; index < leftRank.length; index += 1) {
    if (leftRank[index] !== rightRank[index]) return leftRank[index]! - rightRank[index]!;
  }
  return left.page - right.page || left.lineCount - right.lineCount;
}

function diagnosticRank(candidate: CatalogOcrMatcherDiagnosticCandidate): number[] {
  return [
    candidate.numericTokenMatch ? 0 : 1,
    ["0", "le_0_08", "le_0_15", "gt_0_15"].indexOf(candidate.editRatioBucket),
    ["0", "1", "2", "3_plus"].indexOf(candidate.editCountBucket),
    ["complete", "high", "medium", "low"].indexOf(candidate.tokenCoverageBucket),
    ["within_current_threshold", "deterministic_prefix_variant", "window_exceeds_matcher_limit",
      "toc_or_multi_title_page", "arbitrary_extra_tokens", "edit_threshold_exceeded",
      "outside_top_region", "confidence_below_threshold", "numeric_token_mismatch",
      "token_coverage_insufficient"].indexOf(candidate.reasonCode),
    ["top", "middle", "lower"].indexOf(candidate.yBucket),
    ["high", "accepted", "low", "very_low"].indexOf(candidate.confidenceBucket),
    ["prominent", "elevated", "typical", "small"].indexOf(candidate.lineHeightBucket),
  ];
}

function mergeOcrMatcherDiagnostics(
  ...inputs: CatalogOcrMatcherDiagnostics[]
): CatalogOcrMatcherDiagnostics | undefined {
  if (inputs.length === 0) return undefined;
  const first = inputs[0]!;
  if (inputs.some((input) => input.version !== 1 || input.lessons.length !== first.lessons.length
    || input.lessons.some((lesson, index) => lesson.lessonId !== first.lessons[index]!.lessonId
      || lesson.titleHash !== first.lessons[index]!.titleHash))) {
    throw new Error("catalog_matcher_diagnostics_lesson_changed");
  }
  return {
    version: 1,
    lessons: first.lessons.map((lesson, index) => {
      const candidates = inputs.map((input) => input.lessons[index]!.bestCandidate)
        .filter((candidate) => candidate !== null).sort(compareDiagnosticCandidates);
      return { lessonId: lesson.lessonId, titleHash: lesson.titleHash, bestCandidate: candidates[0] ?? null };
    }),
  };
}

function parseTocLessons(lines: LineCandidate[], printedPages: Map<string, number>): Omit<TocLesson, "chapterTitle">[] {
  const lessons: Omit<TocLesson, "chapterTitle">[] = [];
  for (const line of lines) {
    if (line.wrapped) continue;
    const text = line.text.normalize("NFKC");
    const named = /^\s*(bài|chủ đề)\s+(\d{1,3})\s*[.\-–—:]?\s+(.+?)\s+(\d{1,4})\s*$/iu.exec(text);
    const numbered = /^\s*(\d{1,3})\s*[.)\-–—:]\s+(.+?)\s+(\d{1,4})\s*$/u.exec(text);
    if (!named && !numbered) continue;
    const codeNumber = Number(named?.[2] ?? numbered?.[1]);
    const title = named?.[3] ?? numbered?.[2] ?? "";
    const printedPage = named?.[4] ?? numbered?.[3] ?? "";
    const page = lookupPrintedPage(printedPages, printedPage);
    if (page === undefined || page <= line.page || normalize(title).length === 0) continue;
    const prefix = named?.[1]?.toLocaleLowerCase("vi-VN") === "chủ đề" ? "Chủ đề" : "Bài";
    lessons.push({
      codeNumber,
      lessonCode: `${prefix} ${codeNumber}`,
      lessonTitle: `${prefix} ${codeNumber}. ${title.trim()}`,
      page,
      source: line.source,
    });
  }
  return lessons;
}

function parseTocChapters(lines: LineCandidate[], printedPages: Map<string, number>): Array<{ page: number; title: string }> {
  const chapters: Array<{ page: number; title: string }> = [];
  for (const line of lines) {
    if (line.wrapped) continue;
    const match = /^\s*(chương\s+(?:\d+|[ivxlcdm]+)\s*[.\-–—:]?\s+.+?)\s+(\d{1,4})\s*$/iu.exec(line.text.normalize("NFKC"));
    if (!match) continue;
    const page = lookupPrintedPage(printedPages, match[2]!);
    if (page !== undefined && page > line.page) chapters.push({ page, title: match[1]!.trim() });
  }
  return chapters.sort((left, right) => left.page - right.page || left.title.localeCompare(right.title));
}

function finalBoundary(
  input: CatalogRemediationInput,
  lines: LineCandidate[],
  printedPages: Map<string, number>,
  lastStart: number,
  existingLastEnd: number | null,
): { pageEnd: number; kind: "existing_last_lesson_end" | "instructional_marker" | "explicit_terminal_heading" } | null {
  if (positivePage(input.instructionalPageEnd) && input.instructionalPageEnd >= lastStart
    && input.instructionalPageEnd <= input.pageCount) {
    return { pageEnd: input.instructionalPageEnd, kind: "instructional_marker" };
  }
  if (positivePage(existingLastEnd) && existingLastEnd >= lastStart && existingLastEnd <= input.pageCount) {
    return { pageEnd: existingLastEnd, kind: "existing_last_lesson_end" };
  }
  const markerForms = TERMINAL_MARKERS.flatMap((marker) => [normalize(marker), accentless(marker)]);
  const pages = new Set<number>();
  const blockedPages = blockedHeadingPages(input.lessons, lines, printedPages);
  for (const line of lines) {
    if (line.wrapped || !validHeadingLine(line)) continue;
    const exact = normalize(line.text);
    const plain = accentless(line.text);
    if (markerForms.includes(exact) || markerForms.includes(plain)) {
      if (line.page > lastStart && !blockedPages.has(line.page)) pages.add(line.page);
      continue;
    }
    for (const marker of markerForms) {
      for (const candidate of [exact, plain]) {
        if (!candidate.startsWith(`${marker} `)) continue;
        const label = candidate.slice(marker.length + 1);
        if (!/^\d{1,4}$/u.test(label)) continue;
        const page = lookupPrintedPage(printedPages, label);
        if (page !== undefined && page > lastStart) pages.add(page);
      }
    }
  }
  const uniqueTerminals = [...pages].sort((left, right) => left - right);
  const terminal = uniqueTerminals.length === 1 ? uniqueTerminals[0] : undefined;
  return terminal && terminal - 1 >= lastStart
    ? { pageEnd: terminal - 1, kind: "explicit_terminal_heading" }
    : null;
}

function collectTerminalMarkerEvidence(
  lines: LineCandidate[],
  printedPages: Map<string, number>,
  blockedPages: Set<number>,
): CatalogExistingLocatorEvidence["terminalMarkers"] {
  const markers = new Map<string, CatalogExistingLocatorEvidence["terminalMarkers"][number]>();
  for (const line of lines) {
    if (line.wrapped || !validHeadingLine(line)) continue;
    const exact = normalize(line.text);
    const plain = accentless(line.text);
    for (const marker of TERMINAL_MARKERS) {
      const normalizedMarker = normalize(marker);
      const plainMarker = accentless(marker);
      let page: number | undefined;
      if ((exact === normalizedMarker || plain === plainMarker) && !blockedPages.has(line.page)) page = line.page;
      for (const [candidate, form] of [[exact, normalizedMarker], [plain, plainMarker]] as const) {
        if (page !== undefined || !candidate.startsWith(`${form} `)) continue;
        const label = candidate.slice(form.length + 1);
        if (/^\d{1,4}$/u.test(label)) page = lookupPrintedPage(printedPages, label);
      }
      if (page === undefined) continue;
      const evidence = { page, markerHash: sha256(normalizedMarker), source: line.source };
      markers.set(`${page}|${evidence.markerHash}|${line.source}`, evidence);
    }
  }
  return [...markers.values()].sort((left, right) => left.page - right.page
    || left.markerHash.localeCompare(right.markerHash) || left.source.localeCompare(right.source));
}

function mergeLocated(matches: Located[]): Located[] {
  const byPage = new Map<number, Located>();
  for (const match of matches) {
    const candidate = { page: match.page, kind: match.kind, scoreBucket: match.scoreBucket };
    const current = byPage.get(match.page);
    if (!current || matchScoreRank(candidate) < matchScoreRank(current)) byPage.set(match.page, candidate);
  }
  return [...byPage.values()].sort((left, right) => left.page - right.page || left.kind.localeCompare(right.kind));
}

function locatorRank(kind: CatalogLocatorKind): number {
  return [
    "pdf_text_heading", "native_ocr_heading", "pdf_text_toc", "native_ocr_toc",
    "pdf_text_accentless_heading", "native_ocr_accentless_heading",
    "pdf_text_accentless_toc", "native_ocr_accentless_toc",
  ].indexOf(kind);
}

function printedPageMap(
  pages: CatalogRemediationPage[],
  systemAnchors: CatalogPrintedPageAnchor[],
  systemDiagnostics: CatalogPrintedPageAnchorDiagnostic[],
  paddleLineAnchors: CatalogPaddlePrintedPageLineAnchor[] = [],
): Map<string, number> {
  const candidates = new Map<string, number[]>();
  for (const page of pages) {
    const label = normalize(page.printedPageLabel ?? "");
    if (!/^\d{1,4}$/u.test(label)) continue;
    // Canonicalize the numeric label key ("007" -> "7") so it shares one key space with the crop
    // and paddle stages (which key on String(printedPage)); otherwise "007" and 7 are the same
    // printed page yet never collide, letting an ambiguous page fabricate a mapping.
    const key = String(Number(label));
    const physical = candidates.get(key) ?? [];
    physical.push(page.pageNumber);
    candidates.set(key, physical);
  }
  // A printed page claimed by two or more different physical pages is ambiguous at ANY stage
  // (label, crop anchor, or paddle line anchor). Once excluded it must STAY excluded via one
  // persistent set shared across all three stages, so a later stage can never re-fabricate a
  // mapping for it (a stateless delete/set toggle, or a per-stage set, would let it back in).
  const result = new Map<string, number>();
  const excluded = new Set<string>();
  for (const [label, physical] of candidates) {
    if (physical.length === 1) result.set(label, physical[0]!);
    else excluded.add(label);
  }
  const anchors = buildPrintedPageAnchorMap(systemAnchors, systemDiagnostics);
  for (let printed = 1; printed <= 600; printed += 1) {
    const resolved = anchors.resolve(printed)?.physicalPageNumber;
    if (resolved === undefined) continue;
    const key = String(printed);
    if (excluded.has(key)) continue;
    const existing = result.get(key);
    if (existing !== undefined && existing !== resolved) {
      result.delete(key);
      excluded.add(key);
    } else {
      result.set(key, resolved);
    }
  }
  for (const anchor of paddleLineAnchors) {
    const key = String(anchor.printedPage);
    if (excluded.has(key)) continue;
    const existing = result.get(key);
    if (existing !== undefined && existing !== anchor.physicalPageNumber) {
      result.delete(key);
      excluded.add(key);
    } else {
      result.set(key, anchor.physicalPageNumber);
    }
  }
  return result;
}

function validPhysicalInventory(input: CatalogRemediationInput): boolean {
  return Number.isSafeInteger(input.pageCount) && input.pageCount >= 1
    && input.pages.length === input.pageCount
    && new Set(input.pages.map((page) => page.id)).size === input.pageCount
    && new Set(input.pages.map((page) => page.contentHash)).size === input.pageCount
    && input.pages.every((page, index) => page.pageNumber === index + 1 && /^[a-f0-9]{64}$/u.test(page.contentHash));
}

function validPrintedPageEvidence(
  pages: CatalogRemediationPage[],
  anchors: CatalogPrintedPageAnchor[],
  diagnostics: CatalogPrintedPageAnchorDiagnostic[],
): boolean {
  const inventory = new Map(pages.map((page) => [page.pageNumber, page]));
  return [...anchors, ...diagnostics].every((evidence) => {
    const page = inventory.get(evidence.physicalPageNumber);
    return page !== undefined && page.id === evidence.pageId && page.contentHash === evidence.pageContentHash;
  });
}

function validPaddlePrintedPageLineEvidence(
  pages: CatalogRemediationPage[],
  anchors: CatalogPaddlePrintedPageLineAnchor[],
): boolean {
  const inventory = new Map(pages.map((page) => [page.pageNumber, page]));
  return anchors.every((anchor) => {
    const page = inventory.get(anchor.physicalPageNumber);
    return page !== undefined && page.id === anchor.pageId && page.contentHash === anchor.pageContentHash;
  });
}

function locatorKind(
  source: CatalogRemediationLineSource,
  location: "heading" | "toc",
  withoutAccents: boolean,
): CatalogLocatorKind {
  return `${source}_${withoutAccents ? "accentless_" : ""}${location}` as CatalogLocatorKind;
}

function normalize(value: string): string {
  return value.normalize("NFKC").toLocaleLowerCase("vi-VN")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/gu, " ");
}

/** Look up a printed-page reference in the canonical printed-page map. The numeric key is
 * canonicalized ("007" -> "7") so a zero-padded reference in TOC or marker text still matches the
 * integer key the map stores from labels and anchors. Non-numeric input resolves to undefined. */
function lookupPrintedPage(printedPages: Map<string, number>, value: string): number | undefined {
  const digits = normalize(value);
  if (!/^\d{1,4}$/u.test(digits)) return undefined;
  return printedPages.get(String(Number(digits)));
}

function accentless(value: string): string {
  return normalize(value).normalize("NFKD").replace(/\p{M}+/gu, "").replaceAll("đ", "d");
}

function positivePage(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function ambiguous(reasonCode: CatalogRemediationReasonCode): CatalogRemediationResult {
  return { status: "ambiguous", reasonCode };
}
