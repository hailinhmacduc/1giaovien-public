import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildDailyDigest,
  buildPreschoolDailyDigest,
  coveredPeriods,
  isoWeekStart,
  periodRangeLabel,
  resolveWeek,
  vietnamDateOf,
  vietnameseDayLabel,
  vietnamTimeOf,
  weekEndOf,
  type DigestLesson,
  type PreschoolDigestItem,
  type TimetableEntry,
  type TimetableKind,
  type TimetableOverride,
  type TimetablePeriod,
  sessionFromStartTime,
} from "@soanday/domain";
import { createServiceSupabase } from "./supabase.js";
import { isValidZaloBotTokenShape, ZaloBotClient, type ZaloMessageSender } from "./zalo-bot-client.js";

/**
 * Bản tin sáng: mỗi ngày đúng MỘT tin liệt kê cả ngày, gửi vào giờ do chính
 * giáo viên đặt (mặc định 06:00 giờ Việt Nam).
 *
 * Vòng lặp chạy mỗi phút và tự hỏi "ai đã tới giờ mà hôm nay chưa nhận tin",
 * chứ không hẹn giờ cho từng người: một tiến trình nền có thể khởi động lại
 * bất cứ lúc nào, nên trạng thái phải nằm ở database (`last_digest_sent_on`)
 * chứ không nằm trong bộ nhớ.
 */

export interface ZaloDigestReconciler {
  close(): Promise<void>;
}

export interface RunZaloDigestOptions {
  now?: Date;
  /** Nghỉ giữa hai người nhận. Tài liệu Zalo KHÔNG công bố giới hạn tần suất,
   *  nên phải tự giới hạn: gửi tuần tự, không bao giờ song song. */
  delayMs?: number;
}

/** Quá mốc này thì một "bản tin sáng" đến nơi còn tệ hơn là không đến. */
const RETRY_WINDOW_MINUTES = 120;

