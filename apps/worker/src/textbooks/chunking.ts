import { createHash } from "node:crypto";

export const TEXTBOOK_CHUNKING_VERSION = "textbook-chunk-v2" as const;
export const MIN_TEXTBOOK_CHUNK_TOKENS = 350;
export const MAX_TEXTBOOK_CHUNK_TOKENS = 800;

export type TextbookChunkContentKind =
  | "exposition"
  | "example"
  | "exercise"
  | "instruction"
  | "summary"
  | "definition"
  | "formula"
  | "assessment"
  | "other";

export interface TextbookChunkDraft {
  unitId: string;
  chunkIndex: number;
  pageStart: number;
  pageEnd: number;
  headingPath: string[];
  content: string;
  normalizedContent: string;
  tokenCount: number;
  contentKind: TextbookChunkContentKind;
  contentHash: string;
  chunkingVersion: typeof TEXTBOOK_CHUNKING_VERSION;
  sectionIds: string[];
  sourceProvenance: TextbookChunkSourceLocator[];
}

export interface ReviewedLessonChunkInput {
  editionId: string;
  ingestionRunId: string;
  structureRevision: number;
  structureHash: string;
  sourceHash: string;
  lesson: ReviewedTextbookUnitForChunking;
  sections: ReviewedTextbookUnitForChunking[];
  pages: TextbookPageForChunking[];
}

export interface ReviewedTextbookUnitForChunking {
  id: string;
  title: string;
  path: string;
  pageStart: number;
  pageEnd: number;
  provenance?: { pageNumber: number; blockIndex: number };
}

export interface TextbookPageForChunking {
  id: string;
  pdfPageNumber: number;
  rawText: string;
  normalizedText: string;
  contentHash: string;
  blocks: Array<{ blockIndex: number; text: string }>;
}

export interface TextbookChunkSourceLocator {
  pageId: string;
  pdfPageNumber: number;
  pageContentHash: string;
  blockIndex: number | null;
  sectionId: string | null;
  charStart: number;
  charEnd: number;
  separatorBefore: "" | "\n" | "\n\n";
}

type TextAtom = {
  text: string;
  rawText: string;
  pageId: string;
  pageContentHash: string;
  blockIndex: number | null;
  sectionId: string | null;
  charStart: number;
  charEnd: number;
  pageNumber: number;
  headingPath: string[];
  contentKind: TextbookChunkContentKind;
};

/**
 * Converts one reviewed lesson into stable, bounded chunks. The input is
 * deliberately lesson-scoped: this makes a cross-lesson chunk impossible even
 * when neighbouring reviewed lessons share nearby page numbers.
 */
export function chunkReviewedLesson(input: ReviewedLessonChunkInput): TextbookChunkDraft[] {
  const atoms = input.pages
    .filter((page) => page.pdfPageNumber >= input.lesson.pageStart && page.pdfPageNumber <= input.lesson.pageEnd)
    .sort((left, right) => left.pdfPageNumber - right.pdfPageNumber)
    .flatMap((page) => toTextAtoms(page, input.lesson, input.sections));
  const chunks: TextbookChunkDraft[] = [];
  let pending: TextAtom[] = [];

  for (const atom of atoms) {
    for (const piece of splitOversizedAtom(atom)) {
      let remaining: TextAtom | undefined = piece;
      while (remaining) {
        if (pending.length === 0) {
          pending = [remaining];
          break;
        }

        const pendingTokens = estimateTokens(joinAtoms(pending));
        const candidate = [...pending, remaining];
        const candidateTokens = estimateTokens(joinAtoms(candidate));
        const startsNewSection = !sameHeadingPath(pending[0]!.headingPath, remaining.headingPath);
        if (candidateTokens <= MAX_TEXTBOOK_CHUNK_TOKENS) {
          if (startsNewSection && pendingTokens >= MIN_TEXTBOOK_CHUNK_TOKENS) {
            chunks.push(toDraft(input, pending, chunks.length));
            pending = [remaining];
          } else {
            pending = candidate;
          }
          break;
        }

        if (pendingTokens >= MIN_TEXTBOOK_CHUNK_TOKENS) {
          chunks.push(toDraft(input, pending, chunks.length));
          pending = [remaining];
          break;
        }

        const split = splitAtomToFillCapacity(pending, remaining);
        pending = [...pending, split.prefix];
        chunks.push(toDraft(input, pending, chunks.length));
        pending = [];
        remaining = split.remainder;
      }
    }
  }
  if (pending.length > 0) chunks.push(toDraft(input, pending, chunks.length));
  return chunks;
}

function sameHeadingPath(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((segment, index) => segment === right[index]);
}

/** The versioned token estimate is intentionally independent from any model tokenizer. */
export function estimateTokens(value: string): number {
  return Math.ceil(Array.from(normalizeChunkText(value)).length / 3.5);
}

export function normalizeChunkText(value: string): string {
  return value.normalize("NFC").trim().replace(/\s+/gu, " ");
}

