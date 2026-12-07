import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceSupabase } from "./supabase.js";
import {
  isValidZaloBotTokenShape,
  LONG_POLL_TIMEOUT_SECONDS,
  ZaloBotClient,
  ZALO_TEXT_MESSAGE_EVENT,
  type ZaloUpdate,
} from "./zalo-bot-client.js";

/**
 * Nhận tin nhắn gửi tới bot và gắn `chat_id` vào đúng giáo viên.
 *
 * Zalo KHÔNG có API tra danh sách chat_id — chỉ khi người dùng chủ động nhắn
 * cho bot thì hệ thống mới biết họ là ai ở phía Zalo. Vì vậy luồng kết nối
 * bắt buộc đi qua một mã dùng một lần: giáo viên lấy mã trong ứng dụng, nhắn
 * mã đó cho bot, và vòng lặp này là nơi duy nhất hai danh tính gặp nhau.
 *
 * ĐÂY KHÔNG PHẢI reconciler chạy theo `setInterval`, và đó là điều quan trọng
 * nhất của cả file (đo thật 2026-09-09): Zalo KHÔNG xếp hàng tin nhắn cũ. Chỉ
 * tin gửi TRONG LÚC một lệnh getUpdates đang treo mới về được — một tin gửi
 * lúc không ai lắng nghe thì mất vĩnh viễn, không cách nào lấy lại. Mọi khoảng
 * nghỉ giữa hai lần gọi đều là một khe hở nuốt tin nhắn của giáo viên, nên
 * vòng lặp long-poll phải nối đuôi nhau: xử lý xong là gọi lại NGAY.
 */

export interface ZaloLinkReconciler {
  close(): Promise<void>;
}

/** Chỉ phần Zalo mà vòng lặp này cần — để test tiêm được một bot giả. */
export interface ZaloUpdateSource {
  getUpdates(timeoutSeconds: number, signal?: AbortSignal): Promise<ZaloUpdate | null>;
  sendMessage(chatId: string, text: string): Promise<void>;
}

/** Chống xử lý trùng trong phạm vi một tiến trình. */
export interface ZaloPollState {
  lastMessageId: string | null;
}

export const ZALO_LINK_CONFIRMATION = "Đã kết nối. Từ giờ bạn sẽ nhận lịch dạy hằng ngày tại đây.";
export const ZALO_LINK_REJECTION =
  "Mã không đúng hoặc đã hết hạn. Bạn hãy mở lại mục Đồng bộ & Thông báo trong 1giaovien để lấy mã mới.";
/**
 * Một tài khoản Zalo chỉ phục vụ đúng một tài khoản 1giaovien.
 *
 * Thiếu ràng buộc này thì hai giáo viên nối chung một Zalo sẽ nhận bản tin của
 * cả hai vào cùng một hộp thoại, không cách nào biết tiết nào của ai — và họ
 * vẫn tin rằng lịch mình đang đúng, nên sai mà không ai phát hiện.
 */
export const ZALO_LINK_CHAT_TAKEN =
  "Zalo này đã kết nối với một tài khoản 1giaovien khác. Bạn hãy ngắt kết nối ở tài khoản đó trước, hoặc dùng một tài khoản Zalo khác.";

const BACKOFF_START_MS = 1_000;
const BACKOFF_MAX_MS = 30_000;

export type PollOutcome = "handled" | "skipped" | "empty";

/**
 * Đúng MỘT lượt long-poll. Tách khỏi vòng lặp để kiểm chứng được từng luật.
 *
 * - `"empty"`: hết giờ mà không có tin nào. Trạng thái BÌNH THƯỜNG (Zalo báo
 *   bằng `error_code: 408`), không phải lỗi, không log.
 * - `"skipped"`: có tin nhưng không phải tin nhắn văn bản, hoặc là tin đã xử
 *   lý rồi. Vẫn tính là đã đọc — không có gì để đọc lại.
 * - `"handled"`: đã xử lý một tin nhắn văn bản.
 */
