import { NextResponse } from "next/server";
import { z } from "zod";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../lib/supabase/service.js";
import { getRubric, RubricServiceError } from "../../../../../lib/lesson-quality/rubric-service.js";

export const runtime = "nodejs";

const lessonPlanIdSchema = z.string().uuid();

/**
 * Ghi nhớ bộ tiêu chuẩn giáo viên chọn cho một giáo án, để lần mở sau bảng
 * chất lượng chấm đúng bộ đó. Bộ mẫu (`builtin:*`) không có hàng trong bảng
 * nên chỉ lưu tham chiếu trong `quality_report`; bộ riêng lưu cả `rubric_id`.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!lessonPlanIdSchema.safeParse(id).success) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: { rubricRef?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  if (typeof body.rubricRef !== "string" || body.rubricRef.length > 100) {
    return NextResponse.json({ error: "invalid_rubric" }, { status: 400 });
  }

  const { data: lesson, error: lessonError } = await supabase
    .from("lesson_plans")
    .select("id")
    .eq("id", id)
    .eq("owner_user_id", user.id)
    .is("deleted_at", null)
    .maybeSingle();
  if (lessonError) {
    console.error("PATCH /api/lesson-plans/[id]/rubric failed to load lesson", { code: lessonError.code });
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  if (!lesson) return NextResponse.json({ error: "not_found" }, { status: 404 });

  let rubricId: string;
  try {
    rubricId = (await getRubric(supabase, user.id, body.rubricRef)).id;
  } catch (error) {
    if (error instanceof RubricServiceError) return NextResponse.json({ error: "invalid_rubric" }, { status: 400 });
    console.error("PATCH /api/lesson-plans/[id]/rubric failed to load rubric", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }

  const { error: updateError } = await createServiceSupabase()
    .from("lesson_plans")
    .update({
      rubric_id: rubricId.startsWith("builtin:") ? null : rubricId,
      quality_report: { rubricRef: rubricId },
    })
    .eq("id", id)
    .eq("owner_user_id", user.id);
  if (updateError) {
    console.error("PATCH /api/lesson-plans/[id]/rubric failed to save", { code: updateError.code });
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  return NextResponse.json({ rubricRef: rubricId });
}
