import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { loadActivityStats, parseActivityRange } from "../../../../lib/dashboard/activity-stats.js";

/**
 * "Thống kê hoạt động" for the signed-in teacher. Split out of /api/dashboard
 * because the card refetches on its own when the teacher changes the range,
 * and the overview should not be reloaded for that.
 */
export async function GET(request: Request) {
  const supabase = await createServerSupabase();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError) {
    console.error("GET /api/dashboard/activity failed to authenticate", authError);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const days = parseActivityRange(new URL(request.url).searchParams.get("days"));
  try {
    return NextResponse.json(await loadActivityStats(supabase, user.id, days));
  } catch (error) {
    console.error("GET /api/dashboard/activity failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
