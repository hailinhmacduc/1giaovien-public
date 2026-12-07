import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Kết nối bot Zalo, nhìn từ Admin Console.
 *
 * Cả hai hàm ở đây đi qua RPC security-definer của migration 0147, KHÔNG phải
 * truy vấn thẳng: email nằm ở `auth.users` (PostgREST không phơi schema `auth`)
 * và RLS trên `timetable_zalo_links` gate bằng `owner_user_id = auth.uid()`,
 * nên một quản trị viên đọc thẳng bảng sẽ thấy đúng con số không. Route phải
 * xác thực quyền Admin TRƯỚC rồi mới đưa vào đây một client service-role.
 */

/** Số ký tự đầu của `chat_id` được phép rời máy chủ. */
const CHAT_ID_VISIBLE_PREFIX = 8;

/** Postgres `time` trả về "06:00:00"; giao diện làm việc với "HH:MM". */
const DEFAULT_DIGEST_SEND_AT = "06:00";

export interface AdminZaloConnection {
  ownerUserId: string;
  email: string;
  /** Đã che bớt — xem `maskChatId`. Giá trị đầy đủ không bao giờ rời máy chủ. */
  chatIdMasked: string;
  linkedAt: string;
  digestEnabled: boolean;
  digestSendAt: string;
  lastDigestSentOn: string | null;
}

type ZaloConnectionRow = {
  owner_user_id?: unknown;
  email?: unknown;
  chat_id?: unknown;
  linked_at?: unknown;
  digest_enabled?: unknown;
  digest_send_at?: unknown;
  last_digest_sent_on?: unknown;
};

/**
 * `chat_id` rút gọn cho Admin Console.
 *
 * `chat_id` là định danh cuộc trò chuyện riêng tư giữa giáo viên và bot: ai
 * cầm nó thì gửi tin được vào đúng hộp thoại đó. Quản trị viên chỉ cần trả lời
 * hai câu hỏi — "tài khoản này đã kết nối chưa" và "kết nối nào là của ai" —
 * nên phần đuôi không có việc gì phải đi qua mạng. Cắt ở ĐÂY chứ không ở giao
 * diện: cắt trên trình duyệt thì chuỗi đầy đủ đã nằm trong payload API rồi.
 *
 * Không bao giờ để lộ quá nửa chuỗi: `chat_id` thật của Zalo dài ~19 chữ số nên
 * trong thực tế luôn là 8 ký tự đầu, nhưng ràng buộc của bảng chỉ đòi độ dài
 * ≥ 1, và in trọn một id 6 ký tự thì "che" không còn nghĩa gì.
 */
export function maskChatId(chatId: string): string {
  const trimmed = chatId.trim();
  const visible = Math.min(CHAT_ID_VISIBLE_PREFIX, Math.floor(trimmed.length / 2));
  return `${trimmed.slice(0, visible)}…`;
}

function toHhMm(value: unknown): string {
  return typeof value === "string" && value.length >= 5 ? value.slice(0, 5) : DEFAULT_DIGEST_SEND_AT;
}

function toConnection(row: ZaloConnectionRow): AdminZaloConnection {
  return {
    ownerUserId: String(row.owner_user_id ?? ""),
    email: typeof row.email === "string" ? row.email : "",
    chatIdMasked: maskChatId(typeof row.chat_id === "string" ? row.chat_id : ""),
    linkedAt: typeof row.linked_at === "string" ? row.linked_at : "",
    // Mặc định của bảng là BẬT, nên chỉ `false` tường minh mới là tắt: một
    // hàng tuỳ chọn còn thiếu không được hiển thị thành "Tắt".
    digestEnabled: row.digest_enabled !== false,
    digestSendAt: toHhMm(row.digest_send_at),
    lastDigestSentOn: typeof row.last_digest_sent_on === "string" ? row.last_digest_sent_on : null,
  };
}

/** Mọi tài khoản đang kết nối bot. Chỉ gọi sau khi route đã kiểm quyền Admin. */
export async function listZaloConnections(db: SupabaseClient): Promise<AdminZaloConnection[]> {
  const result = await db.rpc("admin_zalo_connections");
  if (result.error) throw result.error;
  if (!Array.isArray(result.data)) throw new Error("admin_zalo_connections_invalid_response");
  return (result.data as ZaloConnectionRow[]).map(toConnection);
}

/**
 * Ngắt kết nối một tài khoản. `false` nghĩa là không có hàng nào bị xoá — id
 * sai, hoặc ai đó vừa ngắt trước — để route trả 404 thay vì báo thành công cho
 * một việc chưa từng xảy ra.
 */
export async function unlinkZaloConnection(db: SupabaseClient, userId: string): Promise<boolean> {
  const result = await db.rpc("admin_unlink_zalo", { p_user_id: userId });
  if (result.error) throw result.error;
  if (!Number.isSafeInteger(result.data)) throw new Error("admin_unlink_zalo_invalid_response");
  return (result.data as number) > 0;
}
