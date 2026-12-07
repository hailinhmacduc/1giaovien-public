import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { listEvents, recordEvent, type RecordEventInput } from "../../../../../lib/homeroom/events.js";

/** Lists ledger events for a class (optional ?student=&group=&category=&since=). */
export async function GET(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const url = new URL(request.url);
  try {
    const items = await listEvents(supabase, classId, {
      studentId: url.searchParams.get("student") ?? undefined,
      groupId: url.searchParams.get("group") ?? undefined,
      category: url.searchParams.get("category") ?? undefined,
      since: url.searchParams.get("since") ?? undefined,
    });
    return NextResponse.json({ items });
  } catch (error) {
    console.error("GET events failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

/** Records a homeroom event (achievement/violation/competition/etc.). */
export async function POST(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let body: Partial<RecordEventInput>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  if (!body.category || !body.target_scope) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  try {
    const id = await recordEvent(supabase, { ...body, class_id: classId } as RecordEventInput);
    return NextResponse.json({ id }, { status: 201 });
  } catch (error) {
    console.error("POST events failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