function toTextAtoms(
  page: TextbookPageForChunking,
  lesson: ReviewedTextbookUnitForChunking,
  sections: ReviewedTextbookUnitForChunking[],
): TextAtom[] {
  const sources = page.blocks.length > 0
    ? page.blocks.map((block) => ({ rawText: block.text, blockIndex: block.blockIndex }))
    : [{ rawText: page.rawText, blockIndex: null }];
  return sources.flatMap((source) => {
    const section = sectionForBlock(sections, page.pdfPageNumber, source.blockIndex);
    const headingPath = section ? [lesson.title, section.title] : [lesson.title];
    return splitRawSentenceSlices(source.rawText).map((slice) => {
      const text = normalizeChunkText(slice.rawText);
      return {
        text,
        rawText: slice.rawText,
        pageId: page.id,
        pageContentHash: page.contentHash,
        blockIndex: source.blockIndex,
        sectionId: section?.id ?? null,
        charStart: slice.charStart,
        charEnd: slice.charEnd,
        pageNumber: page.pdfPageNumber,
        headingPath,
        contentKind: classifyContent(headingPath, text),
      };
    }).filter((atom) => atom.text.length > 0);
  });
}

function splitRawSentenceSlices(value: string): Array<{ rawText: string; charStart: number; charEnd: number }> {
  const points = Array.from(value);
  const result: Array<{ rawText: string; charStart: number; charEnd: number }> = [];
  let start = 0;
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index]!;
    const next = points[index + 1];
    if (!".!?…".includes(current) || (next !== undefined && !/\s/u.test(next))) continue;
    result.push({ rawText: points.slice(start, index + 1).join(""), charStart: start, charEnd: index + 1 });
    start = index + 1;
  }
  if (start < points.length) {
    result.push({ rawText: points.slice(start).join(""), charStart: start, charEnd: points.length });
  }
  if (result.length === 0 && normalizeChunkText(value).length > 0) {
    result.push({ rawText: value, charStart: 0, charEnd: points.length });
  }
  return result;
}

function sectionForBlock(
  sections: ReviewedTextbookUnitForChunking[],
  pageNumber: number,
  blockIndex: number | null,
) {
  return [...sections]
    .filter((candidate) => candidate.pageStart <= pageNumber && candidate.pageEnd >= pageNumber)
    .filter((candidate) => {
      const start = candidate.provenance;
      if (!start) return true;
      if (start.pageNumber !== pageNumber) return start.pageNumber < pageNumber;
      return blockIndex === null || start.blockIndex <= blockIndex;
    })
    .sort((left, right) => {
      const leftPage = left.provenance?.pageNumber ?? left.pageStart;
      const rightPage = right.provenance?.pageNumber ?? right.pageStart;
      const leftBlock = left.provenance?.blockIndex ?? -1;
      const rightBlock = right.provenance?.blockIndex ?? -1;
      return rightPage - leftPage || rightBlock - leftBlock
        || (left.pageEnd - left.pageStart) - (right.pageEnd - right.pageStart)
        || left.path.localeCompare(right.path);
    })[0];
}

function splitOversizedAtom(atom: TextAtom): TextAtom[] {
  if (estimateTokens(atom.text) <= MAX_TEXTBOOK_CHUNK_TOKENS) return [atom];
  const pieces: TextAtom[] = [];
  let remainder: TextAtom | undefined = atom;
  while (remainder && estimateTokens(remainder.text) > MAX_TEXTBOOK_CHUNK_TOKENS) {
    const split = splitRawAtomToCapacity([], remainder);
    pieces.push(split.prefix);
    remainder = split.remainder;
  }
  if (remainder) pieces.push(remainder);
  return pieces;
}

function splitAtomToFillCapacity(pending: TextAtom[], atom: TextAtom): { prefix: TextAtom; remainder: TextAtom | undefined } {
  return splitRawAtomToCapacity(pending, atom);
}

function splitRawAtomToCapacity(
  pending: TextAtom[],
  atom: TextAtom,
): { prefix: TextAtom; remainder: TextAtom | undefined } {
  const graphemes = Array.from(
    new Intl.Segmenter("vi", { granularity: "grapheme" }).segment(atom.rawText),
    (segment) => segment.segment,
  );
  let lower = 1;
  let upper = graphemes.length;
  let best = 0;
  while (lower <= upper) {
    const middle = Math.floor((lower + upper) / 2);
    const rawText = graphemes.slice(0, middle).join("");
    const text = normalizeChunkText(rawText);
    if (text.length > 0 && estimateTokens(joinAtoms([...pending, { ...atom, text }])) <= MAX_TEXTBOOK_CHUNK_TOKENS) {
      best = middle;
      lower = middle + 1;
    } else {
      upper = middle - 1;
    }
  }
  if (best === 0) throw new Error("textbook_chunk_capacity_unreachable");
  const prefixRaw = graphemes.slice(0, best).join("");
  const remainderRaw = graphemes.slice(best).join("");
  const splitOffset = atom.charStart + Array.from(prefixRaw).length;
  return {
    prefix: { ...atom, text: normalizeChunkText(prefixRaw), rawText: prefixRaw, charEnd: splitOffset },
    remainder: normalizeChunkText(remainderRaw).length > 0
      ? { ...atom, text: normalizeChunkText(remainderRaw), rawText: remainderRaw, charStart: splitOffset }
      : undefined,
  };
}

