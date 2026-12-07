import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { errorResponse, isResponse, requireUser } from "../../../../../lib/timetable/http.js";
import { issueLinkCode } from "../../../../../lib/timetable/zalo-link.js";

export const dynamic = "force-dynamic";

/**
 * Mã kết nối để giáo viên nhắn cho bot.
 *
 * POST và CHỈ POST — file này cố ý không export `GET`. Đường này GHI dữ liệu,
 * và một GET có tác dụng phụ đã từng là lỗi thật trong module này (feed-token
 * cũ): một lần prefetch của trình duyệt, hay chỉ mở rồi đóng hộp thoại, cũng
 * đủ tạo ra thứ không ai yêu cầu.
 *
 * Gọi nhiều lần là an toàn: `issueLinkCode` tái dùng mã đang còn hạn, nên hộp
 * thoại mở đi mở lại (kể cả hai lượt mount của React Strict Mode) vẫn cho ra
 * đúng cái mã giáo viên đang gõ dở trong Zalo.
 */
export async function POST() {
  const db = await createServerSupabase();
  const auth = await requireUser(db);
  if (isResponse(auth)) return auth;

  try {
    const { code, expiresAt } = await issueLinkCode(db, auth.userId);
    return NextResponse.json({ code, expiresAt });
  } catch (error) {
    return errorResponse(error, "POST /api/timetable/zalo/link-code");
  }
}
