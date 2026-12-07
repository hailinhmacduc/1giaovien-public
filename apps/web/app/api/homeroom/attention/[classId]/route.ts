import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { listAttentionCases, recalculateStudentRisk } from "../../../../../lib/homeroom/risk-engine.js";

/** Lists open attention cases (ranked by risk). ?all=1 includes resolved. */
export async function GET(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const includeResolved = new URL(request.url).searchParams.get("all") === "1";
  try {
    const items = await listAttentionCases(supabase, classId, includeResolved);
    return NextResponse.json({ items });
  } catch (error) {
    console.error("GET attention failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

/** Deterministically recalculates risk for the whole class (or one student). */
export async function POST(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let studentId: string | undefined;
  try {
    const body = await request.json().catch(() => ({}));
    studentId = typeof body?.studentId === "string" ? body.studentId : undefined;
  } catch {
    // no body → recalc whole class
  }
  try {
    const processed = await recalculateStudentRisk(supabase, classId, studentId);
    const items = await listAttentionCases(supabase, classId);
    return NextResponse.json({ processed, items });
  } catch (error) {
    console.error("POST attention recalculate failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
