import { NextResponse } from "next/server";
import { z } from "zod";
import { MAX_PERIOD_SPAN } from "@soanday/domain";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { createEntry } from "../../../../lib/timetable/mutations.js";
import { errorResponse, isResponse, ISO_DATE_SCHEMA, requireUser } from "../../../../lib/timetable/http.js";

export const dynamic = "force-dynamic";

const createSchema = z.object({
  termId: z.string().uuid(),
  dayOfWeek: z.number().int().min(2).max(8),
  periodId: z.string().uuid(),
  periodSpan: z.number().int().min(1).max(MAX_PERIOD_SPAN).default(1),
  kind: z.enum(["lesson", "other", "homeroom", "exam", "tutoring", "review"]),
  title: z.string().trim().min(1).max(120),
  subjectId: z.string().uuid().nullish(),
  subjectLabel: z.string().trim().max(120).nullish(),
  classLabel: z.string().trim().max(60).nullish(),
  room: z.string().trim().max(60).nullish(),
  note: z.string().trim().max(1000).nullish(),
  effectiveFrom: ISO_DATE_SCHEMA,
  effectiveTo: ISO_DATE_SCHEMA,
}).refine((value) => value.effectiveTo >= value.effectiveFrom, { message: "invalid_range" });

export async function POST(request: Request) {
  const db = await createServerSupabase();
  const auth = await requireUser(db);
  if (isResponse(auth)) return auth;

  const parsed = createSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  try {
    // termId/periodId thuộc giáo viên khác sẽ bị trigger 0138 chặn ở tầng DB,
    // errorResponse dịch thành 403 chứ không rò rỉ chi tiết Postgres.
    const id = await createEntry(db, auth.userId, parsed.data);
    return NextResponse.json({ id }, { status: 201 });
  } catch (error) {
    return errorResponse(error, "POST entries");
  }
}
