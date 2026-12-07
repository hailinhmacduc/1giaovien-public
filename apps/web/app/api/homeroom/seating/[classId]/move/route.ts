import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../../lib/supabase/server.js";
import { moveSeat, clearSeat } from "../../../../../../lib/homeroom/seating.js";

/** Move a student to (row,col), or clear a seat. Body: { layoutId, studentId?, row, col, clear? } */
export async function POST(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let body: { layoutId?: string; studentId?: string; row?: number; col?: number; clear?: boolean };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  if (!body.layoutId || body.row == null || body.col == null) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  try {
    if (body.clear || !body.studentId) {
      await clearSeat(supabase, body.layoutId, body.row, body.col);
    } else {
      await moveSeat(supabase, body.layoutId, body.studentId, body.row, body.col);
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("POST seating move failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
