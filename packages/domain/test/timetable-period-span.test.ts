import { describe, expect, it } from "vitest";
import {
  coveredPeriods, layoutDayColumn, maxPeriodSpanFrom, periodRangeLabel, periodSpanClashes, sessionContextOf,
} from "../src/timetable/period-span.js";
import { resolveWeek } from "../src/timetable/resolve-week.js";
import { buildTimetableIcs } from "../src/timetable/ics.js";
import { buildDailyDigest } from "../src/timetable/digest.js";
import type { TimetableEntry, TimetablePeriod, WeekCell } from "../src/timetable/types.js";

const periods: TimetablePeriod[] = [
  { id: "m1", position: 1, session: "morning", label: "Tiết 1", startTime: "07:00", endTime: "07:45" },
  { id: "m2", position: 2, session: "morning", label: "Tiết 2", startTime: "07:50", endTime: "08:35" },
  { id: "m3", position: 3, session: "morning", label: "Tiết 3", startTime: "08:50", endTime: "09:35" },
  { id: "a1", position: 4, session: "afternoon", label: "Tiết 1", startTime: "13:30", endTime: "14:15" },
  { id: "a2", position: 5, session: "afternoon", label: "Tiết 2", startTime: "14:20", endTime: "15:05" },
];

function entry(over: Partial<TimetableEntry> = {}): TimetableEntry {
  return {
    id: "e1", termId: "t1", dayOfWeek: 2, periodId: "m2", periodSpan: 2,
    kind: "lesson", title: "Ngữ văn",
    subjectId: null, subjectLabel: "Ngữ văn", classLabel: "6A1", room: "A2.05", note: null,
    effectiveFrom: "2026-09-01", effectiveTo: "2026-12-31",
    ...over,
  };
}

function cell(over: Partial<WeekCell> = {}): WeekCell {
  return {
    entryId: "e1", occursOn: "2026-09-07", renderedOn: "2026-09-07", dayOfWeek: 2,
    periodId: "m1", periodSpan: 1, kind: "lesson", title: "Toán",
    subjectId: null, subjectLabel: null, classLabel: null, room: null, note: null,
    overrideId: null, overrideAction: null, recurring: true,
    ...over,
  };
}

describe("coveredPeriods", () => {
  it("phủ đúng số tiết liền nhau tính từ tiết bắt đầu", () => {
    expect(coveredPeriods(periods, "m1", 2).map((period) => period.id)).toEqual(["m1", "m2"]);
  });

  it("cắt ở cuối buổi — không nuốt tiết buổi chiều qua giờ nghỉ trưa", () => {
    expect(coveredPeriods(periods, "m3", 2).map((period) => period.id)).toEqual(["m3"]);
    expect(maxPeriodSpanFrom(periods, "m2")).toBe(2);
    expect(maxPeriodSpanFrom(periods, "a2")).toBe(1);
  });

  it("không phụ thuộc thứ tự mảng đầu vào", () => {
    expect(coveredPeriods([...periods].reverse(), "a1", 2).map((period) => period.id)).toEqual(["a1", "a2"]);
  });

  it("tiết bắt đầu đã bị xoá thì không phủ gì", () => {
    expect(coveredPeriods(periods, "gone", 2)).toEqual([]);
  });
});

describe("sessionContextOf", () => {
  it("lấy buổi và số tiết còn lại từ chính bộ tiết đã cài", () => {
    const context = sessionContextOf(periods, "m2");
    expect(context?.sessionPeriods.map((period) => period.id)).toEqual(["m1", "m2", "m3"]);
    expect(context?.remaining.map((period) => period.id)).toEqual(["m2", "m3"]);
    expect(sessionContextOf(periods, "gone")).toBeNull();
  });
});

describe("periodSpanClashes", () => {
  it("chỉ báo các tiết mà khối định chọn thật sự đè lên, kể cả phần đuôi của một tiết đôi khác", () => {
    const others = [
      cell({ entryId: "double-before", periodId: "m1", periodSpan: 2 }), // phủ m1–m2
      cell({ entryId: "afternoon", periodId: "a1" }),
    ];
    expect(periodSpanClashes(periods, "m2", 2, others).map((clash) => `${clash.period.id}:${clash.cell.entryId}`))
      .toEqual(["m2:double-before"]);
    expect(periodSpanClashes(periods, "m3", 1, others)).toEqual([]);
  });
});

