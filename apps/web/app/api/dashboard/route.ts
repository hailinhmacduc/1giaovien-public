import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../lib/supabase/server.js";
import { getAccountEntitlement } from "../../../lib/licensing/account-entitlement.js";

/** Vietnamese given name = last whitespace-separated token of the full name. */
function firstNameOf(fullName: string | null | undefined): string {
  const trimmed = (fullName ?? "").trim();
  if (!trimmed) return "bạn";
  const parts = trimmed.split(/\s+/);
  return parts[parts.length - 1] ?? "bạn";
}

/**
 * Dashboard BFF. Every query uses the request-bound Supabase client so the
 * existing RLS policies, rather than a browser cache, remain authoritative.
 */
export async function GET() {
  const supabase = await createServerSupabase();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError) {
    console.error("GET /api/dashboard failed to authenticate", authError);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  try {
    if (!(await getAccountEntitlement(user.id)).hasAccess) {
      return NextResponse.json({ error: "subscription_required" }, { status: 402 });
    }
  } catch (error) {
    console.error("GET /api/dashboard failed to resolve entitlement", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }

  const [
    { data: educationLevels, error: educationLevelsError },
    { data: grades, error: gradesError },
    { data: subjects, error: subjectsError },
    { data: recentLessons, error: recentLessonsError },
    { count: totalLessons, error: totalLessonsError },
    { data: profile, error: profileError },
  ] = await Promise.all([
    supabase.from("education_levels").select("code, name_vi"),
    supabase.from("grades").select("id, education_level_code, name_vi").order("id"),
    supabase.from("subjects").select("id, name_vi").order("name_vi"),
    supabase.from("lesson_plans").select("id, title, status, updated_at").eq("source_mode", "authored").order("updated_at", { ascending: false }).limit(5),
    supabase.from("lesson_plans").select("id", { count: "exact", head: true }).eq("source_mode", "authored"),
    supabase.from("teacher_profiles").select("full_name, gender").eq("user_id", user.id).maybeSingle(),
  ]);

  const gender = profile?.gender === "male" || profile?.gender === "female" || profile?.gender === "other" ? profile.gender : null;

  if (educationLevelsError || gradesError || subjectsError || profileError) {
    console.error("GET /api/dashboard failed to load required data", { educationLevelsError, gradesError, subjectsError, profileError });
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }

  return NextResponse.json({
    greetingName: firstNameOf(profile?.full_name),
    gender,
    educationLevels: educationLevels ?? [],
    grades: grades ?? [],
    subjects: subjects ?? [],
    recentLessons: recentLessons ?? [],
    recentLessonsError: Boolean(recentLessonsError),
    totalLessons: totalLessons ?? 0,
    totalLessonsError: Boolean(totalLessonsError),
  });
}
