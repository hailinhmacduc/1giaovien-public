import type { SupabaseClient } from "@supabase/supabase-js";

export interface GradeEntryRow {
  grade_column_id: string;
  student_id: string;
  score: number | null;
}

/**
 * PostgREST trả **tối đa 1.000 hàng** mỗi lượt và không báo là đã cắt bớt.
 *
 * Một lớp THCS mở đủ 12 môn học kỳ có ~2.200 ô điểm, nên mọi chỗ đọc thẳng
 * `.in("grade_column_id", …)` chỉ thấy chưa tới một nửa — và im lặng. Hậu quả
 * đã thấy trên production: lớp nhập đủ điểm cả 12 môn mà Tổng quan vẫn báo
 * "còn thiếu điểm" ở bảy môn, còn Sinh hoạt lớp thì in ra một điểm trung bình
 * tính trên đúng 1.000 ô đầu tiên.
 *
 * Phải có `order` cố định thì `range` mới phân trang đúng; thiếu nó, thứ tự
 * giữa hai lượt gọi không được bảo đảm và sẽ vừa trùng vừa sót hàng.
 */
const PAGE_SIZE = 1000;
const COLUMN_CHUNK = 200;


/**
 * Đọc hết một truy vấn bằng cách phân trang, bất kể nó trả bao nhiêu hàng.
 *
 * `fetchPage` phải kèm một `order` cố định — thiếu nó thì thứ tự giữa hai lượt
 * gọi không được bảo đảm và việc phân trang vừa trùng vừa sót hàng.
 */
export async function pageAll<T>(
  fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await fetchPage(offset, offset + PAGE_SIZE - 1);
    if (error) throw error;
    if (data?.length) rows.push(...data);
    if (!data || data.length < PAGE_SIZE) return rows;
  }
}

export async function readGradeEntries(
  db: SupabaseClient,
  columnIds: readonly string[],
): Promise<GradeEntryRow[]> {
  const rows: GradeEntryRow[] = [];
  for (let start = 0; start < columnIds.length; start += COLUMN_CHUNK) {
    const chunk = columnIds.slice(start, start + COLUMN_CHUNK);
    if (chunk.length === 0) continue;
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const { data, error } = await db
        .from("homeroom_grade_entries")
        .select("grade_column_id, student_id, score")
        .in("grade_column_id", chunk)
        .order("grade_column_id", { ascending: true })
        .order("student_id", { ascending: true })
        .range(offset, offset + PAGE_SIZE - 1);
      if (error) throw error;
      for (const row of data ?? []) {
        rows.push({
          grade_column_id: String(row.grade_column_id),
          student_id: String(row.student_id),
          score: row.score === null || row.score === undefined ? null : Number(row.score),
        });
      }
      if (!data || data.length < PAGE_SIZE) break;
    }
  }
  return rows;
}
