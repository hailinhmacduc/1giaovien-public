/**
 * Lớp gọi HTTP mỏng tới Zalo Bot API.
 *
 * Ranh giới duy nhất giữa hệ thống và JSON thô của Zalo: mọi thứ đi qua đây
 * đã được chuẩn hoá về kiểu của mình, nên phần còn lại không bao giờ phải
 * đoán xem `result` là một object hay một mảng.
 *
 * BẢO MẬT: token nằm ngay TRONG đường dẫn URL. Vì vậy không bao giờ được đưa
 * URL vào thông điệp lỗi hay log — một dòng "POST https://…/bot<TOKEN>/… 401"
 * là đủ để rò khoá bot vĩnh viễn vào nhật ký vận hành.
 */

/**
 * Host mặc định, đo thật ngày 2026-09-09 bằng token hợp lệ.
 *
 * ĐỪNG "sửa lại cho đúng tài liệu" — lịch sử ở đây rối và người sau rất dễ đi
 * lại đúng vết xe cũ:
 *  - `bot-api.zaloplatforms.com` (host trong tài liệu chính thức) và
 *    `bot-api.zapps.me` đều CHẠY và trả kết quả giống hệt nhau. Ta chọn host
 *    chính thức.
 *  - `bot-api.zapps.vn` không phân giải được tên miền.
 *  - Trước khi có token thật, mọi phép thử đều trả 404 và điều đó từng dẫn tới
 *    kết luận sai rằng host chính thức "không phải API" — thật ra 404 là phản
 *    hồi ĐÚNG cho token sai định dạng hoặc method không tồn tại.
 *
 * Base URL vẫn đọc được từ `ZALO_BOT_API_BASE` vì tài liệu chính thức của Zalo
 * đã từng ghi sai một lần: nếu họ đổi host lần nữa thì phải sửa được bằng cấu
 * hình, không phải bằng một lần deploy.
 */
const DEFAULT_ZALO_BOT_API_BASE = "https://bot-api.zaloplatforms.com";

/** Giới hạn cứng của `sendMessage`: thân tin nhắn 1–2000 ký tự. */
const MESSAGE_LIMIT = 2000;

/**
 * Zalo KHÔNG xếp hàng tin nhắn cũ: chỉ tin gửi TRONG LÚC một lệnh getUpdates
 * đang treo mới về được. Vì vậy giữ kết nối mở càng lâu càng tốt, và gọi lại
 * ngay lập tức sau mỗi lượt — mỗi giây không lắng nghe là một giây tin nhắn
 * của giáo viên mất vĩnh viễn.
 */
export const LONG_POLL_TIMEOUT_SECONDS = 25;

/** Long-poll hết giờ mà không có tin nào. KHÔNG phải sự cố. */
const NO_MESSAGE_ERROR_CODE = 408;

/** `event_name` của một tin nhắn văn bản người dùng gửi tới bot. */
export const ZALO_TEXT_MESSAGE_EVENT = "message.text.received";

export interface ZaloUpdate {
  /** Chuỗi hex do Zalo cấp. KHÔNG có `update_id` — API này không có con trỏ. */
  messageId: string;
  chatId: string | null;
  text: string | null;
  eventName: string | null;
}

/** Chỉ phần gửi tin — cho nơi nào không cần nghe (vòng lặp bản tin sáng). */
export interface ZaloMessageSender {
  sendMessage(chatId: string, text: string): Promise<void>;
}

export class ZaloBotError extends Error {
  /**
   * Mã HTTP khi request hỏng ở tầng vận chuyển, hoặc `error_code` trong thân
   * JSON khi Zalo trả 200 kèm `ok: false` — trường hợp thường gặp hơn nhiều.
   */
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "ZaloBotError";
  }
}

/**
 * Token đúng có dạng `<botId>:<secret>` (botId là chuỗi số dài, secret ~64 ký
 * tự). Thiếu dấu hai chấm là cấu hình sai, và Zalo trả 404 cho mọi lệnh — một
 * vòng lặp chạy mãi với 404 vừa vô ích vừa che mất lỗi thật, nên tốt hơn là
 * tắt hẳn ngay từ đầu.
 */
export function isValidZaloBotTokenShape(token: string): boolean {
  return token.includes(":");
}

export class ZaloBotClient {
  readonly #token: string;
  readonly #fetch: typeof fetch;
  readonly #base: string;

  /** `fetchImpl` tiêm qua constructor để test chạy được mà không chạm mạng. */
  constructor(token: string, fetchImpl: typeof fetch = globalThis.fetch) {
    this.#token = token;
    this.#fetch = fetchImpl;
    this.#base = process.env.ZALO_BOT_API_BASE?.trim() || DEFAULT_ZALO_BOT_API_BASE;
  }

