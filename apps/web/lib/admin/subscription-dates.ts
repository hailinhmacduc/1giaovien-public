/**
 * Date helpers for the Admin subscription editor. Admins think in Vietnamese
 * calendar days ("hết hạn 30/09") while the database stores instants, so every
 * conversion is pinned to Vietnam time — slicing the ISO string (what the old
 * `datetime-local` input did) shifts the day and hour by seven hours.
 */
import { vietnamDateParts } from "../time/vietnam-day.js";

const DATE_INPUT = /^(\d{4})-(\d{2})-(\d{2})$/u;

function pad(value: number, length = 2): string {
  return String(value).padStart(length, "0");
}

/** `YYYY-MM-DD` of an instant as seen in Vietnam, or "" for a missing value. */
export function vnDateInput(value: string | null | undefined): string {
  if (!value) return "";
  const time = Date.parse(value);
  if (Number.isNaN(time)) return "";
  const { year, month, day } = vietnamDateParts(new Date(time));
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
}

/** `DD/MM/YYYY` for display, or "—" for a missing value. */
export function vnDateLabel(value: string | null | undefined): string {
  const input = vnDateInput(value);
  if (!input) return "—";
  const [year, month, day] = input.split("-");
  return `${day}/${month}/${year}`;
}

/**
 * Turns a picked calendar day into an instant. An activation starts at the
 * first second of that day; an expiry lasts through its last second, so
 * "hết hạn 30/09" still grants access for the whole of 30/09.
 */
export function vnDateToIso(date: string, edge: "start" | "end"): string | null {
  if (!DATE_INPUT.test(date)) return null;
  const time = Date.parse(`${date}T${edge === "start" ? "00:00:00" : "23:59:59"}+07:00`);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

function parts(date: string): { year: number; month: number; day: number } | null {
  const match = DATE_INPUT.exec(date);
  if (!match) return null;
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

function dayNumber(date: string): number {
  const source = parts(date);
  return source ? Date.UTC(source.year, source.month - 1, source.day) / 86_400_000 : Number.NaN;
}

/** Calendar-month addition that clamps 31/01 + 1 tháng to the end of February. */
export function addMonthsToDateInput(date: string, months: number): string {
  const source = parts(date);
  if (!source) return date;
  const monthIndex = source.month - 1 + months;
  const year = source.year + Math.floor(monthIndex / 12);
  const month = (((monthIndex % 12) + 12) % 12) + 1;
  const day = Math.min(source.day, new Date(Date.UTC(year, month, 0)).getUTCDate());
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
}

/** "1 tháng", "1 năm 2 tháng", "1 tháng 5 ngày", "20 ngày" — null when the range is empty. */
export function describeDuration(startDate: string, endDate: string): string | null {
  const start = parts(startDate);
  const end = parts(endDate);
  if (!start || !end || dayNumber(endDate) <= dayNumber(startDate)) return null;

  let months = (end.year - start.year) * 12 + (end.month - start.month);
  if (addMonthsToDateInput(startDate, months) > endDate) months -= 1;
  const days = dayNumber(endDate) - dayNumber(addMonthsToDateInput(startDate, months));

  const labels: string[] = [];
  if (months >= 12) labels.push(`${Math.floor(months / 12)} năm`);
  if (months % 12 > 0) labels.push(`${months % 12} tháng`);
  if (days > 0) labels.push(`${days} ngày`);
  return labels.join(" ");
}

/** Calendar days between two date inputs, for the "(31 ngày)" hint. */
export function durationDays(startDate: string, endDate: string): number | null {
  const days = dayNumber(endDate) - dayNumber(startDate);
  return Number.isNaN(days) || days <= 0 ? null : days;
}

/** "Còn 17 ngày", "Hết hạn hôm nay", "Đã hết hạn 3 ngày". */
export function describeRemaining(expiresAt: string | null | undefined, now: Date = new Date()): string | null {
  const endDate = vnDateInput(expiresAt);
  if (!endDate) return null;
  const today = vnDateInput(now.toISOString());
  if (Date.parse(expiresAt as string) <= now.getTime()) {
    const overdue = dayNumber(today) - dayNumber(endDate);
    return overdue <= 0 ? "Đã hết hạn hôm nay" : `Đã hết hạn ${overdue} ngày`;
  }
  const left = dayNumber(endDate) - dayNumber(today);
  return left <= 0 ? "Hết hạn hôm nay" : `Còn ${left} ngày`;
}

/**
 * Where a renewal counts from: the current expiry while it is still ahead,
 * otherwise today — renewing a lapsed plan must not hand back lost days.
 */
export function renewalBaseDate(expiryDate: string, now: Date = new Date()): string {
  const today = vnDateInput(now.toISOString());
  return parts(expiryDate) && expiryDate > today ? expiryDate : today;
}
