import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../lib/supabase/service.js";
import { loadTeachingSuggestions } from "../../../../lib/dashboard/teaching-suggestions.js";

/**
 * "Gợi ý bài dạy" for the dashboard sidebar: the SGK lessons of the subject +
 * grade this teacher actually teaches. Split out of /api/dashboard so the main
 * overview never waits on the textbook catalog.
 */
export async function GET() {
  const supabase = await createServerSupabase();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError) {
    console.error("GET /api/dashboard/suggestions failed to authenticate", authError);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  try {
    const result = await loadTeachingSuggestions(supabase, createServiceSupabase(), user.id);
    return NextResponse.json(result);
  } catch (error) {
    console.error("GET /api/dashboard/suggestions failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
