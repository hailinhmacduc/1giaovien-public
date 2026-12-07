import { normalizeLessonPlan } from "@soanday/domain";
import { NextResponse } from "next/server";
import { assertEntitlement } from "../../../../../lib/billing/service.js";
import { billingErrorResponse, toBillingError } from "../../../../../lib/billing/errors.js";
import { lessonRewriteQueue } from "../../../../../lib/queue.js";
import {
  InvalidLessonRewriteRequestError,
  LessonRewriteStartError,
  findLessonRewriteReplay,
  lessonRewriteRequestHash,
  normalizeRewriteInstruction,
  startLessonRewrite,
} from "../../../../../lib/lessons/start-lesson-rewrite.js";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../lib/supabase/service.js";

export const runtime = "nodejs";
export const maxDuration = 30;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// A 2,000-code-unit JSON string can exceed 4 KiB in UTF-8 (Vietnamese text,
// escaped control characters, or unmatched surrogates). 16 KiB remains a
// strict small-body bound while accepting every valid 2,000-character prompt.
const MAX_REWRITE_REQUEST_BYTES = 16_384;
const REWRITE_REQUEST_KEYS = ["expectedRevision", "instruction"] as const;

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id: requestedLessonPlanId } = await context.params;
  const idempotencyKey = canonicalUuid(request.headers.get("Idempotency-Key"));
  if (!idempotencyKey) {
    return NextResponse.json({ error: "invalid_idempotency_key" }, { status: 400 });
  }

  const sessionDb = await createServerSupabase();
  const { data: { user } } = await sessionDb.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let instruction: string;
  let expectedRevision: number;
  try {
    const body = await readBoundedJsonObject(request);
    const keys = Object.keys(body).sort();
    if (
      keys.length !== REWRITE_REQUEST_KEYS.length
      || keys.some((key, index) => key !== REWRITE_REQUEST_KEYS[index])
      || !Number.isInteger(body.expectedRevision)
      || (body.expectedRevision as number) < 0
    ) {
      throw new InvalidLessonRewriteRequestError();
    }
    instruction = normalizeRewriteInstruction(body.instruction);
    expectedRevision = body.expectedRevision as number;
  } catch (error) {
    if (error instanceof InvalidLessonRewriteRequestError || (error as { name?: unknown })?.name === "InvalidLessonRewriteRequestError") {
      return NextResponse.json({ error: "invalid_request" }, { status: 400 });
    }
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  const { data: lesson, error: lessonError } = await sessionDb
    .from("lesson_plans")
    .select("id, organization_id, owner_user_id, working_content, working_revision, working_schema_version, current_version_id, status, deleted_at")
    .eq("id", requestedLessonPlanId)
    .maybeSingle();
  if (lessonError) {
    console.error("POST /api/lesson-plans/[id]/ai-rewrite failed to load lesson", { code: lessonError.code });
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  const lessonPlanId = lesson ? canonicalUuid(lesson.id) : null;
  if (!lesson || lesson.deleted_at !== null || !lessonPlanId) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const serviceDb = createServiceSupabase();
  let replay;
  try {
    replay = await findLessonRewriteReplay(serviceDb, {
      organizationId: lesson.organization_id,
      userId: user.id,
      lessonPlanId,
      idempotencyKey,
    });
  } catch (error) {
    return startErrorResponse(error);
  }
  if (replay) {
    const replayHash = lessonRewriteRequestHash({
      lessonPlanId,
      baseVersionId: replay.baseVersionId,
      expectedRevision: replay.expectedRevision,
      instruction,
    });
    if (expectedRevision !== replay.expectedRevision || replay.requestHash !== replayHash) {
      return NextResponse.json({ error: "idempotency_conflict" }, { status: 409 });
    }
    try {
      const { jobId } = await startLessonRewrite(serviceDb, lessonRewriteQueue(), {
        organizationId: lesson.organization_id,
        userId: user.id,
        lessonPlanId,
        baseVersionId: replay.baseVersionId,
        expectedRevision: replay.expectedRevision,
        instruction,
        idempotencyKey,
      });
      return NextResponse.json({ jobId, statusUrl: `/api/jobs/${jobId}` }, { status: 202 });
    } catch (error) {
      return startErrorResponse(error);
    }
  }

  const baseVersionId = lesson.current_version_id;
  const currentRevision = lesson.working_revision;
  if (!isUuid(baseVersionId) || !Number.isInteger(currentRevision) || currentRevision < 0 || expectedRevision !== currentRevision) {
    return NextResponse.json({ error: "revision_conflict" }, { status: 409 });
  }
  try {
    // "Chỉnh sửa bằng AI" is written for the v1/v2 schemas; a giáo án on the
    // teacher's own sample form is not supported by the rewrite contract yet.
    if (normalizeLessonPlan(lesson.working_content).schemaVersion === "lesson-plan-custom-v1") {
      return NextResponse.json({ error: "unsupported_lesson_schema" }, { status: 409 });
    }
  } catch {
    return NextResponse.json({ error: "invalid_lesson_content" }, { status: 409 });
  }

  let entitlement: Awaited<ReturnType<typeof assertEntitlement>>;
  try {
    entitlement = await assertEntitlement(serviceDb, { userId: user.id, featureKey: "lesson_plan.create_ai" });
  } catch (error) {
    const billingError = toBillingError(error);
    return NextResponse.json(billingErrorResponse(billingError), { status: billingError.status });
  }

  try {
    const { jobId } = await startLessonRewrite(serviceDb, lessonRewriteQueue(), {
      organizationId: lesson.organization_id,
      userId: user.id,
      lessonPlanId,
      baseVersionId,
      expectedRevision,
      instruction,
      idempotencyKey,
      subscriptionId: entitlement.subscription.id,
    });
    return NextResponse.json({ jobId, statusUrl: `/api/jobs/${jobId}` }, { status: 202 });
  } catch (error) {
    if (error instanceof LessonRewriteStartError || (error as { name?: unknown })?.name === "LessonRewriteStartError") {
      const code = (error as LessonRewriteStartError).code;
      const status = code === "idempotency_conflict" || code === "revision_conflict" ? 409
        : code === "not_found" ? 404
          : code === "invalid_request" ? 400 : 500;
      return NextResponse.json({ error: code }, { status });
    }
    const rpcError = error as { code?: unknown; message?: unknown; details?: unknown } | null;
    const billingError = toBillingError({
      code: typeof rpcError?.message === "string" ? rpcError.message : rpcError?.code,
      message: rpcError?.message,
      details: rpcError?.details,
    });
    if (billingError.code !== "BILLING_SCHEMA_UNAVAILABLE") {
      return NextResponse.json(billingErrorResponse(billingError), { status: billingError.status });
    }
    console.error("POST /api/lesson-plans/[id]/ai-rewrite failed to start", { code: error instanceof Error ? error.name : "unknown" });
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

function startErrorResponse(error: unknown) {
  if (error instanceof LessonRewriteStartError || (error as { name?: unknown })?.name === "LessonRewriteStartError") {
    const code = (error as LessonRewriteStartError).code;
    const status = code === "idempotency_conflict" || code === "revision_conflict" ? 409
      : code === "not_found" ? 404
        : code === "invalid_request" ? 400 : 500;
    return NextResponse.json({ error: code }, { status });
  }
  return NextResponse.json({ error: "internal_error" }, { status: 500 });
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

function canonicalUuid(value: unknown): string | null {
  return isUuid(value) ? value.toLowerCase() : null;
}

async function readBoundedJsonObject(request: Request): Promise<Record<string, unknown>> {
  if (!request.body) throw new InvalidLessonRewriteRequestError();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_REWRITE_REQUEST_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new InvalidLessonRewriteRequestError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new InvalidLessonRewriteRequestError();
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new InvalidLessonRewriteRequestError();
  }
  return parsed as Record<string, unknown>;
}
