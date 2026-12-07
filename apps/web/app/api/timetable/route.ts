import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../lib/supabase/server.js";
import { loadTimetableWeek } from "../../../lib/timetable/queries.js";
import { errorResponse, isResponse, requireUser, todayInVietnam, weekStartFromQuery } from "../../../lib/timetable/http.js";

export const dynamic = "force-dynamic";

/** One week of the grid: `?term=&week=&class=&subject=`. */
export async function GET(request: Request) {
  const db = await createServerSupabase();
  const auth = await requireUser(db);
  if (isResponse(auth)) return auth;

  const url = new URL(request.url);
  const today = todayInVietnam();

  try {
    const view = await loadTimetableWeek(db, auth.userId, {
      termId: url.searchParams.get("term") ?? undefined,
      weekStart: weekStartFromQuery(url.searchParams.get("week"), today),
      today,
      filters: {
        classLabel: url.searchParams.get("class"),
        subjectLabel: url.searchParams.get("subject"),
      },
    });
    return NextResponse.json({ ...view, today });
  } catch (error) {
    return errorResponse(error, "GET /api/timetable");
  }
}
