import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../lib/supabase/service.js";
import { parseWorksheetPlanRequest } from "../../../lib/worksheets/worksheet-input.js";
import { prepareWorksheetPlanJob, WorksheetServiceError } from "../../../lib/worksheets/worksheet-service.js";
import { enqueueInteractiveAi } from "../../../lib/ai/interactive-jobs.js";
import { billingErrorResponse, toBillingError } from "../../../lib/billing/errors.js";
import { assertEntitlement } from "../../../lib/billing/service.js";
import { logWorksheetRejection } from "../../../lib/worksheets/log-rejection.js";

export async function GET(request: Request) {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    await assertEntitlement(createServiceSupabase(), { userId: user.id, featureKey: "worksheet.create" });
  } catch (error) {
    const resolved = toBillingError(error);
    logWorksheetRejection("POST /api/worksheets", resolved.code, { userId: user.id });
    return NextResponse.json(billingErrorResponse(resolved), { status: resolved.status });
  }

  let query = supabase.from("worksheets")
    .select("id, lesson_plan_version_id, title, source_type, worksheet_type, status, settings, current_revision_id, last_error_code, created_at, updated_at")
    .order("updated_at", { ascending: false });
  const versionId = new URL(request.url).searchParams.get("lessonPlanVersionId");
  if (versionId) query = query.eq("lesson_plan_version_id", versionId);
  const { data, error } = await query;
  if (error) {
    console.error("GET /api/worksheets failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  return NextResponse.json({ items: data ?? [] });
}

export async function POST(request: Request) {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    await assertEntitlement(createServiceSupabase(), { userId: user.id, featureKey: "worksheet.create" });
  } catch (error) {
    const resolved = toBillingError(error);
    return NextResponse.json(billingErrorResponse(resolved), { status: resolved.status });
  }

  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "invalid_json" }, { status: 400 }); }
  const parsed = parseWorksheetPlanRequest(body);
  if (!parsed.ok) {
    logWorksheetRejection("POST /api/worksheets", "invalid_input", { userId: user.id, issues: parsed.errors.length });
    return NextResponse.json({ error: "invalid_input", issues: parsed.errors }, { status: 400 });
  }

  try {
    const job = await prepareWorksheetPlanJob(supabase, user.id, parsed.value);
    return NextResponse.json(await enqueueInteractiveAi(job), { status: 202 });
  } catch (error) {
    if (error instanceof WorksheetServiceError) {
      const status = error.code === "not_found" ? 404 : error.code === "source_invalid" || error.code === "blueprint_invalid" ? 400 : 500;
      logWorksheetRejection("POST /api/worksheets", error.code, { userId: user.id });
      return NextResponse.json({ error: error.code }, { status });
    }
    console.error("POST /api/worksheets failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
