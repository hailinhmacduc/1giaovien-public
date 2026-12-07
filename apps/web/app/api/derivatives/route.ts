import { NextResponse } from "next/server";
import { QUEUE } from "@soanday/domain";
import { createServerSupabase } from "../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../lib/supabase/service.js";
import { getQueue } from "../../../lib/queue.js";
import { hashDerivativeConfig, parseDerivativeRequest } from "../../../lib/derivatives/derivative-input.js";
import { billingErrorResponse, toBillingError } from "../../../lib/billing/errors.js";
import { assertEntitlement } from "../../../lib/billing/service.js";

const DERIVATIVE_JOB_ATTEMPTS = 3;
const STALE_PROCESSING_MS = 5 * 60 * 1000;
const ACTIVE_JOB_SETTLE_MS = 1_000;
const ACTIVE_JOB_POLL_MS = 25;
const TERMINAL_JOB_STATES = new Set(["completed", "failed"]);
const REPLACEABLE_JOB_STATES = new Set([...TERMINAL_JOB_STATES, "unknown"]);

interface StableDerivativeJob {
  getState(): Promise<string>;
  remove(): Promise<void>;
}

export async function GET(request: Request) {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let query = supabase.from("derivative_outputs").select("id, lesson_plan_version_id, kind, status, content, answer_key, error_code, config, created_at, updated_at").order("updated_at", { ascending: false });
  const url = new URL(request.url);
  const versionId = url.searchParams.get("versionId");
  const kind = url.searchParams.get("kind");
  if (versionId) query = query.eq("lesson_plan_version_id", versionId);
  if (kind && ["quiz", "worksheet"].includes(kind)) query = query.eq("kind", kind);
  const { data, error } = await query;
  if (error) {
    console.error("GET /api/derivatives failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  return NextResponse.json({ items: data ?? [] });
}

export async function POST(request: Request) {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "invalid_json" }, { status: 400 }); }
  const parsed = parseDerivativeRequest(body);
  if (!parsed.ok) return NextResponse.json({ error: "invalid_input", issues: parsed.errors }, { status: 400 });

  const { data: version, error: versionError } = await supabase.from("lesson_plan_versions").select("id, lesson_plan_id").eq("id", parsed.value.versionId).maybeSingle();
  if (versionError) return NextResponse.json({ error: "internal_error" }, { status: 500 });
  if (!version) return NextResponse.json({ error: "version_not_found" }, { status: 404 });
  const { data: lesson, error: lessonError } = await supabase.from("lesson_plans").select("organization_id").eq("id", version.lesson_plan_id as string).maybeSingle();
  if (lessonError) return NextResponse.json({ error: "internal_error" }, { status: 500 });
  if (!lesson) return NextResponse.json({ error: "lesson_not_found" }, { status: 404 });

  const sourceDocumentIds = parsed.value.config.sourceDocumentIds;
  if (sourceDocumentIds.length > 0) {
    return NextResponse.json({ error: "material_sources_disabled", message: "Kho học liệu chỉ lưu trữ và xem tài liệu gốc." }, { status: 409 });
  }
  const service = createServiceSupabase();
  const configHash = hashDerivativeConfig(parsed.value.config);
  const featureKey = parsed.value.kind === "quiz" ? "test.create" : "worksheet.create";
  try {
    await assertEntitlement(service, { userId: user.id, featureKey });
  } catch (error) {
    const resolved = toBillingError(error);
    return NextResponse.json(billingErrorResponse(resolved), { status: resolved.status });
  }
  const outputColumns = "id, status, updated_at, config, config_hash";
  const insert = await service.from("derivative_outputs").insert({
    organization_id: lesson.organization_id,
    lesson_plan_version_id: parsed.value.versionId,
    created_by_user_id: user.id,
    kind: parsed.value.kind,
    status: "queued",
    config: parsed.value.config,
    config_hash: configHash,
  }).select(outputColumns).maybeSingle();
  let output = insert.data;
  if (insert.error) {
    if (insert.error.code !== "23505") {
      console.error("POST /api/derivatives insert failed", insert.error);
      return NextResponse.json({ error: "internal_error" }, { status: 500 });
    }
    const existing = await service.from("derivative_outputs").select(outputColumns).eq("organization_id", lesson.organization_id).eq("lesson_plan_version_id", parsed.value.versionId).eq("kind", parsed.value.kind).eq("config_hash", configHash).single();
    if (existing.error || !existing.data) return NextResponse.json({ error: "internal_error" }, { status: 500 });
    output = existing.data;
  }
  try {
    const queue = getQueue(QUEUE.derivative);
    if (output!.status === "failed") {
      const safeToReset = await prepareFailedJobForRetry(await queue.getJob(output!.id as string));
      if (safeToReset) {
        const reset = await service.from("derivative_outputs").update({ status: "queued", error_code: null }).eq("id", output!.id).eq("status", "failed").select(outputColumns).maybeSingle();
        if (reset.error) throw reset.error;
        if (reset.data) {
          output = reset.data;
        } else {
          const current = await service.from("derivative_outputs").select(outputColumns).eq("id", output!.id).single();
          if (current.error) throw current.error;
          output = current.data;
        }
      }
    }
    if (output!.status === "processing" && isStale(output!.updated_at as string)) {
      const oldJob = await queue.getJob(output!.id as string);
      const oldJobState = oldJob ? await waitForStableJobState(oldJob) : null;
      if (!oldJob || (oldJobState !== null && REPLACEABLE_JOB_STATES.has(oldJobState))) {
        const recovered = await service.from("derivative_outputs")
          .update({ status: "queued", error_code: "processing_stalled" })
          .eq("id", output!.id)
          .eq("status", "processing")
          .eq("updated_at", output!.updated_at)
          .select(outputColumns)
          .maybeSingle();
        if (recovered.error) throw recovered.error;
        if (recovered.data) {
          output = recovered.data;
          if (oldJob && oldJobState !== null && REPLACEABLE_JOB_STATES.has(oldJobState)) await oldJob.remove();
        } else {
          const current = await service.from("derivative_outputs").select(outputColumns).eq("id", output!.id).single();
          if (current.error) throw current.error;
          output = current.data;
        }
      }
    }
    if (output!.status === "queued") {
      await reconcileQueuedJob(queue, output!.id as string);
    }
  } catch (error) {
    console.error("POST /api/derivatives enqueue failed", error);
    await service.from("derivative_outputs").update({ status: "failed", error_code: "enqueue_failed" }).eq("id", output!.id).eq("status", "queued");
    return NextResponse.json({ error: "enqueue_failed" }, { status: 502 });
  }
  return NextResponse.json({ derivativeId: output!.id, status: output!.status, config: output!.config, configHash: output!.config_hash }, { status: 202 });
}

