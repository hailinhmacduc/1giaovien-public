import type { SupabaseClient } from "@supabase/supabase-js";
import { buildDailyDigest, isoWeekStart, vietnameseDayLabel, type DigestLesson } from "@soanday/domain";
import { generateZaloLinkCode, zaloLinkCodeExpiry } from "./zalo-link-code.js";
import { loadTimetableWeek } from "./queries.js";

/**
 * Đọc/ghi phần Zalo của một giáo viên: liên kết, mã kết nối, tuỳ chọn nhận tin.
 *
 * Mọi truy vấn ở đây đều đi qua client PHIÊN (RLS bật), và vẫn kèm
 * `.eq("owner_user_id", userId)` — RLS là hàng rào, câu truy vấn nói rõ ý định.
 * Gate là `owner_user_id`, KHÔNG BAO GIỜ là tổ chức: lịch dạy thuộc về cá nhân
 * giáo viên, và một giáo viên thuộc từ hai tổ chức trở lên sẽ bị gate tổ chức
 * chặn sạch (fail-closed).
 */

/** Postgres error code cho xung đột ràng buộc unique. */
const UNIQUE_VIOLATION = "23505";

/** Mặc định của migration 0140, lặp lại ở đây cho người chưa có hàng tuỳ chọn nào. */
const DEFAULT_DIGEST_SEND_AT = "06:00";

/** Postgres `time` trả về "06:00:00"; cả giao diện lẫn worker đều làm việc với "HH:MM". */
function toHhMm(value: unknown): string {
  return typeof value === "string" && value.length >= 5 ? value.slice(0, 5) : DEFAULT_DIGEST_SEND_AT;
}

export interface ZaloNotificationPrefs {
  digestEnabled: boolean;
  digestSendAt: string;
}

export interface ZaloLinkStatus extends ZaloNotificationPrefs {
  linked: boolean;
  botName: string;
  /** Địa chỉ mở thẳng cuộc trò chuyện với bot, để hộp thoại có nút bấm được. */
  botChatUrl: string;
  /** Mã còn hạn và chưa dùng của chính người gọi, nếu có. */
  pendingCode?: string;
  pendingExpiresAt?: string;
}

export interface ZaloPendingCode {
  code: string;
  expiresAt: string;
}

/** Giáo viên đã nối Zalo chưa — chỉ sự tồn tại, không lấy `chat_id`. */
export async function hasZaloLink(db: SupabaseClient, userId: string): Promise<boolean> {
  const result = await db
    .from("timetable_zalo_links").select("owner_user_id", { count: "exact", head: true })
    .eq("owner_user_id", userId);
  if (result.error) throw result.error;
  return (result.count ?? 0) > 0;
}

/** `chat_id` đã lưu, hoặc null khi chưa kết nối. Chỉ dùng ở phía máy chủ, lúc gửi tin. */
export async function loadZaloChatId(db: SupabaseClient, userId: string): Promise<string | null> {
  const result = await db
    .from("timetable_zalo_links").select("chat_id")
    .eq("owner_user_id", userId).maybeSingle();
  if (result.error) throw result.error;
  const chatId = (result.data as { chat_id?: unknown } | null)?.chat_id;
  return typeof chatId === "string" && chatId !== "" ? chatId : null;
}

/** Tuỳ chọn nhận tin, trả về mặc định của migration khi chưa có hàng nào. */
export async function loadNotificationPrefs(
  db: SupabaseClient,
  userId: string,
): Promise<ZaloNotificationPrefs> {
  const result = await db
    .from("timetable_notification_prefs").select("zalo_digest_enabled, digest_send_at")
    .eq("owner_user_id", userId).maybeSingle();
  if (result.error) throw result.error;
  const row = result.data as { zalo_digest_enabled?: unknown; digest_send_at?: unknown } | null;
  if (!row) return { digestEnabled: true, digestSendAt: DEFAULT_DIGEST_SEND_AT };
  return {
    digestEnabled: row.zalo_digest_enabled !== false,
    digestSendAt: toHhMm(row.digest_send_at),
  };
}

/**
 * Mã chưa dùng và còn hạn của người gọi, hoặc null.
 *
 * Hết hạn kiểm trong mã nguồn chứ không đẩy xuống một điều kiện `.gt()` trong
 * SQL — cùng lý do với `zalo-link-reconciler`: một điều kiện trong câu truy vấn
 * chỉ được kiểm chứng bởi một Postgres thật, còn luật này phải xanh trong test
 * đơn vị. `order` giảm dần rồi `limit(1)`: hàng mới nhất là hàng có hạn xa
 * nhất, nên nếu chính nó đã hết hạn thì mọi hàng còn lại cũng vậy.
 */
