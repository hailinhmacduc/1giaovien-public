import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../../../lib/supabase/server.js";
import { reverseEvent } from "../../../../../../../lib/homeroom/events.js";

/** Reverses a ledger event with an audited correction record (docs/05 §2). */
export async function POST(request: Request, { params }: { params: Promise<{ classId: string; eventId: string }> }) {
  const { eventId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let reason = "Hoàn tác";
  try {
    const body = await request.json();
    if (typeof body?.reason === "string" && body.reason.trim()) reason = body.reason.trim();
  } catch {
    // reason optional
  }
  try {
    const id = await reverseEvent(supabase, eventId, reason);
    return NextResponse.json({ id }, { status: 201 });
  } catch (error) {
    console.error("POST reverse event failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
