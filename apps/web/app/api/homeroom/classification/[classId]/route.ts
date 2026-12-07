import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { getTermClassification, saveTermClassification } from "../../../../../lib/homeroom/classification.js";
import { HomeroomValidationError } from "../../../../../lib/homeroom/errors.js";
import type { Term } from "../../../../../lib/homeroom/school-year.js";

function parseTerm(value: string | null): Term {
  return value === "HK1" || value === "HK2" ? value : "CN";
}

export async function GET(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const view = await getTermClassification(supabase, classId, parseTerm(new URL(request.url).searchParams.get("term")));
    return NextResponse.json(view);
  } catch (error) {
    console.error("GET classification failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

/** Chốt xếp loại một học sinh: body { student_id, term, learning_result?, conduct_result?, note? }. */
export async function PATCH(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const studentId = typeof body.student_id === "string" ? body.student_id : null;
  if (!studentId) return NextResponse.json({ error: "missing_student" }, { status: 400 });

  try {
    await saveTermClassification(supabase, classId, studentId, parseTerm(typeof body.term === "string" ? body.term : null), {
      ...(body.learning_result !== undefined ? { learning_result: body.learning_result as never } : {}),
      ...(body.conduct_result !== undefined ? { conduct_result: body.conduct_result as never } : {}),
      ...(body.note !== undefined ? { note: body.note === null ? null : String(body.note) } : {}),
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof HomeroomValidationError) {
      return NextResponse.json({ error: "invalid_level", issues: error.issues }, { status: 400 });
    }
    console.error("PATCH classification failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
