import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { errorResponse, isResponse, requireUser } from "../../../../../lib/timetable/http.js";
import { unlinkZalo } from "../../../../../lib/timetable/zalo-link.js";

export const dynamic = "force-dynamic";

/**
 * Ngắt kết nối Zalo của chính người gọi.
 *
 * Xoá liên kết nhưng GIỮ NGUYÊN tuỳ chọn nhận tin (giờ nhận, bật/tắt) — xem
 * `unlinkZalo` để biết vì sao. Sau lệnh này bot không còn nơi để gửi, nên vòng
 * lặp bản tin sáng tự bỏ qua giáo viên này mà không cần biết gì thêm.
 */
export async function DELETE() {
  const db = await createServerSupabase();
  const auth = await requireUser(db);
  if (isResponse(auth)) return auth;

  try {
    await unlinkZalo(db, auth.userId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error, "DELETE /api/timetable/zalo/link");
  }
}
