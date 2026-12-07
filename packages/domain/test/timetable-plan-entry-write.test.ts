import { describe, expect, it } from "vitest";
import { planEntryDelete, planEntryEdit } from "../src/timetable/plan-entry-write.js";
import type { TimetableEntry } from "../src/timetable/types.js";

function entry(over: Partial<TimetableEntry> = {}): TimetableEntry {
  return {
    id: "e1", termId: "t1", dayOfWeek: 2, periodId: "p1", periodSpan: 1,
    kind: "lesson", title: "Toán",
    subjectId: null, subjectLabel: "Toán", classLabel: "6A1", room: "101", note: null,
    effectiveFrom: "2026-09-01", effectiveTo: "2027-01-15",
    ...over,
  };
}

describe("planEntryEdit", () => {
  it("scope=all updates the pattern in place", () => {
    expect(planEntryEdit({ entry: entry(), scope: "all", date: "2026-10-05", patch: { room: "205" } }))
      .toEqual([{ op: "update-entry", entryId: "e1", patch: { room: "205" } }]);
  });

  it("scope=one writes a modified override for that date only", () => {
    expect(planEntryEdit({ entry: entry(), scope: "one", date: "2026-10-05", patch: { room: "205" } }))
      .toEqual([{
        op: "upsert-override", entryId: "e1", occursOn: "2026-10-05",
        action: "modified", patch: { room: "205" },
      }]);
  });

  it("scope=one records a move when the slot itself changed", () => {
    expect(planEntryEdit({
      entry: entry(), scope: "one", date: "2026-10-05",
      patch: { movedToDate: "2026-10-07", movedToPeriodId: "p2" },
    })).toEqual([{
      op: "upsert-override", entryId: "e1", occursOn: "2026-10-05",
      action: "moved", patch: { movedToDate: "2026-10-07", movedToPeriodId: "p2" },
    }]);
  });

  it("scope=one editing an already-moved occurrence with no movedTo* in the patch keeps it moved", () => {
    // F1: a teacher drags a lesson to a new slot (override becomes action:"moved"),
    // then edits that same occurrence's room without touching the slot again. The
    // patch alone can't tell a plain edit from "undo the move" — the caller must
    // say what override already exists there, and its target must carry forward.
    expect(planEntryEdit({
      entry: entry(), scope: "one", date: "2026-10-05",
      patch: { room: "205" },
      existingOverride: { action: "moved", movedToDate: "2026-10-07", movedToPeriodId: "p2" },
    })).toEqual([{
      op: "upsert-override", entryId: "e1", occursOn: "2026-10-05",
      action: "moved", patch: { room: "205", movedToDate: "2026-10-07", movedToPeriodId: "p2" },
    }]);
  });

  it("scope=one editing a merely-modified occurrence (not moved) ignores the existing override", () => {
    expect(planEntryEdit({
      entry: entry(), scope: "one", date: "2026-10-05",
      patch: { room: "205" },
      existingOverride: { action: "modified", movedToDate: null, movedToPeriodId: null },
    })).toEqual([{
      op: "upsert-override", entryId: "e1", occursOn: "2026-10-05",
      action: "modified", patch: { room: "205" },
    }]);
  });

  it("scope=one with an explicit movedTo* in the patch overrides the existing target rather than merging it", () => {
    expect(planEntryEdit({
      entry: entry(), scope: "one", date: "2026-10-05",
      patch: { movedToDate: "2026-10-09", movedToPeriodId: "p3" },
      existingOverride: { action: "moved", movedToDate: "2026-10-07", movedToPeriodId: "p2" },
    })).toEqual([{
      op: "upsert-override", entryId: "e1", occursOn: "2026-10-05",
      action: "moved", patch: { movedToDate: "2026-10-09", movedToPeriodId: "p3" },
    }]);
  });

  it("scope=future truncates the old pattern and starts a new one", () => {
    expect(planEntryEdit({ entry: entry(), scope: "future", date: "2026-10-05", patch: { room: "205" } }))
      .toEqual([
        { op: "update-entry", entryId: "e1", patch: { effectiveTo: "2026-10-04" } },
        {
          op: "insert-entry",
          from: "e1",
          patch: { room: "205", effectiveFrom: "2026-10-05", effectiveTo: "2027-01-15" },
        },
        { op: "reassign-overrides", fromEntryId: "e1", onOrAfter: "2026-10-05" },
      ]);
  });

  it("scope=future on the pattern's first day is just an edit of the whole pattern", () => {
    // Cắt tại ngày đầu tiên sẽ tạo ra một mẫu rỗng, nên phải suy biến về update.
    expect(planEntryEdit({ entry: entry(), scope: "future", date: "2026-09-01", patch: { room: "205" } }))
      .toEqual([{ op: "update-entry", entryId: "e1", patch: { room: "205" } }]);
  });

  it("scope=future on a one-off entry is just an edit", () => {
    const oneOff = entry({ effectiveFrom: "2026-09-02", effectiveTo: "2026-09-02" });
    expect(planEntryEdit({ entry: oneOff, scope: "future", date: "2026-09-02", patch: { room: "205" } }))
      .toEqual([{ op: "update-entry", entryId: "e1", patch: { room: "205" } }]);
  });

  it("rejects a date outside the pattern's range", () => {
    expect(() => planEntryEdit({ entry: entry(), scope: "one", date: "2026-08-01", patch: { room: "205" } }))
      .toThrow("date_outside_entry_range");
  });

  it("rejects an empty patch", () => {
    expect(() => planEntryEdit({ entry: entry(), scope: "all", date: "2026-10-05", patch: {} }))
      .toThrow("empty_patch");
  });
});

describe("planEntryDelete", () => {
  it("scope=all removes the pattern", () => {
    expect(planEntryDelete({ entry: entry(), scope: "all", date: "2026-10-05" }))
      .toEqual([{ op: "delete-entry", entryId: "e1" }]);
  });

  it("scope=one cancels just that occurrence", () => {
    expect(planEntryDelete({ entry: entry(), scope: "one", date: "2026-10-05" }))
      .toEqual([{
        op: "upsert-override", entryId: "e1", occursOn: "2026-10-05",
        action: "cancelled", patch: {},
      }]);
  });

  it("scope=future truncates the pattern the day before", () => {
    expect(planEntryDelete({ entry: entry(), scope: "future", date: "2026-10-05" }))
      .toEqual([
        { op: "update-entry", entryId: "e1", patch: { effectiveTo: "2026-10-04" } },
        { op: "drop-overrides", entryId: "e1", onOrAfter: "2026-10-05" },
      ]);
  });

  it("scope=future from the first day deletes the pattern outright", () => {
    // Cắt tại ngày đầu tiên không để lại buổi nào, nên giữ một mẫu rỗng là rác.
    expect(planEntryDelete({ entry: entry(), scope: "future", date: "2026-09-01" }))
      .toEqual([{ op: "delete-entry", entryId: "e1" }]);
  });

  it("rejects a date outside the pattern's range", () => {
    expect(() => planEntryDelete({ entry: entry(), scope: "one", date: "2027-06-01" }))
      .toThrow("date_outside_entry_range");
  });
});