async function waitForStableJobState(job: StableDerivativeJob): Promise<string> {
  let state = await job.getState();
  const deadline = Date.now() + ACTIVE_JOB_SETTLE_MS;
  while (state === "active" && Date.now() < deadline) {
    await new Promise<void>((resolve) => setTimeout(resolve, ACTIVE_JOB_POLL_MS));
    state = await job.getState();
  }
  return state;
}

async function prepareFailedJobForRetry(job: StableDerivativeJob | null | undefined): Promise<boolean> {
  if (!job) return true;
  const state = await waitForStableJobState(job);
  if (state === "active") return false;
  if (REPLACEABLE_JOB_STATES.has(state)) await job.remove();
  return true;
}

async function reconcileQueuedJob(queue: ReturnType<typeof getQueue>, derivativeId: string): Promise<void> {
  const existing = await queue.getJob(derivativeId);
  if (existing) {
    const state = await existing.getState();
    if (!REPLACEABLE_JOB_STATES.has(state)) return;
    await existing.remove();
  }
  await queue.add(QUEUE.derivative, { derivativeId }, {
    jobId: derivativeId,
    attempts: DERIVATIVE_JOB_ATTEMPTS,
    backoff: { type: "exponential", delay: 1_000 },
  });
}

function isStale(updatedAt: string): boolean {
  const timestamp = Date.parse(updatedAt);
  return Number.isFinite(timestamp) && Date.now() - timestamp >= STALE_PROCESSING_MS;
}
