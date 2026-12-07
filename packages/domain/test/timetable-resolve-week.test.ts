import { describe, expect, it } from "vitest";
import { resolveWeek } from "../src/timetable/resolve-week.js";
import type { TimetableEntry, TimetableOverride, TimetablePeriod } from "../src/timetable/types.js";

// Tuần bắt đầu Thứ Hai 2026-08-31; các ngày là 08-31 .. 09-05.
const WEEK = "2026-08-31";

const periods: TimetablePeriod[] = [
  { id: "p1", position: 1, session: "morning", label: "Tiết 1", startTime: "07:00", endTime: "07:45" },
  { id: "p2", position: 2, session: "morning", label: "Tiết 2", startTime: "07:50", endTime: "08:35" },
];

function entry(over: Partial<TimetableEntry> = {}): TimetableEntry {
  return {
    id: "e1", termId: "t1", dayOfWeek: 2, periodId: "p1", periodSpan: 1,
    kind: "lesson", title: "Toán",
    subjectId: null, subjectLabel: "Toán", classLabel: "6A1", room: "101", note: null,
    effectiveFrom: "2026-09-01", effectiveTo: "2027-01-15",
    ...over,
  };
}

function override(over: Partial<TimetableOverride> = {}): TimetableOverride {
  return {
    id: "o1", entryId: "e1", occursOn: "2026-08-31", action: "cancelled",
    kind: null, title: null, subjectId: null, subjectLabel: null,
    classLabel: null, room: null, note: null,
    movedToDate: null, movedToPeriodId: null, periodSpan: null,
    ...over,
  };
}

const base = { periods, weekStart: WEEK, filters: {} };

