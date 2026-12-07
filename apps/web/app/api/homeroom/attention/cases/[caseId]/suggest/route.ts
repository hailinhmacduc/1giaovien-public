import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../../../lib/supabase/service.js";
import { getCaseDetail } from "../../../../../../../lib/homeroom/risk-engine.js";
import { enqueueHomeroomDraft } from "../../../../../../../lib/homeroom/ai.js";
import { resolveOrganizationId } from "../../../../../../../lib/homeroom/context.js";
import { assertEntitlement } from "../../../../../../../lib/billing/service.js";
import { billingErrorResponse, toBillingError } from "../../../../../../../lib/billing/errors.js";

/**
 * AI intervention suggestion DRAFT (docs/08). Sends only the risk score,
 * reasons and recent intervention action types — no student PII. AI never
 * recalculates the score nor transitions the case; the teacher acts.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ caseId: string }> }) {
  const { caseId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    await assertEntitlement(createServiceSupabase(), { userId: user.id, featureKey: "homeroom.smart" });
  } catch (error) {
    const resolved = toBillingError(error);
    return NextResponse.json(billingErrorResponse(resolved), { status: resolved.status });
  }
  try {
    const organizationId = await resolveOrganizationId(supabase, user.id);
    const detail = await getCaseDetail(supabase, caseId);
    if (!detail) return NextResponse.json({ error: "not_found" }, { status: 404 });
    const context = {
      risk_score: detail.case.risk_score,
      risk_reasons: detail.case.reasons ?? [],
      recent_interventions: (detail.interventions ?? []).slice(0, 5).map((i: Record<string, unknown>) => ({
        action_type: i.action_type,
        status_to: i.status_to,
      })),
    };
    const queued = await enqueueHomeroomDraft({
      userId: user.id,
      organizationId,
      task: "intervention_recommendation",
      context,
    });
    return NextResponse.json(queued, { status: 202 });
  } catch (error) {
    console.error("POST suggest failed", error);
    return NextResponse.json({ error: "ai_unavailable" }, { status: 502 });
  }
}
