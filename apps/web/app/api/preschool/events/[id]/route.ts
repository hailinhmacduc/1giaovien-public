import { NextResponse } from "next/server";
import { z } from "zod";
import { boundedJson, eventDto, preschoolAccess } from "../../../../../lib/preschool/api.js";
import { calendarEventInputSchema } from "../../../../../lib/preschool/events.js";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const access = await preschoolAccess(); if (access.response) return access.response;
    const { id } = await context.params;
    const parsed = z.object({ revision: z.number().int().positive(), event: calendarEventInputSchema }).strict().safeParse(await boundedJson(request));
    if (!z.string().uuid().safeParse(id).success || !parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    const e = parsed.data.event;
    const { data, error } = await access.db.from("preschool_calendar_events").update({ title: e.title, age_group: e.ageGroup, event_type: e.type, event_date: e.eventDate, start_time: e.startTime, end_time: e.endTime, location: e.location || null, notes: e.notes || null, color: e.color }).eq("id", id).eq("user_id", access.user.id).eq("revision", parsed.data.revision).select("*").maybeSingle();
    if (error) throw error;
    if (!data) return NextResponse.json({ error: "revision_conflict" }, { status: 409 });
    return NextResponse.json({ event: eventDto(data) });
  } catch (error) { return NextResponse.json({ error: "preschool_event_save_failed" }, { status: error instanceof SyntaxError || (error instanceof Error && ["too_large", "invalid_json"].includes(error.message)) ? 400 : 500 }); }
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const access = await preschoolAccess(); if (access.response) return access.response;
    const { id } = await context.params;
    const parsed = z.object({ revision: z.number().int().positive() }).strict().safeParse(await boundedJson(request));
    if (!z.string().uuid().safeParse(id).success || !parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    const { data, error } = await access.db.from("preschool_calendar_events").delete().eq("id", id).eq("user_id", access.user.id).eq("revision", parsed.data.revision).select("id").maybeSingle();
    if (error) throw error;
    if (!data) return NextResponse.json({ error: "revision_conflict" }, { status: 409 });
    return NextResponse.json({ deleted: true });
  } catch (error) { return NextResponse.json({ error: "preschool_event_delete_failed" }, { status: error instanceof SyntaxError || (error instanceof Error && ["too_large", "invalid_json"].includes(error.message)) ? 400 : 500 }); }
}
