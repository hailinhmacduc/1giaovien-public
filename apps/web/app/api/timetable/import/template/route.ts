import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { ensureTimetableBootstrap } from "../../../../../lib/timetable/defaults.js";
import { buildImportTemplate } from "../../../../../lib/timetable/import-workbook.js";
import { toTerm } from "../../../../../lib/timetable/serialize.js";
import { errorResponse, isResponse, requireUser, todayInVietnam } from "../../../../../lib/timetable/http.js";

export const dynamic = "force-dynamic";

/** ASCII-only fallback name — some clients mangle a raw UTF-8 `filename=` instead of reading `filename*`. */
const ASCII_FILENAME = "mau-thoi-khoa-bieu.xlsx";

function contentDisposition(termName: string | null): string {
  const utf8Name = termName
    ? `Mẫu thời khoá biểu - ${termName}.xlsx`
    : "Mẫu thời khoá biểu.xlsx";
  return `attachment; filename="${ASCII_FILENAME}"; filename*=UTF-8''${encodeURIComponent(utf8Name)}`;
}

/**
 * The blank workbook a teacher fills in before uploading.
 *
 * Built per teacher rather than served as a static file, because the example
 * rows and the guidance sheet quote the teacher's OWN period labels — a
 * teacher who renamed their periods would otherwise download a template whose
 * every example row fails to import.
 *
 * `?term=` only names the download; the period set is per teacher, not per
 * term, so an unknown term is not an error — it just falls back to the plain
 * filename rather than refusing a file that would have been correct anyway.
 */
export async function GET(request: Request) {
  const db = await createServerSupabase();
  const auth = await requireUser(db);
  if (isResponse(auth)) return auth;

  const termId = new URL(request.url).searchParams.get("term");

  try {
    const { periods } = await ensureTimetableBootstrap(db, auth.userId, todayInVietnam());

    let termName: string | null = null;
    if (termId) {
      const termRow = await db.from("timetable_terms").select("*")
        .eq("owner_user_id", auth.userId).eq("id", termId).maybeSingle();
      if (!termRow.error && termRow.data) termName = toTerm(termRow.data).name;
    }

    // Buffer, not the raw Uint8Array: under this repo's TS/@types/node pair,
    // `Uint8Array<ArrayBufferLike>` does not structurally satisfy `BodyInit`
    // (same reason as apps/web/app/api/timetable/pdf/route.ts).
    return new NextResponse(Buffer.from(buildImportTemplate(periods)), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": contentDisposition(termName),
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return errorResponse(error, "GET /api/timetable/import/template");
  }
}
