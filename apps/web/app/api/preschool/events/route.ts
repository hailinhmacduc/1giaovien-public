import { NextResponse } from "next/server";
import { z } from "zod";
import { boundedJson, eventDto, preschoolAccess } from "../../../../lib/preschool/api.js";
import { calendarEventInputSchema } from "../../../../lib/preschool/events.js";
import { dateSchema } from "../../../../lib/preschool/plans.js";
import { ageGroupSchema } from "../../../../lib/preschool/workspace.js";

export async function GET(request: Request) {
  try {
    const access = await preschoolAccess();
    if (access.response) return access.response;
    const params = new URL(request.url).searchParams;
    const from = params.get("from"); const to = params.get("to");
    if (!from || !to || !dateSchema.safeParse(from).success || !dateSchema.safeParse(to).success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    const span = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
    if (span < 0 || span > 41) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    let query = access.db.from("preschool_calendar_events").select("*").eq("user_id", access.user.id).gte("event_date", from).lte("event_date", to);
    if (params.get("age")) {
      const age = ageGroupSchema.safeParse(params.get("age"));
      if (!age.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
      query = query.eq("age_group", age.data);
    }
    const { data, error } = await query.order("event_date", { ascending: true }).order("start_time", { ascending: true, nullsFirst: false }).order("id").range(0, 199);
    if (error) throw error;
    return NextResponse.json({ events: (data ?? []).map(eventDto) });
  } catch { return NextResponse.json({ error: "preschool_events_load_failed" }, { status: 500 }); }
}

export async function POST(request: Request) {
  try {
    const access = await preschoolAccess();
    if (access.response) return access.response;
    const parsed = z.object({ id: z.string().uuid(), event: calendarEventInputSchema }).strict().safeParse(await boundedJson(request));
    if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    const e = parsed.data.event;
    const { error } = await access.db.from("preschool_calendar_events").upsert({ id: parsed.data.id, user_id: access.user.id, title: e.title, age_group: e.ageGroup, event_type: e.type, event_date: e.eventDate, start_time: e.startTime, end_time: e.endTime, location: e.location || null, notes: e.notes || null, color: e.color }, { onConflict: "id", ignoreDuplicates: true });
    if (error) throw error;
    const result = await access.db.from("preschool_calendar_events").select("*").eq("id", parsed.data.id).eq("user_id", access.user.id).single();
    if (result.error) throw result.error;
    return NextResponse.json({ event: eventDto(result.data) }, { status: 201 });
  } catch (error) { return NextResponse.json({ error: "preschool_event_save_failed" }, { status: error instanceof SyntaxError || (error instanceof Error && ["too_large", "invalid_json"].includes(error.message)) ? 400 : 500 }); }
}