export async function findPendingLinkCode(
  db: SupabaseClient,
  userId: string,
  now: Date,
): Promise<ZaloPendingCode | null> {
  // `code` là tiêu chí phụ, và nó BẮT BUỘC phải có: hai mã đúc trong cùng một
  // giây mang `expires_at` y hệt nhau, nên chỉ sắp theo `expires_at` là một
  // thứ tự KHÔNG XÁC ĐỊNH — lượt dò này trả mã A, lượt sau trả mã B, và giáo
  // viên thấy mã trên màn hình đổi giữa chừng trong lúc đang gõ. `code` unique
  // toàn bảng nên thêm nó vào là có thứ tự toàn phần, mọi nơi đọc đều đồng ý
  // với nhau. Đã quan sát thật: hai mã cùng hết hạn lúc 09:57.
  const result = await db
    .from("timetable_zalo_link_codes").select("code, expires_at")
    .eq("owner_user_id", userId).is("consumed_at", null)
    .order("expires_at", { ascending: false })
    .order("code", { ascending: true })
    .limit(1);
  if (result.error) throw result.error;
  const row = (result.data ?? [])[0] as { code?: unknown; expires_at?: unknown } | undefined;
  if (!row || typeof row.code !== "string" || typeof row.expires_at !== "string") return null;
  if (Date.parse(row.expires_at) <= now.getTime()) return null;
  return { code: row.code, expiresAt: row.expires_at };
}

/**
 * Mã kết nối của người gọi — TÁI DÙNG mã đang còn hạn, chỉ sinh mới khi không
 * còn mã nào hợp lệ.
 *
 * Tái dùng không phải để tiết kiệm hàng trong bảng: giáo viên mở hộp thoại,
 * chuyển sang Zalo, gõ dở mã, rồi quay lại — nếu mỗi lần mở lại sinh một mã
 * khác thì đúng cái mã họ vừa gõ trở thành vô nghĩa, và họ không hiểu vì sao
 * bot trả lời "mã không đúng".
 */
export async function issueLinkCode(
  db: SupabaseClient,
  userId: string,
  now: Date = new Date(),
): Promise<ZaloPendingCode> {
  const pending = await findPendingLinkCode(db, userId, now);
  if (pending) return pending;

  const expiresAt = zaloLinkCodeExpiry(now).toISOString();
  // `code` là unique toàn bảng. Với 30^6 tổ hợp, đụng nhau gần như không xảy
  // ra — nhưng "gần như" nhân với mọi giáo viên trong nhiều năm thì vẫn xảy
  // ra, và khi đó câu trả lời đúng là bốc lại chứ không phải một lỗi 500.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const result = await db
      .from("timetable_zalo_link_codes")
      .insert({ owner_user_id: userId, code: generateZaloLinkCode(), expires_at: expiresAt })
      .select("code, expires_at").single();
    if (!result.error) {
      // KHÔNG trả hàng vừa chèn, mà đọc lại bằng phép đọc xác định ở trên.
      //
      // Hai lượt gọi song song (React 18 Strict Mode gắn hiệu ứng hai lần
      // trong dev là đủ để gây ra) đều thấy "chưa có mã hợp lệ" trước khi bên
      // nào kịp ghi, nên cả hai cùng chèn. Nếu mỗi bên trả mã của chính mình
      // thì màn hình hiện một mã còn `status` trả mã kia. Đọc lại khiến cả hai
      // cùng nhận một mã duy nhất.
      //
      // Hàng thừa để mặc: nó chưa dùng, hết hạn sau 15 phút, thuộc đúng giáo
      // viên đó, và nếu họ có lỡ gõ nó thì vẫn khớp. Xoá hàng thừa mới là chỗ
      // đẻ ra cuộc đua thật sự — hai lượt xoá của nhau có thể để lại giáo viên
      // cầm một mã vừa bị xoá.
      const settled = await findPendingLinkCode(db, userId, now);
      if (settled) return settled;
      const row = result.data as { code: string; expires_at: string };
      return { code: row.code, expiresAt: row.expires_at };
    }
    if (result.error.code !== UNIQUE_VIOLATION) throw result.error;
  }
  throw new Error("zalo_link_code_collision");
}

/** Trạng thái đầy đủ mà hộp thoại kết nối cần cho một lượt dò. */
export async function loadZaloStatus(
  db: SupabaseClient,
  userId: string,
  botName: string,
  botChatUrl: string,
  now: Date = new Date(),
): Promise<ZaloLinkStatus> {
  const [linked, prefs] = await Promise.all([
    hasZaloLink(db, userId),
    loadNotificationPrefs(db, userId),
  ]);

  // Đã kết nối thì không còn mã nào để hiện — và cũng không nên đi tìm: hộp
  // thoại chuyển ngay sang màn đã kết nối và dừng dò.
  const pending = linked ? null : await findPendingLinkCode(db, userId, now);

  return {
    linked,
    botName,
    botChatUrl,
    ...prefs,
    ...(pending ? { pendingCode: pending.code, pendingExpiresAt: pending.expiresAt } : {}),
  };
}

