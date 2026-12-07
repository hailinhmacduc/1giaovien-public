import { createServerSupabase } from "../../../lib/supabase/server.js";
import { LessonTemplateQueryError, normalizeLessonTemplateQuery } from "@soanday/domain";
import { LessonTemplateLibraryPage } from "../../../components/templates/library-page.js";
import { applyDefaultLibraryLevel } from "../../../lib/settings/teaching-levels.js";

export default async function TemplatesPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await createServerSupabase();
  const { data: { user } } = await session.auth.getUser();
  if (!user) return null;

  // Honour the filters already in the URL so a refreshed or shared link keeps them.
  const resolved = (await searchParams) ?? {};
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(resolved)) {
    const single = Array.isArray(value) ? value[0] : value;
    if (single !== undefined) params.set(key, single);
  }

  // With no filter of their own, open the library on the level the teacher
  // actually teaches ("Cấp dạy học") instead of every grade at once. A failed
  // profile read only costs that default.
  const { data: profile } = await session.from("teacher_profiles").select("levels").maybeSingle();
  applyDefaultLibraryLevel(params, (profile as { levels: string[] | null } | null)?.levels ?? []);

  let initialQuery;
  try {
    initialQuery = normalizeLessonTemplateQuery(params);
  } catch (error) {
    if (!(error instanceof LessonTemplateQueryError)) throw error;
    initialQuery = normalizeLessonTemplateQuery(null);
  }

  return <LessonTemplateLibraryPage initialQuery={initialQuery} />;
}
