import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../lib/supabase/service.js";
import { renderQueue, QUEUE } from "../../../../../lib/queue.js";
import { resolveExportVersionId, NoContentToExportError } from "../../../../../lib/lessons/resolve-export-version.js";
import { billingErrorResponse, toBillingError } from "../../../../../lib/billing/errors.js";
import { assertEntitlement } from "../../../../../lib/billing/service.js";

/**
 * Starts a DOCX export for a lesson plan. Body: `{ versionId?: string, type:
 * "docx" }` — `type` is currently the only supported artifact type, so it's
 * accepted but not branched on. `versionId` is optional: if given, it must
 * belong to this lesson (verified via RLS) and is exported as-is; otherwise
 * the version is resolved automatically (`resolveExportVersionId`) — the
 * lesson's current version, or a freshly frozen checkpoint if the working
 * draft has diverged from it.
 *
 * Auth + org-membership is checked via the session-bound (RLS) client (same
 * pattern as `generate`/`quality-check`): the lesson row is only visible if
 * the caller is a member of its organization. Inserting the `artifacts` row
 * uses the service-role client since `artifacts` has no INSERT policy for
 * members (only `art_read`, SELECT).
 *
 * Enqueues `artifact.render` with a stable `jobId` (= the artifact id), so
 * this can never create two render jobs for the same artifact row.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: lessonPlanId } = await params;

  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    await assertEntitlement(createServiceSupabase(), { userId: user.id, featureKey: "pptx.advanced" });
  } catch (error) {
    const resolved = toBillingError(error);
    return NextResponse.json(billingErrorResponse(resolved), { status: resolved.status });
  }

  const { data: lesson, error: lessonError } = await supabase
    .from("lesson_plans")
    .select("id, organization_id, current_version_id, working_content")
    .eq("id", lessonPlanId)
    .maybeSingle();
  if (lessonError) {
    console.error("POST /api/lesson-plans/[id]/exports failed to load lesson", lessonError);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  if (!lesson) {
    // RLS hides lessons outside the caller's org, so this also covers
    // "not a member" without leaking whether the id exists elsewhere.
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  let body: unknown = {};
  try {
    body = await request.json();
  } catch {
    // Empty/absent body is fine — versionId is optional.
  }
  const explicitVersionId = (body as { versionId?: unknown } | null)?.versionId;

  let versionId: string;
  try {
    if (typeof explicitVersionId === "string" && explicitVersionId.length > 0) {
      const { data: explicitVersion, error: explicitError } = await supabase
        .from("lesson_plan_versions")
        .select("id")
        .eq("id", explicitVersionId)
        .eq("lesson_plan_id", lessonPlanId)
        .maybeSingle();
      if (explicitError) throw explicitError;
      if (!explicitVersion) {
        return NextResponse.json({ error: "version_not_found" }, { status: 404 });
      }
      versionId = explicitVersionId;
    } else {
      versionId = await resolveExportVersionId(supabase, {
        lessonPlanId,
        currentVersionId: lesson.current_version_id as string | null,
        workingContent: lesson.working_content,
      });
    }
  } catch (error) {
    if (error instanceof NoContentToExportError) {
      return NextResponse.json({ error: "no_content" }, { status: 409 });
    }
    console.error("POST /api/lesson-plans/[id]/exports failed to resolve version", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }

  try {
    const service = createServiceSupabase();
    const { data: artifact, error: artifactError } = await service
      .from("artifacts")
      .insert({
        organization_id: lesson.organization_id,
        lesson_plan_version_id: versionId,
        type: "docx",
        status: "pending",
      })
      .select("id")
      .single();
    if (artifactError) throw artifactError;
    const artifactId = artifact!.id as string;

    await renderQueue().add(QUEUE.render, { artifactId, versionId }, { jobId: artifactId });

    return NextResponse.json({ artifactId }, { status: 202 });
  } catch (error) {
    console.error("POST /api/lesson-plans/[id]/exports failed to start export", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
