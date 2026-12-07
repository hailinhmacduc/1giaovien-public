import { describe, expect, it } from "vitest";
import type { TimetablePeriod, TimetableTerm, WeekCell, WeekGrid } from "@soanday/domain";
import { buildWeekPdfContent } from "../lib/timetable/pdf-content.js";

const TERM: TimetableTerm = {
  id: "t1", name: "Học kỳ 1", schoolYear: "2026-2027",
  startDate: "2026-08-31", endDate: "2027-01-15", isCurrent: true,
};

// Deliberately unsorted — the builder must sort by position, not input order.
const PERIODS: TimetablePeriod[] = [
  { id: "p2", position: 2, session: "morning", label: "Tiết 2", startTime: "07:50", endTime: "08:35" },
  { id: "p1", position: 1, session: "morning", label: "Tiết 1", startTime: "07:00", endTime: "07:45" },
];

function grid(cells: WeekCell[]): WeekGrid {
  return {
    weekStart: "2026-09-07",
    weekNumber: 37,
    days: ["2026-09-07", "2026-09-08", "2026-09-09", "2026-09-10", "2026-09-11", "2026-09-12", "2026-09-13"],
    cells,
    summary: { totalPeriods: cells.length, classCount: 0, subjectCount: 0, averagePerTeachingDay: 0 },
  };
}

function lessonCell(overrides: Partial<WeekCell> = {}): WeekCell {
  return {
    entryId: "e1", occursOn: "2026-09-08", renderedOn: "2026-09-08", dayOfWeek: 3, periodId: "p1", periodSpan: 1,
    kind: "lesson", title: "Toán", subjectId: null, subjectLabel: "Toán",
    classLabel: "6A1", room: "Phòng 101", note: null,
    overrideId: null, overrideAction: null, recurring: false,
    ...overrides,
  };
}

describe("buildWeekPdfContent", () => {
  it("names the term and the week's date range in the heading", () => {
    const content = buildWeekPdfContent({ term: TERM, periods: PERIODS, grid: grid([]) });
    expect(content.headingTitle).toContain("Học kỳ 1");
    expect(content.headingTitle).toContain("2026-2027");
    expect(content.headingSubtitle).toContain("37");
    expect(content.headingSubtitle).toContain("07/09/2026");
    expect(content.headingSubtitle).toContain("13/09/2026");
  });

  it("does not repeat the school year when the term name already carries it", () => {
    const content = buildWeekPdfContent({
      term: { ...TERM, name: "Học kỳ I (2026 - 2027)", schoolYear: "2026 - 2027" },
      periods: PERIODS,
      grid: grid([]),
    });
    expect(content.headingTitle).toBe("Thời khoá biểu — Học kỳ I (2026 - 2027)");
  });

  it("sorts rows by period position regardless of input order", () => {
    const content = buildWeekPdfContent({ term: TERM, periods: PERIODS, grid: grid([]) });
    expect(content.rows.map((row) => row.period.id)).toEqual(["p1", "p2"]);
  });

  it("places a lesson's title, class and room in its period/day slot", () => {
    const content = buildWeekPdfContent({ term: TERM, periods: PERIODS, grid: grid([lessonCell()]) });
    const row = content.rows.find((candidate) => candidate.period.id === "p1");
    expect(row).toBeDefined();
    // dayOfWeek 3 = Thứ Ba = index 1 (0 = Thứ Hai).
    const lessons = row?.days[1] ?? [];
    expect(lessons).toHaveLength(1);
    expect(lessons[0]).toMatchObject({ title: "Toán", classLabel: "6A1", room: "Phòng 101" });
  });

  it("leaves every slot empty for a week with no cells, without throwing", () => {
    const content = buildWeekPdfContent({ term: TERM, periods: PERIODS, grid: grid([]) });
    expect(content.rows).toHaveLength(2);
    for (const row of content.rows) {
      expect(row.days).toHaveLength(7);
      for (const day of row.days) expect(day).toEqual([]);
    }
  });

  it("stacks more than one lesson landing in the same period/day slot rather than dropping one", () => {
    const cells = [
      lessonCell({ entryId: "e1", title: "Toán", classLabel: "6A1" }),
      lessonCell({ entryId: "e2", title: "Ngữ văn", classLabel: "6A2" }),
    ];
    const content = buildWeekPdfContent({ term: TERM, periods: PERIODS, grid: grid(cells) });
    const row = content.rows.find((candidate) => candidate.period.id === "p1");
    const lessons = row?.days[1] ?? [];
    expect(lessons.map((lesson) => lesson.title)).toEqual(["Toán", "Ngữ văn"]);
  });
  /**
   * Tờ in ra không hỏi lại được. Chỉ có tên thứ thì một tờ đã rời khỏi máy in
   * không còn cho biết nó là tuần nào — ngày phải nằm ngay dưới tên thứ.
   */
  it("mang theo ngày của từng cột, cùng thứ tự với tên thứ", () => {
    const content = buildWeekPdfContent({ term: TERM, periods: PERIODS, grid: grid([]) });

    expect(content.dayDates).toEqual(["07/09", "08/09", "09/09", "10/09", "11/09", "12/09", "13/09"]);
    expect(content.dayDates).toHaveLength(content.dayLabels.length);
  });

  /** Màu ô trong PDF lấy theo loại tiết, nên loại phải đi cùng tới bộ vẽ. */
  it("mang theo loại tiết của từng ô", () => {
    const content = buildWeekPdfContent({
      term: TERM, periods: PERIODS,
      grid: grid([lessonCell({ kind: "homeroom", title: "Sinh hoạt lớp" })]),
    });

    // lessonCell mặc định rơi vào Thứ Ba (dayOfWeek 3) — cột chỉ số 1.
    expect(content.rows[0]?.days[1]?.[0]?.kind).toBe("homeroom");
  });

  it("đặt tiết Chủ Nhật vào cột cuối", () => {
    const content = buildWeekPdfContent({
      term: TERM, periods: PERIODS,
      grid: grid([lessonCell({ occursOn: "2026-09-13", renderedOn: "2026-09-13", dayOfWeek: 8, title: "Dạy thêm" })]),
    });

    expect(content.dayLabels[6]).toBe("Chủ Nhật");
    expect(content.rows[0]?.days[6]?.[0]?.title).toBe("Dạy thêm");
  });
});
