import { NextResponse } from "next/server";
import { z } from "zod";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";

export const runtime = "nodejs";

const idSchema = z.string().uuid();
const bodySchema = z.object({ title: z.string().trim().min(1).max(300) });

/**
 * Đổi tên giáo án. Tên nằm ở cột `title` (kho giáo án, tìm kiếm đọc cột này),
 * tách khỏi nội dung — autosave nội dung không đụng tới cột này.
 *
 * RLS `lp_update` chỉ chặn theo tổ chức, nên phải tự giới hạn đúng chủ giáo án.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!idSchema.safeParse(id).success) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: "invalid_title" }, { status: 400 });

  const { data, error } = await supabase
    .from("lesson_plans")
    .update({ title: parsed.data.title })
    .eq("id", id)
    .eq("owner_user_id", user.id)
    .is("deleted_at", null)
    .select("id, title")
    .maybeSingle();
  if (error) {
    console.error("PATCH /api/lesson-plans/[id]/title failed", { code: error.code });
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  if (!data) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json({ title: data.title });
}
