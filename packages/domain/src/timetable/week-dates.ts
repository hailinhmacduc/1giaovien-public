/**
 * Calendar arithmetic on plain `YYYY-MM-DD` strings.
 *
 * Deliberately string-in / string-out: a `Date` carries a time zone, and the
 * production server runs UTC while every teacher reads the grid in UTC+7. The
 * moment a timetable date becomes a `Date`, "Thứ Hai" starts drifting to
 * Sunday evening. `Date.UTC` is used only as internal scratch arithmetic and
 * never escapes this module.
 */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function assertIso(value: string): void {
  if (!ISO_DATE.test(value)) throw new Error(`invalid_iso_date: ${value}`);
}

function toUtcMillis(value: string): number {
  assertIso(value);
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  return Date.UTC(year, month - 1, day);
}

function fromUtcMillis(millis: number): string {
  const date = new Date(millis);
  const year = String(date.getUTCFullYear()).padStart(4, "0");
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Shifts an ISO date by whole days. Negative moves backwards. */
export function addIsoDays(value: string, amount: number): string {
  return fromUtcMillis(toUtcMillis(value) + amount * 86_400_000);
}

/**
 * The schema's day numbering: 2 = Thứ Hai … 7 = Thứ Bảy, 8 = Chủ Nhật.
 * Sunday is 8 rather than 1 so the week stays contiguous and sortable from
 * Monday, and `dayOfWeek - 2` indexes `TIMETABLE_DAY_LABELS` for all seven days.
 */
export function dayOfWeekOf(value: string): number {
  const jsDay = new Date(toUtcMillis(value)).getUTCDay(); // 0 = Sunday
  return jsDay === 0 ? 8 : jsDay + 1;
}

/** The Monday of the week containing `value`; a Sunday belongs to the week before it. */
export function isoWeekStart(value: string): string {
  return addIsoDays(value, -(dayOfWeekOf(value) - 2));
}

/**
 * Thứ Hai … Chủ Nhật for the week starting at `weekStart`. Chủ Nhật is a real
 * column: teachers hold extra classes, chuyên đề and meetings on Sundays.
 */
export function weekDates(weekStart: string): string[] {
  return [0, 1, 2, 3, 4, 5, 6].map((offset) => addIsoDays(weekStart, offset));
}

/** The Sunday closing the week that starts at `weekStart` — the inclusive end of a week query. */
export function weekEndOf(weekStart: string): string {
  return addIsoDays(weekStart, 6);
}

/** ISO-8601 week number, so the banner can read "Tuần 36". */
export function isoWeekNumber(value: string): number {
  const thursday = addIsoDays(isoWeekStart(value), 3);
  const yearStart = `${thursday.slice(0, 4)}-01-01`;
  const dayDiff = (toUtcMillis(thursday) - toUtcMillis(yearStart)) / 86_400_000;
  return Math.floor(dayDiff / 7) + 1;
}

/** Shifts a `YYYY-MM` month string by whole months. Negative moves backwards. */
export function addIsoMonths(month: string, amount: number): string {
  const year = Number(month.slice(0, 4));
  const zeroBased = Number(month.slice(5, 7)) - 1 + amount;
  // `%` in JS can return negative for a negative dividend, so this floors
  // toward -Infinity rather than toward 0 — the correct behaviour for a
  // month index that must always land in 0..11.
  const nextYear = year + Math.floor(zeroBased / 12);
  const nextMonth = ((zeroBased % 12) + 12) % 12;
  return `${String(nextYear).padStart(4, "0")}-${String(nextMonth + 1).padStart(2, "0")}`;
}

/** The last calendar date of `month` (`YYYY-MM`), e.g. "2026-02" → "2026-02-28". */
export function lastDateOfMonth(month: string): string {
  return addIsoDays(`${addIsoMonths(month, 1)}-01`, -1);
}
