import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import {
  errorResponse, isResponse, requireUser, todayInVietnam,
} from "../../../../../lib/timetable/http.js";
import { buildTestDigestText, loadZaloChatId } from "../../../../../lib/timetable/zalo-link.js";
import { sendZaloMessage, zaloBotToken } from "../../../../../lib/timetable/zalo-send.js";

export const dynamic = "force-dynamic";

/**
 * "Gửi thử ngay": gửi bản tin của HÔM NAY tới Zalo của chính người gọi.
 *
 * Mọi lối hỏng đều trả 200 kèm `{ sent: false, reason }` chứ không phải 5xx.
 * Đây là một nút để giáo viên TỰ KIỂM TRA đường đi; một lỗi 500 chỉ nói được
 * "hỏng rồi", còn `reason` nói được hỏng ở đâu và ai sửa được:
 *  - `chua_ket_noi`  → giáo viên tự sửa, bằng cách nhắn mã cho bot.
 *  - `chua_cau_hinh` → máy chủ thiếu ZALO_BOT_TOKEN, chỉ quản trị sửa được.
 *  - `gui_that_bai`  → Zalo từ chối (thu hồi quyền, chặn bot); thử lại sau.
 */
export async function POST() {
  const db = await createServerSupabase();
  const auth = await requireUser(db);
  if (isResponse(auth)) return auth;

  try {
    const chatId = await loadZaloChatId(db, auth.userId);
    if (chatId === null) return NextResponse.json({ sent: false, reason: "chua_ket_noi" });

    // ZALO_BOT_TOKEN chỉ đọc ở phía máy chủ, và thiếu nó KHÔNG phải lỗi 500:
    // đó là một môi trường chưa cấu hình, và câu trả lời đúng là nói ra điều đó.
    const token = zaloBotToken();
    if (token === null) return NextResponse.json({ sent: false, reason: "chua_cau_hinh" });

    const text = await buildTestDigestText(db, auth.userId, todayInVietnam());
    try {
      await sendZaloMessage(token, chatId, text);
    } catch (error) {
      // Không log đối tượng lỗi thô: URL của Zalo mang token trong đường dẫn.
      console.error(
        "POST /api/timetable/zalo/test-send send failed",
        error instanceof Error ? error.message : error,
      );
      return NextResponse.json({ sent: false, reason: "gui_that_bai" });
    }
    return NextResponse.json({ sent: true });
  } catch (error) {
    return errorResponse(error, "POST /api/timetable/zalo/test-send");
  }
}
