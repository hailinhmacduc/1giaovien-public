import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../../lib/supabase/service.js";
import { getGradebook } from "../../../../../../lib/homeroom/gradebook.js";
import { enqueueHomeroomDraft } from "../../../../../../lib/homeroom/ai.js";
import { resolveOrganizationId } from "../../../../../../lib/homeroom/context.js";
import { assertEntitlement } from "../../../../../../lib/billing/service.js";
import { billingErrorResponse, toBillingError } from "../../../../../../lib/billing/errors.js";

/**
 * AI gradebook insight DRAFT (docs/04 Screen 04). Sends only anonymized
 * aggregates (distribution + opaque per-student refs, no names) to the shared
 * gateway. Never modifies a grade; result is advisory only.
 */
export async function POST(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    await assertEntitlement(createServiceSupabase(), { userId: user.id, featureKey: "class.analytics.ai" });
  } catch (error) {
    const resolved = toBillingError(error);
    return NextResponse.json(billingErrorResponse(resolved), { status: resolved.status });
  }

  const url = new URL(request.url);
  const subject = url.searchParams.get("subject");
  const term = url.searchParams.get("term") ?? "CN";

  try {
    const organizationId = await resolveOrganizationId(supabase, user.id);
    const gb = await getGradebook(supabase, classId, subject || null, term);
    const context = {
      subject: subject ?? "chung",
      period: { term, school_year: gb.school_year },
      engine: gb.engine,
      assessment_mode: gb.assessment_mode,
      education_level: gb.education_level,
      policy_version: gb.policy_version,
      distribution: gb.distribution.map((b) => ({ label: b.label, count: b.count })),
      missing_assessment_count: gb.missingAssessmentCount,
      anonymized_students: gb.rows.map((r, i) => ({ ref: `HS-${i + 1}`, average: r.average, result: r.result, provisional: r.provisional })),
    };
    const queued = await enqueueHomeroomDraft({
      userId: user.id,
      organizationId,
      task: "gradebook_insight",
      context,
    });
    return NextResponse.json(queued, { status: 202 });
  } catch (error) {
    console.error("POST gradebook insight failed", error);
    return NextResponse.json({ error: "ai_unavailable" }, { status: 502 });
  }
}
