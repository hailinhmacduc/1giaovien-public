import { describe, expect, it, vi } from "vitest";
import { loadTeachingSuggestions } from "../lib/dashboard/teaching-suggestions.js";

type Rows = Record<string, unknown>;

/** Minimal PostgREST-shaped stub: every filter is a no-op, the table decides. */
function client(rows: Rows, filters: Array<[string, unknown]> = []) {
  const from = vi.fn((table: string) => {
    const value = { data: rows[table] ?? null, error: null };
    const single = Array.isArray(rows[table]) ? (rows[table] as unknown[])[0] ?? null : rows[table] ?? null;
    const chain: Record<string, unknown> = {
      select: () => chain,
      eq: (column: string, value: unknown) => {
        filters.push([column, value]);
        return chain;
      },
      in: () => chain,
      is: () => chain,
      order: () => chain,
      limit: () => chain,
      maybeSingle: () => Promise.resolve({ data: single, error: null }),
      then: (resolve: (result: typeof value) => unknown) => Promise.resolve(value).then(resolve),
    };
    return chain;
  });
  return { from } as never;
}

const SUBJECT = "22222222-2222-4222-8222-222222222222";

const sgkRows: Rows = {
  textbooks: [{ id: "book-2", title: "Ngữ văn 6, tập 2", volume: "Tập 2", sort_order: 0 }, { id: "book-1", title: "Ngữ văn 6, tập 1", volume: "Tập 1", sort_order: 0 }],
  textbook_editions: [
    { id: "edition-2", textbook_id: "book-2", active_ingestion_run_id: "run-2", created_at: "2026-01-02T00:00:00.000Z" },
    { id: "edition-1", textbook_id: "book-1", active_ingestion_run_id: "run-1", created_at: "2026-01-01T00:00:00.000Z" },
  ],
  textbook_lessons: [
    { id: "l1", edition_id: "edition-1", chapter_title: "Bài 1", lesson_code: "1", lesson_title: "Tôi và các bạn", sort_order: 1 },
    { id: "l2", edition_id: "edition-1", chapter_title: "Bài 2", lesson_code: "2", lesson_title: "Gõ cửa trái tim", sort_order: 2 },
    { id: "l3", edition_id: "edition-1", chapter_title: "Bài 3", lesson_code: "3", lesson_title: "Yêu thương và chia sẻ", sort_order: 3 },
    { id: "l4", edition_id: "edition-2", chapter_title: "Bài 6", lesson_code: "6", lesson_title: "Chuyện kể về người anh hùng", sort_order: 1 },
    { id: "l5", edition_id: "edition-2", chapter_title: "Bài 7", lesson_code: "7", lesson_title: "Thế giới cổ tích", sort_order: 2 },
  ],
};

describe("loadTeachingSuggestions", () => {
  it("uses the saved default subject + grade and skips lessons already planned", async () => {
    const filters: Array<[string, unknown]> = [];
    const db = client({
      teacher_preferences: { default_grade_id: 6, default_subject_id: SUBJECT },
      lesson_plans: [{ title: "Tôi và các bạn", grade_id: 6, subject_id: SUBJECT }],
      grades: { id: 6, name_vi: "Lớp 6" },
      subjects: { id: SUBJECT, name_vi: "Ngữ văn" },
    }, filters);
    const result = await loadTeachingSuggestions(db, client(sgkRows), "teacher-1");

    expect(result.context).toMatchObject({ gradeId: 6, gradeName: "Lớp 6", subjectName: "Ngữ văn", educationLevelCode: "lower_secondary", source: "preferences" });
    expect(result.suggestions.map((lesson) => lesson.title)).toEqual([
      "Gõ cửa trái tim",
      "Yêu thương và chia sẻ",
      "Chuyện kể về người anh hùng",
      "Thế giới cổ tích",
    ]);
    expect(filters.filter(([column, value]) => column === "source_mode" && value === "authored")).toHaveLength(2);
  });

  it("falls back to the most recent lesson plan when no default is saved", async () => {
    const db = client({
      teacher_preferences: null,
      lesson_plans: [{ title: "Tôi và các bạn", grade_id: 6, subject_id: SUBJECT }],
      grades: { id: 6, name_vi: "Lớp 6" },
      subjects: { id: SUBJECT, name_vi: "Ngữ văn" },
    });
    const result = await loadTeachingSuggestions(db, client(sgkRows), "teacher-1");
    expect(result.context?.source).toBe("recent_lesson");
    expect(result.suggestions.length).toBe(4);
  });

  it("returns no context — and never queries the SGK catalog — for a teacher with no subject yet", async () => {
    const service = client(sgkRows);
    const result = await loadTeachingSuggestions(client({ teacher_preferences: null, lesson_plans: [] }), service, "teacher-1");
    expect(result).toEqual({ context: null, suggestions: [] });
    expect((service as unknown as { from: ReturnType<typeof vi.fn> }).from).not.toHaveBeenCalled();
  });
});
