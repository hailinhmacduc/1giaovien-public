/**
 * Content-shape filter for retrieved SGK evidence.
 *
 * `isTrustedSystemTextChunk` answers "was this chunk certified and untampered".
 * It cannot answer "is this actually lesson text", and in production that gap
 * was visible: for Toán 4 "Bài 38. Nhân với số có một chữ số" the single piece
 * of evidence handed to the writer was the book's **mục lục**, OCR-mangled
 * ("Bài ó0. Phép cộng phân số 74 … Phép từ phân số 80"), while the lesson page
 * still labelled it "Nguồn SGK đã kiểm chứng". Neighbouring pages were browser
 * print artifacts — "5/5/23, 4:58 PM about:blank about:blank 6/125" — and
 * those were marked `clean`.
 *
 * Grounding a lesson on a table of contents is worse than not grounding it:
 * the teacher is told the plan follows the SGK when nothing about the SGK
 * reached the model. So this filter drops such evidence, and a lesson left
 * with nothing usable fails as `needs_sgk_source` (quota refunded) instead.
 *
 * Deliberately conservative — every rule keys on a shape real lesson prose
 * does not have, so a dense maths page full of digits still passes.
 */

/** Printed-to-PDF-from-a-browser artifacts: the header/footer, not the page. */
const BROWSER_PRINT_ARTIFACT = /about:blank|\b\d{1,2}\/\d{1,2}\/\d{2,4},\s*\d{1,2}:\d{2}\s*(?:AM|PM)\b/iu;

/** "Bài 12.", "Chương 3", "Chủ đề 4", "Unit 5" — a contents page lists many. */
const ENTRY_HEADING = /\b(?:bài|chương|chủ\s*đề|unit)\s*\d{1,3}\b/giu;

/** A line that ends in a bare page number, with or without dot leaders. */
const TRAILING_PAGE_NUMBER = /(?:\.{2,}\s*|\s)\d{1,3}\s*$/gmu;

const MIN_TEXT_LENGTH_FOR_RATIO = 80;
const MIN_LETTER_RATIO = 0.35;
const MIN_TOC_HEADINGS = 5;
const MIN_TOC_PAGE_NUMBERS = 5;

function countMatches(text: string, pattern: RegExp): number {
  // The patterns are module-level and carry /g, so reset before each scan.
  pattern.lastIndex = 0;
  let count = 0;
  while (pattern.exec(text) !== null) count += 1;
  pattern.lastIndex = 0;
  return count;
}

/** Looks like a mục lục: many "Bài N" headings each followed by a page number. */
function looksLikeTableOfContents(text: string): boolean {
  return (
    countMatches(text, ENTRY_HEADING) >= MIN_TOC_HEADINGS &&
    countMatches(text, TRAILING_PAGE_NUMBER) >= MIN_TOC_PAGE_NUMBERS
  );
}

const STANDALONE_NUMBER = /(?<![\p{L}\p{N}])(\d{1,3})(?![\p{L}\p{N}])/gu;
const MIN_PAGE_NUMBER_RUN = 8;
const MIN_ASCENDING_SHARE = 0.6;
/** A contents listing carries a page number every few words; prose does not. */
const MIN_NUMBER_DENSITY = 0.12;

/**
 * OCR-robust contents detector. The heading rule above needs the literal word
 * "Bài" next to real digits, and the scanned SGK does not cooperate: the real
 * mục lục page reached us as "Bài ó0 … Bồi 61 … Bòi ó2", so only three of
 * fourteen entries matched and the page sailed through into a lesson.
 *
 * What survives OCR damage is the SHAPE of a contents listing: a long run of
 * small standalone integers that ascend, because they are page numbers. A
 * worked-example page has just as many numbers but they jump around
 * (211, 3, 633, 342, 2, 684), so it is not mistaken for a listing.
 */
function looksLikeAscendingPageIndex(text: string): boolean {
  STANDALONE_NUMBER.lastIndex = 0;
  const numbers: number[] = [];
  let match: RegExpExecArray | null;
  while ((match = STANDALONE_NUMBER.exec(text)) !== null) numbers.push(Number(match[1]));
  STANDALONE_NUMBER.lastIndex = 0;
  if (numbers.length < MIN_PAGE_NUMBER_RUN) return false;

  // Longest non-decreasing subsequence, capped at O(n^2) over a small n.
  const best = numbers.map(() => 1);
  let longest = 1;
  for (let i = 1; i < numbers.length; i += 1) {
    for (let j = 0; j < i; j += 1) {
      if (numbers[j]! <= numbers[i]! && best[j]! + 1 > best[i]!) best[i] = best[j]! + 1;
    }
    if (best[i]! > longest) longest = best[i]!;
  }
  if (longest / numbers.length < MIN_ASCENDING_SHARE) return false;

  // Ascending numbers alone are not enough — an exercise list ("Bài 1 … Bài 2
  // … Bài 3") ascends too. A contents page is also NUMBER-DENSE: it is mostly
  // titles and page numbers, so require both before rejecting.
  const words = text.split(/\s+/u).filter((word) => word.length > 0).length;
  return words > 0 && numbers.length / words >= MIN_NUMBER_DENSITY;
}

/**
 * Too few letters to be prose. Applied only above a length threshold so a
 * short caption is never judged, and tuned so a worked-example page (digits +
 * operators + Vietnamese instructions) stays well above the ratio.
 */
function looksLikeNonProse(text: string): boolean {
  const compact = text.replace(/\s+/gu, "");
  if (compact.length < MIN_TEXT_LENGTH_FOR_RATIO) return false;
  const letters = compact.match(/\p{L}/gu)?.length ?? 0;
  return letters / compact.length < MIN_LETTER_RATIO;
}

export function isNonTeachingEvidenceText(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length === 0) return true;
  if (BROWSER_PRINT_ARTIFACT.test(trimmed)) return true;
  if (looksLikeTableOfContents(trimmed)) return true;
  if (looksLikeAscendingPageIndex(trimmed)) return true;
  return looksLikeNonProse(trimmed);
}

/**
 * Keeps only evidence a teacher could honestly be shown as "SGK nói gì".
 * Non-text evidence (formula/image/table/diagram/callout) passes through
 * untouched: it is validated by the certification pipeline and carries no
 * prose to judge.
 */
export function filterTeachableEvidence<T extends { kind: string; text?: string | null }>(
  evidence: readonly T[]
): T[] {
  return evidence.filter((item) => {
    if (item.kind !== "text") return true;
    return !isNonTeachingEvidenceText(item.text ?? "");
  });
}
