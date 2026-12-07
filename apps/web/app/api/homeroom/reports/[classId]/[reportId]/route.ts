import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../../lib/supabase/server.js";

/** Returns one saved report snapshot (with its reproducible snapshot_data). */
export async function GET(_request: Request, { params }: { params: Promise<{ classId: string; reportId: string }> }) {
  const { reportId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { data, error } = await supabase
    .from("homeroom_report_snapshots")
    .select("id, report_type, period_start, period_end, snapshot_data, teacher_comment, status, created_at")
    .eq("id", reportId)
    .maybeSingle();
  if (error) {
    console.error("GET report snapshot failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  if (!data) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json(data);
}