export async function pollZaloUpdatesOnce(
  db: SupabaseClient,
  bot: ZaloUpdateSource,
  state: ZaloPollState,
  options: { now?: Date; signal?: AbortSignal } = {},
): Promise<PollOutcome> {
  const update = await bot.getUpdates(LONG_POLL_TIMEOUT_SECONDS, options.signal);
  if (!update) return "empty";
  if (update.eventName !== ZALO_TEXT_MESSAGE_EVENT) return "skipped";
  if (update.messageId !== "" && update.messageId === state.lastMessageId) return "skipped";

  // Nhớ TRƯỚC khi xử lý: nếu một tin nhắn nào đó làm bung lỗi, ta không được
  // xử lý lại chính nó mãi mãi. Tin đó mất — nhưng dù sao Zalo cũng không bao
  // giờ gửi lại, nên không có gì để cứu.
  if (update.messageId !== "") state.lastMessageId = update.messageId;

  await handleUpdate(db, bot, update, options.now ?? new Date());
  return "handled";
}

async function handleUpdate(
  db: SupabaseClient,
  bot: ZaloUpdateSource,
  update: ZaloUpdate,
  now: Date,
): Promise<void> {
  if (!update.text || !update.chatId) return;
  const chatId = update.chatId;
  // Giáo viên gõ mã bằng tay trên điện thoại: khoảng trắng thừa và chữ thường
  // là chuyện thường, không phải mã sai.
  const code = update.text.trim().toUpperCase();
  if (code.length === 0) return;

  // Chống trùng qua các lần khởi động lại: tiến trình có thể chết SAU khi đã
  // ghi liên kết nhưng TRƯỚC khi gửi tin xác nhận. Không có bước này thì lần
  // xử lý lại sẽ thấy mã đã bị đánh dấu "đã dùng" và trả lời "mã không đúng"
  // cho một giáo viên vừa kết nối thành công.
  if (update.messageId !== "") {
    const seen = await db
      .from("timetable_zalo_links").select("owner_user_id")
      .eq("last_message_id", update.messageId).maybeSingle();
    if (seen.error) throw seen.error;
    if (seen.data) return;
  }

  const codeRow = await db
    .from("timetable_zalo_link_codes").select("id, owner_user_id, expires_at")
    .eq("code", code).is("consumed_at", null).maybeSingle();
  if (codeRow.error) throw codeRow.error;

  const row = codeRow.data as { id: string; owner_user_id: string; expires_at: string } | null;
  // Hết hạn kiểm ở đây chứ không đẩy xuống SQL: một điều kiện `.gt()` trong
  // câu truy vấn chỉ được kiểm chứng bởi một Postgres thật, còn nhánh này
  // phải xanh trong test đơn vị.
  if (!row || Date.parse(row.expires_at) <= now.getTime()) {
    await bot.sendMessage(chatId, ZALO_LINK_REJECTION);
    return;
  }

  // Một Zalo chỉ nối được với một tài khoản 1giaovien. Kiểm ở đây để giáo viên
  // nhận được câu giải thích làm được gì tiếp theo; ràng buộc unique trên
  // `chat_id` trong migration là lưới an toàn cho trường hợp hai tin nhắn tới
  // sát nhau và cùng lọt qua phép kiểm này.
  const owner = await db
    .from("timetable_zalo_links").select("owner_user_id")
    .eq("chat_id", chatId).maybeSingle();
  if (owner.error) throw owner.error;
  const existingOwner = (owner.data as { owner_user_id?: unknown } | null)?.owner_user_id;
  if (typeof existingOwner === "string" && existingOwner !== row.owner_user_id) {
    // KHÔNG đánh dấu mã đã dùng: giáo viên còn phải đi ngắt kết nối ở tài khoản
    // kia rồi quay lại nhắn đúng mã này. Tiêu mã ở đây là bắt họ làm lại từ đầu
    // mà không hiểu vì sao.
    await bot.sendMessage(chatId, ZALO_LINK_CHAT_TAKEN);
    return;
  }

  const timestamp = now.toISOString();
  // GHI LIÊN KẾT TRƯỚC MỌI VIỆC KHÁC, kể cả trước khi gửi tin xác nhận. Thứ
  // tự này không phải tuỳ ý: Zalo không gửi lại tin nhắn, nên nếu tiến trình
  // chết giữa chừng thì mã kết nối của giáo viên biến mất không dấu vết. Gửi
  // tin xác nhận hỏng chỉ là thiếu một lời chào; ghi hỏng là giáo viên chờ mãi.
  const link = await db.from("timetable_zalo_links").upsert(
    {
      owner_user_id: row.owner_user_id,
      chat_id: chatId,
      last_message_id: update.messageId === "" ? null : update.messageId,
      linked_at: timestamp,
      updated_at: timestamp,
    },
    { onConflict: "owner_user_id" },
  );
  if (link.error) throw link.error;

  const consume = await db
    .from("timetable_zalo_link_codes")
    .update({ consumed_at: timestamp, updated_at: timestamp })
    .eq("id", row.id);
  if (consume.error) throw consume.error;

  // Tin xác nhận ngay dưới đây HỨA rằng từ giờ sẽ có tin hằng ngày. Lời hứa đó
  // chỉ đúng nếu giáo viên có một hàng tuỳ chọn — nếu không, vòng lặp bản tin
  // sáng sẽ không bao giờ thấy họ. `ignoreDuplicates` để người đã tự tắt nhận
  // tin không bị bật lại chỉ vì nối lại Zalo từ máy khác.
  const prefs = await db.from("timetable_notification_prefs").upsert(
    { owner_user_id: row.owner_user_id, created_at: timestamp, updated_at: timestamp },
    { onConflict: "owner_user_id", ignoreDuplicates: true },
  );
  if (prefs.error) throw prefs.error;

  await bot.sendMessage(chatId, ZALO_LINK_CONFIRMATION);
}