  async getMe(): Promise<{ ok: boolean; name?: string }> {
    const payload = await this.#call("getMe", {});
    this.#assertOk("getMe", payload);
    const result = asRecord(payload.result);
    const name = firstString(result.display_name, result.account_name, result.name);
    return name === null ? { ok: true } : { ok: true, name };
  }

  async sendMessage(chatId: string, text: string): Promise<void> {
    // Cắt ở đây là lưới an toàn cuối cùng, không thay cho việc nơi gọi tự
    // chặn: Zalo từ chối CẢ tin nếu quá 2000, nên thà mất chữ còn hơn mất tin.
    const payload = await this.#call("sendMessage", {
      chat_id: chatId,
      text: text.slice(0, MESSAGE_LIMIT),
    });
    this.#assertOk("sendMessage", payload);
  }

  /**
   * Một lượt long-poll. Trả `null` khi hết giờ mà không có tin nào — đó là
   * trạng thái BÌNH THƯỜNG, không phải lỗi, nên không ném và không log.
   *
   * Không có tham số `offset`: API này trả đúng MỘT update và không có
   * `update_id`, nên không có gì để đánh dấu vị trí. Đọc là mất — một tin đã
   * trả về sẽ không bao giờ quay lại.
   */
  async getUpdates(
    timeoutSeconds: number = LONG_POLL_TIMEOUT_SECONDS,
    signal?: AbortSignal,
  ): Promise<ZaloUpdate | null> {
    const payload = await this.#call("getUpdates", { timeout: timeoutSeconds }, signal);
    if (errorCodeOf(payload) === NO_MESSAGE_ERROR_CODE) return null;
    this.#assertOk("getUpdates", payload);

    const result = asRecord(payload.result);
    const message = asRecord(result.message);
    const chat = asRecord(message.chat);
    const eventName = typeof result.event_name === "string" ? result.event_name : null;
    // Sự kiện không mang tin nhắn nào thì không có gì để xử lý.
    if (eventName === null && Object.keys(message).length === 0) return null;

    return {
      messageId: typeof message.message_id === "string" ? message.message_id : "",
      // chat.id đo thật là chuỗi hex, nhưng chuẩn hoá cả dạng số cho chắc.
      chatId: identityOf(chat.id),
      text: typeof message.text === "string" ? message.text : null,
      eventName,
    };
  }

  /**
   * MỌI phản hồi của Zalo đều là HTTP 200; sự thật nằm ở trường `ok` trong
   * thân JSON. Vì vậy `#call` chỉ ném khi request hỏng ở tầng vận chuyển, còn
   * việc kiểm `ok` do từng method tự làm — `getUpdates` cần đọc `error_code`
   * TRƯỚC khi coi `ok: false` là lỗi.
   */
  async #call(
    method: string,
    body: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    let response: Response;
    try {
      response = await this.#fetch(`${this.#base}/bot${this.#token}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        ...(signal ? { signal } : {}),
      });
    } catch (error) {
      // Lỗi mạng của Node đính nguyên URL vào `message`, mà URL có token —
      // nên lỗi gốc bị nuốt có chủ đích. status 0 = "chưa từng có câu trả lời".
      // Riêng huỷ bỏ chủ động thì để nguyên, nơi gọi cần phân biệt với lỗi thật.
      if (error instanceof Error && error.name === "AbortError") throw error;
      throw new ZaloBotError(0, `zalo_bot_request_failed: ${method}`);
    }

    if (!response.ok) {
      throw new ZaloBotError(response.status, `zalo_bot_http_error: ${method} → ${response.status}`);
    }

    try {
      return asRecord(await response.json());
    } catch {
      throw new ZaloBotError(response.status, `zalo_bot_invalid_json: ${method}`);
    }
  }

  #assertOk(method: string, payload: Record<string, unknown>): void {
    if (payload.ok === true) return;
    const code = errorCodeOf(payload);
    // `description` do Zalo viết ("Request timeout", "Unauthorized") — không
    // bao giờ chứa token, khác hẳn URL.
    const description = typeof payload.description === "string" ? payload.description : "unknown";
    throw new ZaloBotError(code, `zalo_bot_error: ${method} → ${code} ${description}`);
  }
}

function errorCodeOf(payload: Record<string, unknown>): number {
  const code = Number(payload.error_code ?? 0);
  return Number.isFinite(code) ? code : 0;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function identityOf(value: unknown): string | null {
  if (typeof value === "string" && value.length > 0) return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function firstString(...candidates: unknown[]): string | null {
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim().length > 0) return candidate;
  }
  return null;
}
