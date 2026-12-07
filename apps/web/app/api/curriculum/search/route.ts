import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../lib/supabase/server.js";

/**
 * Catalog lookup for the wizard's "Nguồn" step — curriculum_outcomes has no
 * RLS (it's global reference data, same as subjects/grades), so this just
 * filters by grade + subject.
 */
export async function GET(request: Request) {
  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const gradeParam = searchParams.get("grade");
  const subjectId = searchParams.get("subjectId");
  const gradeId = gradeParam !== null ? Number(gradeParam) : NaN;

  if (!gradeParam || !Number.isInteger(gradeId) || !subjectId) {
    return NextResponse.json({ error: "invalid_query" }, { status: 400 });
  }

  const { data, error } = await supabase
    .from("curriculum_outcomes")
    .select("id, grade_id, subject_id, code, text_vi, tags")
    .eq("grade_id", gradeId)
    .eq("subject_id", subjectId)
    .order("code");

  if (error) {
    console.error("GET /api/curriculum/search failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }

  return NextResponse.json({ items: data ?? [] });
}
