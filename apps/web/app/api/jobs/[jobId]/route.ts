import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../lib/supabase/server.js";

/**
 * Polling endpoint for a generation run's status. Reads via the
 * session-bound (RLS) client — `generation_runs` only has a SELECT policy
 * for org members, so a run outside the caller's org (or a nonexistent id)
 * simply comes back as "not found".
 */
export async function GET(_request: Request, { params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params;

  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { data, error } = await supabase
    .from("generation_runs")
    .select("status, stage, error_code, created_at, updated_at")
    .eq("id", jobId)
    .maybeSingle();

  if (error) {
    console.error("GET /api/jobs/[jobId] failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  if (!data) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  return NextResponse.json({
    status: data.status,
    stage: data.stage,
    errorCode: data.error_code ?? undefined,
    createdAt: data.created_at,
    stageUpdatedAt: data.updated_at,
  });
}
