import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../../lib/supabase/service.js";
import { withHomeroomPiiNames } from "@soanday/domain";
import { enqueueHomeroomDraft } from "../../../../../../lib/homeroom/ai.js";
import { resolveOrganizationId } from "../../../../../../lib/homeroom/context.js";
import { listEvents } from "../../../../../../lib/homeroom/events.js";
import { assertEntitlement } from "../../../../../../lib/billing/service.js";
import { billingErrorResponse, toBillingError } from "../../../../../../lib/billing/errors.js";

/**
 * AI monthly-comment DRAFT for one student (docs/04 Screen 07, docs/08). Context
 * is minimal: display name + counts of recent events by category. The name is
 * listed under `pii_names` so the fast worker pseudonymises it to "HS-1" before
 * the payload reaches the third-party model, then restores it in the draft.
 * Never persists — the teacher edits then applies via the comment endpoint.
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
  let body: { studentId?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  if (!body.studentId) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  try {
    const organizationId = await resolveOrganizationId(supabase, user.id);
    const { data: student } = await supabase.from("homeroom_students").select("full_name").eq("id", body.studentId).maybeSingle();
    const [events, attendanceCount, gradeCount] = await Promise.all([
      listEvents(supabase, classId, { studentId: body.studentId, limit: 50 }),
      supabase.from("homeroom_attendance_records").select("id", { count: "exact", head: true }).eq("student_id", body.studentId),
      supabase.from("homeroom_grade_entries").select("id", { count: "exact", head: true }).eq("student_id", body.studentId),
    ]);
    // Không có sự kiện, không có điểm danh, không có điểm nào thì mô hình chỉ
    // có thể bịa lời khen. Fail-closed để giáo viên không gửi nhận xét trống
    // nội dung cho phụ huynh.
    if (events.length === 0 && (attendanceCount.count ?? 0) === 0 && (gradeCount.count ?? 0) === 0) {
      return NextResponse.json(
        {
          error: "insufficient_data",
          message: "Chưa có dữ liệu điểm danh, điểm số hay sự kiện của em này. Hãy ghi nhận dữ liệu trước khi nhờ AI viết nhận xét.",
        },
        { status: 422 },
      );
    }
    const byCategory: Record<string, number> = {};
    for (const e of events) byCategory[e.category] = (byCategory[e.category] ?? 0) + 1;

    const queued = await enqueueHomeroomDraft({
      userId: user.id,
      organizationId,
      task: "student_monthly_comment",
      context: withHomeroomPiiNames(
        {
          student_display_name: student?.full_name ?? "học sinh",
          events: byCategory,
        },
        [student?.full_name],
      ),
    });
    return NextResponse.json(queued, { status: 202 });
  } catch (error) {
    console.error("POST ai-comment failed", error);
    return NextResponse.json({ error: "ai_unavailable" }, { status: 502 });
  }
}
