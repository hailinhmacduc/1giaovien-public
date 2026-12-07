import type { TextbookLessonOption } from "./types.js";

function normalizeSearchText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/gu, "")
    .replace(/[đĐ]/gu, "d")
    .toLocaleLowerCase("vi-VN")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/gu, " ");
}

function withoutLessonPrefix(value: string): string {
  return value.replace(/^bai\s+\d+\s*/u, "").trim();
}

function lessonNumber(value: string): string | null {
  return /^(?:bai\s*)?(\d+)$/u.exec(value)?.[1] ?? null;
}

/** Accent-insensitive title/code search for the complete certified SGK catalog. */
export function filterTextbookLessonSuggestions(
  query: string,
  lessons: readonly TextbookLessonOption[],
  limit = 8,
): TextbookLessonOption[] {
  const normalizedQuery = normalizeSearchText(query);
  if (normalizedQuery.length < 1 || limit <= 0) return [];
  const queryLessonNumber = lessonNumber(normalizedQuery);
  const queryVariants = [...new Set([normalizedQuery, withoutLessonPrefix(normalizedQuery)].filter(Boolean))];

  return lessons
    .map((lesson, index) => {
      const normalizedCode = normalizeSearchText(lesson.lesson_code ?? "");
      const normalizedTitle = normalizeSearchText(lesson.lesson_title);
      const haystacks = [...new Set([normalizedCode, normalizedTitle, withoutLessonPrefix(normalizedTitle)].filter(Boolean))];
      const codeNumber = lessonNumber(normalizedCode)
        ?? /^(?:bai\s*)?(\d+)/u.exec(normalizedTitle)?.[1]
        ?? null;
      if (queryLessonNumber !== null) {
        const exact = codeNumber === queryLessonNumber;
        return { lesson, index, exact, starts: false, position: exact ? 0 : -1 };
      }
      const matches = haystacks.flatMap((haystack) => queryVariants
        .filter((variant) => haystack.includes(variant))
        .map((variant) => ({
          exact: haystack === variant,
          starts: haystack.startsWith(variant),
          position: haystack.indexOf(variant),
        })));
      const best = matches.sort((left, right) => Number(right.exact) - Number(left.exact)
        || Number(right.starts) - Number(left.starts)
        || left.position - right.position)[0];
      return { lesson, index, exact: best?.exact ?? false, starts: best?.starts ?? false, position: best?.position ?? -1 };
    })
    .filter((item) => item.exact || item.starts || item.position >= 0)
    .sort((left, right) => {
      if (left.exact !== right.exact) return left.exact ? -1 : 1;
      if (left.starts !== right.starts) return left.starts ? -1 : 1;
      const substringDifference = left.position - right.position;
      if (substringDifference !== 0) return substringDifference;
      return left.index - right.index;
    })
    .slice(0, limit)
    .map((item) => item.lesson);
}
