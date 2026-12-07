// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import React from "react";
import type { TimetablePeriod, WeekCell, WeekGrid as WeekGridData } from "@soanday/domain";
import { DayGrid } from "../components/timetable/day-grid.js";

afterEach(cleanup);

const periods: TimetablePeriod[] = [
  { id: "p1", position: 1, session: "morning", label: "Tiết 1", startTime: "07:00", endTime: "07:45" },
  { id: "p2", position: 2, session: "morning", label: "Tiết 2", startTime: "07:50", endTime: "08:35" },
  { id: "p3", position: 3, session: "morning", label: "Tiết 3", startTime: "08:50", endTime: "09:35" },
];

function cell(over: Partial<WeekCell> = {}): WeekCell {
  return {
    entryId: "e1", occursOn: "2026-09-01", renderedOn: "2026-09-01", dayOfWeek: 3,
    periodId: "p1", periodSpan: 1, kind: "lesson", title: "Toán",
    subjectId: null, subjectLabel: "Toán", classLabel: "6A1", room: "101", note: null,
    overrideId: null, overrideAction: null, recurring: true,
    ...over,
  };
}

// Thứ Ba 01/09 là ngày đang xem; Thứ Tư 02/09 nằm cùng tuần và phải bị lọc ra.
const onTuesday = cell();
const onWednesday = cell({
  entryId: "e2", occursOn: "2026-09-02", renderedOn: "2026-09-02", dayOfWeek: 4, title: "Ngữ văn",
});

const grid: WeekGridData = {
  weekStart: "2026-08-31",
  weekNumber: 36,
  days: ["2026-08-31", "2026-09-01", "2026-09-02", "2026-09-03", "2026-09-04", "2026-09-05"],
  cells: [onTuesday, onWednesday],
  summary: { totalPeriods: 2, classCount: 1, subjectCount: 1, averagePerTeachingDay: 1 },
};

const noop = vi.fn();
const props = {
  grid, periods, day: "2026-09-01", today: "2026-09-02",
  onSelectCell: noop, onSelectEmpty: noop,
};

describe("DayGrid", () => {
  it("names the weekday from the date itself, not from a column index", () => {
    // Đây là lý do màn ngày không tái dùng WeekGrid: lưới tuần lấy tên thứ
    // theo vị trí trong grid.days, nên 01/09 (ô thứ hai) sẽ ra "Thứ Hai".
    render(<DayGrid {...props} />);
    expect(screen.getByText("Thứ Ba")).toBeTruthy();
    expect(screen.getByText("01/09")).toBeTruthy();
    expect(screen.queryByText("Thứ Hai")).toBeNull();
  });

  it("shows the chosen day's lesson and hides another day's from the same week", () => {
    render(<DayGrid {...props} />);
    expect(screen.getByText("Toán")).toBeTruthy();
    expect(screen.queryByText("Ngữ văn")).toBeNull();
    expect(screen.queryByTestId("entry-e2-2026-09-02")).toBeNull();
  });

  it("lists every period, empty ones included, one row each", () => {
    render(<DayGrid {...props} />);
    for (const period of periods) {
      const row = screen.getByTestId(`day-slot-${period.id}`);
      expect(within(row).getByText(period.label)).toBeTruthy();
      expect(within(row).getByText(`${period.startTime} - ${period.endTime}`)).toBeTruthy();
    }
  });

  it("hands the clicked cell straight back to onSelectCell", () => {
    const onSelectCell = vi.fn();
    render(<DayGrid {...props} onSelectCell={onSelectCell} />);

    fireEvent.click(screen.getByTestId("entry-e1-2026-09-01"));

    expect(onSelectCell).toHaveBeenCalledTimes(1);
    expect(onSelectCell).toHaveBeenCalledWith(onTuesday);
  });

  it("reports the period and the day being viewed when an empty slot is clicked", () => {
    const onSelectEmpty = vi.fn();
    render(<DayGrid {...props} onSelectEmpty={onSelectEmpty} />);

    fireEvent.click(screen.getByRole("button", { name: "Thêm tiết Tiết 2 ngày 01/09" }));

    expect(onSelectEmpty).toHaveBeenCalledTimes(1);
    expect(onSelectEmpty).toHaveBeenCalledWith("p2", "2026-09-01");
  });

  it("never makes a cell draggable — a single column has no day axis to drop onto", () => {
    render(<DayGrid {...props} />);
    expect(screen.getByTestId("entry-e1-2026-09-01").getAttribute("draggable")).toBe("false");
  });

  it("marks the header only when the day being viewed is today", () => {
    const { rerender } = render(<DayGrid {...props} />);
    expect(screen.getByTestId("day-header-2026-09-01").getAttribute("data-today")).toBe("false");

    rerender(<DayGrid {...props} day="2026-09-02" />);
    expect(screen.getByTestId("day-header-2026-09-02").getAttribute("data-today")).toBe("true");
  });
});
