import type { SupabaseClient } from "@supabase/supabase-js";
import {
  isoWeekStart, lastDateOfMonth, resolveWeek, resolveMonth, weekEndOf,
  type ExistingSlot, type MonthGrid, type OccurrenceOverrideState, type TimetableEntry, type TimetableFilters,
  type TimetableOverride, type TimetableOverrideAction, type TimetablePeriod, type TimetableTerm, type WeekGrid,
} from "@soanday/domain";
import { ensureTimetableBootstrap } from "./defaults.js";
import { toEntry, toOverride, toPeriod, toTerm } from "./serialize.js";
import { hasActiveFeedToken } from "./feed-token.js";
// Đổi tên khi nhập để không lẫn với biến cục bộ `hasZaloLink` ngay bên dưới.
import { hasZaloLink as hasZaloLinkRow } from "./zalo-link.js";

export interface TimetableWeekView {
  terms: TimetableTerm[];
  term: TimetableTerm;
  periods: TimetablePeriod[];
  grid: WeekGrid;
  /** Distinct values already used, to drive the filter dropdowns and the input suggestions. */
  classOptions: string[];
  subjectOptions: string[];
  /**
   * Whether the teacher already has an active calendar feed token — never
   * the token/URL itself, so the sync dialog is the only thing that ever
   * puts the secret feed URL into a response. Seeds SyncCard's "Đã kết nối"
   * pill correctly on first paint, before the dialog has ever been opened.
   */
  hasFeedToken: boolean;
  /**
   * Whether the teacher has already linked a Zalo chat. Same reasoning as
   * `hasFeedToken`: a plain boolean, never the `chat_id`, seeded from the
   * server so SyncCard's Zalo pill is right on first paint instead of
   * flickering from "Kết nối" to "Đã kết nối" once the dialog fetches.
   */
  hasZaloLink: boolean;
}

export async function loadTimetableWeek(
  db: SupabaseClient,
  userId: string,
  options: { termId?: string; weekStart: string; today: string; filters?: TimetableFilters },
): Promise<TimetableWeekView> {
  const { terms, periods } = await ensureTimetableBootstrap(db, userId, options.today);
  const term =
    terms.find((candidate) => candidate.id === options.termId) ??
    terms.find((candidate) => candidate.isCurrent) ??
    terms[0];
  // ensureTimetableBootstrap luôn tạo ra ít nhất một học kỳ, nên nhánh này
  // không bao giờ chạy thật — chỉ để thoả noUncheckedIndexedAccess.
  if (!term) throw new Error("timetable_bootstrap_returned_no_term");

  const weekEnd = weekEndOf(options.weekStart);

  const entryRows = await db
    .from("timetable_entries").select("*")
    .eq("owner_user_id", userId).eq("term_id", term.id)
    // Chỉ lấy mẫu có khoảng hiệu lực chạm vào tuần đang xem.
    .lte("effective_from", weekEnd).gte("effective_to", options.weekStart);
  if (entryRows.error) throw entryRows.error;
  const entries: TimetableEntry[] = (entryRows.data ?? []).map(toEntry);

  // Ngoại lệ phải lấy theo occurs_on HOẶC moved_to_date: một buổi có thể bị dời
  // TỪ tuần khác VÀO tuần này, lúc đó occurs_on nằm ngoài khoảng.
  const overrideRows = entries.length === 0
    ? { data: [], error: null as null }
    : await db
        .from("timetable_overrides").select("*")
        .eq("owner_user_id", userId)
        .in("entry_id", entries.map((entry) => entry.id))
        .or(
          `and(occurs_on.gte.${options.weekStart},occurs_on.lte.${weekEnd}),` +
          `and(moved_to_date.gte.${options.weekStart},moved_to_date.lte.${weekEnd})`,
        );
  if (overrideRows.error) throw overrideRows.error;

  const grid = resolveWeek({
    periods,
    entries,
    overrides: (overrideRows.data ?? []).map(toOverride),
    weekStart: options.weekStart,
    filters: options.filters ?? {},
  });

  const [usedClasses, subjectOptions, homeroomClasses, hasFeedToken, hasZaloLink] = await Promise.all([
    distinctColumn(db, userId, term.id, "class_label"),
    distinctColumn(db, userId, term.id, "subject_label"),
    homeroomClassNames(db, userId),
    hasActiveFeedToken(db, userId),
    hasZaloLinkRow(db, userId),
  ]);

  // Gợi ý gồm cả lớp đã xếp trong TKB lẫn lớp chủ nhiệm trong Sổ chủ nhiệm, để
  // lần đầu mở trang đã có sẵn thứ để chọn thay vì một ô trống hoàn toàn.
  const classOptions = [...new Set([...usedClasses, ...homeroomClasses])]
    .sort((a, b) => a.localeCompare(b, "vi"));

  return { terms, term, periods, grid, classOptions, subjectOptions, hasFeedToken, hasZaloLink };
}

