import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../../lib/supabase/server.js";
import { transitionAttentionCase, getCaseDetail } from "../../../../../../lib/homeroom/risk-engine.js";

export async function GET(_request: Request, { params }: { params: Promise<{ caseId: string }> }) {
  const { caseId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const detail = await getCaseDetail(supabase, caseId);
    if (!detail) return NextResponse.json({ error: "not_found" }, { status: 404 });
    return NextResponse.json(detail);
  } catch (error) {
    console.error("GET case failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

/** Transition a case to the next lifecycle state; always logs an intervention. */
export async function PATCH(request: Request, { params }: { params: Promise<{ caseId: string }> }) {
  const { caseId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  if (typeof body?.nextState !== "string") return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  try {
    await transitionAttentionCase(supabase, caseId, body.nextState, typeof body.note === "string" ? body.note : "");
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("PATCH case failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
