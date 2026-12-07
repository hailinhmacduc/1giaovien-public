import type { EducationLevelCode } from "@soanday/domain";

/**
 * The teaching levels a teacher ticks in Cài đặt (`teacher_profiles.levels`).
 * They are only a hint: nothing here ever hides a grade or a template, because
 * a teacher may well prepare one lesson outside the levels they usually teach.
 */
const LEVELS: readonly EducationLevelCode[] = ["primary", "lower_secondary", "upper_secondary"];

/**
 * The teacher's level when it is unambiguous. Several levels (or none) leave
 * every surface neutral — guessing one of three would be worse than not
 * guessing at all.
 */
export function soleTeachingLevel(levels: readonly string[] | null | undefined): EducationLevelCode | null {
  const known = (levels ?? []).filter((level): level is EducationLevelCode => (LEVELS as readonly string[]).includes(level));
  return known.length === 1 ? known[0]! : null;
}

/** The shared library filters on upper-case level codes; profiles store lower-case. */
export function libraryEducationLevel(level: EducationLevelCode | null): string | null {
  return level ? level.toUpperCase() : null;
}

/**
 * Opens the shared library on the teacher's own level, but only when they have
 * not filtered it themselves — a level or grade already in the URL is their
 * choice (or a shared link) and always wins.
 */
export function applyDefaultLibraryLevel(params: URLSearchParams, levels: readonly string[] | null | undefined): void {
  if (params.has("education_level") || params.has("grade")) return;
  const level = libraryEducationLevel(soleTeachingLevel(levels));
  if (level) params.set("education_level", level);
}
