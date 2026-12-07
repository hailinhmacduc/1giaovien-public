// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { QuickActionsCard } from "../components/timetable/quick-actions-card.js";

afterEach(cleanup);

const props = {
  onPrint: vi.fn(), onOpenCalendarSync: vi.fn(), onOpenMonthView: vi.fn(), onOpenImport: vi.fn(),
  onOpenPeriodSettings: vi.fn(),
  pdfHref: "/api/timetable/pdf?term=t1&week=2026-09-07",
};

describe("QuickActionsCard", () => {
  it("downloads the current view's PDF instead of showing the 'Sắp có' placeholder", () => {
    render(<QuickActionsCard {...props} />);

    const link = screen.getByRole("link", { name: /Tải TKB \(PDF\)/ });
    expect(link.getAttribute("href")).toBe(props.pdfHref);
    // No leftover disabled-state affordances from the old placeholder.
    expect(link.hasAttribute("aria-describedby")).toBe(false);
    expect(document.getElementById("qa-badge-pdf")).toBeNull();
  });

  it("leaves the live print action enabled with no 'Sắp có' badge", () => {
    const onPrint = vi.fn();
    render(<QuickActionsCard {...props} onPrint={onPrint} />);
    const printButton = screen.getByRole("button", { name: "In thời khoá biểu" }) as HTMLButtonElement;
    expect(printButton.disabled).toBe(false);
    expect(printButton.getAttribute("aria-describedby")).toBeNull();
  });

  it("leaves the personal calendar sync action enabled with no 'Sắp có' badge, and opens the dialog", () => {
    const onOpenCalendarSync = vi.fn();
    render(<QuickActionsCard {...props} onOpenCalendarSync={onOpenCalendarSync} />);
    const syncButton = screen.getByRole("button", { name: "Đồng bộ Lịch cá nhân" }) as HTMLButtonElement;
    expect(syncButton.disabled).toBe(false);
    expect(syncButton.getAttribute("aria-describedby")).toBeNull();

    fireEvent.click(syncButton);
    expect(onOpenCalendarSync).toHaveBeenCalledTimes(1);
  });

  it("leaves 'Xem lịch tháng' enabled with no 'Sắp có' badge, and opens the month view", () => {
    const onOpenMonthView = vi.fn();
    render(<QuickActionsCard {...props} onOpenMonthView={onOpenMonthView} />);
    const monthButton = screen.getByRole("button", { name: "Xem lịch tháng" }) as HTMLButtonElement;
    expect(monthButton.disabled).toBe(false);
    expect(monthButton.getAttribute("aria-describedby")).toBeNull();

    fireEvent.click(monthButton);
    expect(onOpenMonthView).toHaveBeenCalledTimes(1);
  });

  it("offers the Excel import as a fifth action, alongside the four that were already there", () => {
    const onOpenImport = vi.fn();
    render(<QuickActionsCard {...props} onOpenImport={onOpenImport} />);

    const importButton = screen.getByRole("button", { name: "Nhập lịch (Excel)" }) as HTMLButtonElement;
    expect(importButton.disabled).toBe(false);
    fireEvent.click(importButton);
    expect(onOpenImport).toHaveBeenCalledTimes(1);

    // Bốn thao tác cũ phải còn nguyên nhãn — đây là hàng nút giáo viên đã quen.
    for (const name of ["Đồng bộ Lịch cá nhân", "In thời khoá biểu", "Xem lịch tháng"]) {
      expect(screen.getByRole("button", { name })).toBeTruthy();
    }
    expect(screen.getByRole("link", { name: /Tải TKB \(PDF\)/ })).toBeTruthy();
  });

  it("có nút Cài đặt tiết học và bấm được", () => {
    const onOpenPeriodSettings = vi.fn();
    render(<QuickActionsCard {...props} onOpenPeriodSettings={onOpenPeriodSettings} />);

    const button = screen.getByRole("button", { name: "Cài đặt tiết học" }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(onOpenPeriodSettings).toHaveBeenCalledTimes(1);
  });
});
