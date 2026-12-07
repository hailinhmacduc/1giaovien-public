import type { SupabaseClient } from "@supabase/supabase-js";
import type { EducationLevelCode } from "@soanday/db";
import { educationLevelForGrade } from "@soanday/domain";

/**
 * Which subject + grade the dashboard should personalise for. Resolved from
 * the teacher's saved default (Cài đặt) and, failing that, from the most
 * recent lesson plan they actually worked on.
 */
export interface TeachingContext {
  gradeId: number;
  gradeName: string;
  subjectId: string;
  subjectName: string;
  educationLevelCode: EducationLevelCode;
  source: "preferences" | "recent_lesson";
}

/** One "Bài" from the ingested SGK table of contents. */
export interface LessonSuggestion {
  id: string;
  title: string;
  lessonCode: string | null;
  chapterTitle: string | null;
  textbookTitle: string;
}

export interface TeachingSuggestions {
  context: TeachingContext | null;
  suggestions: LessonSuggestion[];
}

const MAX_SUGGESTIONS = 4;

function normalizeTitle(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/gu, " ");
}

/**
 * Reads the teacher's own rows through the request-bound (RLS) client. Returns
 * null when the teacher has neither a saved default nor a lesson plan yet —
 * the card then asks them to pick a subject instead of inventing one.
 */
export async function resolveTeachingContext(db: SupabaseClient, userId: string): Promise<TeachingContext | null> {
  const [preferenceResult, recentLessonResult] = await Promise.all([
    db.from("teacher_preferences").select("default_grade_id, default_subject_id").eq("user_id", userId).maybeSingle(),
    db
      .from("lesson_plans")
      .select("grade_id, subject_id, updated_at")
      .eq("source_mode", "authored")
      .is("deleted_at", null)
      .order("updated_at", { ascending: false })
      .limit(1),
  ]);
  if (preferenceResult.error) throw preferenceResult.error;

  const preference = preferenceResult.data as { default_grade_id: number | null; default_subject_id: string | null } | null;
  const recentLesson = (recentLessonResult.data as Array<{ grade_id: number; subject_id: string }> | null)?.[0] ?? null;

  const resolved =
    preference?.default_grade_id != null && preference.default_subject_id != null
      ? { gradeId: Number(preference.default_grade_id), subjectId: preference.default_subject_id, source: "preferences" as const }
      : recentLesson
        ? { gradeId: Number(recentLesson.grade_id), subjectId: recentLesson.subject_id, source: "recent_lesson" as const }
        : null;
  if (!resolved || !Number.isInteger(resolved.gradeId) || resolved.gradeId < 1 || resolved.gradeId > 12) return null;

  const [gradeResult, subjectResult] = await Promise.all([
    db.from("grades").select("id, name_vi").eq("id", resolved.gradeId).maybeSingle(),
    db.from("subjects").select("id, name_vi").eq("id", resolved.subjectId).maybeSingle(),
  ]);
  if (gradeResult.error) throw gradeResult.error;
  if (subjectResult.error) throw subjectResult.error;
  if (!gradeResult.data || !subjectResult.data) return null;

  return {
    gradeId: resolved.gradeId,
    gradeName: (gradeResult.data as { name_vi: string }).name_vi,
    subjectId: resolved.subjectId,
    subjectName: (subjectResult.data as { name_vi: string }).name_vi,
    educationLevelCode: educationLevelForGrade(resolved.gradeId),
    source: resolved.source,
  };
}

/**
 * The SGK lesson catalog for one grade + subject. `textbooks` and
 * `textbook_editions` are readable by platform roles only (0005 RLS), so this
 * uses the service client exactly like /api/textbooks/grounding-options —
 * lesson names are non-sensitive reference data (0021).
 */