describe("resolveWeek", () => {
  it("places a weekly pattern on its own weekday", () => {
    const grid = resolveWeek({ ...base, entries: [entry({ effectiveFrom: "2026-08-01" })], overrides: [] });
    expect(grid.cells).toHaveLength(1);
    expect(grid.cells[0]).toMatchObject({ renderedOn: "2026-08-31", periodId: "p1", title: "Toán", recurring: true });
    expect(grid.days).toEqual(["2026-08-31","2026-09-01","2026-09-02","2026-09-03","2026-09-04","2026-09-05","2026-09-06"]);
  });

  it("drops an occurrence before the pattern starts", () => {
    // Mẫu bắt đầu 2026-09-01 nhưng Thứ Hai của tuần này là 2026-08-31.
    const grid = resolveWeek({ ...base, entries: [entry()], overrides: [] });
    expect(grid.cells).toHaveLength(0);
  });

  it("drops an occurrence after the pattern ends", () => {
    const grid = resolveWeek({
      ...base,
      entries: [entry({ effectiveFrom: "2026-08-01", effectiveTo: "2026-08-30" })],
      overrides: [],
    });
    expect(grid.cells).toHaveLength(0);
  });

  it("treats a one-off entry as a single occurrence", () => {
    const grid = resolveWeek({
      ...base,
      entries: [entry({ dayOfWeek: 4, effectiveFrom: "2026-09-02", effectiveTo: "2026-09-02", title: "Dạy bù" })],
      overrides: [],
    });
    expect(grid.cells).toHaveLength(1);
    expect(grid.cells[0]).toMatchObject({ renderedOn: "2026-09-02", title: "Dạy bù", recurring: false });
  });

  it("removes a cancelled occurrence but keeps the rest of the pattern", () => {
    const grid = resolveWeek({
      ...base,
      entries: [entry({ effectiveFrom: "2026-08-01" })],
      overrides: [override({ occursOn: "2026-08-31", action: "cancelled" })],
    });
    expect(grid.cells).toHaveLength(0);
  });

  it("merges a modified occurrence, leaving unset fields on the pattern", () => {
    const grid = resolveWeek({
      ...base,
      entries: [entry({ effectiveFrom: "2026-08-01" })],
      overrides: [override({ occursOn: "2026-08-31", action: "modified", room: "205", classLabel: "6A2" })],
    });
    expect(grid.cells[0]).toMatchObject({
      room: "205", classLabel: "6A2",
      title: "Toán", subjectLabel: "Toán", // giữ nguyên từ mẫu
      overrideAction: "modified", overrideId: "o1",
    });
  });

  it("relocates a moved occurrence to another day and period", () => {
    const grid = resolveWeek({
      ...base,
      entries: [entry({ effectiveFrom: "2026-08-01" })],
      overrides: [override({
        occursOn: "2026-08-31", action: "moved",
        movedToDate: "2026-09-03", movedToPeriodId: "p2",
      })],
    });
    expect(grid.cells).toHaveLength(1);
    expect(grid.cells[0]).toMatchObject({
      occursOn: "2026-08-31", renderedOn: "2026-09-03", periodId: "p2", dayOfWeek: 5,
    });
  });

  it("removes an occurrence moved out of this week", () => {
    const grid = resolveWeek({
      ...base,
      entries: [entry({ effectiveFrom: "2026-08-01" })],
      overrides: [override({ occursOn: "2026-08-31", action: "moved", movedToDate: "2026-09-08" })],
    });
    expect(grid.cells).toHaveLength(0);
  });

  it("shows an occurrence moved INTO this week from an adjacent one", () => {
    // Buổi gốc thuộc tuần trước (2026-08-24) nhưng bị dời vào Thứ Ba tuần này.
    const grid = resolveWeek({
      ...base,
      entries: [entry({ effectiveFrom: "2026-08-01" })],
      overrides: [override({
        occursOn: "2026-08-24", action: "moved",
        movedToDate: "2026-09-01", movedToPeriodId: "p2",
      })],
    });
    const moved = grid.cells.filter((cell) => cell.occursOn === "2026-08-24");
    expect(moved).toHaveLength(1);
    expect(moved[0]).toMatchObject({ renderedOn: "2026-09-01", periodId: "p2" });
  });

  it("ignores a moved-in override whose source date does not match the pattern", () => {
    // 2026-08-25 là Thứ Ba, mẫu lặp vào Thứ Hai — ngoại lệ này mồ côi.
    const grid = resolveWeek({
      ...base,
      entries: [entry({ effectiveFrom: "2026-08-01" })],
      overrides: [override({ occursOn: "2026-08-25", action: "moved", movedToDate: "2026-09-01" })],
    });
    expect(grid.cells.filter((cell) => cell.occursOn === "2026-08-25")).toHaveLength(0);
  });

  it("filters on the RESOLVED class, not the stored one", () => {
    const input = {
      ...base,
      entries: [entry({ effectiveFrom: "2026-08-01" })],
      overrides: [override({ occursOn: "2026-08-31", action: "modified", classLabel: "6A2" })],
    };
    expect(resolveWeek({ ...input, filters: { classLabel: "6A2" } }).cells).toHaveLength(1);
    expect(resolveWeek({ ...input, filters: { classLabel: "6A1" } }).cells).toHaveLength(0);
  });

  it("filters by subject", () => {
    const input = {
      ...base,
      entries: [
        entry({ id: "e1", effectiveFrom: "2026-08-01", subjectLabel: "Toán" }),
        entry({ id: "e2", dayOfWeek: 3, effectiveFrom: "2026-08-01", subjectLabel: "Lý", classLabel: "7A1" }),
      ],
      overrides: [],
    };
    expect(resolveWeek({ ...input, filters: { subjectLabel: "Lý" } }).cells).toHaveLength(1);
  });

  it("summarises the week from the filtered cells", () => {
    const grid = resolveWeek({
      ...base,
      entries: [
        entry({ id: "e1", dayOfWeek: 2, effectiveFrom: "2026-08-01", classLabel: "6A1", subjectLabel: "Toán" }),
        entry({ id: "e2", dayOfWeek: 2, periodId: "p2", effectiveFrom: "2026-08-01", classLabel: "6A2", subjectLabel: "Toán" }),
        entry({ id: "e3", dayOfWeek: 4, effectiveFrom: "2026-08-01", classLabel: "6A1", subjectLabel: "Toán" }),
      ],
      overrides: [],
    });
    expect(grid.summary).toEqual({
      totalPeriods: 3,
      classCount: 2,
      subjectCount: 1,
      averagePerTeachingDay: 1.5, // 3 tiết / 2 ngày có tiết
    });
  });

  it("reports an empty week without dividing by zero", () => {
    const grid = resolveWeek({ ...base, entries: [], overrides: [] });
    expect(grid.cells).toEqual([]);
    expect(grid.summary).toEqual({ totalPeriods: 0, classCount: 0, subjectCount: 0, averagePerTeachingDay: 0 });
  });

  it("carries the week number for the banner", () => {
    expect(resolveWeek({ ...base, entries: [], overrides: [] }).weekNumber).toBe(36);
  });

  it("sorts cells by period then day so the grid renders in reading order", () => {
    const grid = resolveWeek({
      ...base,
      entries: [
        entry({ id: "e2", dayOfWeek: 4, periodId: "p2", effectiveFrom: "2026-08-01" }),
        entry({ id: "e1", dayOfWeek: 3, periodId: "p1", effectiveFrom: "2026-08-01" }),
      ],
      overrides: [],
    });
    expect(grid.cells.map((cell) => cell.entryId)).toEqual(["e1", "e2"]);
  });

  it("reports recurring: false for a multi-day range with only one occurrence", () => {
    // Thứ Ba, 2026-08-30 to 2026-09-04: only one Tuesday is 2026-09-01 (in this week).
    const grid = resolveWeek({
      ...base,
      entries: [entry({ dayOfWeek: 3, effectiveFrom: "2026-08-30", effectiveTo: "2026-09-04" })],
      overrides: [],
    });
    expect(grid.cells).toHaveLength(1);
    expect(grid.cells[0]).toMatchObject({ recurring: false });
  });

  it("reports recurring: true when there is a later occurrence in the effective range", () => {
    // Thứ Hai, 2026-08-31 to 2026-09-30: contains Mondays on 08-31, 09-07, 09-14, etc.
    const grid = resolveWeek({
      ...base,
      entries: [entry({ effectiveFrom: "2026-08-31", effectiveTo: "2026-09-30" })],
      overrides: [],
    });
    expect(grid.cells).toHaveLength(1);
    expect(grid.cells[0]).toMatchObject({ recurring: true });
  });

  it("reports recurring: true when there is an earlier occurrence in the effective range", () => {
    // Thứ Hai, 2026-08-01 to 2026-09-02: contains Mondays on 08-05, 08-12, ..., 08-31, 2026-09-02 is too late.
    const grid = resolveWeek({
      ...base,
      entries: [entry({ effectiveFrom: "2026-08-01", effectiveTo: "2026-09-02" })],
      overrides: [],
    });
    expect(grid.cells).toHaveLength(1);
    expect(grid.cells[0]).toMatchObject({ recurring: true });
  });

  it("still reports recurring: false for a true one-off entry", () => {
    // effectiveFrom === effectiveTo: single day entry.
    const grid = resolveWeek({
      ...base,
      entries: [entry({ dayOfWeek: 4, effectiveFrom: "2026-09-02", effectiveTo: "2026-09-02", title: "Dạy bù" })],
      overrides: [],
    });
    expect(grid.cells).toHaveLength(1);
    expect(grid.cells[0]).toMatchObject({ recurring: false });
  });
});
