import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../lib/supabase/server.js";

/**
 * The teacher's own reusable "yêu cầu cần đạt" (manual or kept-AI outcomes),
 * scoped to a grade + subject. RLS restricts rows to the caller's organization;
 * these routes additionally scope to the caller as the owner so the wizard's
 * "của bạn" list shows only the teacher's own saved outcomes.
 */

const SELECT_COLUMNS = "id, code, text_vi, source, grade_id, subject_id, created_at";

export async function GET(request: Request) {
  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const gradeParam = searchParams.get("grade");
  const subjectId = searchParams.get("subjectId");
  const gradeId = gradeParam !== null ? Number(gradeParam) : NaN;
  if (!gradeParam || !Number.isInteger(gradeId) || !subjectId) {
    return NextResponse.json({ error: "invalid_query" }, { status: 400 });
  }

  const { data, error } = await supabase
    .from("teacher_outcomes")
    .select(SELECT_COLUMNS)
    .eq("owner_user_id", user.id)
    .eq("grade_id", gradeId)
    .eq("subject_id", subjectId)
    .order("updated_at", { ascending: false });
  if (error) {
    console.error("GET /api/teacher-outcomes failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  return NextResponse.json({ items: data ?? [] });
}

interface SaveBody {
  gradeId?: unknown;
  subjectId?: unknown;
  textVi?: unknown;
  code?: unknown;
  source?: unknown;
}

export async function POST(request: Request) {
  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: SaveBody;
  try {
    body = (await request.json()) as SaveBody;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const gradeId = typeof body.gradeId === "number" ? body.gradeId : Number(body.gradeId);
  const subjectId = typeof body.subjectId === "string" ? body.subjectId : "";
  const textVi = typeof body.textVi === "string" ? body.textVi.trim() : "";
  const code = typeof body.code === "string" && body.code.trim() ? body.code.trim().slice(0, 40) : null;
  const source = body.source === "ai" ? "ai" : "manual";
  if (!Number.isInteger(gradeId) || gradeId < 1 || gradeId > 12 || !subjectId) {
    return NextResponse.json({ error: "invalid_scope" }, { status: 400 });
  }
  if (textVi.length < 1 || textVi.length > 1000) {
    return NextResponse.json({ error: "invalid_text" }, { status: 400 });
  }

  const { data: membership, error: membershipError } = await supabase
    .from("organization_members")
    .select("organization_id")
    .eq("user_id", user.id)
    .limit(1)
    .maybeSingle();
  if (membershipError) {
    console.error("POST /api/teacher-outcomes failed to resolve organization", membershipError);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  if (!membership) return NextResponse.json({ error: "no_organization" }, { status: 403 });

  // Idempotent reuse: if the teacher already saved this exact outcome for this
  // grade + subject, return it instead of creating a duplicate row.
  const { data: existing, error: existingError } = await supabase
    .from("teacher_outcomes")
    .select(SELECT_COLUMNS)
    .eq("owner_user_id", user.id)
    .eq("grade_id", gradeId)
    .eq("subject_id", subjectId)
    .eq("text_vi", textVi)
    .limit(1)
    .maybeSingle();
  if (existingError) {
    console.error("POST /api/teacher-outcomes failed dedupe lookup", existingError);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  if (existing) return NextResponse.json({ item: existing }, { status: 200 });

  const { data: inserted, error: insertError } = await supabase
    .from("teacher_outcomes")
    .insert({
      organization_id: membership.organization_id,
      owner_user_id: user.id,
      grade_id: gradeId,
      subject_id: subjectId,
      code,
      text_vi: textVi,
      source,
    })
    .select(SELECT_COLUMNS)
    .single();
  if (insertError) {
    console.error("POST /api/teacher-outcomes failed to insert", insertError);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  return NextResponse.json({ item: inserted }, { status: 201 });
}

export async function DELETE(request: Request) {
  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  if (!id) return NextResponse.json({ error: "missing_id" }, { status: 400 });

  // RLS restricts deletes to the owner (or org admins); scope to owner here too.
  const { error } = await supabase
    .from("teacher_outcomes")
    .delete()
    .eq("id", id)
    .eq("owner_user_id", user.id);
  if (error) {
    console.error("DELETE /api/teacher-outcomes failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
