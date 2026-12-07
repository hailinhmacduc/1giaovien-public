// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import React from "react";
import type { TimetablePeriod, WeekCell } from "@soanday/domain";
import { TodayPanel } from "../components/timetable/today-panel.js";

afterEach(cleanup);

const periods: TimetablePeriod[] = [
  { id: "p1", position: 1, session: "morning", label: "Tiết 1", startTime: "07:00", endTime: "07:45" },
  { id: "p2", position: 2, session: "morning", label: "Tiết 2", startTime: "07:50", endTime: "08:35" },
  { id: "p3", position: 3, session: "morning", label: "Tiết 3", startTime: "08:50", endTime: "09:35" },
];

function cell(over: Partial<WeekCell>): WeekCell {
  return {
    entryId: "e1", occursOn: "2026-09-02", renderedOn: "2026-09-02", dayOfWeek: 4,
    periodId: "p1", periodSpan: 1, kind: "lesson", title: "Toán",
    subjectId: null, subjectLabel: "Toán", classLabel: "6A1", room: "101", note: null,
    overrideId: null, overrideAction: null, recurring: true,
    ...over,
  };
}

describe("TodayPanel", () => {
  it("counts only today's lessons and names the weekday", () => {
    render(<TodayPanel today="2026-09-02" periods={periods}
                       cells={[cell({}), cell({ entryId: "e2", periodId: "p3" }),
                               cell({ entryId: "e3", occursOn: "2026-09-03", renderedOn: "2026-09-03" })]} />);
    expect(screen.getByTestId("today-count").textContent).toBe("2");
    expect(screen.getByText("Thứ Tư, 02/09/2026")).toBeTruthy();
  });

  it("shows progress against the number of periods in the day", () => {
    render(<TodayPanel today="2026-09-02" periods={periods} cells={[cell({})]} />);
    expect(screen.getByText("1/3 tiết")).toBeTruthy();
  });

  it("lists each lesson with its period, time, class and room", () => {
    render(<TodayPanel today="2026-09-02" periods={periods} cells={[cell({})]} />);
    expect(screen.getByText("Tiết 1 - 07:00")).toBeTruthy();
    expect(screen.getByText("Toán - Lớp 6A1")).toBeTruthy();
    expect(screen.getByText("Phòng 101")).toBeTruthy();
  });

  it("đếm một tiết đôi là 2 tiết, và ghi rõ khối trải từ tiết nào tới giờ nào", () => {
    render(<TodayPanel today="2026-09-02" periods={periods} cells={[cell({ periodId: "p2", periodSpan: 2 })]} />);
    expect(screen.getByTestId("today-count").textContent).toBe("2");
    expect(screen.getByText("2/3 tiết")).toBeTruthy();
    expect(screen.getByText("Tiết 2–3 - 07:50–09:35")).toBeTruthy();
  });

  it("says so plainly when today is free", () => {
    render(<TodayPanel today="2026-09-06" periods={periods} cells={[cell({})]} />);
    expect(screen.getByText("Hôm nay không có tiết dạy.")).toBeTruthy();
  });
});
