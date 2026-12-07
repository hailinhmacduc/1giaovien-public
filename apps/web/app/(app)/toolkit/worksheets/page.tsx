import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { ToolkitSourceBoundary } from "../../../../components/toolkit/toolkit-source-boundary.js";

export default async function WorksheetsToolkitPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const supabase = await createServerSupabase();
  const [{ data: grades }, { data: subjects }] = await Promise.all([
    supabase.from("grades").select("id, name_vi").order("id"),
    supabase.from("subjects").select("id, name_vi").order("name_vi"),
  ]);
  return <ToolkitSourceBoundary kind="worksheet" sourceGrades={grades ?? []} sourceSubjects={subjects ?? []} initialVersionId={typeof params.versionId === "string" ? params.versionId : undefined} />;
}