async function loadSgkLessons(service: SupabaseClient, gradeId: number, subjectId: string): Promise<LessonSuggestion[]> {
  const { data: books, error: booksError } = await service
    .from("textbooks")
    .select("id, title, volume, sort_order")
    .eq("grade_id", gradeId)
    .eq("subject_id", subjectId);
  if (booksError) throw booksError;
  const bookRows = (books ?? []) as Array<{ id: string; title: string; volume: string | null; sort_order: number }>;
  if (bookRows.length === 0) return [];

  const { data: editions, error: editionsError } = await service
    .from("textbook_editions")
    .select("id, textbook_id, active_ingestion_run_id, created_at")
    .in("textbook_id", bookRows.map((book) => book.id));
  if (editionsError) throw editionsError;
  const editionRows = (editions ?? []) as Array<{ id: string; textbook_id: string; active_ingestion_run_id: string | null; created_at: string }>;
  if (editionRows.length === 0) return [];

  const bookById = new Map(bookRows.map((book) => [book.id, book]));
  // Volume order first ("Tập 1" before "Tập 2"), then the newest edition of
  // each book, so suggestions read in the order a teacher teaches them.
  const orderedEditions = [...editionRows].sort((left, right) => {
    const leftBook = bookById.get(left.textbook_id);
    const rightBook = bookById.get(right.textbook_id);
    const bySort = (leftBook?.sort_order ?? 0) - (rightBook?.sort_order ?? 0);
    if (bySort !== 0) return bySort;
    const byVolume = (leftBook?.volume ?? "").localeCompare(rightBook?.volume ?? "", "vi");
    if (byVolume !== 0) return byVolume;
    return right.created_at.localeCompare(left.created_at);
  });

  const { data: lessons, error: lessonsError } = await service
    .from("textbook_lessons")
    .select("id, edition_id, chapter_title, lesson_code, lesson_title, sort_order")
    .in("edition_id", orderedEditions.map((edition) => edition.id))
    .order("sort_order", { ascending: true })
    .limit(2_000);
  if (lessonsError) throw lessonsError;

  const lessonRows = (lessons ?? []) as Array<{
    id: string;
    edition_id: string;
    chapter_title: string | null;
    lesson_code: string | null;
    lesson_title: string;
  }>;
  const byEdition = new Map<string, typeof lessonRows>();
  for (const lesson of lessonRows) {
    const group = byEdition.get(lesson.edition_id) ?? [];
    group.push(lesson);
    byEdition.set(lesson.edition_id, group);
  }

  const seen = new Set<string>();
  const ordered: LessonSuggestion[] = [];
  for (const edition of orderedEditions) {
    const book = bookById.get(edition.textbook_id);
    for (const lesson of byEdition.get(edition.id) ?? []) {
      const key = normalizeTitle(lesson.lesson_title);
      if (key.length === 0 || seen.has(key)) continue;
      seen.add(key);
      ordered.push({
        id: lesson.id,
        title: lesson.lesson_title.trim(),
        lessonCode: lesson.lesson_code,
        chapterTitle: lesson.chapter_title,
        textbookTitle: book?.title ?? "SGK",
      });
    }
  }
  return ordered;
}

/** Titles the teacher already has a plan for, so we suggest what's next. */
async function loadPlannedTitles(db: SupabaseClient, gradeId: number, subjectId: string): Promise<Set<string>> {
  const { data, error } = await db
    .from("lesson_plans")
    .select("title")
    .eq("grade_id", gradeId)
    .eq("subject_id", subjectId)
    .eq("source_mode", "authored")
    .is("deleted_at", null)
    .limit(500);
  if (error) throw error;
  return new Set(((data ?? []) as Array<{ title: string }>).map((row) => normalizeTitle(row.title)));
}

export async function loadTeachingSuggestions(
  db: SupabaseClient,
  service: SupabaseClient,
  userId: string,
): Promise<TeachingSuggestions> {
  const context = await resolveTeachingContext(db, userId);
  if (!context) return { context: null, suggestions: [] };

  const [catalog, plannedTitles] = await Promise.all([
    loadSgkLessons(service, context.gradeId, context.subjectId),
    loadPlannedTitles(db, context.gradeId, context.subjectId),
  ]);

  const remaining = catalog.filter((lesson) => !plannedTitles.has(normalizeTitle(lesson.title)));
  // Everything in this book is already planned — still show the catalog so the
  // card never goes silently empty.
  const pool = remaining.length > 0 ? remaining : catalog;
  return { context, suggestions: pool.slice(0, MAX_SUGGESTIONS) };
}