/**
 * The month grid for one already-resolved term. Takes `term`/`periods` as
 * arguments rather than re-running `ensureTimetableBootstrap` itself — the
 * page always loads the current week view first (for the right rail's
 * "Hôm nay" / "Tổng quan tuần này" cards, which stay pinned to the real
 * current week regardless of which month is being browsed), and that call
 * already resolved them, so a second full bootstrap here would just repeat
 * the same round trips for no reason.
 */
export async function loadTimetableMonthGrid(
  db: SupabaseClient,
  userId: string,
  term: TimetableTerm,
  periods: TimetablePeriod[],
  month: string,
  filters: TimetableFilters = {},
): Promise<MonthGrid> {
  // Cùng logic biên với loadTimetableWeek, chỉ khác là biên là toàn bộ các
  // tuần mà lưới tháng chạm vào (có thể lấn sang tháng trước/sau), không phải
  // một tuần đơn.
  const gridStart = isoWeekStart(`${month}-01`);
  const gridEnd = weekEndOf(isoWeekStart(lastDateOfMonth(month)));

  const entryRows = await db
    .from("timetable_entries").select("*")
    .eq("owner_user_id", userId).eq("term_id", term.id)
    .lte("effective_from", gridEnd).gte("effective_to", gridStart);
  if (entryRows.error) throw entryRows.error;
  const entries: TimetableEntry[] = (entryRows.data ?? []).map(toEntry);

  const overrideRows = entries.length === 0
    ? { data: [], error: null as null }
    : await db
        .from("timetable_overrides").select("*")
        .eq("owner_user_id", userId)
        .in("entry_id", entries.map((entry) => entry.id))
        .or(
          `and(occurs_on.gte.${gridStart},occurs_on.lte.${gridEnd}),` +
          `and(moved_to_date.gte.${gridStart},moved_to_date.lte.${gridEnd})`,
        );
  if (overrideRows.error) throw overrideRows.error;

  return resolveMonth({
    periods, entries, overrides: (overrideRows.data ?? []).map(toOverride), month, filters,
  });
}

export interface TimetableFeedData {
  term: TimetableTerm;
  periods: TimetablePeriod[];
  entries: TimetableEntry[];
  overrides: TimetableOverride[];
}

/**
 * Everything needed to render the whole term's ICS feed — unlike
 * `loadTimetableWeek`, this is NOT scoped to one week's window: the feed
 * expands every occurrence across the term, so it needs every entry and
 * every override the term owns, not just the ones touching one week.
 */
export async function loadTimetableFeedData(
  db: SupabaseClient, userId: string, today: string,
): Promise<TimetableFeedData> {
  const { terms, periods } = await ensureTimetableBootstrap(db, userId, today);
  const term = terms.find((candidate) => candidate.isCurrent) ?? terms[0];
  // ensureTimetableBootstrap luôn tạo ra ít nhất một học kỳ (xem loadTimetableWeek ở trên).
  if (!term) throw new Error("timetable_bootstrap_returned_no_term");

  const entryRows = await db
    .from("timetable_entries").select("*")
    .eq("owner_user_id", userId).eq("term_id", term.id);
  if (entryRows.error) throw entryRows.error;
  const entries: TimetableEntry[] = (entryRows.data ?? []).map(toEntry);

  const overrideRows = entries.length === 0
    ? { data: [], error: null as null }
    : await db
        .from("timetable_overrides").select("*")
        .eq("owner_user_id", userId)
        .in("entry_id", entries.map((entry) => entry.id));
  if (overrideRows.error) throw overrideRows.error;

  return { term, periods, entries, overrides: (overrideRows.data ?? []).map(toOverride) };
}

