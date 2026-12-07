import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { getGradebook, createAssessmentColumn, createGradeColumn, deleteGradeColumn, saveGradeEntry, saveGradeRemark, savePrimaryAssessment, type GradebookPrimaryLevel, type GradebookRemarkResult } from "../../../../../lib/homeroom/gradebook.js";
import { HomeroomValidationError, HomeroomNotFoundError } from "../../../../../lib/homeroom/errors.js";

async function auth() {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  return { supabase, user };
}

export async function GET(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const { supabase, user } = await auth();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const url = new URL(request.url);
  const subject = url.searchParams.get("subject");
  const term = url.searchParams.get("term") ?? "CN";
  try {
    const view = await getGradebook(supabase, classId, subject || null, term);
    return NextResponse.json(view);
  } catch (error) {
    if (error instanceof HomeroomNotFoundError) return NextResponse.json({ error: "not_found" }, { status: 404 });
    console.error("GET gradebook failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

/** Create a policy-owned regular assessment column. Legacy insert remains available for assignment integrations. */
export async function POST(request: Request) {
  const { supabase, user } = await auth();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => null);
  if (!body?.gradebook_id) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  try {
    const id = body.source_type ? await createAssessmentColumn(supabase, body.gradebook_id, body) : await createGradeColumn(supabase, body.gradebook_id, body);
    return NextResponse.json({ id }, { status: 201 });
  } catch (error) {
    if (error instanceof HomeroomValidationError) return NextResponse.json({ error: "invalid_input", issues: error.issues }, { status: 400 });
    console.error("POST gradebook column failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

/** Upsert a score, remark result, or primary level. */
export async function PATCH(request: Request) {
  const { supabase, user } = await auth();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => null);
  if (!body?.column_id || !body?.student_id) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  try {
    if (body.remark_result !== undefined) {
      await saveGradeRemark(supabase, body.column_id, body.student_id, (body.remark_result ?? null) as GradebookRemarkResult, body.comment ?? null);
    } else if (body.primary_level !== undefined || body.primary_score !== undefined) {
      await savePrimaryAssessment(supabase, body.column_id, body.student_id, body.primary_score == null ? null : Number(body.primary_score), (body.primary_level ?? null) as GradebookPrimaryLevel | null, body.comment ?? null);
    } else {
      await saveGradeEntry(supabase, body.column_id, body.student_id, body.score == null ? null : Number(body.score), { overrideReason: body.override_reason });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof HomeroomValidationError) return NextResponse.json({ error: "invalid_input", issues: error.issues }, { status: 400 });
    if (error instanceof HomeroomNotFoundError) return NextResponse.json({ error: "not_found" }, { status: 404 });
    console.error("PATCH grade entry failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

/** Delete a grade column. Query: ?column=<id> */
export async function DELETE(request: Request) {
  const { supabase, user } = await auth();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const columnId = new URL(request.url).searchParams.get("column");
  if (!columnId) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  try {
    await deleteGradeColumn(supabase, columnId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("DELETE grade column failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
