import type { SupabaseClient } from "@supabase/supabase-js";
import { buildPreschoolDailyDigest, vietnameseDayLabel, type PreschoolDigestItem } from "@soanday/domain";
import { findPendingLinkCode, hasZaloLink, loadZaloChatId } from "../timetable/zalo-link.js";

const DEFAULT_SEND_AT = "06:00";
const hhmm = (value: unknown) => typeof value === "string" && value.length >= 5 ? value.slice(0, 5) : DEFAULT_SEND_AT;
const nullableTime = (value: unknown) => typeof value === "string" ? value.slice(0, 5) : null;
type Row = Record<string, unknown>;

export interface PreschoolZaloPrefs { digestEnabled: boolean; digestSendAt: string }

export async function loadPreschoolZaloPrefs(db: SupabaseClient, userId: string): Promise<PreschoolZaloPrefs> {
  const result = await db.from("timetable_notification_prefs")
    .select("preschool_zalo_digest_enabled,preschool_digest_send_at")
    .eq("owner_user_id", userId).maybeSingle();
  if (result.error) throw result.error;
  const row = result.data as Row | null;
  return { digestEnabled: row?.preschool_zalo_digest_enabled === true, digestSendAt: hhmm(row?.preschool_digest_send_at) };
}

export async function updatePreschoolZaloPrefs(db: SupabaseClient, userId: string, patch: Partial<PreschoolZaloPrefs>): Promise<PreschoolZaloPrefs> {
  const result = await db.from("timetable_notification_prefs").upsert({
    owner_user_id: userId,
    ...(patch.digestEnabled === undefined ? {} : { preschool_zalo_digest_enabled: patch.digestEnabled }),
    ...(patch.digestSendAt === undefined ? {} : { preschool_digest_send_at: patch.digestSendAt }),
    updated_at: new Date().toISOString(),
  }, { onConflict: "owner_user_id" }).select("preschool_zalo_digest_enabled,preschool_digest_send_at").single();
  if (result.error) throw result.error;
  const row = result.data as Row;
  return { digestEnabled: row.preschool_zalo_digest_enabled === true, digestSendAt: hhmm(row.preschool_digest_send_at) };
}

export async function loadPreschoolZaloStatus(db: SupabaseClient, userId: string, botName: string, botChatUrl: string, now = new Date()) {
  const [linked, prefs] = await Promise.all([hasZaloLink(db, userId), loadPreschoolZaloPrefs(db, userId)]);
  const pending = linked ? null : await findPendingLinkCode(db, userId, now);
  return { linked, botName, botChatUrl, ...prefs, ...(pending ? { pendingCode: pending.code, pendingExpiresAt: pending.expiresAt } : {}) };
}

export async function loadPreschoolDigestItems(db: SupabaseClient, userId: string, date: string): Promise<PreschoolDigestItem[]> {
  const [events, plans] = await Promise.all([
    db.from("preschool_calendar_events").select("title,event_type,start_time,end_time,location").eq("user_id", userId).eq("event_date", date).order("start_time", { ascending: true, nullsFirst: false }),
    db.from("preschool_plans").select("title,kind,scheduled_time").eq("user_id", userId).eq("scheduled_date", date).eq("archived", false).order("scheduled_time", { ascending: true, nullsFirst: false }),
  ]);
  if (events.error) throw events.error;
  if (plans.error) throw plans.error;
  const eventLabels: Record<string, string> = { teaching: "Dạy học", activity: "Hoạt động", meeting: "Họp / trao đổi", birthday: "Sinh nhật", field_trip: "Tham quan", custom: "Sự kiện khác" };
  return [
    ...(events.data ?? []).map((raw) => { const row = raw as Row; return { kind: "event" as const, title: String(row.title ?? ""), startTime: nullableTime(row.start_time), endTime: nullableTime(row.end_time), label: eventLabels[String(row.event_type)] ?? "Sự kiện", location: typeof row.location === "string" ? row.location : null }; }),
    ...(plans.data ?? []).map((raw) => { const row = raw as Row; const kind = String(row.kind ?? ""); return { kind: "plan" as const, title: String(row.title ?? ""), startTime: nullableTime(row.scheduled_time), endTime: null, label: kind === "week" ? "Kế hoạch tuần" : kind === "day" ? "Kế hoạch ngày" : kind === "theme" ? "Kế hoạch chủ đề" : "Giáo án", location: null }; }),
  ];
}

export const PRESCHOOL_ZALO_TEST_EMPTY_TEXT = "Hôm nay chưa có sự kiện hoặc giáo án Mầm non. (Tin thử từ 1giaovien)";

export async function buildPreschoolTestDigestText(db: SupabaseClient, userId: string, date: string): Promise<string> {
  return buildPreschoolDailyDigest({ date, dayLabel: vietnameseDayLabel(date), items: await loadPreschoolDigestItems(db, userId, date) }) ?? PRESCHOOL_ZALO_TEST_EMPTY_TEXT;
}

export { loadZaloChatId };
