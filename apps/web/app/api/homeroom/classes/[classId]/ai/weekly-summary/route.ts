import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../../../lib/supabase/service.js";
import { getClassOverview } from "../../../../../../../lib/homeroom/overview.js";
import { enqueueHomeroomDraft } from "../../../../../../../lib/homeroom/ai.js";
import { resolveOrganizationId } from "../../../../../../../lib/homeroom/context.js";
import { assertEntitlement } from "../../../../../../../lib/billing/service.js";
import { billingErrorResponse, toBillingError } from "../../../../../../../lib/billing/errors.js";

/**
 * Generates an AI weekly-summary DRAFT for the overview card. Context is built
 * server-side from the already-computed aggregates (counts and rates only — no
 * student PII, docs/08). The result is never persisted here; it is shown to the
 * teacher who may copy/act on it. Model execution happens on the fast worker;
 * this request returns as soon as the bounded job is accepted.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ classId: string }> }) {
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

  try {
    const organizationId = await resolveOrganizationId(supabase, user.id);
    const overview = await getClassOverview(supabase, classId);
    const context = {
      period: { start: overview.todayIso, end: overview.todayIso },
      aggregates: {
        student_count: overview.studentCount,
        attendance_today: overview.attendanceToday
          ? {
              present: overview.attendanceToday.present,
              absent: overview.attendanceToday.absent,
              late: overview.attendanceToday.late,
              present_rate: Math.round(overview.attendanceToday.presentRate * 1000) / 10,
            }
          : null,
        class_average: overview.classAverage,
        competition_total: overview.competitionTotal,
        group_ranking: overview.groupRanking.map((g) => ({ name: g.name, total: g.total })),
        recent_event_count: overview.recentEvents.length,
        attention_case_count: overview.attentionCases.length,
      },
    };
    const queued = await enqueueHomeroomDraft({
      userId: user.id,
      organizationId,
      task: "weekly_summary",
      context,
    });
    return NextResponse.json(queued, { status: 202 });
  } catch (error) {
    console.error("POST weekly-summary failed", error);
    return NextResponse.json({ error: "ai_unavailable" }, { status: 502 });
  }
}
