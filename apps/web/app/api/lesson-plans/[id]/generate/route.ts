import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../lib/supabase/service.js";
import { generateQueue } from "../../../../../lib/queue.js";
import { startGeneration } from "../../../../../lib/lessons/start-generation.js";
import { parseLessonOutcomeSelections, parseTextbookScopeV1, type GroundingPackV1 } from "@soanday/domain";
import { allowSystemGroundingForWeb } from "../../../../../lib/textbooks/system-grounding-policy.js";
import { BillingError, billingErrorResponse, toBillingError } from "../../../../../lib/billing/errors.js";
import { assertEntitlement, consumeQuota, refundQuota } from "../../../../../lib/billing/service.js";
import {
  GroundingPreflightInfrastructureError,
  GroundingPreflightSourceError,
  preflightGroundingPack,
} from "../../../../../lib/lessons/grounding-preflight.js";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * Starts async generation for a lesson plan. Requires an `Idempotency-Key`
 * request header so retried POSTs (client timeout/retry, double-click,
 * etc.) don't enqueue duplicate generation runs — see `startGeneration`.
 *
 * Auth + org-membership check happens via the session-bound (RLS) client:
 * the lesson row is only visible if the caller is a member of its
 * organization. The actual `generation_runs` insert then uses the
 * service-role client, since that table has no INSERT policy for members.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: lessonPlanId } = await params;

  const idempotencyKey = request.headers.get("Idempotency-Key");
  if (!idempotencyKey) {
    return NextResponse.json({ error: "missing_idempotency_key" }, { status: 400 });
  }

  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const billing = createServiceSupabase();
  let entitlement: Awaited<ReturnType<typeof assertEntitlement>>;
  try {
    entitlement = await assertEntitlement(billing, { userId: user.id, featureKey: "lesson_plan.create_ai" });
  } catch (error) {
    const resolved = toBillingError(error);
    return NextResponse.json(billingErrorResponse(resolved), { status: resolved.status });
  }

  const { data: lesson, error: lessonError } = await supabase
    .from("lesson_plans")
    .select("id, organization_id, title, grade_id, subject_id, input_config")
    .eq("id", lessonPlanId)
    .maybeSingle();
  if (lessonError) {
    console.error("POST /api/lesson-plans/[id]/generate failed to load lesson", lessonError);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  if (!lesson) {
    // RLS hides lessons outside the caller's org, so this also covers
    // "not a member" without leaking whether the id exists elsewhere.
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  // Advanced wizard controls are persisted with the draft. Differentiation is
  // the only one that invokes a separately metered/entitled AI capability, so
  // enforce it here before any quota consumption or queue work.
  const advancedSettings = (lesson.input_config as { advancedSettings?: unknown } | null)?.advancedSettings;
  const differentiationRequested = Boolean(
    advancedSettings
    && typeof advancedSettings === "object"
    && !Array.isArray(advancedSettings)
    && (advancedSettings as Record<string, unknown>).differentiation === true,
  );
  if (differentiationRequested) {
    try {
      await assertEntitlement(billing, { userId: user.id, featureKey: "differentiation.ai" });
    } catch (error) {
      const resolved = toBillingError(error);
      return NextResponse.json(billingErrorResponse(resolved), { status: resolved.status });
    }
  }

  // A GROUNDED draft carries a textbookScope: it must be valid and match the
  // draft's grade/subject, or we reject before queueing so a bypassed/legacy
  // draft cannot spend a worker slot or make an AI call against the wrong SGK.
  // A FREEFORM draft (teacher has no SGK source) carries NO scope: the worker
  // authors it without grounding, so an absent scope is allowed through here.
  const rawScope = (lesson.input_config as { textbookScope?: unknown } | null)?.textbookScope;
  if (rawScope !== undefined && rawScope !== null) {
    let groundingPack: GroundingPackV1;
    try {
      const scope = parseTextbookScopeV1(rawScope);
      if (scope.gradeId !== lesson.grade_id || scope.subjectId !== lesson.subject_id) {
        return NextResponse.json({ error: "needs_sgk_source" }, { status: 409 });
      }

      const inputConfig = (lesson.input_config ?? {}) as { topic?: unknown; outcomes?: unknown };
      const outcomes = parseLessonOutcomeSelections(inputConfig.outcomes);
      const query = [
        typeof lesson.title === "string" ? lesson.title : "",
        typeof inputConfig.topic === "string" ? inputConfig.topic : "",
        ...outcomes.map((outcome) => outcome.text_vi),
      ].filter(Boolean).join(" ");
      groundingPack = await preflightGroundingPack(billing, {
        scope,
        lessonTitle: typeof lesson.title === "string" ? lesson.title : "",
        query,
        allowSystemGrounding: allowSystemGroundingForWeb(
          typeof lesson.organization_id === "string" ? lesson.organization_id : undefined,
        ),
      });
    } catch (error) {
      if (error instanceof GroundingPreflightInfrastructureError) {
        console.error("POST /api/lesson-plans/[id]/generate grounding preflight temporarily unavailable", {
          code: error.name,
        });
        return NextResponse.json({ error: "grounding_temporarily_unavailable" }, { status: 503 });
      }
      if (!(error instanceof GroundingPreflightSourceError)) {
        console.error("POST /api/lesson-plans/[id]/generate rejected invalid grounding scope", {
          code: error instanceof Error ? error.name : "unknown",
        });
      }
      return NextResponse.json({ error: "needs_sgk_source" }, { status: 409 });
    }

    try {
      const quotaKey = `lesson:${lessonPlanId}:${idempotencyKey}`;
      await consumeQuota(billing, { subscriptionId: entitlement.subscription.id, userId: user.id, meterKey: "lesson_plan_ai", idempotencyKey: quotaKey, resourceId: lessonPlanId });
      const { jobId } = await startGeneration(billing, generateQueue(), {
        organizationId: lesson.organization_id as string,
        userId: user.id,
        lessonPlanId,
        idempotencyKey,
        groundingPack,
      });
      return NextResponse.json({ jobId }, { status: 202 });
    } catch (error) {
      if (error instanceof BillingError) return NextResponse.json(billingErrorResponse(error), { status: error.status });
      await refundQuota(billing, { subscriptionId: entitlement.subscription.id, userId: user.id, meterKey: "lesson_plan_ai", idempotencyKey: `lesson:${lessonPlanId}:${idempotencyKey}`, resourceId: lessonPlanId }).catch((refundError) => console.error("POST /api/lesson-plans/[id]/generate quota refund failed", { code: refundError instanceof Error ? refundError.name : "unknown" }));
      console.error("POST /api/lesson-plans/[id]/generate failed to start generation", error);
      return NextResponse.json({ error: "internal_error" }, { status: 500 });
    }
  }

  try {
    const quotaKey = `lesson:${lessonPlanId}:${idempotencyKey}`;
    await consumeQuota(billing, { subscriptionId: entitlement.subscription.id, userId: user.id, meterKey: "lesson_plan_ai", idempotencyKey: quotaKey, resourceId: lessonPlanId });
    const { jobId } = await startGeneration(billing, generateQueue(), {
      organizationId: lesson.organization_id as string,
      userId: user.id,
      lessonPlanId,
      idempotencyKey,
    });
    return NextResponse.json({ jobId }, { status: 202 });
  } catch (error) {
    if (error instanceof BillingError) return NextResponse.json(billingErrorResponse(error), { status: error.status });
    await refundQuota(billing, { subscriptionId: entitlement.subscription.id, userId: user.id, meterKey: "lesson_plan_ai", idempotencyKey: `lesson:${lessonPlanId}:${idempotencyKey}`, resourceId: lessonPlanId }).catch((refundError) => console.error("POST /api/lesson-plans/[id]/generate quota refund failed", { code: refundError instanceof Error ? refundError.name : "unknown" }));
    console.error("POST /api/lesson-plans/[id]/generate failed to start generation", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
