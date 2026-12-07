import type { TextbookUnitType } from "@soanday/db";

import type { TextBlock } from "./page-types.js";

export type StructureConfidence = "high" | "medium" | "low";

export interface StructureProposalPage {
  pdfPageNumber: number;
  blocks: TextBlock[];
}

export interface UnitProvenance {
  pageNumber: number;
  blockIndex: number;
  sourceText: string;
  bbox: Pick<TextBlock, "x" | "y" | "width" | "height">;
  headingKind: "chapter_marker" | "lesson_marker" | "section_marker" | "typographic_candidate";
}

export interface ProposedTextbookUnit {
  clientKey: string;
  parentClientKey: string | null;
  unitType: TextbookUnitType;
  code: string | null;
  title: string;
  pageStart: number;
  pageEnd: number;
  path: string;
  depth: number;
  sortOrder: number;
  reviewStatus: "machine";
  confidence: StructureConfidence;
  ambiguous: boolean;
  provenance: UnitProvenance;
}

export interface ReviewedTextbookUnitInput {
  clientKey: string;
  parentClientKey: string | null;
  unitType: TextbookUnitType;
  code: string | null;
  title: string;
  pageStart: number;
  pageEnd: number;
  path: string;
  depth: number;
  sortOrder: number;
  provenance?: UnitProvenance;
  confidence?: StructureConfidence;
  ambiguous?: boolean;
}

export class ReviewedTextbookTreeError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "ReviewedTextbookTreeError";
  }
}

/**
 * Machine proposals are convenience metadata only. A malformed proposal must
 * never prevent persisting the verified PDF/OCR source that reviewers and the
 * strict SGK pipeline depend on.
 */
export function isPersistableMachineProposal(units: ProposedTextbookUnit[]): boolean {
  return units.every((unit) => (
    Number.isInteger(unit.pageStart)
    && Number.isInteger(unit.pageEnd)
    && unit.pageStart >= 1
    && unit.pageEnd >= unit.pageStart
    && Number.isInteger(unit.depth)
    && unit.depth >= 0
    && Number.isInteger(unit.sortOrder)
    && unit.title.trim().length > 0
    && unit.path.trim().length > 0
  ));
}

type Candidate = Omit<ProposedTextbookUnit, "parentClientKey" | "pageEnd" | "path" | "depth" | "sortOrder">;

const SECTION_MARKERS = new Set(["KHÁM PHÁ", "LUYỆN TẬP/THỰC HÀNH", "VẬN DỤNG", "GHI NHỚ"]);
const CHAPTER = /^CHƯƠNG\s+([0-9IVXLCDM]+)\s*[.:\-]?\s*(.*)$/iu;
const LESSON = /^BÀI\s+([0-9]+)\s*[.:\)\-]?\s*(.*)$/iu;
const LETTER = /\p{L}/gu;

/**
 * Produces a review-only hierarchy from visually ordered persisted PDF blocks.
 * It intentionally leaves uncertain typography as a section, never a lesson.
 */
export function proposeTextbookUnits(inputPages: StructureProposalPage[]): ProposedTextbookUnit[] {
  const pages = [...inputPages].sort((left, right) => left.pdfPageNumber - right.pdfPageNumber);
  const hasLessonMarker = pages.some((page) => page.blocks.some((block) => LESSON.test(normalizeHeading(block.text))));
  const candidates: Candidate[] = [];

  for (const page of pages) {
    const medianHeight = median(page.blocks.map((block) => block.height).filter((height) => height > 0));
    for (const [blockIndex, block] of page.blocks.entries()) {
      const title = normalizeHeading(block.text);
      if (!title) continue;
      const candidate = classifyHeading(title, block, medianHeight, page.pdfPageNumber, blockIndex);
      if (!candidate) continue;
      if (candidate.unitType === "section" && hasLessonMarker && !candidates.some((unit) => unit.unitType === "lesson")) continue;
      candidates.push(candidate);
    }
  }

  const nodes = attachHierarchy(candidates, pages.at(-1)?.pdfPageNumber ?? 1, hasLessonMarker);
  return nodes;
}

