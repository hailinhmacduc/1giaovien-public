import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../../lib/supabase/server.js";
import { recordEvent, listEvents } from "../../../../../../lib/homeroom/events.js";

/**
 * Monthly student comment. Persisted on the shared ledger as a
 * category='comment' event so it is auditable and shows on the student timeline
 * (docs/04 Screen 07). AI never writes here — the teacher POSTs the final text.
 */
export async function GET(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const studentId = new URL(request.url).searchParams.get("student") ?? undefined;
  try {
    const items = await listEvents(supabase, classId, { studentId, limit: 100 });
    return NextResponse.json({ items });
  } catch (error) {
    console.error("GET development timeline failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let body: { studentId?: string; month?: string; text?: string; aiGenerated?: boolean };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  if (!body.studentId || !body.text?.trim()) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  try {
    const id = await recordEvent(supabase, {
      class_id: classId,
      category: "comment",
      subtype: "monthly",
      target_scope: "student",
      student_id: body.studentId,
      description: body.text.trim(),
    });
    return NextResponse.json({ id }, { status: 201 });
  } catch (error) {
    console.error("POST monthly comment failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
