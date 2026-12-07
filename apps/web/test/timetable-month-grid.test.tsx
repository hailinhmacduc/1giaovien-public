// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import React from "react";
import type { MonthGrid as MonthGridData, TimetablePeriod, WeekCell } from "@soanday/domain";
import { MonthGrid } from "../components/timetable/month-grid.js";

afterEach(cleanup);

const periods: TimetablePeriod[] = [
  { id: "p1", position: 1, session: "morning", label: "Tiết 1", startTime: "07:00", endTime: "07:45" },
  { id: "p2", position: 2, session: "morning", label: "Tiết 2", startTime: "07:50", endTime: "08:35" },
  { id: "p3", position: 3, session: "morning", label: "Tiết 3", startTime: "08:50", endTime: "09:35" },
  { id: "p4", position: 4, session: "morning", label: "Tiết 4", startTime: "09:40", endTime: "10:25" },
];

function cell(over: Partial<WeekCell> = {}): WeekCell {
  return {
    entryId: "e1", occursOn: "2026-08-31", renderedOn: "2026-08-31", dayOfWeek: 2,
    periodId: "p1", periodSpan: 1, kind: "lesson", title: "Toán",
    subjectId: null, subjectLabel: "Toán", classLabel: "6A1", room: "101", note: null,
    overrideId: null, overrideAction: null, recurring: true,
    ...over,
  };
}

const grid: MonthGridData = {
  month: "2026-09",
  weeks: [
    {
      weekStart: "2026-08-31",
      days: [
        { date: "2026-08-31", inMonth: false, cells: [] },
        { date: "2026-09-01", inMonth: true, cells: [cell()] },
        { date: "2026-09-02", inMonth: true, cells: [] },
        { date: "2026-09-03", inMonth: true, cells: [] },
        { date: "2026-09-04", inMonth: true, cells: [] },
        {
          date: "2026-09-05",
          inMonth: true,
          cells: [
            cell({ entryId: "e1", periodId: "p1", title: "Toán 1" }),
            cell({ entryId: "e2", periodId: "p2", title: "Toán 2" }),
            cell({ entryId: "e3", periodId: "p3", title: "Toán 3" }),
            cell({ entryId: "e4", periodId: "p4", title: "Toán 4" }),
          ],
        },
        {
          date: "2026-09-06",
          inMonth: true,
          cells: [cell({ entryId: "e5", occursOn: "2026-09-06", renderedOn: "2026-09-06", dayOfWeek: 8, title: "Họp tổ" })],
        },
      ],
    },
  ],
};

describe("MonthGrid", () => {
  it("ghi 'Tiết 1–2' cho một tiết đôi, không đọc thành tiết đơn", () => {
    const double: MonthGridData = {
      month: "2026-09",
      weeks: [{ weekStart: "2026-08-31", days: [{ date: "2026-08-31", inMonth: false, cells: [cell({ periodSpan: 2 })] }] }],
    };
    render(<MonthGrid grid={double} periods={periods} today="2026-09-01" onSelectDay={vi.fn()} onSelectCell={vi.fn()} />);
    expect(screen.getByText(/Tiết 1–2 · Toán/)).toBeTruthy();
  });

  it("renders all seven Vietnamese day headers, with Chủ Nhật's entries in its column", () => {
    render(<MonthGrid grid={grid} periods={periods} today="2026-09-01" onSelectDay={vi.fn()} onSelectCell={vi.fn()} />);
    expect(screen.getByText("Thứ Hai")).toBeTruthy();
    expect(screen.getByText("Thứ Bảy")).toBeTruthy();
    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toHaveLength(7);
    expect(screen.getAllByRole("columnheader")[6]?.textContent).toBe("Chủ Nhật");
    expect(within(screen.getByTestId("month-cell-2026-09-06")).getByText(/Họp tổ/)).toBeTruthy();
  });

  it("marks a day outside the requested month as muted, and one inside as not", () => {
    render(<MonthGrid grid={grid} periods={periods} today="2026-09-01" onSelectDay={vi.fn()} onSelectCell={vi.fn()} />);
    expect(screen.getByTestId("month-day-2026-08-31").getAttribute("data-in-month")).toBe("false");
    expect(screen.getByTestId("month-day-2026-09-01").getAttribute("data-in-month")).toBe("true");
  });

  it("marks today's cell", () => {
    render(<MonthGrid grid={grid} periods={periods} today="2026-09-01" onSelectDay={vi.fn()} onSelectCell={vi.fn()} />);
    expect(screen.getByTestId("month-day-2026-09-01").getAttribute("data-today")).toBe("true");
    expect(screen.getByTestId("month-day-2026-09-02").getAttribute("data-today")).toBe("false");
  });

  it("lists a day's lessons in period order with title and class", () => {
    render(<MonthGrid grid={grid} periods={periods} today="2026-09-01" onSelectDay={vi.fn()} onSelectCell={vi.fn()} />);
    const day = screen.getByTestId("month-cell-2026-09-01");
    expect(within(day).getByText(/Tiết 1/)).toBeTruthy();
    expect(within(day).getByText(/Toán/)).toBeTruthy();
    expect(within(day).getByText(/6A1/)).toBeTruthy();
  });

  it("caps a day's lessons and shows the remainder count", () => {
    render(<MonthGrid grid={grid} periods={periods} today="2026-09-01" onSelectDay={vi.fn()} onSelectCell={vi.fn()} />);
    const day = screen.getByTestId("month-cell-2026-09-05");
    expect(within(day).getByText(/Tiết 1/)).toBeTruthy();
    expect(within(day).getByText(/Tiết 2/)).toBeTruthy();
    expect(within(day).getByText(/Tiết 3/)).toBeTruthy();
    expect(within(day).queryByText(/Tiết 4/)).toBeNull();
    expect(within(day).getByText("+1 tiết")).toBeTruthy();
  });

  it("switches to the week containing the clicked day", () => {
    const onSelectDay = vi.fn();
    render(<MonthGrid grid={grid} periods={periods} today="2026-09-01" onSelectDay={onSelectDay} onSelectCell={vi.fn()} />);
    fireEvent.click(screen.getByTestId("month-day-2026-09-05"));
    expect(onSelectDay).toHaveBeenCalledWith("2026-09-05");
  });

  it("hands the clicked lesson straight to onSelectCell, without falling back to the day", () => {
    const onSelectDay = vi.fn();
    const onSelectCell = vi.fn();
    render(<MonthGrid grid={grid} periods={periods} today="2026-09-01" onSelectDay={onSelectDay} onSelectCell={onSelectCell} />);

    fireEvent.click(screen.getByTestId("month-entry-e2-2026-08-31"));

    expect(onSelectCell).toHaveBeenCalledTimes(1);
    expect(onSelectCell).toHaveBeenCalledWith(
      expect.objectContaining({ entryId: "e2", periodId: "p2", title: "Toán 2", renderedOn: "2026-08-31" }),
    );
    // Cạm bẫy của bản cũ: cả ô ngày là một <button> nên bấm tiết nào cũng chỉ
    // nhảy sang lưới tuần. Nút tiết nay là anh em của nút số ngày, không phải
    // con, nên sự kiện không thể nổi bọt lên onSelectDay nữa.
    expect(onSelectDay).not.toHaveBeenCalled();
  });

  it("gives every lesson button a Vietnamese label naming the lesson and its class", () => {
    render(<MonthGrid grid={grid} periods={periods} today="2026-09-01" onSelectDay={vi.fn()} onSelectCell={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Xem tiết Toán, lớp 6A1" })).toBeTruthy();
  });
});