describe("periodRangeLabel", () => {
  it("gọn thành 'Tiết 2–3' khi hai nhãn chung tiền tố", () => {
    expect(periodRangeLabel(coveredPeriods(periods, "m2", 2))).toBe("Tiết 2–3");
    expect(periodRangeLabel(coveredPeriods(periods, "m2", 1))).toBe("Tiết 2");
  });

  it("ghép nguyên hai nhãn khi giáo viên đặt tên không theo mẫu", () => {
    const custom: TimetablePeriod[] = [
      { id: "x", position: 1, session: "morning", label: "Chào cờ", startTime: "07:00", endTime: "07:15" },
      { id: "y", position: 2, session: "morning", label: "Tiết 1", startTime: "07:20", endTime: "08:05" },
    ];
    expect(periodRangeLabel(custom)).toBe("Chào cờ – Tiết 1");
  });
});

describe("layoutDayColumn", () => {
  it("một tiết đôi chiếm một khối và che hàng dưới", () => {
    const layout = layoutDayColumn(periods, [cell({ periodId: "m1", periodSpan: 2 })]);
    expect(layout.blocks.get("m1")?.rowSpan).toBe(2);
    expect([...layout.covered]).toEqual(["m2"]);
  });

  it("KHÔNG bỏ âm thầm một tiết bắt đầu bên dưới tiết đôi: gộp vào khối và nới khối", () => {
    const layout = layoutDayColumn(periods, [
      cell({ entryId: "double", periodId: "m1", periodSpan: 2 }),
      cell({ entryId: "overlap", periodId: "m2", periodSpan: 2 }),
    ]);
    const block = layout.blocks.get("m1");
    expect(block?.cells.map((item) => item.entryId)).toEqual(["double", "overlap"]);
    expect(block?.rowSpan).toBe(3);
    expect([...layout.covered]).toEqual(["m2", "m3"]);
  });

  it("hai tiết đơn cạnh nhau vẫn là hai khối riêng", () => {
    const layout = layoutDayColumn(periods, [cell({ periodId: "m1" }), cell({ entryId: "e2", periodId: "m2" })]);
    expect(layout.blocks.size).toBe(2);
    expect(layout.covered.size).toBe(0);
  });
});

describe("tiết đôi đi qua các bề mặt", () => {
  it("resolveWeek mang số tiết đã cắt, và tổng tuần đếm theo tiết", () => {
    const grid = resolveWeek({
      periods, overrides: [], weekStart: "2026-09-07",
      entries: [entry(), entry({ id: "e2", periodId: "m3", periodSpan: 3 })],
    });
    expect(grid.cells.map((item) => item.periodSpan)).toEqual([2, 1]);
    expect(grid.summary.totalPeriods).toBe(3);
  });

  it("một ngoại lệ 'chỉ buổi này' đổi được số tiết", () => {
    const grid = resolveWeek({
      periods, weekStart: "2026-09-07", entries: [entry()],
      overrides: [{
        id: "o1", entryId: "e1", occursOn: "2026-09-07", action: "modified",
        kind: null, title: null, subjectId: null, subjectLabel: null, classLabel: null, room: null, note: null,
        movedToDate: null, movedToPeriodId: null, periodSpan: 1,
      }],
    });
    expect(grid.cells[0]?.periodSpan).toBe(1);
  });

  it("lịch ICS là MỘT sự kiện kéo tới hết tiết cuối", () => {
    const ics = buildTimetableIcs({
      periods, overrides: [], entries: [entry({ effectiveFrom: "2026-09-07", effectiveTo: "2026-09-07" })],
      term: { id: "t1", name: "HK I", schoolYear: null, startDate: "2026-09-07", endDate: "2026-09-13", isCurrent: true },
      calendarName: "TKB", now: new Date("2026-09-01T00:00:00Z"),
    });
    // 07:50 và 09:35 giờ Việt Nam = 00:50 và 02:35 UTC.
    expect(ics).toContain("DTSTART:20260907T005000Z");
    expect(ics).toContain("DTEND:20260907T023500Z");
  });

  it("bản tin Zalo đếm tổng theo tiết", () => {
    const digest = buildDailyDigest({
      date: "2026-09-07", dayLabel: "Thứ Hai",
      lessons: [{ periodLabel: "Tiết 2–3", startTime: "07:50", endTime: "09:35", periodCount: 2, title: "Ngữ văn", classLabel: null, room: null }],
    });
    expect(digest).toContain("Tổng: 2 tiết");
  });
});
