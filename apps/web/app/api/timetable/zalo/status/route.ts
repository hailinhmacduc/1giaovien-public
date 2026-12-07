import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { errorResponse, isResponse, requireUser } from "../../../../../lib/timetable/http.js";
import { loadZaloStatus } from "../../../../../lib/timetable/zalo-link.js";
import { ZALO_BOT_CHAT_URL, ZALO_BOT_NAME } from "../../../../../lib/timetable/zalo-send.js";

export const dynamic = "force-dynamic";

/**
 * Trạng thái kết nối Zalo của người gọi. Hộp thoại kết nối dò đường này 5 giây
 * một lần trong lúc chờ giáo viên nhắn mã cho bot.
 *
 * CHỈ ĐỌC — tuyệt đối không sinh mã ở đây. Sinh mã là việc của
 * `POST /api/timetable/zalo/link-code`, và ranh giới đó là cố ý: một GET có
 * tác dụng phụ đã từng là lỗi thật trong chính module này (feed-token cũ), và
 * ở đây nó còn tệ hơn — đường này được gọi 12 lần mỗi phút cho mỗi tab đang mở.
 */
export async function GET() {
  const db = await createServerSupabase();
  const auth = await requireUser(db);
  if (isResponse(auth)) return auth;

  try {
    return NextResponse.json(await loadZaloStatus(db, auth.userId, ZALO_BOT_NAME, ZALO_BOT_CHAT_URL));
  } catch (error) {
    return errorResponse(error, "GET /api/timetable/zalo/status");
  }
}