/** Nghỉ có thể cắt ngang: `close()` không được chờ hết một lượt lùi 30 giây. */
function interruptibleSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    timer.unref();
    signal.addEventListener("abort", done, { once: true });
  });
}

/**
 * Vòng lặp long-poll nối đuôi nhau.
 *
 * CHỈ ĐƯỢC CÓ ĐÚNG MỘT tiến trình chạy vòng lặp này trong toàn hệ thống: hai
 * poller cùng lúc sẽ tranh nhau và Zalo trả lỗi 409. Xem
 * `profileStartsZaloReconcilers` — cờ hồ sơ worker là nơi thực thi ràng buộc đó.
 */
export function startZaloLinkReconciler(): ZaloLinkReconciler {
  const token = process.env.ZALO_BOT_TOKEN;
  if (!token) {
    console.warn("[zalo-link] disabled: ZALO_BOT_TOKEN is missing");
    return { close: async () => undefined };
  }
  if (!isValidZaloBotTokenShape(token)) {
    // Không bao giờ in giá trị token. Zalo trả 404 cho token sai định dạng, và
    // một vòng lặp nhận 404 mãi mãi vừa vô ích vừa che mất lỗi thật.
    console.warn("[zalo-link] disabled: ZALO_BOT_TOKEN sai định dạng, cần dạng <botId>:<secret>");
    return { close: async () => undefined };
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.warn("[zalo-link] disabled: Supabase service credentials are missing");
    return { close: async () => undefined };
  }

  const client = createServiceSupabase();
  const bot = new ZaloBotClient(token);
  const controller = new AbortController();
  const state: ZaloPollState = { lastMessageId: null };
  let stopped = false;

  const loop = (async (): Promise<void> => {
    let backoffMs = 0;
    while (!stopped) {
      try {
        await pollZaloUpdatesOnce(client, bot, state, { signal: controller.signal });
        // Một lượt thành công (kể cả "không có tin") xoá hết nợ lùi thời gian.
        backoffMs = 0;
      } catch (error) {
        if (stopped) break;
        // Không log đối tượng lỗi thô: URL của Zalo mang token trong đường dẫn.
        console.error("[zalo-link] poll failed", error instanceof Error ? error.message : error);
        backoffMs = backoffMs === 0 ? BACKOFF_START_MS : Math.min(backoffMs * 2, BACKOFF_MAX_MS);
        await interruptibleSleep(backoffMs, controller.signal);
      }
    }
  })();

  return {
    close: async () => {
      stopped = true;
      // Huỷ request đang treo, nếu không tắt worker sẽ đứng chờ tới 25 giây.
      controller.abort();
      await loop;
    },
  };
}
