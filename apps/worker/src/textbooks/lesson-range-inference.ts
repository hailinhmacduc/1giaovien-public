import { normalizeTextbookLessonTitle } from "@soanday/domain";

export type LessonRangeInferenceReasonCode =
  | "missing_locator"
  | "duplicate_locator"
  | "non_monotonic_locator"
  | "physical_page_missing"
  | "range_overlap"
  | "instructional_end_missing"
  | "source_classification_required"
  | "duplicate_sort_order";

export interface CatalogLessonForRangeInference {
  id: string;
  title: string;
  sortOrder: number;
  pageStart: number | null;
  pageEnd: number | null;
}

export interface LessonPageLocator {
  lessonId: string;
  page: number;
  /** A reviewed or machine-unit boundary, if one is source-located. */
  pageEnd?: number;
  source: "heading" | "machine_unit" | "reviewed_unit";
  normalizedTitle: string;
}

export interface SourceClassification {
  sourceKind: "lesson_book" | "non_lesson_source";
  reasonCode: string;
}

export interface LessonRangeInferenceInput {
  pageCount: number;
  /**
   * The end of instructional content from a parsed TOC or source-located
   * machine/reviewed unit. This deliberately is not inferred from pageCount.
   */
  instructionalPageEnd: number | null;
  lessons: CatalogLessonForRangeInference[];
  locators: LessonPageLocator[];
  /** When supplied, this is the exact persisted physical-page set. */
  physicalPages?: number[];
  /** null is an explicit missing classification; omission means lesson catalog input. */
  sourceClassification?: SourceClassification | null;
}

export interface AcceptedLessonRange {
  lessonId: string;
  pageStart: number;
  pageEnd: number;
  locatorSource: LessonPageLocator["source"] | "existing_catalog";
  normalizedTitle: string;
}

export type LessonRangeInferenceResult =
  | {
      status: "accepted";
      provenance: "existing_catalog" | "source_structure";
      classificationReasonCode: "lesson_catalog_present" | "lesson_structure_inferred";
      ranges: AcceptedLessonRange[];
    }
  | { status: "ambiguous"; reasonCode: LessonRangeInferenceReasonCode }
  | { status: "non_lesson_source"; sourceClassification: SourceClassification };

function ambiguous(reasonCode: LessonRangeInferenceReasonCode): LessonRangeInferenceResult {
  return { status: "ambiguous", reasonCode };
}

function isPositiveInteger(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
}

/**
 * Makes no heuristic choice: an accepted range is completely determined by
 * one source-located locator per catalog lesson and a supplied instructional
 * boundary. Raw PDF length is intentionally only a validation ceiling.
 */
export function inferLessonRanges(input: LessonRangeInferenceInput): LessonRangeInferenceResult {
  if (input.sourceClassification?.sourceKind === "non_lesson_source") {
    return { status: "non_lesson_source", sourceClassification: input.sourceClassification };
  }
  if (input.sourceClassification === null) return ambiguous("source_classification_required");
  if (!isPositiveInteger(input.pageCount)) {
    return ambiguous("instructional_end_missing");
  }

  const lessons = [...input.lessons].sort((left, right) => left.sortOrder - right.sortOrder || left.id.localeCompare(right.id));
  if (lessons.some((lesson, index) => index > 0 && lessons[index - 1]!.sortOrder === lesson.sortOrder)) {
    return ambiguous("duplicate_sort_order");
  }

  const inventory = input.physicalPages ?? Array.from({ length: input.pageCount }, (_, index) => index + 1);
  if (inventory.length !== input.pageCount || inventory.some((page, index) => page !== index + 1)) {
    return ambiguous("physical_page_missing");
  }

  const physicalPages = new Set(inventory);
  const hasCompleteExistingCatalog = lessons.length > 0 && lessons.every((lesson) => (
    isPositiveInteger(lesson.pageStart)
    && isPositiveInteger(lesson.pageEnd)
    && lesson.pageEnd >= lesson.pageStart
    && lesson.pageEnd <= input.pageCount
  ));
  if (hasCompleteExistingCatalog && lessons.every((lesson, index) => (
    index === 0 || lessons[index - 1]!.pageEnd! < lesson.pageStart!
  ))) {
    const ranges: AcceptedLessonRange[] = lessons.map((lesson) => ({
      lessonId: lesson.id,
      pageStart: lesson.pageStart!,
      pageEnd: lesson.pageEnd!,
      locatorSource: "existing_catalog",
      normalizedTitle: normalizeTextbookLessonTitle(lesson.title),
    }));
    if (ranges.every((range) => {
      for (let page = range.pageStart; page <= range.pageEnd; page += 1) {
        if (!physicalPages.has(page)) return false;
      }
      return true;
    })) {
      return {
        status: "accepted",
        provenance: "existing_catalog",
        classificationReasonCode: "lesson_catalog_present",
        ranges,
      };
    }
  }

  if (!isPositiveInteger(input.instructionalPageEnd) || input.instructionalPageEnd > input.pageCount) {
    return ambiguous("instructional_end_missing");
  }
  const instructionalPageEnd = input.instructionalPageEnd;
  if (lessons.length === 0) return ambiguous("source_classification_required");

  const knownLessonIds = new Set(lessons.map((lesson) => lesson.id));
  const locatorsByLesson = new Map<string, LessonPageLocator[]>();
  for (const locator of input.locators) {
    if (!knownLessonIds.has(locator.lessonId)) continue;
    const located = locatorsByLesson.get(locator.lessonId) ?? [];
    located.push(locator);
    locatorsByLesson.set(locator.lessonId, located);
  }

  const selected: LessonPageLocator[] = [];
  for (const lesson of lessons) {
    // Calling the canonical matcher keeps catalog title normalization aligned
    // with the picker, while locator identity remains source-bound by lessonId.
    normalizeTextbookLessonTitle(lesson.title);
    const candidates = locatorsByLesson.get(lesson.id) ?? [];
    if (candidates.length === 0) return ambiguous("missing_locator");
    if (candidates.length !== 1) return ambiguous("duplicate_locator");
    const locator = candidates[0]!;
    if (!isPositiveInteger(locator.page) || locator.page > input.instructionalPageEnd) {
      return ambiguous("physical_page_missing");
    }
    selected.push(locator);
  }

  for (let index = 1; index < selected.length; index += 1) {
    if (selected[index - 1]!.page >= selected[index]!.page) return ambiguous("non_monotonic_locator");
  }

  const ranges: AcceptedLessonRange[] = selected.map((locator, index) => ({
    lessonId: lessons[index]!.id,
    pageStart: locator.page,
    pageEnd: selected[index + 1] ? selected[index + 1]!.page - 1 : instructionalPageEnd,
    locatorSource: locator.source,
    normalizedTitle: normalizeTextbookLessonTitle(lessons[index]!.title),
  }));

  for (const [index, range] of ranges.entries()) {
    const locator = selected[index]!;
    if (range.pageEnd < range.pageStart || (locator.pageEnd !== undefined && locator.pageEnd !== range.pageEnd)) {
      return ambiguous("range_overlap");
    }
    for (let page = range.pageStart; page <= range.pageEnd; page += 1) {
      if (!physicalPages.has(page)) return ambiguous("physical_page_missing");
    }
  }

  return {
    status: "accepted",
    provenance: "source_structure",
    classificationReasonCode: "lesson_structure_inferred",
    ranges,
  };
}
