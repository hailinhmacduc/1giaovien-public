import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, vietnamDayLabel, vietnamMidnight } from "../time/vietnam-day.js";

/** Ranges the "Thống kê hoạt động" card offers. */
export const ACTIVITY_RANGE_DAYS = [7, 30, 90] as const;
export type ActivityRangeDays = (typeof ACTIVITY_RANGE_DAYS)[number];

/** One calendar day of the chart: `date` is that day's 00:00 Vietnam time. */
export interface ActivityPoint {
  date: string;
  label: string;
  count: number;
}

/** The subject (or grade) this teacher planned for most inside the window. */
export interface ActivityTrend {
  name: string;
  count: number;
  percent: number;
}

export interface ActivityStats {
  days: ActivityRangeDays;
  /** Lesson plans this teacher created inside the window. */
  total: number;
  /** Same-length window immediately before it, for the delta. */
  previousTotal: number;
  /** Null when there is nothing to compare against — never a made-up number. */
  changePercent: number | null;
  /** Everything they have ever created, so an idle window can say so. */
  lifetimeTotal: number;
  series: ActivityPoint[];
  subject: ActivityTrend | null;
  grade: ActivityTrend | null;
}

/**
 * Guards against a teacher with an enormous history: the query reads the most
 * recent rows first, so even a truncated read still describes the recent days
 * the card actually draws.
 */
const MAX_ROWS = 5_000;

type LessonRow = { created_at: string; subject_id: string | null; grade_id: number | null };

export function parseActivityRange(value: string | null | undefined): ActivityRangeDays {
  const days = Number(value);
  return (ACTIVITY_RANGE_DAYS as readonly number[]).includes(days) ? (days as ActivityRangeDays) : ACTIVITY_RANGE_DAYS[0];
}

/** Most frequent key, ties broken by key so the card never flickers. */
function topOf<T extends string | number>(counts: Map<T, number>): { key: T; count: number } | null {
  let best: { key: T; count: number } | null = null;
  for (const [key, count] of counts) {
    if (!best || count > best.count || (count === best.count && String(key) < String(best.key))) best = { key, count };
  }
  return best;
}

async function trendFor<T extends string | number>(
  db: SupabaseClient,
  table: "subjects" | "grades",
  counts: Map<T, number>,
  total: number,
): Promise<ActivityTrend | null> {
  const best = topOf(counts);
  if (!best || total === 0) return null;
  const { data, error } = await db.from(table).select("name_vi").eq("id", best.key).maybeSingle();
  if (error) throw error;
  const name = (data as { name_vi?: string } | null)?.name_vi;
  if (!name) return null;
  return { name, count: best.count, percent: Math.round((best.count / total) * 100) };
}

/**
 * "Thống kê hoạt động" for ONE teacher: their own lesson plans, bucketed into
 * Vietnamese calendar days.
 *
 * RLS on `lesson_plans` is organisation-wide, so the owner filter here is what
 * makes the card personal rather than a view of everyone in the school.
 */
export async function loadActivityStats(
  db: SupabaseClient,
  userId: string,
  days: ActivityRangeDays,
  now: Date = new Date(),
): Promise<ActivityStats> {
  const end = addDays(vietnamMidnight(now), 1); // exclusive: today is included
  const start = addDays(end, -days);
  const previousStart = addDays(end, -days * 2);

  const [windowResult, lifetimeResult] = await Promise.all([
    db
      .from("lesson_plans")
      .select("created_at, subject_id, grade_id")
      .eq("owner_user_id", userId)
      .eq("source_mode", "authored")
      .is("deleted_at", null)
      .gte("created_at", previousStart.toISOString())
      .lt("created_at", end.toISOString())
      .order("created_at", { ascending: false })
      .limit(MAX_ROWS),
    db.from("lesson_plans").select("id", { count: "exact", head: true }).eq("owner_user_id", userId).eq("source_mode", "authored").is("deleted_at", null),
  ]);
  if (windowResult.error) throw windowResult.error;
  if (lifetimeResult.error) throw lifetimeResult.error;

  const series: ActivityPoint[] = Array.from({ length: days }, (_, index) => {
    const day = addDays(start, index);
    return { date: day.toISOString(), label: vietnamDayLabel(day), count: 0 };
  });
  const subjectCounts = new Map<string, number>();
  const gradeCounts = new Map<number, number>();
  let total = 0;
  let previousTotal = 0;

  for (const row of (windowResult.data ?? []) as LessonRow[]) {
    const createdAt = new Date(row.created_at).getTime();
    if (Number.isNaN(createdAt)) continue;
    // Vietnam has no DST, so whole days divide the window exactly.
    const index = Math.floor((createdAt - start.getTime()) / 86_400_000);
    if (index < 0) {
      if (createdAt >= previousStart.getTime()) previousTotal += 1;
      continue;
    }
    if (index >= days) continue;
    series[index]!.count += 1;
    total += 1;
    if (row.subject_id) subjectCounts.set(row.subject_id, (subjectCounts.get(row.subject_id) ?? 0) + 1);
    if (row.grade_id != null) gradeCounts.set(row.grade_id, (gradeCounts.get(row.grade_id) ?? 0) + 1);
  }

  const [subject, grade] = await Promise.all([
    trendFor(db, "subjects", subjectCounts, total),
    trendFor(db, "grades", gradeCounts, total),
  ]);

  return {
    days,
    total,
    previousTotal,
    changePercent: previousTotal === 0 ? null : Math.round(((total - previousTotal) / previousTotal) * 100),
    lifetimeTotal: lifetimeResult.count ?? 0,
    series,
    subject,
    grade,
  };
}