/**
 * Ngắt kết nối: xoá hàng `timetable_zalo_links` của chính người gọi.
 *
 * GIỮ NGUYÊN `timetable_notification_prefs` — có chủ đích. Giờ nhận tin là một
 * lựa chọn cá nhân mà giáo viên đã cân nhắc; ngắt kết nối là chuyện của KÊNH
 * GỬI, không phải của sở thích. Nối lại từ máy khác mà thấy giờ đã chọn quay
 * về 06:00 là một mất mát nhỏ nhưng khó hiểu. Vòng lặp bản tin cũng đã tự bỏ
 * qua người không có `chat_id` (xem `deliverDigest`), nên một hàng tuỳ chọn
 * "mồ côi" là hoàn toàn vô hại.
 */
export async function unlinkZalo(db: SupabaseClient, userId: string): Promise<void> {
  const result = await db.from("timetable_zalo_links").delete().eq("owner_user_id", userId);
  if (result.error) throw result.error;
}

/**
 * Cập nhật tuỳ chọn nhận tin. `upsert` chứ không `update`: một giáo viên có
 * thể chưa có hàng nào (hàng chỉ được gieo lúc kết nối thành công), và một
 * lệnh `update` không chạm hàng nào sẽ im lặng không làm gì.
 */
export async function updateNotificationPrefs(
  db: SupabaseClient,
  userId: string,
  patch: { digestEnabled?: boolean; digestSendAt?: string },
): Promise<ZaloNotificationPrefs> {
  const result = await db
    .from("timetable_notification_prefs").upsert(
      {
        owner_user_id: userId,
        ...(patch.digestEnabled === undefined ? {} : { zalo_digest_enabled: patch.digestEnabled }),
        ...(patch.digestSendAt === undefined ? {} : { digest_send_at: patch.digestSendAt }),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "owner_user_id" },
    )
    .select("zalo_digest_enabled, digest_send_at").single();
  if (result.error) throw result.error;
  const row = result.data as { zalo_digest_enabled?: unknown; digest_send_at?: unknown };
  return {
    digestEnabled: row.zalo_digest_enabled !== false,
    digestSendAt: toHhMm(row.digest_send_at),
  };
}

/** Ngày trống KHÔNG im lặng ở nút "Gửi thử" — xem `buildTestDigestText`. */
export const ZALO_TEST_EMPTY_DAY_TEXT = "Hôm nay bạn không có tiết dạy. (Tin thử từ 1giaovien)";

/**
 * Nội dung tin thử: lịch dạy HÔM NAY của người gọi.
 *
 * Đi qua `loadTimetableWeek` (chính là `resolveWeek`) chứ KHÔNG tự viết lại
 * luật lặp/ngoại lệ — đó là cùng hàm mà lưới trên giao diện, feed ICS và vòng
 * lặp bản tin sáng đang dùng. Một bản thứ tư của cùng luật thì chắc chắn sẽ
 * lệch với ba bản kia.
 *
 * KHÁC bản tin tự động ở đúng một điểm: ngày trống vẫn gửi một tin ngắn. Bản
 * tin tự động im lặng ngày trống là đúng (không ai muốn nhận "hôm nay bạn rảnh"
 * mỗi Chủ Nhật), nhưng một nút "Gửi thử ngay" mà im lặng thì người bấm không
 * phân biệt được "đã chạy" với "đang hỏng".
 */
export async function buildTestDigestText(
  db: SupabaseClient,
  userId: string,
  today: string,
): Promise<string> {
  const view = await loadTimetableWeek(db, userId, { weekStart: isoWeekStart(today), today });
  const periodById = new Map(view.periods.map((period) => [period.id, period]));

  const lessons: DigestLesson[] = view.grid.cells
    .filter((cell) => cell.renderedOn === today)
    .flatMap((cell) => {
      const period = periodById.get(cell.periodId);
      // resolveWeek chỉ phát ra ô có periodId nằm trong `periods`, nên nhánh
      // này không xảy ra thật — giữ phòng thủ, đúng phong cách sẵn có.
      if (!period) return [];
      return [{
        periodLabel: period.label,
        startTime: period.startTime,
        endTime: period.endTime,
        title: cell.title,
        classLabel: cell.classLabel,
        room: cell.room,
      }];
    });

  const digest = buildDailyDigest({ date: today, dayLabel: vietnameseDayLabel(today), lessons });
  return digest ?? ZALO_TEST_EMPTY_DAY_TEXT;
}