export function validateReviewedUnitTree(units: ReviewedTextbookUnitInput[], pageCount: number): ReviewedTextbookUnitInput[] {
  if (!Number.isInteger(pageCount) || pageCount < 1) throw new ReviewedTextbookTreeError("invalid_page_count");
  const byKey = new Map<string, ReviewedTextbookUnitInput>();
  const paths = new Set<string>();
  let lessonCount = 0;

  for (const unit of units) {
    if (!unit.clientKey || byKey.has(unit.clientKey)) throw new ReviewedTextbookTreeError("duplicate_client_key");
    if (!unit.path || paths.has(unit.path)) throw new ReviewedTextbookTreeError("duplicate_path");
    if (!unit.title.trim()) throw new ReviewedTextbookTreeError("empty_title");
    if (!Number.isInteger(unit.pageStart) || !Number.isInteger(unit.pageEnd) || unit.pageStart < 1 || unit.pageEnd < unit.pageStart || unit.pageEnd > pageCount) {
      throw new ReviewedTextbookTreeError("page_range_out_of_bounds");
    }
    byKey.set(unit.clientKey, unit);
    paths.add(unit.path);
    if (unit.unitType === "lesson") lessonCount += 1;
  }
  if (lessonCount === 0) throw new ReviewedTextbookTreeError("missing_lesson");

  for (const unit of units) {
    if (!unit.parentClientKey) {
      if (unit.depth !== 0 || segmentDepth(unit.path) !== 0) throw new ReviewedTextbookTreeError("depth_path_mismatch");
      continue;
    }
    const parent = byKey.get(unit.parentClientKey);
    if (!parent) throw new ReviewedTextbookTreeError("missing_parent");
    if (parent.pageStart > unit.pageStart || parent.pageEnd < unit.pageEnd) throw new ReviewedTextbookTreeError("child_page_range_out_of_bounds");
    if (unit.depth !== parent.depth + 1 || segmentDepth(unit.path) !== unit.depth || unit.path !== `${parent.path}/${lastPathSegment(unit.path)}`) {
      throw new ReviewedTextbookTreeError("depth_path_mismatch");
    }
    const visited = new Set<string>([unit.clientKey]);
    let cursor: ReviewedTextbookUnitInput | undefined = parent;
    while (cursor) {
      if (visited.has(cursor.clientKey)) throw new ReviewedTextbookTreeError("cycle");
      visited.add(cursor.clientKey);
      cursor = cursor.parentClientKey ? byKey.get(cursor.parentClientKey) : undefined;
    }
  }

  for (const siblings of groupByParent(units).values()) {
    const lessons = siblings.filter((unit) => unit.unitType === "lesson").sort((left, right) => left.pageStart - right.pageStart || left.pageEnd - right.pageEnd);
    for (let index = 1; index < lessons.length; index += 1) {
      if (lessons[index - 1]!.pageEnd >= lessons[index]!.pageStart) throw new ReviewedTextbookTreeError("overlapping_sibling_lessons");
    }
  }
  return units;
}

function classifyHeading(title: string, block: TextBlock, medianHeight: number, pageNumber: number, blockIndex: number): Candidate | null {
  const chapter = title.match(CHAPTER);
  const lesson = title.match(LESSON);
  const section = SECTION_MARKERS.has(foldVietnameseHeading(title));
  const upperRatio = uppercaseRatio(title);
  const typographicCandidate = medianHeight > 0 && block.height >= medianHeight * 1.15 && upperRatio >= 0.72;
  if (!chapter && !lesson && !section && !typographicCandidate) return null;

  const unitType: TextbookUnitType = chapter ? "chapter" : lesson ? "lesson" : "section";
  const code = chapter?.[1] ?? lesson?.[1] ?? null;
  const headingKind: UnitProvenance["headingKind"] = chapter
    ? "chapter_marker"
    : lesson
      ? "lesson_marker"
      : section
        ? "section_marker"
        : "typographic_candidate";
  return {
    clientKey: `${unitType}:${pageNumber}:${blockIndex}`,
    unitType,
    code,
    title,
    pageStart: pageNumber,
    reviewStatus: "machine",
    confidence: typographicCandidate && !chapter && !lesson && !section ? "medium" : "high",
    ambiguous: typographicCandidate && !chapter && !lesson && !section,
    provenance: {
      pageNumber,
      blockIndex,
      sourceText: block.text,
      bbox: { x: block.x, y: block.y, width: block.width, height: block.height },
      headingKind,
    },
  };
}