/** Lớp giáo viên chủ nhiệm — chỉ để gợi ý; TKB không phụ thuộc Sổ chủ nhiệm. */
async function homeroomClassNames(db: SupabaseClient, userId: string): Promise<string[]> {
  const result = await db
    .from("homeroom_classes").select("name")
    .eq("homeroom_teacher_id", userId).eq("status", "active");
  // Giáo viên chưa dùng Sổ chủ nhiệm, hoặc RLS chặn: gợi ý rỗng, không phải lỗi.
  if (result.error) return [];
  return (result.data ?? [])
    .map((row) => (row as { name?: unknown }).name)
    .filter((name): name is string => typeof name === "string" && name.trim().length > 0);
}

async function distinctColumn(
  db: SupabaseClient, userId: string, termId: string, column: "class_label" | "subject_label",
): Promise<string[]> {
  const result = await db
    .from("timetable_entries").select(column)
    .eq("owner_user_id", userId).eq("term_id", termId).not(column, "is", null);
  if (result.error) throw result.error;
  const values = new Set<string>();
  for (const row of result.data ?? []) {
    const value = (row as Record<string, unknown>)[column];
    if (typeof value === "string" && value.trim()) values.add(value);
  }
  return [...values].sort((a, b) => a.localeCompare(b, "vi"));
}

export async function loadEntry(
  db: SupabaseClient, userId: string, entryId: string,
): Promise<TimetableEntry | null> {
  const result = await db
    .from("timetable_entries").select("*")
    .eq("owner_user_id", userId).eq("id", entryId).maybeSingle();
  if (result.error) throw result.error;
  return result.data ? toEntry(result.data) : null;
}

/**
 * The override already sitting on one occurrence, if any — just the columns
 * `planEntryEdit` needs to decide whether a scope="one" edit should preserve
 * an existing move (F1). Deliberately narrower than `toOverride`'s full row.
 */
export async function loadOverrideForOccurrence(
  db: SupabaseClient, userId: string, entryId: string, occursOn: string,
): Promise<OccurrenceOverrideState | null> {
  const result = await db
    .from("timetable_overrides").select("action, moved_to_date, moved_to_period_id")
    .eq("owner_user_id", userId).eq("entry_id", entryId).eq("occurs_on", occursOn).maybeSingle();
  if (result.error) throw result.error;
  if (!result.data) return null;
  const row = result.data as Record<string, unknown>;
  return {
    action: row.action as TimetableOverrideAction,
    movedToDate: typeof row.moved_to_date === "string" ? row.moved_to_date : null,
    movedToPeriodId: typeof row.moved_to_period_id === "string" ? row.moved_to_period_id : null,
  };
}

export interface TimetableImportContext {
  term: TimetableTerm;
  periods: TimetablePeriod[];
  /** Every slot the term already occupies, as `planTimetableImport` wants it. */
  existing: ExistingSlot[];
}

/**
 * Everything `planTimetableImport` needs, read fresh from the database and
 * scoped to one teacher's own term.
 *
 * Both the preview and the commit route call this — the commit step
 * deliberately re-reads instead of trusting anything the browser posts back,
 * so a client cannot invent a `periodId` or aim a write at someone else's
 * slot. Returns null when the term is not this teacher's, which the routes
 * turn into a 404.
 */
export async function loadTimetableImportContext(
  db: SupabaseClient, userId: string, termId: string,
): Promise<TimetableImportContext | null> {
  const termRow = await db
    .from("timetable_terms").select("*")
    .eq("owner_user_id", userId).eq("id", termId).maybeSingle();
  if (termRow.error) throw termRow.error;
  if (!termRow.data) return null;
  const term = toTerm(termRow.data);

  const [periodRows, entryRows] = await Promise.all([
    db.from("timetable_periods").select("*")
      .eq("owner_user_id", userId).order("position", { ascending: true }),
    db.from("timetable_entries").select("id, day_of_week, period_id, title, class_label")
      .eq("owner_user_id", userId).eq("term_id", term.id),
  ]);
  if (periodRows.error) throw periodRows.error;
  if (entryRows.error) throw entryRows.error;

  const existing: ExistingSlot[] = (entryRows.data ?? []).map((raw) => {
    const row = raw as Record<string, unknown>;
    return {
      entryId: String(row.id),
      dayOfWeek: Number(row.day_of_week),
      periodId: String(row.period_id),
      title: String(row.title ?? ""),
      classLabel: typeof row.class_label === "string" ? row.class_label : null,
    };
  });

  return { term, periods: (periodRows.data ?? []).map(toPeriod), existing };
}
