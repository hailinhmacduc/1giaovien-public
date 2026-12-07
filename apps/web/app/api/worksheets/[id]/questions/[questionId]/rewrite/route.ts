import { NextResponse } from "next/server";
import { logWorksheetRejection } from "../../../../../../../lib/worksheets/log-rejection.js";
import { createServerSupabase } from "../../../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../../../lib/supabase/service.js";
import { prepareWorksheetRewriteJob, WorksheetServiceError } from "../../../../../../../lib/worksheets/worksheet-service.js";
import { enqueueInteractiveAi } from "../../../../../../../lib/ai/interactive-jobs.js";
import { assertEntitlement } from "../../../../../../../lib/billing/service.js";
import { billingErrorResponse, toBillingError } from "../../../../../../../lib/billing/errors.js";

export async function POST(request: Request, context: { params: Promise<{ id: string; questionId: string }> }) {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    await assertEntitlement(createServiceSupabase(), { userId: user.id, featureKey: "worksheet.create" });
  } catch (error) {
    const resolved = toBillingError(error);
    return NextResponse.json(billingErrorResponse(resolved), { status: resolved.status });
  }
  let body: unknown = {};
  try { body = await request.json(); } catch { return NextResponse.json({ error: "invalid_json" }, { status: 400 }); }
  if (!body || typeof body !== "object" || !Number.isInteger((body as { revisionNo?: unknown }).revisionNo)) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  const { id, questionId } = await context.params;
  const payload = body as { revisionNo: number; mode?: unknown; instruction?: unknown };
  const instruction = typeof payload.instruction === "string" ? payload.instruction : undefined;
  try {
    const mode = payload.mode === "suggest" ? "suggest" : "direct";
    const job = await prepareWorksheetRewriteJob(supabase, user.id, id, payload.revisionNo, questionId, instruction, mode);
    return NextResponse.json(await enqueueInteractiveAi(job), { status: 202 });
  } catch (error) {
    if (error instanceof WorksheetServiceError) {
      const status = error.code === "not_found" ? 404 : error.code === "revision_conflict" ? 409 : 400;
      logWorksheetRejection("POST /api/worksheets/:id/questions/:questionId/rewrite", error.code, { worksheetId: id });
      return NextResponse.json({ error: error.code }, { status });
    }
    console.error("POST /api/worksheets/:id/questions/:questionId/rewrite failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