export async function runZaloDigest(
  db: SupabaseClient,
  bot: ZaloMessageSender,
  options: RunZaloDigestOptions = {},
): Promise<number> {
  const now = options.now ?? new Date();
  const delayMs = options.delayMs ?? 200;
  const todayVn = vietnamDateOf(now);
  const nowVnTime = vietnamTimeOf(now);

  // Bộ lọc lặp lại hai lần có chủ đích: dưới SQL để không kéo cả bảng về mỗi
  // phút, và lại trong mã nguồn để chính LUẬT đó kiểm chứng được bằng test.
  const prefRows = await db
    .from("timetable_notification_prefs")
    .select("owner_user_id, zalo_digest_enabled, digest_send_at, last_digest_sent_on")
    .eq("zalo_digest_enabled", true)
    .lte("digest_send_at", nowVnTime)
    .or(`last_digest_sent_on.is.null,last_digest_sent_on.lt.${todayVn}`);
  if (prefRows.error) throw prefRows.error;

  const due = (prefRows.data ?? [])
    .map(toPreference)
    .filter((pref) => isDue(pref, todayVn, nowVnTime));

  let sent = 0;
  for (const [index, pref] of due.entries()) {
    try {
      if (await deliverDigest(db, bot, pref, todayVn, nowVnTime)) sent += 1;
    } catch (error) {
      // Một giáo viên lỗi không được chặn những người còn lại.
      console.error(
        "[zalo-digest] teacher failed",
        pref.ownerUserId,
        error instanceof Error ? error.message : error,
      );
    }
    if (delayMs > 0 && index < due.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  return sent;
}

export async function runPreschoolZaloDigest(
  db: SupabaseClient,
  bot: ZaloMessageSender,
  options: RunZaloDigestOptions = {},
): Promise<number> {
  const now = options.now ?? new Date();
  const delayMs = options.delayMs ?? 200;
  const todayVn = vietnamDateOf(now);
  const nowVnTime = vietnamTimeOf(now);
  const prefRows = await db.from("timetable_notification_prefs")
    .select("owner_user_id, preschool_zalo_digest_enabled, preschool_digest_send_at, last_preschool_digest_sent_on")
    .eq("preschool_zalo_digest_enabled", true)
    .lte("preschool_digest_send_at", nowVnTime)
    .or(`last_preschool_digest_sent_on.is.null,last_preschool_digest_sent_on.lt.${todayVn}`);
  if (prefRows.error) throw prefRows.error;
  const due = (prefRows.data ?? []).map((raw) => {
    const row = raw as Row;
    return {
      ownerUserId: str(row.owner_user_id),
      enabled: row.preschool_zalo_digest_enabled === true,
      sendAt: toHhMm(row.preschool_digest_send_at),
      lastSentOn: nullableStr(row.last_preschool_digest_sent_on),
    };
  }).filter((pref) => isDue(pref, todayVn, nowVnTime));

  let sent = 0;
  for (const [index, pref] of due.entries()) {
    try {
      const workspace = await db.from("teacher_workspace_settings").select("preschool_enabled")
        .eq("user_id", pref.ownerUserId).maybeSingle();
      if (workspace.error) throw workspace.error;
      if ((workspace.data as { preschool_enabled?: unknown } | null)?.preschool_enabled !== true) continue;
      const link = await db.from("timetable_zalo_links").select("chat_id")
        .eq("owner_user_id", pref.ownerUserId).maybeSingle();
      if (link.error) throw link.error;
      const chatId = (link.data as { chat_id?: unknown } | null)?.chat_id;
      if (typeof chatId !== "string" || chatId === "") continue;

      const items = await loadTodayPreschoolItems(db, pref.ownerUserId, todayVn);
      const digest = buildPreschoolDailyDigest({ date: todayVn, dayLabel: vietnameseDayLabel(todayVn), items });
      if (digest === null) {
        await markPreschoolSent(db, pref.ownerUserId, todayVn);
      } else {
        try {
          await bot.sendMessage(chatId, digest);
          await markPreschoolSent(db, pref.ownerUserId, todayVn);
          sent += 1;
        } catch (error) {
          console.error("[preschool-zalo-digest] send failed", pref.ownerUserId, error instanceof Error ? error.message : error);
          if (minutesBetween(pref.sendAt, nowVnTime) > RETRY_WINDOW_MINUTES) await markPreschoolSent(db, pref.ownerUserId, todayVn);
        }
      }
    } catch (error) {
      console.error("[preschool-zalo-digest] teacher failed", pref.ownerUserId, error instanceof Error ? error.message : error);
    }
    if (delayMs > 0 && index < due.length - 1) await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  return sent;
}

async function loadTodayPreschoolItems(db: SupabaseClient, ownerUserId: string, todayVn: string): Promise<PreschoolDigestItem[]> {
  const [events, plans] = await Promise.all([
    db.from("preschool_calendar_events").select("title,event_type,start_time,end_time,location")
      .eq("user_id", ownerUserId).eq("event_date", todayVn).order("start_time", { ascending: true, nullsFirst: false }),
    db.from("preschool_plans").select("title,kind,scheduled_time")
      .eq("user_id", ownerUserId).eq("scheduled_date", todayVn).eq("archived", false).order("scheduled_time", { ascending: true, nullsFirst: false }),
  ]);
  if (events.error) throw events.error;
  if (plans.error) throw plans.error;
  const eventLabels: Record<string, string> = { teaching: "Dạy học", activity: "Hoạt động", meeting: "Họp / trao đổi", birthday: "Sinh nhật", field_trip: "Tham quan", custom: "Sự kiện khác" };
  const eventItems = (events.data ?? []).map((raw) => {
    const row = raw as Row;
    return { kind: "event" as const, title: str(row.title), startTime: nullableTime(row.start_time), endTime: nullableTime(row.end_time), label: eventLabels[str(row.event_type)] ?? "Sự kiện", location: nullableStr(row.location) };
  });
  const planItems = (plans.data ?? []).map((raw) => {
    const row = raw as Row;
    const kind = str(row.kind);
    const label = kind === "week" ? "Kế hoạch tuần" : kind === "day" ? "Kế hoạch ngày" : kind === "theme" ? "Kế hoạch chủ đề" : "Giáo án";
    return { kind: "plan" as const, title: str(row.title), startTime: nullableTime(row.scheduled_time), endTime: null, label, location: null };
  });
  return [...eventItems, ...planItems];
}

async function markPreschoolSent(db: SupabaseClient, ownerUserId: string, todayVn: string): Promise<void> {
  const write = await db.from("timetable_notification_prefs").update({ last_preschool_digest_sent_on: todayVn, updated_at: new Date().toISOString() }).eq("owner_user_id", ownerUserId);
  if (write.error) throw write.error;
}

interface DigestPreference {
  ownerUserId: string;
  enabled: boolean;
  /** "HH:MM" giờ Việt Nam. */
  sendAt: string;
  lastSentOn: string | null;
}

function toPreference(raw: unknown): DigestPreference {
  const row = raw as Record<string, unknown>;
  return {
    ownerUserId: String(row.owner_user_id ?? ""),
    enabled: row.zalo_digest_enabled !== false,
    // Postgres `time` về dạng "06:00:00"; so sánh theo "HH:MM".
    sendAt: String(row.digest_send_at ?? "00:00").slice(0, 5),
    lastSentOn: typeof row.last_digest_sent_on === "string" ? row.last_digest_sent_on : null,
  };
}

function isDue(pref: DigestPreference, todayVn: string, nowVnTime: string): boolean {
  if (!pref.enabled || pref.ownerUserId === "") return false;
  if (nowVnTime < pref.sendAt) return false;
  return pref.lastSentOn === null || pref.lastSentOn < todayVn;
}

/** Trả true khi đã thật sự gửi được một tin. */
async function deliverDigest(
  db: SupabaseClient,
  bot: ZaloMessageSender,
  pref: DigestPreference,
  todayVn: string,
  nowVnTime: string,
): Promise<boolean> {
  const linkRow = await db
    .from("timetable_zalo_links").select("chat_id")
    .eq("owner_user_id", pref.ownerUserId).maybeSingle();
  if (linkRow.error) throw linkRow.error;
  const chatId = (linkRow.data as { chat_id?: unknown } | null)?.chat_id;
  // Chưa kết nối Zalo: không có gì để làm, và KHÔNG đánh dấu — ngày họ kết nối
  // xong là ngày họ phải nhận được tin ngay.
  if (typeof chatId !== "string" || chatId === "") return false;

  const lessons = await loadTodayLessons(db, pref.ownerUserId, todayVn);
  const digest = buildDailyDigest({
    date: todayVn,
    dayLabel: vietnameseDayLabel(todayVn),
    lessons,
  });

  // Ngày trống: không gửi gì, nhưng vẫn đánh dấu — nếu không, vòng lặp sẽ dựng
  // lại cả tuần lịch của người này mỗi phút suốt cả ngày.
  if (digest === null) {
    await markSent(db, pref.ownerUserId, todayVn);
    return false;
  }

  try {
    await bot.sendMessage(chatId, digest);
  } catch (error) {
    console.error(
      "[zalo-digest] send failed",
      pref.ownerUserId,
      error instanceof Error ? error.message : error,
    );
    // Còn trong cửa sổ thử lại: KHÔNG đánh dấu, lượt sau gửi lại.
    if (minutesBetween(pref.sendAt, nowVnTime) <= RETRY_WINDOW_MINUTES) return false;
    // Quá cửa sổ: đánh dấu và bỏ hẳn. Một "bản tin sáng" đến lúc 6 giờ chiều
    // còn tệ hơn là không đến.
    await markSent(db, pref.ownerUserId, todayVn);
    return false;
  }

  await markSent(db, pref.ownerUserId, todayVn);
  return true;
}

async function markSent(db: SupabaseClient, ownerUserId: string, todayVn: string): Promise<void> {
  const write = await db
    .from("timetable_notification_prefs")
    .update({ last_digest_sent_on: todayVn, updated_at: new Date().toISOString() })
    .eq("owner_user_id", ownerUserId);
  if (write.error) throw write.error;
}

/** Khoảng cách phút giữa hai mốc "HH:MM" trong cùng một ngày. */
function minutesBetween(from: string, to: string): number {
  return toMinutes(to) - toMinutes(from);
}

function toMinutes(hhmm: string): number {
  return Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
}

/**
 * Các tiết của riêng ngày hôm nay.
 *
 * Đi qua `resolveWeek` chứ KHÔNG tự viết lại luật lặp/ngoại lệ: đó là cùng
 * hàm mà lưới trên giao diện và feed ICS đang dùng. Viết bản thứ ba ở đây là
 * tạo ra phiên bản sự thật thứ ba, và ba phiên bản thì chắc chắn sẽ lệch nhau.
 */
async function loadTodayLessons(
  db: SupabaseClient,
  ownerUserId: string,
  todayVn: string,
): Promise<DigestLesson[]> {
  const termRow = await db
    .from("timetable_terms").select("id")
    .eq("owner_user_id", ownerUserId).eq("is_current", true).maybeSingle();
  if (termRow.error) throw termRow.error;
  const termId = (termRow.data as { id?: unknown } | null)?.id;
  // Chưa có học kỳ nào đang chọn ⇒ chưa có lịch. Tiến trình nền KHÔNG tự dựng
  // học kỳ mặc định: đó là việc của lần đầu giáo viên mở màn hình TKB.
  if (typeof termId !== "string") return [];

  const weekStart = isoWeekStart(todayVn);
  const weekEnd = weekEndOf(weekStart);

  const periodRows = await db
    .from("timetable_periods").select("*")
    .eq("owner_user_id", ownerUserId).order("position", { ascending: true });
  if (periodRows.error) throw periodRows.error;
  const periods = (periodRows.data ?? []).map(toPeriod);

  const entryRows = await db
    .from("timetable_entries").select("*")
    .eq("owner_user_id", ownerUserId).eq("term_id", termId)
    .lte("effective_from", weekEnd).gte("effective_to", weekStart);
  if (entryRows.error) throw entryRows.error;
  const entries = (entryRows.data ?? []).map(toEntry);
  if (entries.length === 0) return [];

  // Ngoại lệ phải lấy theo occurs_on HOẶC moved_to_date: một buổi có thể bị
  // dời TỪ tuần khác VÀO tuần này.
  const overrideRows = await db
    .from("timetable_overrides").select("*")
    .eq("owner_user_id", ownerUserId)
    .in("entry_id", entries.map((entry) => entry.id))
    .or(
      `and(occurs_on.gte.${weekStart},occurs_on.lte.${weekEnd}),` +
      `and(moved_to_date.gte.${weekStart},moved_to_date.lte.${weekEnd})`,
    );
  if (overrideRows.error) throw overrideRows.error;

  const grid = resolveWeek({
    periods, entries, overrides: (overrideRows.data ?? []).map(toOverride), weekStart,
  });

  const periodById = new Map(periods.map((period) => [period.id, period]));
  return grid.cells
    .filter((cell) => cell.renderedOn === todayVn)
    .flatMap((cell) => {
      const period = periodById.get(cell.periodId);
      // resolveWeek chỉ phát ra ô có periodId nằm trong `periods`, nên nhánh
      // này không xảy ra thật — giữ phòng thủ, đúng phong cách sẵn có.
      if (!period) return [];
      // Tiết đôi là MỘT dòng "Tiết 2–3 · 07:50–09:35", nhưng dòng Tổng vẫn đếm 2.
      const covered = coveredPeriods(periods, cell.periodId, cell.periodSpan);
      return [{
        periodLabel: periodRangeLabel(covered),
        startTime: period.startTime,
        endTime: (covered[covered.length - 1] ?? period).endTime,
        periodCount: covered.length,
        title: cell.title,
        classLabel: cell.classLabel,
        room: cell.room,
      }];
    });
}

/**
 * Chỗ giao nhau giữa snake_case của Postgres và camelCase của domain, bản của
 * worker. Cố ý KHÔNG dùng chung với apps/web/lib/timetable/serialize.ts: file
 * đó nằm trong apps/web nên worker không với tới được.
 */
type Row = Record<string, unknown>;

const str = (value: unknown): string => (typeof value === "string" ? value : "");
const nullableStr = (value: unknown): string | null => (typeof value === "string" ? value : null);

/** Postgres `time` về dạng "07:00:00"; bản tin hiển thị "07:00". */
const toHhMm = (value: unknown): string => str(value).slice(0, 5);
const nullableTime = (value: unknown): string | null => typeof value === "string" ? value.slice(0, 5) : null;

function toPeriod(raw: unknown): TimetablePeriod {
  const row = raw as Row;
  return {
    id: str(row.id),
    position: Number(row.position ?? 0),
    // Worker và web deploy độc lập, nên có lúc worker đọc hàng chưa qua
    // migration 0150 (chưa có cột `session`). Suy từ giờ vào tiết để bản tin
    // không bao giờ gán nhầm cả buổi chiều thành buổi sáng.
    session: row.session ? (str(row.session) as TimetablePeriod["session"]) : sessionFromStartTime(toHhMm(row.start_time)),
    label: str(row.label),
    startTime: toHhMm(row.start_time),
    endTime: toHhMm(row.end_time),
  };
}

function toEntry(raw: unknown): TimetableEntry {
  const row = raw as Row;
  return {
    id: str(row.id),
    termId: str(row.term_id),
    dayOfWeek: Number(row.day_of_week ?? 0),
    periodId: str(row.period_id),
    // Hàng trước migration 0152 không có cột này: một tiết đơn.
    periodSpan: Math.max(1, Number(row.period_span ?? 1) || 1),
    kind: str(row.kind) as TimetableKind,
    title: str(row.title),
    subjectId: nullableStr(row.subject_id),
    subjectLabel: nullableStr(row.subject_label),
    classLabel: nullableStr(row.class_label),
    room: nullableStr(row.room),
    note: nullableStr(row.note),
    effectiveFrom: str(row.effective_from),
    effectiveTo: str(row.effective_to),
  };
}

function toOverride(raw: unknown): TimetableOverride {
  const row = raw as Row;
  return {
    id: str(row.id),
    entryId: str(row.entry_id),
    occursOn: str(row.occurs_on),
    action: str(row.action) as TimetableOverride["action"],
    kind: row.kind === null ? null : (str(row.kind) as TimetableKind),
    title: nullableStr(row.title),
    subjectId: nullableStr(row.subject_id),
    subjectLabel: nullableStr(row.subject_label),
    classLabel: nullableStr(row.class_label),
    room: nullableStr(row.room),
    note: nullableStr(row.note),
    movedToDate: nullableStr(row.moved_to_date),
    movedToPeriodId: nullableStr(row.moved_to_period_id),
    periodSpan: row.period_span === null || row.period_span === undefined ? null : Number(row.period_span),
  };
}

/**
 * Quét mỗi phút. Khuôn giống startAccountPurgeReconciler: cờ `running`, chạy
 * ngay một lượt, `setInterval` + `unref()`, `close()` chờ lượt đang chạy xong.
 */
export function startZaloDigestReconciler(intervalMs = 60_000): ZaloDigestReconciler {
  const token = process.env.ZALO_BOT_TOKEN;
  if (!token) {
    console.warn("[zalo-digest] disabled: ZALO_BOT_TOKEN is missing");
    return { close: async () => undefined };
  }
  if (!isValidZaloBotTokenShape(token)) {
    // Không bao giờ in giá trị token. Zalo trả 404 cho token sai định dạng.
    console.warn("[zalo-digest] disabled: ZALO_BOT_TOKEN sai định dạng, cần dạng <botId>:<secret>");
    return { close: async () => undefined };
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.warn("[zalo-digest] disabled: Supabase service credentials are missing");
    return { close: async () => undefined };
  }

  const client = createServiceSupabase();
  const bot = new ZaloBotClient(token);
  let running = false;
  const run = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      const sent = await runZaloDigest(client, bot);
      const preschoolSent = await runPreschoolZaloDigest(client, bot);
      if (sent > 0) console.log(`[zalo-digest] sent ${sent} digest(s)`);
      if (preschoolSent > 0) console.log(`[preschool-zalo-digest] sent ${preschoolSent} digest(s)`);
    } catch (error) {
      // Không log đối tượng lỗi thô: URL của Zalo mang token trong đường dẫn.
      console.error("[zalo-digest] run failed", error instanceof Error ? error.message : error);
    } finally {
      running = false;
    }
  };

  void run();
  const timer = setInterval(() => void run(), intervalMs);
  timer.unref();
  return {
    close: async () => {
      clearInterval(timer);
      // Chờ lượt đang chạy xong: cắt giữa chừng có thể để lại một giáo viên đã
      // nhận tin mà chưa kịp đánh dấu, và sáng mai họ nhận hai tin.
      while (running) await new Promise((resolve) => setTimeout(resolve, 25));
    },
  };
}
