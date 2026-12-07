import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { loadTimetableWeek } from "../../../../lib/timetable/queries.js";
import { buildWeekPdfContent } from "../../../../lib/timetable/pdf-content.js";
import { renderWeekPdf } from "../../../../lib/timetable/pdf-render.js";
import { loadTimetableFonts } from "../../../../lib/timetable/fonts.js";
import { errorResponse, isResponse, requireUser, todayInVietnam, weekStartFromQuery } from "../../../../lib/timetable/http.js";

export const dynamic = "force-dynamic";

/** ASCII-only slug for the plain `filename=` fallback — the accented name
 *  goes only in `filename*` (RFC 5987); some clients mangle a raw UTF-8
 *  `filename=` instead of reading `filename*`. */
function asciiFilename(weekNumber: number, year: string): string {
  return `thoi-khoa-bieu-tuan-${weekNumber}-${year}.pdf`;
}

function contentDisposition(weekNumber: number, weekStart: string): string {
  const year = weekStart.slice(0, 4);
  const utf8Name = `Thời khoá biểu - Tuần ${weekNumber} (${year}).pdf`;
  return `attachment; filename="${asciiFilename(weekNumber, year)}"; filename*=UTF-8''${encodeURIComponent(utf8Name)}`;
}

/**
 * One week's timetable grid as a printable PDF — a synchronous download,
 * not a queued job: one week's grid is small enough that generating it
 * inline beats round-tripping through Redis/the worker for an instant
 * download. Honours the same `?term=&week=&class=&subject=` filters the
 * grid screen itself reads (see `apps/web/app/api/timetable/route.ts`), so
 * what a teacher downloads matches what they were looking at.
 */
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

    const content = buildWeekPdfContent({ term: view.term, periods: view.periods, grid: view.grid });
    const fonts = loadTimetableFonts();
    const bytes = await renderWeekPdf(content, fonts);

    // Buffer, not the raw Uint8Array pdf-lib returns: under this repo's
    // TS/@types/node combination, `Uint8Array<ArrayBufferLike>` (what
    // `.save()` returns) doesn't structurally satisfy `BodyInit`'s
    // `Uint8Array<ArrayBuffer>` — Buffer's own type declaration does.
    return new NextResponse(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": contentDisposition(view.grid.weekNumber, view.grid.weekStart),
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return errorResponse(error, "GET /api/timetable/pdf");
  }
}
