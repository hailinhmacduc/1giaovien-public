import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../../../lib/supabase/server.js";
import { createIntervention } from "../../../../../../../lib/homeroom/risk-engine.js";

/** Logs a free-standing intervention (e.g. "gặp học sinh", "gọi phụ huynh"). */
export async function POST(request: Request, { params }: { params: Promise<{ caseId: string }> }) {
  const { caseId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  if (typeof body?.action_type !== "string") return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  try {
    await createIntervention(supabase, caseId, { action_type: body.action_type, note: typeof body.note === "string" ? body.note : undefined });
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (error) {
    console.error("POST intervention failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
