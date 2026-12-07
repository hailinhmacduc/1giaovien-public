import { NextResponse } from "next/server";
import { z } from "zod";
import { TIMETABLE_SESSIONS } from "@soanday/domain";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { countEntriesInPositions, replacePeriods } from "../../../../lib/timetable/mutations.js";
import { toPeriod } from "../../../../lib/timetable/serialize.js";
import { errorResponse, isResponse, requireUser } from "../../../../lib/timetable/http.js";

export const dynamic = "force-dynamic";

const HH_MM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "invalid_time");

const periodsSchema = z.object({
  periods: z.array(z.object({
    position: z.number().int().min(1).max(20),
    session: z.enum(TIMETABLE_SESSIONS),
    label: z.string().trim().min(1).max(40),
    startTime: HH_MM,
    endTime: HH_MM,
  }).refine((value) => value.endTime > value.startTime, { message: "invalid_time_range" })).min(1).max(20),
});

export async function GET() {
  const db = await createServerSupabase();
  const auth = await requireUser(db);
  if (isResponse(auth)) return auth;
  const result = await db.from("timetable_periods").select("*")
    .eq("owner_user_id", auth.userId).order("position", { ascending: true });
  if (result.error) return errorResponse(result.error, "GET periods");
  return NextResponse.json({ items: (result.data ?? []).map(toPeriod) });
}

/**
 * Rewrites the period set. Editing a period's label or times is always safe —
 * `replacePeriods` updates rows in place, so the entries pointing at them survive.
 *
 * REMOVING a period is not safe: `timetable_entries.period_id` cascades on
 * delete, so dropping period 8 destroys every lesson scheduled in period 8.
 * This route therefore refuses a destructive shrink until the caller has been
 * told the cost and sends it back as `confirmDrop`, so the teacher's own client
 * cannot delete a term's lessons by accident.
 */
export async function PUT(request: Request) {
  const db = await createServerSupabase();
  const auth = await requireUser(db);
  if (isResponse(auth)) return auth;
  const body = await request.json().catch(() => null);
  const parsed = periodsSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  const positions = new Set(parsed.data.periods.map((period) => period.position));
  if (positions.size !== parsed.data.periods.length) {
    return NextResponse.json({ error: "duplicate_position" }, { status: 400 });
  }

  const confirmDrop = (body as { confirmDrop?: unknown } | null)?.confirmDrop === true;

  try {
    const existing = await db.from("timetable_periods")
      .select("position").eq("owner_user_id", auth.userId);
    if (existing.error) throw existing.error;
    const dropped = (existing.data ?? [])
      .map((row) => Number((row as { position: unknown }).position))
      .filter((position) => !positions.has(position));

    if (dropped.length > 0 && !confirmDrop) {
      const affected = await countEntriesInPositions(db, auth.userId, dropped);
      // 409, not 400: the request is well-formed, the state is what refuses it.
      return NextResponse.json(
        { error: "drop_requires_confirmation", droppedPositions: dropped, affectedEntries: affected },
        { status: 409 },
      );
    }

    const result = await replacePeriods(db, auth.userId, parsed.data.periods);
    return NextResponse.json({ ok: true, removedPositions: result.removedPositions });
  } catch (error) {
    return errorResponse(error, "PUT periods");
  }
}
