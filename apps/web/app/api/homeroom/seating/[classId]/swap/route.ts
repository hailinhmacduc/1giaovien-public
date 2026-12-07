import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../../lib/supabase/server.js";
import { swapSeats } from "../../../../../../lib/homeroom/seating.js";

/** Swap two seated students. Body: { layoutId, studentA, studentB } */
export async function POST(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let body: { layoutId?: string; studentA?: string; studentB?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  if (!body.layoutId || !body.studentA || !body.studentB) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  try {
    await swapSeats(supabase, body.layoutId, body.studentA, body.studentB);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("POST seating swap failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
