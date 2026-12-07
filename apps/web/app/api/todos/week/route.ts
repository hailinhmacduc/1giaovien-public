import { NextResponse } from "next/server";
import { addIsoDays } from "@soanday/domain";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { errorResponse, isResponse, requireUser, todayInVietnam, weekStartFromQuery } from "../../../../lib/timetable/http.js";
import { loadTimetableBlock, toSession } from "../../../../lib/dashboard/today.js";
import type { DashboardSession } from "../../../../lib/dashboard/today-model.js";

export const dynamic = "force-dynamic";

/** Lưới TKB một tuần cho kiểu xem "Theo thời khoá biểu" của trang Việc cần làm. `?week=YYYY-MM-DD`. */
export async function GET(request: Request) {
  const db = await createServerSupabase();
  const auth = await requireUser(db);
  if (isResponse(auth)) return auth;

  const today = todayInVietnam();
  const weekStart = weekStartFromQuery(new URL(request.url).searchParams.get("week"), today);
  try {
    const block = await loadTimetableBlock(db, auth.userId, weekStart);
    const weekEnd = addIsoDays(weekStart, 6);
    const sessions = block.cells
      .map((cell) => toSession(cell, block.periods))
      .filter((session): session is DashboardSession => session !== null && session.date >= weekStart && session.date <= weekEnd);
    return NextResponse.json({ today, weekStart, periods: block.periods, sessions, hasTimetable: block.hasTimetable });
  } catch (error) {
    return errorResponse(error, "GET /api/todos/week");
  }
}
