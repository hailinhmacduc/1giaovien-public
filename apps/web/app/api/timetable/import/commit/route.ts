import { NextResponse } from "next/server";
import { z } from "zod";
import { planTimetableImport, type ImportRawRow } from "@soanday/domain";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { loadTimetableImportContext } from "../../../../../lib/timetable/queries.js";
import { createEntry, deleteEntriesByIds } from "../../../../../lib/timetable/mutations.js";
import { IMPORT_MAX_ROWS } from "../../../../../lib/timetable/import-workbook.js";
import { errorResponse, isResponse, requireUser } from "../../../../../lib/timetable/http.js";

export const dynamic = "force-dynamic";

/** Ô nào cũng có thể dài; chặn ở đây chỉ để một yêu cầu hỏng không nuốt hết bộ nhớ. */
const cellSchema = z.string().max(2000);

const rawRowSchema = z.object({
  rowNumber: z.number().int().min(1).max(100000),
  day: cellSchema,
  period: cellSchema,
  kind: cellSchema,
  title: cellSchema,
  subjectLabel: cellSchema,
  classLabel: cellSchema,
  room: cellSchema,
  note: cellSchema,
});

const commitSchema = z.object({
  termId: z.string().uuid(),
  rows: z.array(rawRowSchema).max(IMPORT_MAX_ROWS),
  overwriteRowNumbers: z.array(z.number().int()).max(IMPORT_MAX_ROWS).default([]),
});

/**
 * Writes the import.
 *
 * **This route does not trust the plan the browser computed.** It takes the
 * raw rows back and re-runs `planTimetableImport` against periods and
 * existing entries read fresh from the database under this user's own id.
 * The client's only say is `overwriteRowNumbers` — "these clashing rows may
 * replace what is there". So there is no state to keep between the preview
 * and the commit, and a crafted request cannot invent a `periodId`, aim a
 * write at another teacher's slot, or turn an error row into a written one.
 */
export async function POST(request: Request) {
  const db = await createServerSupabase();
  const auth = await requireUser(db);
  if (isResponse(auth)) return auth;

  const parsed = commitSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  try {
    const context = await loadTimetableImportContext(db, auth.userId, parsed.data.termId);
    if (!context) return NextResponse.json({ error: "term_not_found" }, { status: 404 });

    const plan = planTimetableImport({
      rows: parsed.data.rows as ImportRawRow[],
      periods: context.periods,
      existing: context.existing,
    });
    const overwrite = new Set(parsed.data.overwriteRowNumbers);

    let created = 0;
    let overwritten = 0;
    let skipped = 0;
    let errors = 0;

    for (const row of plan.rows) {
      if (row.status === "error" || !row.resolved) { errors += 1; continue; }
      if (row.status === "conflict") {
        if (row.conflictsWith.length === 0 || !overwrite.has(row.rowNumber)) { skipped += 1; continue; }
        // Xoá MỌI tiết đang chiếm ô đó, không chỉ tiết đầu tiên: lược đồ cho
        // phép nhiều tiết cùng một ô, và "đè lên" mà để sót một tiết cũ nằm
        // cạnh tiết vừa nhập thì tệ hơn là không đè.
        //
        // Xoá rồi tạo lại, chứ không cập nhật tại chỗ: ngoại lệ của tiết cũ
        // (buổi nghỉ, buổi dời) sẽ theo ON DELETE CASCADE mà đi — xem
        // deleteEntriesByIds, đó là chủ ý.
        await deleteEntriesByIds(db, auth.userId, row.conflictsWith.map((entry) => entry.entryId));
        await writeRow(db, auth.userId, context.term, row.resolved);
        // Đếm theo DÒNG NHẬP, không theo số tiết bị xoá: "đè 1 tiết" khi một
        // dòng thay chỗ hai tiết cũ là đúng nghĩa với giáo viên.
        overwritten += 1;
        continue;
      }
      await writeRow(db, auth.userId, context.term, row.resolved);
      created += 1;
    }

    return NextResponse.json({ created, overwritten, skipped, errors });
  } catch (error) {
    return errorResponse(error, "POST /api/timetable/import/commit");
  }
}

/** Một dòng = một mẫu lặp hằng tuần, hiệu lực trọn học kỳ đã chọn. */
async function writeRow(
  db: Awaited<ReturnType<typeof createServerSupabase>>,
  userId: string,
  term: { id: string; startDate: string; endDate: string },
  resolved: NonNullable<import("@soanday/domain").ImportPlanRow["resolved"]>,
): Promise<void> {
  await createEntry(db, userId, {
    termId: term.id,
    dayOfWeek: resolved.dayOfWeek,
    periodId: resolved.periodId,
    kind: resolved.kind,
    title: resolved.title,
    subjectLabel: resolved.subjectLabel,
    classLabel: resolved.classLabel,
    room: resolved.room,
    note: resolved.note,
    effectiveFrom: term.startDate,
    effectiveTo: term.endDate,
  });
}
