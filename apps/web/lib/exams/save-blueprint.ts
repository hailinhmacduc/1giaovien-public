import type { SupabaseClient } from "@supabase/supabase-js";
import { parseExamBlueprint, suggestBlueprint } from "@soanday/domain";
import type { BlueprintDraft } from "./blueprint-input.js";

/**
 * Lưu một ma trận từ bản nháp — dùng chung cho tab "Ma trận & sinh đề" và luồng
 * "Tạo đề" từ kho giáo án, để hai đường không lệch nhau ở phần kiểm và ghi DB.
 * Phải gọi bằng client RLS của người dùng: trigger DB chặn gắn đề của người khác.
 */
export type SaveBlueprintResult =
  | { ok: true; item: { id: string; title: string; content: unknown; updated_at: string } }
  | { ok: false; status: number; body: Record<string, unknown> };

export async function saveBlueprint(
  supabase: SupabaseClient,
  userId: string,
  draft: BlueprintDraft,
): Promise<SaveBlueprintResult> {
  let blueprint: unknown;
  try {
    blueprint = draft.blueprint ?? suggestBlueprint({
      title: draft.title,
      educationLevel: draft.educationLevel,
      assessmentType: draft.assessmentType,
      periodsPerYear: draft.periodsPerYear,
      topics: draft.topics,
    });
  } catch (error) {
    // suggestBlueprint chỉ ném khi đầu vào không dựng nổi ma trận (ví dụ không
    // có chủ đề nào) — lỗi của yêu cầu, không phải lỗi máy chủ.
    return { ok: false, status: 400, body: { error: "cannot_build_blueprint", detail: error instanceof Error ? error.message : String(error) } };
  }

  const validated = parseExamBlueprint(blueprint);
  if (!validated.ok) {
    return { ok: false, status: 400, body: { error: "invalid_blueprint", issues: validated.errors } };
  }

  const { data: inserted, error: insertError } = await supabase
    .from("exam_blueprints")
    .insert({
      owner_user_id: userId,
      title: validated.value.title,
      grade_id: draft.gradeId,
      subject_id: draft.subjectId,
      education_level_code: validated.value.educationLevel,
      assessment_type: validated.value.assessmentType,
      duration_minutes: validated.value.durationMinutes,
      total_points: validated.value.totalPoints,
      content: validated.value,
    })
    .select("id, title, content, updated_at")
    .single();
  if (insertError || !inserted) {
    console.error("POST /api/exams/blueprints insert failed", insertError);
    return { ok: false, status: 500, body: { error: "internal_error" } };
  }

  // Gắn đề tham khảo (nếu có) qua bảng nối. Trigger ở DB chặn việc trỏ sang đề
  // của giáo viên khác, nên lỗi ở đây là từ chối CÓ CHỦ Ý — trả 400 chứ không nuốt.
  if (draft.examPaperIds.length > 0) {
    const { error: linkError } = await supabase
      .from("exam_blueprint_papers")
      .insert(draft.examPaperIds.map((examPaperId) => ({ blueprint_id: inserted.id, exam_paper_id: examPaperId })));
    if (linkError) {
      console.error("POST /api/exams/blueprints link papers failed", linkError);
      return { ok: false, status: 400, body: { error: "cannot_link_papers" } };
    }
  }

  return { ok: true, item: inserted as { id: string; title: string; content: unknown; updated_at: string } };
}
