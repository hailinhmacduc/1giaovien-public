/**
 * Calendar-day helpers pinned to Vietnam local time. Teachers read every date
 * in the app as a Vietnamese school day, so day boundaries must be UTC+7
 * midnights and never the server's timezone (UTC in production).
 *
 * Vietnam has no daylight saving, so a day is always exactly 86 400 000 ms —
 * arithmetic on the millisecond value stays aligned with the zone.
 */
export const VIETNAM_TIME_ZONE = "Asia/Ho_Chi_Minh";

export function vietnamDateParts(value: Date): { year: number; month: number; day: number; hour: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: VIETNAM_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(value);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour") };
}

/** The most recent 00:00 Vietnam time at or before `value`. */
export function vietnamMidnight(value: Date): Date {
  const { year, month, day } = vietnamDateParts(value);
  return new Date(`${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}T00:00:00+07:00`);
}

export function addDays(value: Date, amount: number): Date {
  return new Date(value.getTime() + amount * 86_400_000);
}

/** "dd/MM" as Vietnamese chart axes label their days. */
export function vietnamDayLabel(value: Date): string {
  const { month, day } = vietnamDateParts(value);
  return `${String(day).padStart(2, "0")}/${String(month).padStart(2, "0")}`;
}
