import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../lib/supabase/service.js";
import { assertEntitlement } from "../../../../lib/billing/service.js";
import { billingErrorResponse, toBillingError } from "../../../../lib/billing/errors.js";
import { QUEUE, suggestionQueue } from "../../../../lib/queue.js";
import { allowSystemGroundingForWeb, resolveAuthenticatedOrganizationId } from "../../../../lib/textbooks/system-grounding-policy.js";

// Server-only: enqueue one source-bound suggestion job. The wizard polls the
// status route; the request never waits on a provider response.
export const runtime = "nodejs";
export const maxDuration = 15;

interface SuggestBody {
  title?: unknown;
  topic?: unknown;
  textbookScope?: unknown;
}

export async function POST(request: Request) {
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

  let body: SuggestBody;
  try {
    body = (await request.json()) as SuggestBody;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const title = typeof body.title === "string" ? body.title.trim() : "";
  const topic = typeof body.topic === "string" ? body.topic.trim() : "";
  if (!title && !topic) return NextResponse.json({ error: "missing_input" }, { status: 400 });
  try {
    const service = createServiceSupabase();
    const organizationId = await resolveAuthenticatedOrganizationId(service, user.id);
    if (!organizationId) return NextResponse.json({ error: "no_organization" }, { status: 403 });
    const payload = {
      jobId: "",
      organizationId,
      userId: user.id,
      scope: body.textbookScope,
      title,
      topic,
      allowSystemGrounding: allowSystemGroundingForWeb(organizationId),
    };
    const jobId = `suggest-${createHash("sha256").update(JSON.stringify(payload)).digest("hex")}`;
    payload.jobId = jobId;
    const queue = suggestionQueue();
    const existing = await queue.getJob(jobId);
    if (existing) {
      const state = await existing.getState();
      if (state === "failed") await existing.remove();
      else return NextResponse.json({ jobId, status: state === "completed" ? "completed" : "queued" }, { status: 202 });
    }
    await queue.add(QUEUE.suggest, payload, {
      jobId,
      attempts: 3,
      backoff: { type: "exponential", delay: 5_000 },
      removeOnComplete: { age: 900, count: 5_000 },
      removeOnFail: { age: 3_600, count: 5_000 },
    });
    return NextResponse.json({ jobId, status: "queued" }, { status: 202 });
  } catch (error) {
    console.error("POST /api/curriculum/suggest enqueue failed", error);
    return NextResponse.json({ error: "ai_unavailable" }, { status: 502 });
  }
}
