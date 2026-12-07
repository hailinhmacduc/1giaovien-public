import { NextResponse } from "next/server";
import { QUEUE } from "@soanday/domain";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../lib/supabase/service.js";
import { getQueue } from "../../../../../lib/queue.js";
import { assertEntitlement } from "../../../../../lib/billing/service.js";
import { billingErrorResponse, toBillingError } from "../../../../../lib/billing/errors.js";
import { logWorksheetRejection } from "../../../../../lib/worksheets/log-rejection.js";

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    await assertEntitlement(createServiceSupabase(), { userId: user.id, featureKey: "worksheet.create" });
  } catch (error) {
    const resolved = toBillingError(error);
    logWorksheetRejection("POST /api/worksheets/:id/generate", resolved.code, { userId: user.id });
    return NextResponse.json(billingErrorResponse(resolved), { status: resolved.status });
  }
  const { id } = await context.params;
  const { data: worksheet, error } = await supabase.from("worksheets")
    .select("id, status, current_revision_id")
    .eq("id", id)
    .maybeSingle();
  if (error) {
    console.error("POST /api/worksheets/:id/generate lookup failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  if (!worksheet) {
    logWorksheetRejection("POST /api/worksheets/:id/generate", "not_found", { worksheetId: id });
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  if (worksheet.status !== "BLUEPRINT_READY" && worksheet.status !== "FAILED") {
    logWorksheetRejection("POST /api/worksheets/:id/generate", "blueprint_required", { worksheetId: id, status: String(worksheet.status) });
    return NextResponse.json({ error: "blueprint_required" }, { status: 409 });
  }
  if (!worksheet.current_revision_id) {
    logWorksheetRejection("POST /api/worksheets/:id/generate", "blueprint_required", { worksheetId: id, status: "unlinked_revision" });
    return NextResponse.json({ error: "blueprint_required" }, { status: 409 });
  }
  const { data: revision, error: revisionError } = await supabase.from("worksheet_revisions")
    .select("id, blueprint, document")
    .eq("id", worksheet.current_revision_id as string)
    .maybeSingle();
  if (revisionError) return NextResponse.json({ error: "internal_error" }, { status: 500 });
  if (!revision?.blueprint || revision.document) return NextResponse.json({ error: "blueprint_required" }, { status: 409 });
  try {
    const queue = getQueue(QUEUE.worksheet);
    // The job id is the worksheet id, and finished jobs are retained
    // (removeOnFail/removeOnComplete: 100). BullMQ treats add() with an existing
    // id as a no-op, so after a failed generation a retry would silently never
    // re-run and the "Chưa sinh được phiếu" banner would persist forever. Drop
    // any finished job for this id before re-adding; if one is still
    // active/queued, report it as already running instead of duplicating it.
    const existing = await queue.getJob(id);
    if (existing) {
      const state = await existing.getState().catch(() => "unknown");
      if (state === "active" || state === "waiting" || state === "waiting-children" || state === "delayed" || state === "prioritized") {
        return NextResponse.json({ worksheetId: id, status: "queued" }, { status: 202 });
      }
      await existing.remove().catch(() => {});
    }
    await queue.add(QUEUE.worksheet, { worksheetId: id, requestedByUserId: user.id }, {
      jobId: id,
      attempts: 3,
      backoff: { type: "exponential", delay: 1_000 },
      removeOnComplete: 100,
      removeOnFail: 100,
    });
  } catch (enqueueError) {
    console.error("POST /api/worksheets/:id/generate enqueue failed", enqueueError);
    return NextResponse.json({ error: "enqueue_failed" }, { status: 502 });
  }
  return NextResponse.json({ worksheetId: id, status: "queued" }, { status: 202 });
}
