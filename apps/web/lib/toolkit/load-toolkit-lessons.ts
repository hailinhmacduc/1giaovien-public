import type { SupabaseClient } from "@supabase/supabase-js";
import type { ToolkitLessonOption } from "../../components/toolkit/toolkit-lesson-option.js";

export interface ToolkitPageInput {
  q?: string;
  page?: number;
  limit?: number;
  selectedVersionId?: string;
}

export interface NormalizedToolkitPageInput {
  q: string;
  page: number;
  limit: number;
  selectedVersionId: string;
}

function finiteInteger(value: number | undefined, fallback: number) {
  return typeof value === "number" && Number.isFinite(value) ? Math.floor(value) : fallback;
}

export function normalizeToolkitPageInput(input: ToolkitPageInput): NormalizedToolkitPageInput {
  return {
    q: input.q?.trim().slice(0, 100) ?? "",
    page: Math.max(1, finiteInteger(input.page, 1)),
    limit: Math.min(50, Math.max(1, finiteInteger(input.limit, 24))),
    selectedVersionId: input.selectedVersionId?.trim() ?? "",
  };
}

export async function loadToolkitLessonVersions(
  supabase: SupabaseClient,
  lesson: ToolkitLessonOption,
): Promise<{ lessons: ToolkitLessonOption[]; error: unknown }> {
  const { data, error } = await supabase
    .from("lesson_plan_versions")
    .select("id, lesson_plan_id, version_number")
    .eq("lesson_plan_id", lesson.id)
    .order("version_number", { ascending: false });
  if (error) return { lessons: [], error };
  return {
    lessons: (data ?? []).map((version) => ({
      id: lesson.id,
      title: lesson.title,
      current_version_id: version.id as string,
      version_number: version.version_number as number,
    })),
    error: null,
  };
}

export async function loadToolkitLessonPage(
  supabase: SupabaseClient,
  rawInput: ToolkitPageInput,
): Promise<{ lessons: ToolkitLessonOption[]; error: unknown; page: number; limit: number; hasMore: boolean }> {
  const input = normalizeToolkitPageInput(rawInput);
  const offset = (input.page - 1) * input.limit;
  let pageQuery = supabase
    .from("lesson_plans")
    .select("id, title, current_version_id, status")
    .eq("source_mode", "authored")
    // Slides/quizzes/worksheets derive from the v1/v2 schemas; lessons written
    // on a teacher's own sample form are not a supported source yet.
    .or("working_schema_version.is.null,working_schema_version.neq.lesson-plan-custom-v1")
    .order("updated_at", { ascending: false })
    .order("id", { ascending: false })
    .range(offset, offset + input.limit - 1);
  if (input.q) pageQuery = pageQuery.ilike("title", `%${input.q}%`);
  const { data, error } = await pageQuery;
  if (error) return { lessons: [], error, page: input.page, limit: input.limit, hasMore: false };

  const pageLessons = (data ?? []) as ToolkitLessonOption[];
  if (!input.selectedVersionId) {
    return { lessons: pageLessons, error: null, page: input.page, limit: input.limit, hasMore: pageLessons.length === input.limit };
  }

  const { data: selectedVersion, error: selectedVersionError } = await supabase
    .from("lesson_plan_versions")
    .select("id, lesson_plan_id, version_number")
    .eq("id", input.selectedVersionId)
    .maybeSingle();
  if (selectedVersionError) return { lessons: [], error: selectedVersionError, page: input.page, limit: input.limit, hasMore: false };
  if (!selectedVersion) {
    return { lessons: pageLessons, error: null, page: input.page, limit: input.limit, hasMore: pageLessons.length === input.limit };
  }

  const selectedLessonId = selectedVersion.lesson_plan_id as string;
  const pageLesson = pageLessons.find((lesson) => lesson.id === selectedLessonId);
  const selectedLessonResult = pageLesson
    ? { data: pageLesson, error: null }
    : await supabase.from("lesson_plans").select("id, title, current_version_id, status").eq("id", selectedLessonId).maybeSingle();
  if (selectedLessonResult.error) return { lessons: [], error: selectedLessonResult.error, page: input.page, limit: input.limit, hasMore: false };
  if (!selectedLessonResult.data) {
    return { lessons: pageLessons, error: null, page: input.page, limit: input.limit, hasMore: pageLessons.length === input.limit };
  }

  const versions = await loadToolkitLessonVersions(supabase, selectedLessonResult.data as ToolkitLessonOption);
  if (versions.error) return { lessons: [], error: versions.error, page: input.page, limit: input.limit, hasMore: false };
  const versionIds = new Set(versions.lessons.map((lesson) => lesson.current_version_id));
  return {
    lessons: [...versions.lessons, ...pageLessons.filter((lesson) => !versionIds.has(lesson.current_version_id))],
    error: null,
    page: input.page,
    limit: input.limit,
    hasMore: pageLessons.length === input.limit,
  };
}
