import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { parseExamQuestionPatch } from "../../../../../lib/exams/paper-input.js";

/**
 * Sửa nhãn của một câu trong ngân hàng, hoặc bỏ hẳn câu đó.
 *
 * Chỉ ba cột nhãn được sửa qua đây (`topic`, `cognitive_level`,
 * `review_status`). Cột `body` giữ nguyên bản `ExamQuestionV1` đã qua validate
 * của domain; mở cho client ghi đè là để dữ liệu chưa qua cổng nào lọt vào đề.
 *
 * Không cần kiểm chủ sở hữu bằng tay: RLS của `exam_questions` là owner-only
 * nên câu của người khác đơn giản là không tồn tại với phiên này — và vì thế
 * kết quả rỗng phải trả 404, không phải 403.
 */

async function currentUserId(supabase: Awaited<ReturnType<typeof createServerSupabase>>) {
  try {
    const { data } = await supabase.auth.getUser();
    return data.user?.id ?? null;
  } catch {
    // getUser ném AuthSessionMissingError khi không có phiên — đó là 401.
    return null;
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const supabase = await createServerSupabase();
  if (!(await currentUserId(supabase))) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { id } = await context.params;

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = parseExamQuestionPatch(payload);
  if (!parsed.ok) return NextResponse.json({ error: "invalid_patch", issues: parsed.errors }, { status: 400 });

  const update: Record<string, string> = {};
  if (parsed.value.topic !== undefined) update.topic = parsed.value.topic;
  if (parsed.value.cognitiveLevel !== undefined) update.cognitive_level = parsed.value.cognitiveLevel;
  if (parsed.value.reviewStatus !== undefined) update.review_status = parsed.value.reviewStatus;

  const { data, error } = await supabase
    .from("exam_questions")
    .update(update)
    .eq("id", id)
    .select("id, topic, cognitive_level, format, points, review_status")
    .maybeSingle();
  if (error) {
    console.error("PATCH /api/exams/questions/[id] failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  if (!data) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json({ item: data });
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const supabase = await createServerSupabase();
  if (!(await currentUserId(supabase))) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const { data, error } = await supabase
    .from("exam_questions")
    .delete()
    .eq("id", id)
    .select("id")
    .maybeSingle();
  if (error) {
    console.error("DELETE /api/exams/questions/[id] failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  if (!data) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
