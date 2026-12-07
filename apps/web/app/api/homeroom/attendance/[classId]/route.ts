import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { getAttendance, saveAttendanceBatch, reviewLeaveRequest } from "../../../../../lib/homeroom/attendance.js";
import { HomeroomValidationError } from "../../../../../lib/homeroom/errors.js";

/** GET ?date=YYYY-MM-DD&session=day|morning|afternoon|p1..p5 → roster + marks + leave requests. */
export async function GET(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const url = new URL(request.url);
  const date = url.searchParams.get("date") ?? new Date().toISOString().slice(0, 10);
  const sessionCode = url.searchParams.get("session") ?? "day";
  try {
    const day = await getAttendance(supabase, classId, date, sessionCode);
    return NextResponse.json(day);
  } catch (error) {
    console.error("GET attendance failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

/** POST {action:'save', date, session?, records} | {action:'review', requestId, decision}. */
export async function POST(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: { action?: string; date?: string; session?: string; records?: unknown[]; requestId?: string; decision?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  try {
    if (body.action === "review" && body.requestId && (body.decision === "approved" || body.decision === "rejected")) {
      await reviewLeaveRequest(supabase, user.id, body.requestId, body.decision);
      return NextResponse.json({ ok: true });
    }
    if (body.action === "save" && body.date && Array.isArray(body.records)) {
      const sessionId = await saveAttendanceBatch(supabase, classId, body.date, body.records as never, body.session ?? "day");
      return NextResponse.json({ sessionId }, { status: 201 });
    }
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  } catch (error) {
    if (error instanceof HomeroomValidationError) {
      return NextResponse.json({ error: "invalid_input", issues: error.issues }, { status: 400 });
    }
    console.error("POST attendance failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
