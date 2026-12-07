export type PhysicalLessonPageMapLesson = {
  lessonId: string;
  lessonTitle: string;
  /** Printed page from the source catalogue; never accepted without corpus evidence. */
  pageStart?: number | null;
};

export type PhysicalLessonPageMapPage = {
  pdfPageNumber: number;
  headingText: string | null;
  /** Complete OCR text is used only to identify and read a contents page. */
  sourceText?: string | null;
};

type Input = {
  lessons: PhysicalLessonPageMapLesson[];
  pages: PhysicalLessonPageMapPage[];
};

export type ReviewedPhysicalLessonUnit = {
  title: string;
  pageStart: number;
  pageEnd: number;
};

type LessonEvidence = {
  lesson: PhysicalLessonPageMapLesson;
  titlePhrase: string;
  printedPageNumber: number | null;
  physicalCandidates: number[];
};

/**
 * Maps catalogue lessons to physical PDF pages. A printed table-of-contents
 * number is never used on its own: it must agree with one unique PDF offset
 * established by at least two lesson titles found at the beginning of their
 * physical pages. If this evidence is not available, only an individually
 * unique physical title match is accepted; every other lesson remains
 * unresolved and therefore cannot be published to AI retrieval.
 */
export function derivePhysicalLessonPageMap(input: Input): {
  matches: Array<{ lessonId: string; pageStart: number }>;
  unresolvedLessonIds: string[];
} {
  const contentsPages = input.pages.filter(isTableOfContents);
  const sourcePages = input.pages.filter((page) => !isTableOfContents(page));
  const maxPdfPageNumber = Math.max(0, ...input.pages.map((page) => page.pdfPageNumber));
  const evidence = input.lessons.map((lesson) => {
    const titlePhrase = lessonTitlePhrase(lesson.lessonTitle);
    const lessonNumber = numberedLesson(lesson.lessonTitle);
    return {
      lesson,
      titlePhrase,
      printedPageNumber: validPrintedPage(lesson.pageStart) ?? printedPageForLesson(titlePhrase, contentsPages),
      physicalCandidates: sourcePages
        .filter((page) => {
          const sourceText = page.sourceText ?? page.headingText ?? "";
          return headingMatches(titlePhrase, sourceText)
            || numberedLessonHeadingMatches(lessonNumber, titlePhrase, sourceText);
        })
        .map((page) => page.pdfPageNumber)
        .sort((left, right) => left - right),
    } satisfies LessonEvidence;
  });
  const physicalOffset = deriveConsistentPhysicalOffset(evidence);
  const matches: Array<{ lessonId: string; pageStart: number }> = [];
  const unresolvedLessonIds: string[] = [];
  let previousPageStart = 0;

  for (const item of evidence) {
    const offsetPage = physicalOffset !== null && item.printedPageNumber !== null
      ? item.printedPageNumber + physicalOffset
      : null;
    const firstSourceCandidate = item.physicalCandidates.length === 1
      ? item.physicalCandidates.find((candidate) => candidate > previousPageStart)
      : undefined;
    // OCR can turn a table-of-contents page number such as 64 into 84. An
    // actual title at the opening of an earlier PDF page is stronger evidence
    // than that noisy number; retain the table-derived target otherwise, as it
    // repairs headings whose OCR text itself is damaged.
    const pageStart = offsetPage !== null && offsetPage >= 1 && offsetPage <= maxPdfPageNumber
      ? firstSourceCandidate !== undefined && firstSourceCandidate < offsetPage
        ? firstSourceCandidate
        : offsetPage
      : item.physicalCandidates.length === 1 ? item.physicalCandidates[0] : undefined;
    if (pageStart === undefined || pageStart <= previousPageStart) {
      unresolvedLessonIds.push(item.lesson.lessonId);
    } else {
      matches.push({ lessonId: item.lesson.lessonId, pageStart });
      previousPageStart = pageStart;
    }
  }

  return { matches, unresolvedLessonIds };
}

/**
 * The final lesson has no following heading from which an end can be derived.
 * Accept its end only from one reviewed structure unit that starts on the
 * already-proven physical page and has the same normalized lesson title.
 */
export function deriveReviewedFinalLessonPageEnd(input: {
  lessonTitle: string;
  physicalPageStart: number;
  pageCount: number;
  reviewedUnits: ReviewedPhysicalLessonUnit[];
}): number | null {
  const expectedTitle = lessonTitlePhrase(input.lessonTitle);
  const candidates = input.reviewedUnits.filter((unit) => (
    Number.isInteger(unit.pageStart)
    && Number.isInteger(unit.pageEnd)
    && unit.pageStart === input.physicalPageStart
    && unit.pageEnd >= unit.pageStart
    && unit.pageEnd <= input.pageCount
    && lessonTitlePhrase(unit.title) === expectedTitle
  ));
  return candidates.length === 1 ? candidates[0]!.pageEnd : null;
}

