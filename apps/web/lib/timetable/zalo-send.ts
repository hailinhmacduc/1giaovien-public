import "server-only";
import { ZALO_MESSAGE_LIMIT } from "@soanday/domain";

/**
 * Gửi đúng MỘT tin nhắn Zalo từ apps/web. Không có gì khác.
 *
 * TRÙNG LẶP CÓ CHỦ ĐÍCH với `apps/worker/src/zalo-bot-client.ts`: đó là hai
 * workspace tách biệt, apps/web không import chéo sang apps/worker được. Dựng
 * một package chung chỉ để chia sẻ hai chục dòng POST sẽ tốn nhiều hơn phần
 * tiết kiệm được — thêm một mắt xích build, một vòng phiên bản, và một chỗ để
 * quên cập nhật. Bản này cố ý HẸP hơn bản của worker: web chỉ bao giờ cần gửi
 * (nút "Gửi thử ngay"), không bao giờ cần long-poll.
 *
 * BẢO MẬT: token nằm ngay TRONG đường dẫn URL. Vì vậy không bao giờ được đưa
 * URL vào thông điệp lỗi hay log — một dòng "POST https://…/bot<TOKEN>/… 401"
 * là đủ để rò khoá bot vĩnh viễn vào nhật ký vận hành.
 */

/** Giống mặc định của worker; đo thật 2026-09-09 bằng token hợp lệ. */
const DEFAULT_ZALO_BOT_API_BASE = "https://bot-api.zaloplatforms.com";

/**
 * Tên bot hiển thị trong hướng dẫn "Mở Zalo, tìm …".
 *
 * Là hằng số (đọc được từ biến môi trường) chứ KHÔNG gọi `getMe` mỗi lần: hộp
 * thoại kết nối dò trạng thái 5 giây một lần, nên gọi mạng sang Zalo trong mỗi
 * lượt dò là 12 request/phút cho mỗi tab đang mở — chỉ để lấy một chuỗi không
 * bao giờ đổi.
 */
export const ZALO_BOT_NAME = process.env.ZALO_BOT_NAME?.trim() || "Bot 1Giaovien";

/**
 * Địa chỉ mở thẳng cuộc trò chuyện với bot trên Zalo.
 *
 * Đọc từ biến môi trường chứ không ghi cứng: địa chỉ này gắn với MỘT bot cụ
 * thể, mà bot có thể bị tạo lại (chủ dự án đã phải reset token một lần). Ghi
 * cứng nghĩa là mỗi lần đổi bot phải sửa mã nguồn rồi deploy lại, trong khi
 * thứ thay đổi chỉ là một chuỗi cấu hình.
 *
 * Mặc định là bot đang dùng, để môi trường phát triển chạy được ngay mà không
 * phải khai thêm gì.
 */
export const ZALO_BOT_CHAT_URL =
  process.env.ZALO_BOT_CHAT_URL?.trim() || "https://zalo.me/1617404691869243361";

/**
 * Token của bot, hoặc `null` khi máy chủ chưa được cấu hình.
 *
 * CHỈ ĐỌC Ở PHÍA MÁY CHỦ — `server-only` ở đầu file là hàng rào build ngăn một
 * lần import nhầm từ component máy khách kéo token vào bundle trình duyệt.
 * `null` là câu trả lời hợp lệ, không phải sự cố: nút "Gửi thử ngay" phải nói
 * "chưa cấu hình" chứ không được ném 500 vào mặt giáo viên.
 *
 * Dạng đúng là `<botId>:<secret>`; thiếu dấu hai chấm thì Zalo trả 404 cho mọi
 * lệnh, nên coi như chưa cấu hình luôn — cùng cách xử lý của cả hai vòng lặp
 * bên worker.
 */
export function zaloBotToken(): string | null {
  const token = process.env.ZALO_BOT_TOKEN?.trim();
  if (!token || !token.includes(":")) return null;
  return token;
}

export class ZaloSendError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ZaloSendError";
  }
}

/**
 * POST `sendMessage`. Ném `ZaloSendError` khi Zalo từ chối.
 *
 * MỌI phản hồi của Zalo đều là HTTP 200; sự thật nằm ở trường `ok` trong thân
 * JSON, nên phải đọc thân chứ không chỉ nhìn mã trạng thái.
 */
export async function sendZaloMessage(
  token: string,
  chatId: string,
  text: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<void> {
  const base = process.env.ZALO_BOT_API_BASE?.trim() || DEFAULT_ZALO_BOT_API_BASE;

  let response: Response;
  try {
    response = await fetchImpl(`${base}/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      // Cắt ở đây là lưới an toàn cuối: Zalo từ chối CẢ tin nếu quá 2000 ký tự,
      // nên thà mất chữ còn hơn mất tin.
      body: JSON.stringify({ chat_id: chatId, text: text.slice(0, ZALO_MESSAGE_LIMIT) }),
    });
  } catch {
    // Lỗi mạng của Node đính nguyên URL vào `message`, mà URL có token — nên
    // lỗi gốc bị nuốt có chủ đích.
    throw new ZaloSendError("zalo_send_request_failed");
  }

  if (!response.ok) throw new ZaloSendError(`zalo_send_http_error: ${response.status}`);

  const payload: unknown = await response.json().catch(() => null);
  if (payload === null || typeof payload !== "object") throw new ZaloSendError("zalo_send_invalid_json");
  if ((payload as { ok?: unknown }).ok === true) return;

  // `description` do Zalo viết ("Unauthorized", "Bad Request") — không bao giờ
  // chứa token, khác hẳn URL.
  const description = (payload as { description?: unknown }).description;
  throw new ZaloSendError(
    `zalo_send_rejected: ${typeof description === "string" ? description : "unknown"}`,
  );
}
