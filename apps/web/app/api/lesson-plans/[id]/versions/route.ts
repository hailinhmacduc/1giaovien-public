import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";

/**
 * Lists a lesson plan's immutable versions, newest first. Auth + membership
 * is enforced by the session-bound (RLS) client — a lesson row outside the
 * caller's organization is invisible, so this returns 404 rather than
 * distinguishing "doesn't exist" from "not your org" (same pattern as the
 * other lesson-plan routes). The version listing itself is scoped by the
 * `lpv_read` RLS policy the same way.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: lessonPlanId } = await params;

  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { data: lesson, error: lessonError } = await supabase
    .from("lesson_plans")
    .select("id")
    .eq("id", lessonPlanId)
    .maybeSingle();
  if (lessonError) {
    console.error("GET /api/lesson-plans/[id]/versions failed to load lesson", lessonError);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  if (!lesson) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const { data: versions, error: versionsError } = await supabase
    .from("lesson_plan_versions")
    .select("id, version_number, created_at")
    .eq("lesson_plan_id", lessonPlanId)
    .order("version_number", { ascending: false });
  if (versionsError) {
    console.error("GET /api/lesson-plans/[id]/versions failed to load versions", versionsError);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }

  return NextResponse.json({ versions: versions ?? [] });
}
