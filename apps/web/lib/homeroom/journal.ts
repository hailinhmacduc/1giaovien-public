import type { SupabaseClient } from "@supabase/supabase-js";
import { HomeroomValidationError } from "./errors.js";

/**
 * Sổ đầu bài. Một dòng cho mỗi tiết (lớp, ngày, tiết); xếp loại tiết A/B/C là
 * căn cứ thi đua tuần, nên tổng hợp được ra điểm nề nếp mà không cần bảng riêng.
 */

export type DisciplineRating = "A" | "B" | "C";

export const DISCIPLINE_RATINGS: Array<{ value: DisciplineRating; label: string; points: number }> = [
  { value: "A", label: "Tốt (A)", points: 10 },
  { value: "B", label: "Khá (B)", points: 7 },
  { value: "C", label: "Cần cố gắng (C)", points: 4 },
];

export const JOURNAL_PERIODS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

export interface JournalEntry {
  id: string;
  entry_date: string;
  period_no: number;
  subject_id: string | null;
  subject_name: string | null;
  teacher_name: string | null;
  lesson_title: string | null;
  attendance_summary: string | null;
  discipline_rating: DisciplineRating | null;
  note: string | null;
}

export interface JournalDay {
  class_id: string;
  date: string;
  entries: JournalEntry[];
}

function isRating(value: unknown): value is DisciplineRating {
  return value === "A" || value === "B" || value === "C";
}

function mapEntry(row: Record<string, unknown>): JournalEntry {
  const subject = row.subjects as { name_vi?: string } | null;
  return {
    id: String(row.id),
    entry_date: String(row.entry_date),
    period_no: Number(row.period_no),
    subject_id: (row.subject_id as string | null) ?? null,
    subject_name: subject?.name_vi ?? null,
    teacher_name: (row.teacher_name as string | null) ?? null,
    lesson_title: (row.lesson_title as string | null) ?? null,
    attendance_summary: (row.attendance_summary as string | null) ?? null,
    discipline_rating: isRating(row.discipline_rating) ? row.discipline_rating : null,
    note: (row.note as string | null) ?? null,
  };
}

const SELECT = "id, entry_date, period_no, subject_id, teacher_name, lesson_title, attendance_summary, discipline_rating, note, subjects(name_vi)";

export async function getJournalDay(db: SupabaseClient, classId: string, dateIso: string): Promise<JournalDay> {
  const { data, error } = await db
    .from("homeroom_class_journal_entries").select(SELECT)
    .eq("class_id", classId).eq("entry_date", dateIso).order("period_no");
  if (error) throw error;
  return { class_id: classId, date: dateIso, entries: (data ?? []).map((row) => mapEntry(row as Record<string, unknown>)) };
}

export interface SaveJournalInput {
  entry_date: string;
  period_no: number;
  subject_id?: string | null;
  teacher_name?: string | null;
  lesson_title?: string | null;
  attendance_summary?: string | null;
  discipline_rating?: DisciplineRating | null;
  note?: string | null;
}

/** Ghi (hoặc sửa) một tiết. Trùng (lớp, ngày, tiết) thì cập nhật chứ không tạo dòng thứ hai. */
export async function saveJournalEntry(db: SupabaseClient, classId: string, input: SaveJournalInput): Promise<JournalEntry> {
  const issues: Array<{ field: string; message: string }> = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.entry_date)) issues.push({ field: "entry_date", message: "Ngày không hợp lệ" });
  if (!JOURNAL_PERIODS.includes(Number(input.period_no))) issues.push({ field: "period_no", message: "Tiết phải từ 1 đến 10" });
  if (input.discipline_rating != null && !isRating(input.discipline_rating)) {
    issues.push({ field: "discipline_rating", message: "Xếp loại tiết chỉ nhận A, B hoặc C" });
  }
  if (issues.length > 0) throw new HomeroomValidationError(issues);

  const { data: { user } } = await db.auth.getUser();
  const { data, error } = await db.from("homeroom_class_journal_entries").upsert({
    class_id: classId,
    entry_date: input.entry_date,
    period_no: Number(input.period_no),
    subject_id: input.subject_id || null,
    teacher_name: input.teacher_name ?? null,
    lesson_title: input.lesson_title ?? null,
    attendance_summary: input.attendance_summary ?? null,
    discipline_rating: input.discipline_rating ?? null,
    note: input.note ?? null,
    created_by: user?.id ?? null,
  }, { onConflict: "class_id,entry_date,period_no" }).select(SELECT).single();
  if (error) throw error;
  return mapEntry(data as Record<string, unknown>);
}

export async function deleteJournalEntry(db: SupabaseClient, entryId: string): Promise<void> {
  const { error } = await db.from("homeroom_class_journal_entries").delete().eq("id", entryId);
  if (error) throw error;
}

export interface JournalWeekSummary {
  from: string;
  to: string;
  ratingCounts: Record<DisciplineRating, number>;
  ratedPeriods: number;
  /** Điểm nề nếp trung bình của tuần; `null` khi chưa tiết nào được xếp loại. */
  averagePoints: number | null;
}

/**
 * Tổng hợp xếp loại tiết trong một khoảng ngày, để đưa vào báo cáo tuần và tab
 * Thi đua. Chưa có tiết nào xếp loại thì trả `null` chứ không trả 0 — 0 điểm và
 * "chưa ghi sổ" là hai chuyện khác nhau.
 */
export async function getJournalSummary(db: SupabaseClient, classId: string, from: string, to: string): Promise<JournalWeekSummary> {
  const { data, error } = await db
    .from("homeroom_class_journal_entries").select("discipline_rating")
    .eq("class_id", classId).gte("entry_date", from).lte("entry_date", to);
  if (error) throw error;

  const ratingCounts: Record<DisciplineRating, number> = { A: 0, B: 0, C: 0 };
  let total = 0;
  let rated = 0;
  for (const row of data ?? []) {
    if (!isRating(row.discipline_rating)) continue;
    ratingCounts[row.discipline_rating] += 1;
    total += DISCIPLINE_RATINGS.find((rating) => rating.value === row.discipline_rating)!.points;
    rated += 1;
  }
  return {
    from, to, ratingCounts, ratedPeriods: rated,
    averagePoints: rated > 0 ? Math.round((total / rated) * 10) / 10 : null,
  };
}
