import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { parseBlueprintDraft } from "../../../../lib/exams/blueprint-input.js";
import { saveBlueprint } from "../../../../lib/exams/save-blueprint.js";

/**
 * Ma trận đề của giáo viên.
 *
 * `POST` nhận một bản nháp: hoặc ma trận đầy đủ giáo viên đã sửa, hoặc chỉ danh
 * sách chủ đề để hệ thống dựng mẫu chuẩn. Cả hai đường đều đi qua
 * `parseExamBlueprint` trước khi ghi — cột `content` là jsonb nên đây là cổng
 * DUY NHẤT chặn một ma trận lệch điểm lọt xuống DB.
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

export async function GET() {
  const supabase = await createServerSupabase();
  if (!(await currentUserId(supabase))) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { data, error } = await supabase
    .from("exam_blueprints")
    .select("id, title, grade_id, subject_id, education_level_code, assessment_type, duration_minutes, total_points, content, updated_at")
    .order("updated_at", { ascending: false })
    .limit(50);
  if (error) {
    console.error("GET /api/exams/blueprints failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  return NextResponse.json({ items: data ?? [] });
}

export async function POST(request: Request) {
  const supabase = await createServerSupabase();
  const userId = await currentUserId(supabase);
  if (!userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const draft = parseBlueprintDraft(payload);
  if (!draft.ok) return NextResponse.json({ error: "invalid_draft", issues: draft.errors }, { status: 400 });

  const saved = await saveBlueprint(supabase, userId, draft.value);
  if (!saved.ok) return NextResponse.json(saved.body, { status: saved.status });
  return NextResponse.json({ item: saved.item }, { status: 201 });
}
