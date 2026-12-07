import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../../lib/supabase/service.js";
import { getWeeklyClassSummary, weekStartOf } from "../../../../../../lib/homeroom/weekly-meeting.js";
import { withHomeroomPiiNames } from "@soanday/domain";
import { enqueueHomeroomDraft, loadClassStudentNames } from "../../../../../../lib/homeroom/ai.js";
import { resolveOrganizationId } from "../../../../../../lib/homeroom/context.js";
import { assertEntitlement } from "../../../../../../lib/billing/service.js";
import { billingErrorResponse, toBillingError } from "../../../../../../lib/billing/errors.js";

/**
 * Generates an AI class-meeting agenda DRAFT (docs/04 Screen 14). Context is the
 * deterministic weekly summary (aggregate counts only). The result is returned
 * for the teacher to edit; it is never auto-saved or auto-published. Model
 * execution happens on the fast worker after this route returns HTTP 202.
 */
export async function POST(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    await assertEntitlement(createServiceSupabase(), { userId: user.id, featureKey: "homeroom.smart" });
  } catch (error) {
    const resolved = toBillingError(error);
    return NextResponse.json(billingErrorResponse(resolved), { status: resolved.status });
  }

  const url = new URL(request.url);
  const week = url.searchParams.get("week") || weekStartOf();

  try {
    const organizationId = await resolveOrganizationId(supabase, user.id);
    const summary = await getWeeklyClassSummary(supabase, classId, week);
    const context = {
      weekly_summary: {
        attendance_rate: summary.attendance ? Math.round(summary.attendance.presentRate * 1000) / 10 : null,
        study_average: summary.studyAverage,
        competition_delta: summary.competitionDelta,
        highlights: summary.highlights,
        reminders: summary.reminders,
      },
      upcoming_events: summary.events.map((e) => ({ label: e.description ?? e.category })),
    };
    // highlights/reminders/event labels are free text the teacher typed, which
    // routinely names a pupil, so the whole roster goes to `pii_names` — the
    // worker masks every occurrence before the model sees the agenda context.
    const queued = await enqueueHomeroomDraft({
      userId: user.id,
      organizationId,
      task: "class_meeting_agenda",
      context: withHomeroomPiiNames(context, await loadClassStudentNames(supabase, classId)),
    });
    return NextResponse.json(queued, { status: 202 });
  } catch (error) {
    console.error("POST weekly-meeting agenda failed", error);
    return NextResponse.json({ error: "ai_unavailable" }, { status: 502 });
  }
}
