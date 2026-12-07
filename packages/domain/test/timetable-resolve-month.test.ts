import { describe, expect, it } from "vitest";
import { resolveMonth } from "../src/timetable/resolve-month.js";
import type { TimetableEntry, TimetableOverride, TimetablePeriod } from "../src/timetable/types.js";

// 2026-09-01 là Thứ Ba (giữa tuần) — tuần đầu của tháng 9 bắt đầu 2026-08-31
// (Thứ Hai, thuộc tháng 8) và tuần cuối bắt đầu 2026-09-28.
// 2026-11 có 6 hàng tuần, ngày 1 là Chủ nhật nên không xuất hiện cột nào.
// 2026-10 bắt đầu vào Thứ Năm (giữa tuần) và có 5 hàng tuần.

const periods: TimetablePeriod[] = [
  { id: "p1", position: 1, session: "morning", label: "Tiết 1", startTime: "07:00", endTime: "07:45" },
  { id: "p2", position: 2, session: "morning", label: "Tiết 2", startTime: "07:50", endTime: "08:35" },
  { id: "p3", position: 3, session: "morning", label: "Tiết 3", startTime: "08:50", endTime: "09:35" },
  { id: "p4", position: 4, session: "morning", label: "Tiết 4", startTime: "09:40", endTime: "10:25" },
];

function entry(over: Partial<TimetableEntry> = {}): TimetableEntry {
  return {
    id: "e1", termId: "t1", dayOfWeek: 2, periodId: "p1", periodSpan: 1,
    kind: "lesson", title: "Toán",
    subjectId: null, subjectLabel: "Toán", classLabel: "6A1", room: "101", note: null,
    effectiveFrom: "2026-08-01", effectiveTo: "2027-01-15",
    ...over,
  };
}

function override(over: Partial<TimetableOverride> = {}): TimetableOverride {
  return {
    id: "o1", entryId: "e1", occursOn: "2026-09-07", action: "cancelled",
    kind: null, title: null, subjectId: null, subjectLabel: null,
    classLabel: null, room: null, note: null,
    movedToDate: null, movedToPeriodId: null, periodSpan: null,
    ...over,
  };
}

/** Flattens every cell across every day of a month grid, tagged with its date. */
function allCells(grid: ReturnType<typeof resolveMonth>) {
  return grid.weeks.flatMap((week) => week.days.flatMap((day) => day.cells.map((cell) => ({ date: day.date, cell }))));
}

function dayOf(grid: ReturnType<typeof resolveMonth>, date: string) {
  for (const week of grid.weeks) {
    const found = week.days.find((day) => day.date === date);
    if (found) return found;
  }
  throw new Error(`date not in grid: ${date}`);
}

describe("resolveMonth", () => {
  it("starts the grid on the Monday of the week containing a mid-week first day", () => {
    // 2026-10-01 là Thứ Năm.
    const grid = resolveMonth({ periods, entries: [], overrides: [], month: "2026-10" });
    expect(grid.month).toBe("2026-10");
    expect(grid.weeks[0]?.weekStart).toBe("2026-09-28");
    expect(grid.weeks[0]?.days[0]?.date).toBe("2026-09-28");
    expect(grid.weeks[0]?.days).toHaveLength(7);
    // Ngày đầu tháng vẫn có mặt, đánh dấu inMonth.
    const oct1 = dayOf(grid, "2026-10-01");
    expect(oct1.inMonth).toBe(true);
    // Ngày cuối tháng 9 lấp đầy hàng đầu, không thuộc tháng đang xem.
    const sep28 = dayOf(grid, "2026-09-28");
    expect(sep28.inMonth).toBe(false);
  });

  it("spans six calendar-week rows for a month that needs them, ending each row on Sunday", () => {
    // Tháng 11/2026 có 30 ngày, ngày 1 là Chủ Nhật.
    const grid = resolveMonth({ periods, entries: [], overrides: [], month: "2026-11" });
    expect(grid.weeks).toHaveLength(6);
    for (const week of grid.weeks) {
      expect(week.days).toHaveLength(7);
      // Cột cuối là Chủ Nhật (JS getUTCDay()===0).
      expect(new Date(`${week.days[6]?.date}T00:00:00Z`).getUTCDay()).toBe(0);
    }
    // Chủ Nhật 2026-11-01 là ô cuối của hàng đầu, và thuộc tháng đang xem.
    expect(grid.weeks[0]?.days[6]).toMatchObject({ date: "2026-11-01", inMonth: true });
  });

  it("places a Sunday pattern in the Sunday column", () => {
    const grid = resolveMonth({
      periods, entries: [entry({ dayOfWeek: 8 })], overrides: [], month: "2026-09",
    });
    expect(dayOf(grid, "2026-09-13").cells).toHaveLength(1);
    expect(dayOf(grid, "2026-09-14").cells).toHaveLength(0);
  });

  it("omits a cancelled occurrence from its day", () => {
    const grid = resolveMonth({
      periods,
      entries: [entry()], // Thứ Hai hằng tuần, tiết 1.
      overrides: [override({ occursOn: "2026-09-07", action: "cancelled" })],
      month: "2026-09",
    });
    expect(dayOf(grid, "2026-09-07").cells).toHaveLength(0);
    // Các Thứ Hai khác trong tháng vẫn còn nguyên.
    expect(dayOf(grid, "2026-09-14").cells).toHaveLength(1);
  });

  it("renders a moved occurrence on its destination day, not its origin day", () => {
    const grid = resolveMonth({
      periods,
      entries: [entry({ dayOfWeek: 4, title: "Toán (giữa tuần)" })], // Thứ Tư hằng tuần.
      overrides: [override({
        occursOn: "2026-09-02", action: "moved", movedToDate: "2026-09-04", movedToPeriodId: "p2",
      })],
      month: "2026-09",
    });
    expect(dayOf(grid, "2026-09-02").cells).toHaveLength(0);
    const destination = dayOf(grid, "2026-09-04").cells;
    expect(destination).toHaveLength(1);
    expect(destination[0]).toMatchObject({ title: "Toán (giữa tuần)", periodId: "p2", renderedOn: "2026-09-04" });
  });

  it("returns every lesson for a day even past a display cap, in period order", () => {
    const entries: TimetableEntry[] = ["p1", "p2", "p3", "p4"].map((periodId, index) =>
      entry({ id: `e${index}`, periodId, title: `Môn ${index}` }));
    const grid = resolveMonth({ periods, entries, overrides: [], month: "2026-09" });
    const monday = dayOf(grid, "2026-08-31").cells; // Thứ Hai đầu tiên chạm mẫu lặp (effectiveFrom 2026-08-01).
    expect(monday).toHaveLength(4);
    expect(monday.map((cell) => cell.periodId)).toEqual(["p1", "p2", "p3", "p4"]);
  });

  it("returns an empty grid — not a throw — for a month entirely outside every entry's range", () => {
    const grid = resolveMonth({
      periods,
      entries: [entry({ effectiveFrom: "2020-01-01", effectiveTo: "2020-06-30" })],
      overrides: [],
      month: "2026-10",
    });
    expect(allCells(grid)).toHaveLength(0);
    expect(grid.weeks.length).toBeGreaterThan(0);
    expect(grid.weeks[0]?.days).toHaveLength(7);
  });
});
