import { describe, expect, it } from "vitest";
import {
  normalizeSubtasks, occurrenceMatchesEntry, rankForDashboard, summarizeTodos, todoBucket,
  type TeacherTodo,
} from "../src/todos/index.js";

function todo(overrides: Partial<TeacherTodo> = {}): TeacherTodo {
  return {
    id: overrides.id ?? "t1",
    title: "Việc",
    notes: null,
    status: "todo",
    priority: "medium",
    category: "other",
    dueDate: null,
    dueTime: null,
    classLabel: null,
    timetableEntryId: null,
    occursOn: null,
    subtasks: [],
    completedAt: null,
    createdAt: "2026-09-10T01:00:00.000Z",
    updatedAt: "2026-09-10T01:00:00.000Z",
    ...overrides,
  };
}

// 2026-09-15 là Thứ Ba; tuần chạy tới Chủ Nhật 2026-09-20.
const TODAY = "2026-09-15";

describe("todoBucket", () => {
  it("groups by due DATE, not time, so a morning task never turns overdue mid-day", () => {
    expect(todoBucket(todo({ dueDate: "2026-09-15", dueTime: "07:00" }), TODAY)).toBe("today");
    expect(todoBucket(todo({ dueDate: "2026-09-14" }), TODAY)).toBe("overdue");
  });

  it("splits upcoming work at the end of the current week (Sunday)", () => {
    expect(todoBucket(todo({ dueDate: "2026-09-16" }), TODAY)).toBe("week");
    expect(todoBucket(todo({ dueDate: "2026-09-20" }), TODAY)).toBe("week");
    expect(todoBucket(todo({ dueDate: "2026-09-21" }), TODAY)).toBe("later");
  });

  it("puts done before any date rule and keeps undated work separate", () => {
    expect(todoBucket(todo({ status: "done", dueDate: "2026-09-01" }), TODAY)).toBe("done");
    expect(todoBucket(todo(), TODAY)).toBe("nodate");
  });

  it("treats a Sunday 'today' as the last day of its week", () => {
    expect(todoBucket(todo({ dueDate: "2026-09-21" }), "2026-09-20")).toBe("later");
  });
});

describe("rankForDashboard", () => {
  it("orders overdue, then the next session's work, then priority, then due time", () => {
    const ranked = rankForDashboard([
      todo({ id: "low-today", priority: "low", dueDate: TODAY, dueTime: "07:00" }),
      todo({ id: "high-today-late", priority: "high", dueDate: TODAY, dueTime: "17:00" }),
      todo({ id: "high-today-early", priority: "high", dueDate: TODAY, dueTime: "08:00" }),
      todo({ id: "next-session", priority: "low", dueDate: TODAY, timetableEntryId: "e1", occursOn: TODAY }),
      todo({ id: "overdue", priority: "low", dueDate: "2026-09-10" }),
      todo({ id: "done", status: "done", dueDate: TODAY }),
      todo({ id: "tomorrow", priority: "high", dueDate: "2026-09-16" }),
    ], { today: TODAY, nextOccurrence: { entryId: "e1", occursOn: TODAY } });

    expect(ranked.map((item) => item.id)).toEqual([
      "overdue", "next-session", "high-today-early", "high-today-late", "low-today",
    ]);
  });

  it("falls back to creation order so equal items never reshuffle between renders", () => {
    const ranked = rankForDashboard([
      todo({ id: "b", dueDate: TODAY, createdAt: "2026-09-12T00:00:00.000Z" }),
      todo({ id: "a", dueDate: TODAY, createdAt: "2026-09-11T00:00:00.000Z" }),
    ], { today: TODAY, nextOccurrence: null });
    expect(ranked.map((item) => item.id)).toEqual(["a", "b"]);
  });
});

describe("summarizeTodos", () => {
  it("counts each bucket and only the work completed on the Vietnamese today", () => {
    const counts = summarizeTodos([
      todo({ dueDate: TODAY }),
      todo({ dueDate: "2026-09-13" }),
      todo({ dueDate: "2026-09-18" }),
      todo({ dueDate: "2026-10-01" }),
      todo(),
      todo({ status: "done", completedAt: "2026-09-15T02:00:00.000Z" }),
      // 23:30 ngày 14 giờ Việt Nam = 16:30Z — vẫn là HÔM QUA.
      todo({ status: "done", completedAt: "2026-09-14T16:30:00.000Z" }),
    ], TODAY);
    expect(counts).toEqual({ overdue: 1, today: 1, upcoming: 2, nodate: 1, doneToday: 1, open: 5 });
  });
});

describe("occurrenceMatchesEntry", () => {
  const entry = { dayOfWeek: 3, effectiveFrom: "2026-09-01", effectiveTo: "2027-01-15" };

  it("accepts a date that falls on the pattern's weekday inside its range", () => {
    expect(occurrenceMatchesEntry(entry, "2026-09-15")).toBe(true);
  });

  it("rejects the wrong weekday, a date outside the range, or a malformed date", () => {
    expect(occurrenceMatchesEntry(entry, "2026-09-16")).toBe(false);
    expect(occurrenceMatchesEntry(entry, "2027-01-19")).toBe(false);
    expect(occurrenceMatchesEntry(entry, "not-a-date")).toBe(false);
  });
});

describe("normalizeSubtasks", () => {
  it("trims, drops blanks, caps at 30 and gives every item a unique id", () => {
    const input = [
      { id: "a", title: "  In phiếu  ", done: true },
      { title: "   ", done: false },
      ...Array.from({ length: 40 }, (_, index) => ({ title: `Việc ${index}`, done: false })),
    ];
    const result = normalizeSubtasks(input);
    expect(result).toHaveLength(30);
    expect(result[0]).toEqual({ id: "a", title: "In phiếu", done: true });
    expect(new Set(result.map((item) => item.id)).size).toBe(30);
  });

  it("replaces a duplicated id instead of letting two rows toggle together", () => {
    const result = normalizeSubtasks([{ id: "x", title: "Một", done: false }, { id: "x", title: "Hai", done: false }]);
    expect(result[0]?.id).toBe("x");
    expect(result[1]?.id).not.toBe("x");
  });
});
