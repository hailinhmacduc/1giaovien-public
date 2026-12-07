import { NextResponse } from "next/server";
import { logWorksheetRejection } from "../../../../../lib/worksheets/log-rejection.js";
import { QUEUE } from "@soanday/domain";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../lib/supabase/service.js";
import { getQueue } from "../../../../../lib/queue.js";
import { createWorksheetExport, WorksheetServiceError } from "../../../../../lib/worksheets/worksheet-service.js";
import { assertEntitlement } from "../../../../../lib/billing/service.js";
import { billingErrorResponse, toBillingError } from "../../../../../lib/billing/errors.js";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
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
  const view = body && typeof body === "object" && (body as { view?: unknown }).view;
  if (view !== "student" && view !== "teacher") return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  const { id } = await context.params;
  try {
    const exportRow = await createWorksheetExport(supabase, id, view === "student" ? "STUDENT" : "TEACHER");
    await getQueue(QUEUE.worksheetExport).add(QUEUE.worksheetExport, {
      exportId: exportRow.id, worksheetId: exportRow.worksheet_id, revisionId: exportRow.revision_id, view: exportRow.view,
    }, { jobId: exportRow.id, attempts: 3, backoff: { type: "exponential", delay: 1_000 }, removeOnComplete: 100, removeOnFail: 100 });
    return NextResponse.json({ exportId: exportRow.id, status: exportRow.status }, { status: 202 });
  } catch (error) {
    if (error instanceof WorksheetServiceError) {
      const status = error.code === "not_found" ? 404 : error.code === "export_conflict" || error.code === "export_not_ready" ? 409 : 400;
      logWorksheetRejection("POST /api/worksheets/:id/exports", error.code, { worksheetId: id });
      return NextResponse.json({ error: error.code }, { status });
    }
    console.error("POST /api/worksheets/:id/exports failed", error);
    return NextResponse.json({ error: "enqueue_failed" }, { status: 502 });
  }
}
