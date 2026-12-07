import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../lib/supabase/service.js";
import { assertEntitlement } from "../../../../../lib/billing/service.js";
import { billingErrorResponse, toBillingError } from "../../../../../lib/billing/errors.js";
import { suggestionQueue } from "../../../../../lib/queue.js";
import { normalizeSuggestionJobError, type SuggestionJobErrorCode } from "../../../../../lib/curriculum/suggestion-job.js";

export const runtime = "nodejs";
export const maxDuration = 15;

interface SuggestionJobData {
  organizationId?: unknown;
  userId?: unknown;
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ jobId: string }> },
) {
  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    await assertEntitlement(createServiceSupabase(), { userId: user.id, featureKey: "sgk.reference" });
  } catch (error) {
    const resolved = toBillingError(error);
    return NextResponse.json(billingErrorResponse(resolved), { status: resolved.status });
  }

  const params = await context.params;
  const jobId = typeof params.jobId === "string" ? params.jobId : "";
  if (!/^suggest-[a-f0-9]{64}$/u.test(jobId)) return NextResponse.json({ error: "suggestion_not_found" }, { status: 404 });

  const job = await suggestionQueue().getJob(jobId);
  if (!job) return NextResponse.json({ error: "suggestion_not_found" }, { status: 404 });
  const data = job.data as SuggestionJobData;
  if (data.userId !== user.id) return NextResponse.json({ error: "suggestion_not_found" }, { status: 404 });

  const state = await job.getState();
  if (state === "completed") {
    const result = job.returnvalue as { items?: unknown } | undefined;
    if (!result || !Array.isArray(result.items)) return NextResponse.json({ error: "invalid_ai_output" }, { status: 502 });
    return NextResponse.json({ status: "completed", items: result.items });
  }
  if (state === "failed") {
    const code = normalizeSuggestionJobError(job.failedReason ?? "provider unavailable");
    return NextResponse.json({ status: "failed", error: code }, { status: suggestionStatus(code) });
  }
  return NextResponse.json({ status: state === "active" ? "running" : "queued" }, { status: 202 });
}

function suggestionStatus(code: SuggestionJobErrorCode): number {
  if (code === "needs_sgk_source" || code === "lesson_title_mismatch") return 409;
  if (code === "ai_timeout") return 504;
  if (code === "invalid_ai_output" || code === "ai_unavailable") return 502;
  return 500;
}
