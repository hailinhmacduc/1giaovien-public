import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { loadToolkitLessonPage } from "../../../../lib/toolkit/load-toolkit-lessons.js";

function optionalNumber(value: string | null) {
  if (!value) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export async function GET(request: Request) {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const params = new URL(request.url).searchParams;
  try {
    const result = await loadToolkitLessonPage(supabase, {
      q: params.get("q") ?? undefined,
      page: optionalNumber(params.get("page")),
      limit: optionalNumber(params.get("limit")),
      selectedVersionId: params.get("selectedVersionId") ?? undefined,
    });
    if (result.error) throw result.error;
    return NextResponse.json({ lessons: result.lessons, page: result.page, limit: result.limit, hasMore: result.hasMore });
  } catch (error) {
    console.error("GET /api/toolkit/lessons failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
