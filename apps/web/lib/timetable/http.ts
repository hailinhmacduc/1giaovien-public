import { NextResponse } from "next/server";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isoWeekStart } from "@soanday/domain";
import { vietnamDateParts } from "../time/vietnam-day.js";

/** "Hôm nay" as a Vietnamese school day. The server runs UTC; without this the
 *  date flips at 17:00 local and the grid highlights the wrong column. */
export function todayInVietnam(now: Date = new Date()): string {
  const { year, month, day } = vietnamDateParts(now);
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** True only for a real calendar date — `2026-02-30` matches the shape but is not a date. */
export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const year = parseInt(value.slice(0, 4), 10);
  const month = parseInt(value.slice(5, 7), 10);
  const day = parseInt(value.slice(8, 10), 10);
  // Date.UTC normalises overflow, so re-serialise and compare to detect invalid dates.
  const parsed = new Date(Date.UTC(year, month - 1, day));
  const serialised = parsed.toISOString().slice(0, 10);
  return serialised === value;
}

/** Boundary schema for a calendar date. Shape alone is not enough — `2026-13-45`
 *  matches the regex, and Postgres then rejects it as a 500 instead of a 400. */
export const ISO_DATE_SCHEMA = z.string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "invalid_date")
  .refine(isValidIsoDate, "invalid_date");

/** Reads `?week=`, falling back to the week containing today. Any invalid value falls back too. */
export function weekStartFromQuery(value: string | null, today: string): string {
  if (value && isValidIsoDate(value)) {
    try { return isoWeekStart(value); } catch { /* fall through */ }
  }
  return isoWeekStart(today);
}

/** True only for a real calendar month, `YYYY-MM` — month must be 01..12. */
export function isValidIsoMonth(value: string): boolean {
  if (!/^\d{4}-\d{2}$/.test(value)) return false;
  const month = parseInt(value.slice(5, 7), 10);
  return month >= 1 && month <= 12;
}

/** Reads `?month=` for the month grid, falling back to the month containing today. */
export function monthFromQuery(value: string | null, today: string): string {
  if (value && isValidIsoMonth(value)) return value;
  return today.slice(0, 7);
}

/** Merges a partial term update over the current term, validating the result. Returns null if invalid. */
export function mergeTermDates(
  current: { startDate: string; endDate: string },
  patch: { startDate?: string; endDate?: string },
): { startDate: string; endDate: string } | null {
  const merged = { startDate: patch.startDate ?? current.startDate, endDate: patch.endDate ?? current.endDate };
  if (merged.endDate < merged.startDate) return null;
  return merged;
}

export async function requireUser(db: SupabaseClient): Promise<{ userId: string } | NextResponse> {
  const { data: { user } } = await db.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return { userId: user.id };
}

export function isResponse(value: unknown): value is NextResponse {
  return value instanceof Response;
}

/** Maps a thrown error to a normalised code, never leaking Postgres internals. */
export function errorResponse(error: unknown, context: string): NextResponse {
  const message = typeof error === "object" && error !== null && "message" in error
    ? String((error as { message: unknown }).message) : "";
  const pgCode = typeof error === "object" && error !== null && "code" in error
    ? String((error as { code: unknown }).code) : "";
  console.error(`${context} failed`, error);
  if (message.includes("not_owned")) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  if (message.includes("date_outside_entry_range")) {
    return NextResponse.json({ error: "date_outside_entry_range" }, { status: 400 });
  }
  if (message.includes("empty_patch")) return NextResponse.json({ error: "empty_patch" }, { status: 400 });
  if (pgCode === "23514") return NextResponse.json({ error: "invalid_range" }, { status: 400 });
  // 22008 datetime_field_overflow: backstop cho một ngày lọt qua ISO_DATE_SCHEMA
  // (không nên xảy ra) rồi mới bị Postgres từ chối — vẫn phải là 400, không phải 500.
  if (pgCode === "22008") return NextResponse.json({ error: "invalid_date" }, { status: 400 });
  return NextResponse.json({ error: "internal_error" }, { status: 500 });
}
