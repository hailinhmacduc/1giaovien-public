import { ToolkitSourceBoundary } from "../../../../components/toolkit/toolkit-source-boundary.js";
import { createServerSupabase } from "../../../../lib/supabase/server.js";

export default async function SlidesToolkitPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const versionId = typeof params.versionId === "string" ? params.versionId : undefined;
  const supabase = await createServerSupabase();
  const [{ data: grades }, { data: subjects }] = await Promise.all([
    supabase.from("grades").select("id, name_vi").order("id"),
    supabase.from("subjects").select("id, name_vi").order("name_vi"),
  ]);
  return <ToolkitSourceBoundary
    kind="slide"
    initialVersionId={versionId}
    sourceGrades={grades ?? []}
    sourceSubjects={subjects ?? []}
  />;
}