function attachHierarchy(candidates: Candidate[], finalPage: number, hasLessonMarker: boolean): ProposedTextbookUnit[] {
  const nodes: ProposedTextbookUnit[] = [];
  const children = new Map<string | null, ProposedTextbookUnit[]>();
  let currentChapter: ProposedTextbookUnit | undefined;
  let currentLesson: ProposedTextbookUnit | undefined;

  for (const candidate of candidates) {
    if (candidate.unitType === "section" && hasLessonMarker && !currentLesson) continue;
    const parent = candidate.unitType === "chapter" ? null : candidate.unitType === "lesson" ? currentChapter?.clientKey ?? null : currentLesson?.clientKey ?? null;
    const siblings = children.get(parent) ?? [];
    const ordinal = siblings.filter((unit) => unit.unitType === candidate.unitType).length + 1;
    const path = parent ? `${nodes.find((node) => node.clientKey === parent)!.path}/${candidate.unitType}-${ordinal}` : `/${candidate.unitType}-${ordinal}`;
    const node: ProposedTextbookUnit = {
      ...candidate,
      parentClientKey: parent,
      pageEnd: candidate.pageStart,
      path,
      depth: parent ? nodes.find((unit) => unit.clientKey === parent)!.depth + 1 : 0,
      sortOrder: siblings.length,
    };
    nodes.push(node);
    siblings.push(node);
    children.set(parent, siblings);
    if (node.unitType === "chapter") {
      currentChapter = node;
      currentLesson = undefined;
    } else if (node.unitType === "lesson") {
      currentLesson = node;
    }
  }

  const setRanges = (parentKey: string | null, parentEnd: number) => {
    const siblings = children.get(parentKey) ?? [];
    for (let index = 0; index < siblings.length; index += 1) {
      const node = siblings[index]!;
      const next = siblings[index + 1];
      node.pageEnd = next ? Math.max(node.pageStart, next.pageStart - 1) : parentEnd;
      setRanges(node.clientKey, node.pageEnd);
    }
  };
  setRanges(null, finalPage);
  return nodes;
}

function normalizeHeading(value: string) {
  return value.normalize("NFC").trim().replace(/\s+/gu, " ");
}

function foldVietnameseHeading(value: string) {
  return value.normalize("NFC").toLocaleUpperCase("vi-VN");
}

function uppercaseRatio(value: string) {
  const letters = value.match(LETTER) ?? [];
  if (letters.length === 0) return 0;
  return letters.filter((letter) => letter === letter.toLocaleUpperCase("vi-VN") && letter !== letter.toLocaleLowerCase("vi-VN")).length / letters.length;
}

function median(values: number[]) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1]! + sorted[middle]!) / 2 : sorted[middle]!;
}

function segmentDepth(path: string) {
  return path.split("/").filter(Boolean).length - 1;
}

function lastPathSegment(path: string) {
  return path.split("/").filter(Boolean).at(-1) ?? "";
}

function groupByParent(units: ReviewedTextbookUnitInput[]) {
  const groups = new Map<string | null, ReviewedTextbookUnitInput[]>();
  for (const unit of units) {
    const siblings = groups.get(unit.parentClientKey) ?? [];
    siblings.push(unit);
    groups.set(unit.parentClientKey, siblings);
  }
  return groups;
}
