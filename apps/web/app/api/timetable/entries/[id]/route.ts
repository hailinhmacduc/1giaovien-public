import { NextResponse } from "next/server";
import { z } from "zod";
import { MAX_PERIOD_SPAN, planEntryDelete, planEntryEdit } from "@soanday/domain";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { loadEntry, loadOverrideForOccurrence } from "../../../../../lib/timetable/queries.js";
import { applyEntryWritePlan } from "../../../../../lib/timetable/mutations.js";
import { errorResponse, isResponse, ISO_DATE_SCHEMA, requireUser } from "../../../../../lib/timetable/http.js";
import { readScopeAndDate } from "../../../../../lib/timetable/entry-scope.js";

export const dynamic = "force-dynamic";

const patchSchema = z.object({
  dayOfWeek: z.number().int().min(2).max(8).optional(),
  periodId: z.string().uuid().optional(),
  // Không phải trường chỉ-của-mẫu như periodId: ngoại lệ một buổi cũng có cột
  // period_span, nên "chỉ buổi này học 2 tiết" đi được với scope=one.
  periodSpan: z.number().int().min(1).max(MAX_PERIOD_SPAN).optional(),
  kind: z.enum(["lesson", "other", "homeroom", "exam", "tutoring", "review"]).optional(),
  title: z.string().trim().min(1).max(120).optional(),
  subjectId: z.string().uuid().nullish(),
  subjectLabel: z.string().trim().max(120).nullish(),
  classLabel: z.string().trim().max(60).nullish(),
  room: z.string().trim().max(60).nullish(),
  note: z.string().trim().max(1000).nullish(),
  movedToDate: ISO_DATE_SCHEMA.optional(),
  movedToPeriodId: z.string().uuid().optional(),
}).strict();

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = await createServerSupabase();
  const auth = await requireUser(db);
  if (isResponse(auth)) return auth;

  const query = readScopeAndDate(request);
  if (!query) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  // movedTo* chỉ có nghĩa với một buổi; áp cho cả mẫu sẽ dời sai hàng loạt.
  const isMove = parsed.data.movedToDate !== undefined || parsed.data.movedToPeriodId !== undefined;
  if (isMove && query.scope !== "one") {
    return NextResponse.json({ error: "move_requires_scope_one" }, { status: 400 });
  }
  // F2: dayOfWeek/periodId only exist on timetable_entries, not on an
  // override row — scope=one writes an override, so these have nowhere to
  // go. Reject at the boundary instead of letting PostgREST's PGRST204
  // ("unknown column") fall through errorResponse as a 500.
  const touchesEntryOnlyFields = parsed.data.dayOfWeek !== undefined || parsed.data.periodId !== undefined;
  if (touchesEntryOnlyFields && query.scope === "one") {
    return NextResponse.json({ error: "day_or_period_requires_scope_not_one" }, { status: 400 });
  }

  try {
    const entry = await loadEntry(db, auth.userId, id);
    if (!entry) return NextResponse.json({ error: "not_found" }, { status: 404 });
    // Only scope="one" ever consults this (see planEntryEdit's F1 branch), so
    // skip the extra query for "future"/"all" where it would be thrown away.
    const existingOverride = query.scope === "one"
      ? await loadOverrideForOccurrence(db, auth.userId, id, query.date)
      : null;
    const ops = planEntryEdit({ entry, scope: query.scope, date: query.date, patch: parsed.data, existingOverride });
    await applyEntryWritePlan(db, auth.userId, entry, ops);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error, "PATCH entry");
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = await createServerSupabase();
  const auth = await requireUser(db);
  if (isResponse(auth)) return auth;

  const query = readScopeAndDate(request);
  if (!query) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  try {
    const entry = await loadEntry(db, auth.userId, id);
    if (!entry) return NextResponse.json({ error: "not_found" }, { status: 404 });
    const ops = planEntryDelete({ entry, scope: query.scope, date: query.date });
    await applyEntryWritePlan(db, auth.userId, entry, ops);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error, "DELETE entry");
  }
}
