import { NextResponse } from "next/server";
import { z } from "zod";
import { planTimetableImport } from "@soanday/domain";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { loadTimetableImportContext } from "../../../../../lib/timetable/queries.js";
import { ImportWorkbookError, readImportWorkbook } from "../../../../../lib/timetable/import-workbook.js";
import { errorResponse, isResponse, requireUser } from "../../../../../lib/timetable/http.js";

export const dynamic = "force-dynamic";

/** Một tuần mẫu tối đa vài trăm dòng; quá 1 MB thì chắc chắn không phải file đó. */
const MAX_UPLOAD_BYTES = 1024 * 1024;

const termIdSchema = z.string().uuid();

/**
 * Reads the uploaded workbook and returns the plan **without writing anything**.
 *
 * Also returns the raw rows it parsed, because the commit step takes those
 * rows back and re-runs the planner itself rather than trusting the plan —
 * see `../commit/route.ts`.
 */
export async function POST(request: Request) {
  const db = await createServerSupabase();
  const auth = await requireUser(db);
  if (isResponse(auth)) return auth;

  const form = await request.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "missing_file" }, { status: 400 });
  if (file.size > MAX_UPLOAD_BYTES) {
    return NextResponse.json({ error: "file_too_large" }, { status: 400 });
  }
  // Đuôi tên file, không phải `file.type`: trình duyệt báo mime rất tuỳ hứng
  // (thường là chuỗi rỗng, hoặc application/octet-stream) nên tin nó thì file
  // đúng cũng bị từ chối.
  if (!file.name.toLowerCase().endsWith(".xlsx")) {
    return NextResponse.json({ error: "unsupported_type" }, { status: 400 });
  }

  const termId = termIdSchema.safeParse(form.get("termId"));
  if (!termId.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  try {
    const context = await loadTimetableImportContext(db, auth.userId, termId.data);
    if (!context) return NextResponse.json({ error: "term_not_found" }, { status: 404 });

    const rows = readImportWorkbook(await file.arrayBuffer());
    const plan = planTimetableImport({ rows, periods: context.periods, existing: context.existing });
    return NextResponse.json({ plan, rows });
  } catch (error) {
    if (error instanceof ImportWorkbookError) {
      return NextResponse.json({ error: error.code }, { status: 400 });
    }
    return errorResponse(error, "POST /api/timetable/import/preview");
  }
}
