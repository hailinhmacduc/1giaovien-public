/**
 * Which subjects a class may assess, by education level, per the 2018 General
 * Education Curriculum (Thông tư 32/2018/TT-BGDĐT).
 *
 * Key facts this encodes:
 * - Primary (Tiểu học) has its own set: Tiếng Việt, Đạo đức, Tự nhiên và Xã hội,
 *   Khoa học, Lịch sử và Địa lí (integrated), etc. — no Ngữ văn, no standalone
 *   sciences.
 * - Lower secondary (THCS) integrates Physics/Chemistry/Biology into the single
 *   subject "Khoa học tự nhiên" and History/Geography into "Lịch sử và Địa lí".
 *   There are NO standalone Vật lí/Hóa học/Sinh học/Lịch sử/Địa lí subjects here.
 * - Upper secondary (THPT) splits them back into standalone Vật lí, Hóa học,
 *   Sinh học, Lịch sử, Địa lí, plus Giáo dục kinh tế và pháp luật (in place of
 *   Giáo dục công dân).
 *
 * The catalog is matched against the DB `subjects.name_vi`, normalized so that
 * spelling variants (lý/lí, mĩ/mỹ) and spacing do not cause misses.
 */

import type { EducationLevel } from "./gradebook-policy.js";

/** Catch-all subject kept available at every level. */
export const OTHER_SUBJECT_NAME = "Môn học khác";

export const MOET_SUBJECTS_BY_LEVEL: Record<EducationLevel, readonly string[]> = {
  PRIMARY: [
    "Toán",
    "Tiếng Việt",
    "Đạo đức",
    "Tiếng Anh",
    "Tự nhiên và Xã hội",
    "Khoa học",
    "Lịch sử và Địa lí",
    "Tin học",
    "Công nghệ",
    "Giáo dục thể chất",
    "Âm nhạc",
    "Mĩ thuật",
    "Hoạt động trải nghiệm",
    OTHER_SUBJECT_NAME,
  ],
  LOWER_SECONDARY: [
    "Ngữ văn",
    "Toán",
    "Tiếng Anh",
    "Giáo dục công dân",
    "Khoa học tự nhiên",
    "Lịch sử và Địa lí",
    "Công nghệ",
    "Tin học",
    "Giáo dục thể chất",
    "Âm nhạc",
    "Mĩ thuật",
    "Hoạt động trải nghiệm",
    OTHER_SUBJECT_NAME,
  ],
  UPPER_SECONDARY: [
    "Ngữ văn",
    "Toán",
    "Tiếng Anh",
    "Lịch sử",
    "Địa lí",
    "Giáo dục kinh tế và pháp luật",
    "Vật lí",
    "Hóa học",
    "Sinh học",
    "Công nghệ",
    "Tin học",
    "Giáo dục thể chất",
    "Âm nhạc",
    "Mĩ thuật",
    "Hoạt động trải nghiệm",
    OTHER_SUBJECT_NAME,
  ],
};

/** Fold a subject name to a stable key: lowercase, collapse spaces, unify lý→lí, mỹ→mĩ. */
export function normalizeSubjectName(value: unknown): string {
  return String(value ?? "")
    .toLowerCase()
    .normalize("NFC")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/lý/g, "lí")
    .replace(/mỹ thuật/g, "mĩ thuật");
}

const NORMALIZED_BY_LEVEL: Record<EducationLevel, ReadonlySet<string>> = {
  PRIMARY: new Set(MOET_SUBJECTS_BY_LEVEL.PRIMARY.map(normalizeSubjectName)),
  LOWER_SECONDARY: new Set(MOET_SUBJECTS_BY_LEVEL.LOWER_SECONDARY.map(normalizeSubjectName)),
  UPPER_SECONDARY: new Set(MOET_SUBJECTS_BY_LEVEL.UPPER_SECONDARY.map(normalizeSubjectName)),
};

/** True if `name` is a valid subject for `level` (catch-all always allowed). */
export function isSubjectAllowedForLevel(name: string, level: EducationLevel): boolean {
  return NORMALIZED_BY_LEVEL[level].has(normalizeSubjectName(name));
}

/**
 * Keep only the subjects taught at `level`. A null/unknown level returns the
 * input unchanged so callers degrade to "show everything" rather than an empty
 * dropdown.
 */
export function filterSubjectsByLevel<T extends { name_vi: string }>(
  subjects: readonly T[],
  level: EducationLevel | null | undefined,
): T[] {
  if (!level || !NORMALIZED_BY_LEVEL[level]) return [...subjects];
  return subjects.filter((subject) => isSubjectAllowedForLevel(subject.name_vi, level));
}