export function deriveReviewedLessonPageRanges(input: {
  lessons: Array<{ lessonId: string; lessonTitle: string }>;
  matches: Array<{ lessonId: string; pageStart: number }>;
  pageCount: number;
  reviewedUnits: ReviewedPhysicalLessonUnit[];
}): Array<{ lessonId: string; pageStart: number; pageEnd: number }> | null {
  const physicalStarts = new Map(input.matches.map((match) => [match.lessonId, match.pageStart]));
  const ranges: Array<{ lessonId: string; pageStart: number; pageEnd: number }> = [];
  for (const lesson of input.lessons) {
    const pageStart = physicalStarts.get(lesson.lessonId);
    if (pageStart === undefined) return null;
    const nextDistinctStart = [...physicalStarts.values()]
      .filter((candidate) => candidate > pageStart)
      .sort((left, right) => left - right)[0];
    const pageEnd = nextDistinctStart !== undefined
      ? nextDistinctStart - 1
      : deriveReviewedFinalLessonPageEnd({
        lessonTitle: lesson.lessonTitle,
        physicalPageStart: pageStart,
        pageCount: input.pageCount,
        reviewedUnits: input.reviewedUnits,
      });
    if (pageEnd === null || pageEnd < pageStart) return null;
    ranges.push({ lessonId: lesson.lessonId, pageStart, pageEnd });
  }
  return ranges;
}

function deriveConsistentPhysicalOffset(evidence: LessonEvidence[]): number | null {
  const supports = new Map<number, number>();
  for (const item of evidence) {
    if (item.printedPageNumber === null) continue;
    for (const candidate of new Set(item.physicalCandidates)) {
      const offset = candidate - item.printedPageNumber;
      supports.set(offset, (supports.get(offset) ?? 0) + 1);
    }
  }
  const ranked = [...supports.entries()].sort((left, right) => right[1] - left[1] || left[0] - right[0]);
  const best = ranked[0];
  if (!best || best[1] < 2 || ranked[1]?.[1] === best[1]) return null;
  return best[0];
}

function printedPageForLesson(titlePhrase: string, contentsPages: PhysicalLessonPageMapPage[]): number | null {
  if (!titlePhrase) return null;
  const expression = new RegExp(`(?:^|\\s)${escapeRegExp(titlePhrase)}\\s+(\\d{1,3})(?=\\s|$)`, "u");
  const values = new Set<number>();
  for (const page of contentsPages) {
    const match = comparable(page.sourceText ?? page.headingText ?? "").match(expression);
    const value = match?.[1] ? Number(match[1]) : NaN;
    if (Number.isInteger(value) && value > 0) values.add(value);
  }
  return values.size === 1 ? [...values][0] ?? null : null;
}

function isTableOfContents(page: PhysicalLessonPageMapPage): boolean {
  const text = comparable(page.sourceText ?? page.headingText ?? "");
  if (text.includes("muc luc")) return true;

  // Some OCR passes omit the literal heading "Mục lục". Three distinct
  // numbered lesson references on one page are enough to identify its
  // catalogue shape while keeping ordinary lesson pages out of this set.
  const lessonNumbers = new Set(
    [...text.matchAll(/(?:^|\s)bai\s+(\d{1,3})(?=\s|$)/gu)]
      .map((match) => match[1])
      .filter((value): value is string => Boolean(value)),
  );
  return lessonNumbers.size >= 3;
}

function headingMatches(titlePhrase: string, sourceText: string): boolean {
  if (!titlePhrase || !sourceText) return false;
  // A lesson heading may follow a chapter label or a short "thuật ngữ" line,
  // but it must be at the start of the physical page. Do not accept a phrase
  // merely mentioned in explanatory text later on that page.
  const opening = comparable(sourceText.slice(0, 600));
  const titleOffset = opening.indexOf(titlePhrase);
  if (titleOffset < 0 || titleOffset > 160) return false;
  const before = titleOffset === 0 ? " " : opening[titleOffset - 1];
  const afterOffset = titleOffset + titlePhrase.length;
  const after = afterOffset >= opening.length ? " " : opening[afterOffset];
  return before === " " && after === " ";
}

function numberedLessonHeadingMatches(lessonNumber: number | null, titlePhrase: string, sourceText: string): boolean {
  if (lessonNumber === null || !titlePhrase || !sourceText) return false;
  const opening = comparable(sourceText.slice(0, 240));
  const match = new RegExp(`(?:^|\\s)bai\\s+${lessonNumber}(?=\\s|$)`, "u").exec(opening);
  if (match === null || match.index > 80) return false;

  // A bare "Bài N" also appears at the beginning of exercise prompts. Only
  // use the numbered fallback when most distinctive title tokens survive OCR
  // near that heading; exact contiguous titles are handled by headingMatches.
  const stopWords = new Set(["va", "cua"]);
  const titleTokens = [...new Set(titlePhrase.split(" ").filter((token) => token.length > 1 && !stopWords.has(token)))];
  if (titleTokens.length === 0) return false;
  const nearbyTokens = new Set(opening.slice(match.index, match.index + 180).split(" "));
  const matchedTokenCount = titleTokens.filter((token) => nearbyTokens.has(token)).length;
  return matchedTokenCount >= Math.max(2, Math.ceil(titleTokens.length * 0.75));
}

function numberedLesson(value: string): number | null {
  const match = comparable(value).match(/^bai\s+(\d{1,3})(?=\s|$)/u);
  const number = match?.[1] ? Number(match[1]) : NaN;
  return Number.isInteger(number) && number > 0 ? number : null;
}

function validPrintedPage(value: number | null | undefined): number | null {
  return Number.isInteger(value) && value! > 0 ? value! : null;
}

function lessonTitlePhrase(value: string): string {
  return comparable(value).replace(/^bai\s+\d+\s*/u, "").trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function comparable(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/gu, "")
    .toLocaleLowerCase("vi")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/gu, " ");
}
