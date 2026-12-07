/** Compares a teacher-facing title with the canonical SGK lesson title. */
export function textbookLessonTitlesMatch(left: string, right: string): boolean {
  return normalizeTextbookLessonTitle(left) === normalizeTextbookLessonTitle(right);
}

export function normalizeTextbookLessonTitle(value: string): string {
  return value
    .normalize("NFC")
    .toLocaleLowerCase("vi-VN")
    .replace(/^\s*bài\s+\d+\s*[.\-–—:]?\s*/u, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}
