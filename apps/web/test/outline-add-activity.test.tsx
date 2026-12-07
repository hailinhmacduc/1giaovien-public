// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { LessonPlanV1 } from "@soanday/ai-contracts";
import { parseLessonPlanV1 } from "@soanday/ai-contracts";
import { Outline } from "../components/editor/outline.js";
import { createActivityV1, createActivityV2 } from "../lib/editor/new-activity.js";

afterEach(cleanup);

function activities(count: number): LessonPlanV1["activities"] {
  return Array.from({ length: count }, (_, index) => ({
    id: `a${index + 1}`,
    title: `Hoạt động ${index + 1}`,
    durationMinutes: 5,
    objectiveIds: [],
    teacherActions: ["Giới thiệu bài"],
    studentActions: ["Lắng nghe"],
    expectedProducts: ["Câu trả lời"],
    assessment: { method: [], evidence: [] },
    resources: [],
    sourceRefs: [],
    locked: false,
  }));
}

function renderOutline(count: number, handlers: { onAdd?: () => void; onRemove?: () => void } = {}) {
  const onAdd = vi.fn(handlers.onAdd);
  const onRemove = vi.fn(handlers.onRemove);
  render(
    <Outline activities={activities(count)} activeIndex={null} onSelect={vi.fn()} onAdd={onAdd} onRemove={onRemove} />,
  );
  return { onAdd, onRemove };
}

describe("Outline structure editing", () => {
  it("adds at the top from the first button and at the end from the last", () => {
    const { onAdd } = renderOutline(3);

    const addButtons = screen.getAllByRole("button", { name: /^Thêm hoạt động$/ });
    expect(addButtons).toHaveLength(2);
    expect(addButtons.every((button) => !(button as HTMLButtonElement).disabled)).toBe(true);

    fireEvent.click(addButtons[0]!);
    expect(onAdd).toHaveBeenCalledWith(0);

    fireEvent.click(addButtons[1]!);
    expect(onAdd).toHaveBeenCalledWith(3);
  });

  it("inserts below a specific activity from its card menu", () => {
    const { onAdd } = renderOutline(3);

    fireEvent.click(screen.getByRole("button", { name: "Tùy chọn hoạt động: Hoạt động 2" }));
    fireEvent.click(screen.getByRole("button", { name: "Thêm hoạt động phía dưới" }));

    expect(onAdd).toHaveBeenCalledWith(2);
  });

  it("removes an activity, but never the last one", () => {
    const { onRemove } = renderOutline(2);
    fireEvent.click(screen.getByRole("button", { name: "Tùy chọn hoạt động: Hoạt động 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Xóa hoạt động" }));
    expect(onRemove).toHaveBeenCalledWith(0);

    cleanup();
    const single = renderOutline(1);
    fireEvent.click(screen.getByRole("button", { name: "Tùy chọn hoạt động: Hoạt động 1" }));
    const remove = screen.getByRole("button", { name: "Xóa hoạt động" }) as HTMLButtonElement;
    expect(remove.disabled).toBe(true);
    fireEvent.click(remove);
    expect(single.onRemove).not.toHaveBeenCalled();
  });

  it("lays the card actions out in flow, never as an absolute popup", () => {
    // Regression: as an `absolute` panel these actions were invisible in
    // production — clipped away inside the 240px sticky column under
    // app-shell's overflow-x-hidden — even though they were in the DOM and in
    // the accessibility tree. Staying in flow is what makes them reachable.
    renderOutline(3);
    fireEvent.click(screen.getByRole("button", { name: "Tùy chọn hoạt động: Hoạt động 1" }));

    const panel = screen.getByRole("button", { name: "Xóa hoạt động" }).parentElement!;
    expect(panel.className).not.toMatch(/\babsolute\b/);
    expect(panel.className).not.toMatch(/\bfixed\b/);
    // …and it belongs to its own card, so it pushes the list instead of
    // overlaying the next activity.
    expect(panel.closest("li")).toBe(screen.getByRole("button", { name: /^1\. Hoạt động 1/ }).closest("li"));
  });

  it("closes the card menu on Escape", () => {
    renderOutline(2);
    fireEvent.click(screen.getByRole("button", { name: "Tùy chọn hoạt động: Hoạt động 1" }));
    expect(screen.queryByRole("button", { name: "Xóa hoạt động" })).toBeTruthy();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("button", { name: "Xóa hoạt động" })).toBeNull();
  });
});

describe("new activity factories", () => {
  it("produces a v1 activity that survives the autosave validator", () => {
    // An empty teacherActions/studentActions/expectedProducts would make the
    // very next PATCH fail with 400 — the seeded prompts are load-bearing.
    const plan = {
      schemaVersion: "lesson-plan-v1" as const,
      metadata: { title: "Bài 1", grade: 1, subject: "Tiếng Việt", durationMinutes: 35 },
      objectives: [{ id: "o1", category: "knowledge_skill" as const, text: "Mục tiêu", sourceRefs: [] }],
      preparation: { teacher: [], students: [] },
      activities: [createActivityV1(), createActivityV1()],
      assessment: { duringLesson: [], afterLesson: [] },
      citations: [],
      assumptions: [],
    };

    const result = parseLessonPlanV1(plan);
    expect(result.ok).toBe(true);
    expect(plan.activities[0]!.id).not.toBe(plan.activities[1]!.id);
  });

  it("gives every v2 activity a unique id", () => {
    expect(createActivityV2().id).not.toBe(createActivityV2().id);
  });
});