function joinAtoms(atoms: TextAtom[]): string {
  return atoms.map((atom) => atom.text).join(" ");
}

function joinRawAtoms(atoms: TextAtom[]): string {
  let content = "";
  for (const [index, atom] of atoms.entries()) {
    if (index > 0) {
      const previous = atoms[index - 1]!;
      if (previous.pageId !== atom.pageId) content += "\n\n";
      else if (previous.blockIndex !== atom.blockIndex) content += "\n";
    }
    content += atom.rawText;
  }
  return content;
}

function toDraft(input: ReviewedLessonChunkInput, atoms: TextAtom[], chunkIndex: number): TextbookChunkDraft {
  const content = joinRawAtoms(atoms);
  const normalizedContent = normalizeChunkText(content);
  const pageStart = atoms[0]!.pageNumber;
  const pageEnd = atoms.at(-1)!.pageNumber;
  const contentKinds = new Set(atoms.map((atom) => atom.contentKind));
  const sectionIds = [...new Set(atoms.flatMap((atom) => atom.sectionId ? [atom.sectionId] : []))];
  const sourceProvenance = sourceLocators(atoms);
  return {
    unitId: input.lesson.id,
    chunkIndex,
    pageStart,
    pageEnd,
    headingPath: commonHeadingPath(atoms.map((atom) => atom.headingPath)),
    content,
    normalizedContent,
    tokenCount: estimateTokens(normalizedContent),
    contentKind: contentKinds.size === 1 ? atoms[0]!.contentKind : "other",
    contentHash: createHash("sha256")
      .update(JSON.stringify({
        chunkingVersion: TEXTBOOK_CHUNKING_VERSION,
        editionId: input.editionId,
        ingestionRunId: input.ingestionRunId,
        structureRevision: input.structureRevision,
        structureHash: input.structureHash,
        sourceHash: input.sourceHash,
        lessonId: input.lesson.id,
        pageStart,
        pageEnd,
        content,
        normalizedContent,
        sectionIds,
        sourceProvenance,
      }), "utf8")
      .digest("hex"),
    chunkingVersion: TEXTBOOK_CHUNKING_VERSION,
    sectionIds,
    sourceProvenance,
  };
}

function sourceLocators(atoms: TextAtom[]): TextbookChunkSourceLocator[] {
  const result: TextbookChunkSourceLocator[] = [];
  for (const [index, atom] of atoms.entries()) {
    const previousAtom = atoms[index - 1];
    const separatorBefore = previousAtom === undefined
      ? ""
      : previousAtom.pageId !== atom.pageId
        ? "\n\n"
        : previousAtom.blockIndex !== atom.blockIndex
          ? "\n"
          : "";
    const previous = result.at(-1);
    if (previous && separatorBefore === ""
      && previous.pageId === atom.pageId
      && previous.blockIndex === atom.blockIndex
      && previous.sectionId === atom.sectionId
      && previous.charEnd === atom.charStart) {
      previous.charEnd = atom.charEnd;
      continue;
    }
    result.push({
      pageId: atom.pageId,
      pdfPageNumber: atom.pageNumber,
      pageContentHash: atom.pageContentHash,
      blockIndex: atom.blockIndex,
      sectionId: atom.sectionId,
      charStart: atom.charStart,
      charEnd: atom.charEnd,
      separatorBefore,
    });
  }
  return result;
}

function commonHeadingPath(paths: string[][]): string[] {
  const first = paths[0] ?? [];
  const common: string[] = [];
  for (const [index, segment] of first.entries()) {
    if (!paths.every((path) => path[index] === segment)) break;
    common.push(segment);
  }
  return common;
}

function classifyContent(headingPath: string[], content: string): TextbookChunkContentKind {
  const marker = `${headingPath.join(" ")} ${content}`.normalize("NFC").toLocaleLowerCase("vi-VN");
  if (/ghi nhớ|tóm tắt|kết luận/u.test(marker)) return "summary";
  if (/định nghĩa|khái niệm|là gì/u.test(marker)) return "definition";
  if (/công thức|quy tắc|[=≈≠±×÷]/u.test(marker)) return "formula";
  if (/bài tập|luyện tập|thực hành/u.test(marker)) return "exercise";
  if (/kiểm tra|đánh giá|câu hỏi/u.test(marker)) return "assessment";
  if (/ví dụ|minh hoạ/u.test(marker)) return "example";
  if (/hãy|yêu cầu|thảo luận/u.test(marker)) return "instruction";
  return marker ? "exposition" : "other";
}
