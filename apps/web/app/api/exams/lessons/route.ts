import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../lib/supabase/server.js";

/**
 * Giáo án của CHÍNH giáo viên để AI soạn câu hỏi.
 *
 * RLS của lesson_plans chỉ chặn theo tổ chức, nên phải tự lọc `owner_user_id`
 * — không thì giáo viên cùng trường thấy (và đốt AI trên) giáo án của nhau.
 * Chỉ lấy bài đã có phiên bản lưu: bản nháp chưa lưu không có nội dung ổn định
 * để soạn câu hỏi.
 */

async function currentUserId(supabase: Awaited<ReturnType<typeof createServerSupabase>>) {
  try {
    const { data } = await supabase.auth.getUser();
    return data.user?.id ?? null;
  } catch {
    return null;
  }
}

export async function GET(request: Request) {
  const supabase = await createServerSupabase();
  const userId = await currentUserId(supabase);
  if (!userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const q = new URL(request.url).searchParams.get("q")?.trim().slice(0, 100) ?? "";
  let query = supabase
    .from("lesson_plans")
    .select("id, title, grade_id, subject_id, education_level_code, current_version_id, updated_at")
    .eq("owner_user_id", userId)
    .eq("source_mode", "authored")
    .is("deleted_at", null)
    .not("current_version_id", "is", null)
    .order("updated_at", { ascending: false })
    .limit(100);
  if (q) query = query.ilike("title", `%${q}%`);

  const { data, error } = await query;
  if (error) {
    console.error("GET /api/exams/lessons failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  return NextResponse.json({ items: data ?? [] });
}
