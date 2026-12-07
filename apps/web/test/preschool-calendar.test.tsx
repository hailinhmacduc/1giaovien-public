// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PreschoolCalendar } from "../components/preschool/preschool-calendar.js";
import type { PreschoolPlan } from "../lib/preschool/plans.js";

const plan = (overrides: Partial<PreschoolPlan> = {}): PreschoolPlan => ({
  id: "11111111-1111-4111-8111-111111111111",
  title: "Bé khám phá lá cây",
  ageGroup: "4-5",
  kind: "activity",
  scheduledDate: "2026-09-14",
  scheduledTime: "09:30",
  revision: 1,
  updatedAt: "2026-09-14T00:00:00.000Z",
  archived: false,
  content: {
    schemaVersion: "preschool-plan-v2",
    theme: "Cây xanh",
    domain: "cognitive",
    durationMinutes: 25,
    objectives: "Trẻ quan sát lá cây.",
    expectedOutcomes: "Trẻ mô tả được một đặc điểm.",
    childContext: "Trẻ thích quan sát vật thật.",
    preparation: "Lá cây sạch, không sắc nhọn.",
    organization: "Nhóm nhỏ ngoài sân.",
    safetyAndInclusion: "Có lá cỡ lớn cho trẻ cần hỗ trợ vận động tinh.",
    steps: [{ title: "Khám phá", description: "Trẻ chạm và quan sát lá.", teacherSupport: "Cô gợi mở.", childExperience: "Trẻ quan sát.", observationCue: "Cách trẻ mô tả." }],
    observations: "Quan sát cách trẻ diễn đạt.",
    familyConnection: "Cùng gia đình tìm một chiếc lá.",
    evaluationAndAdjustment: "Giảm số mẫu lá nếu trẻ khó tập trung.",
  },
  ...overrides,
});

afterEach(cleanup);

describe("preschool activity calendar", () => {
  it("shows calendar events and dated lesson plans as distinct sources", () => {
    const Calendar = PreschoolCalendar as React.ComponentType<Record<string, unknown>>;
    render(<Calendar
      plans={[plan()]}
      events={[{
        id: "33333333-3333-4333-8333-333333333333",
        title: "Sinh nhật bé Na",
        ageGroup: "4-5",
        type: "birthday",
        eventDate: "2026-09-14",
        startTime: "14:15",
        endTime: null,
        location: "Lớp Mẫu giáo Nhỡ B1",
        notes: "",
        color: "rose",
        revision: 1,
        updatedAt: "2026-09-14T00:00:00.000Z",
      }]}
      today="2026-09-14"
      cursor="2026-09-14"
      mode="week"
      onModeChange={() => {}}
      onCursorChange={() => {}}
      onOpenPlan={() => {}}
      onOpenEvent={() => {}}
      onCreateEvent={() => {}}
    />);

    expect(screen.getByRole("button", { name: "Tuần" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("Buổi sáng")).toBeTruthy();
    expect(screen.getByText("Buổi chiều")).toBeTruthy();
    expect(screen.queryByText(/Tiết\s*1/i)).toBeNull();
    expect(screen.getByRole("button", { name: /Mở giáo án Bé khám phá lá cây/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Mở sự kiện Sinh nhật bé Na/i })).toBeTruthy();
    expect(screen.getByText("Giáo án")).toBeTruthy();
    expect(screen.getByText("Sinh nhật")).toBeTruthy();
  });

  it("creates an event rather than a lesson plan from an empty calendar date", () => {
    const onModeChange = vi.fn();
    const onCreateEvent = vi.fn();
    const Calendar = PreschoolCalendar as React.ComponentType<Record<string, unknown>>;
    render(<Calendar plans={[]} events={[]} today="2026-09-14" cursor="2026-09-14" mode="week" onModeChange={onModeChange} onCursorChange={() => {}} onOpenPlan={() => {}} onOpenEvent={() => {}} onCreateEvent={onCreateEvent} />);

    fireEvent.click(screen.getByRole("button", { name: "Tháng" }));
    expect(onModeChange).toHaveBeenCalledWith("month");
    fireEvent.click(screen.getByRole("button", { name: "Thêm sự kiện buổi sáng Thứ hai 14/09" }));
    expect(onCreateEvent).toHaveBeenCalledWith("2026-09-14", "08:00");
  });
});
