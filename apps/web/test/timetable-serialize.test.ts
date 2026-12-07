import { describe, expect, it } from "vitest";
import { patchToEntryColumns, patchToOverrideColumns, toEntry, toOverride, toPeriod } from "../lib/timetable/serialize.js";

describe("timetable serialize", () => {
  it("maps an entry row to the domain shape", () => {
    expect(toEntry({
      id: "e1", term_id: "t1", day_of_week: 2, period_id: "p1",
      kind: "lesson", title: "Toán", subject_id: null, subject_label: "Toán",
      class_label: "6A1", room: "101", note: null,
      effective_from: "2026-09-01", effective_to: "2027-01-15",
    })).toEqual({
      id: "e1", termId: "t1", dayOfWeek: 2, periodId: "p1",
      // Hàng không có cột period_span (trước migration 0152) là một tiết đơn.
      periodSpan: 1,
      kind: "lesson", title: "Toán", subjectId: null, subjectLabel: "Toán",
      classLabel: "6A1", room: "101", note: null,
      effectiveFrom: "2026-09-01", effectiveTo: "2027-01-15",
    });
  });

  it("carries a double period through both tables, and keeps an override's null as 'follow the pattern'", () => {
    expect(toEntry({ id: "e1", period_id: "p1", period_span: 2 }).periodSpan).toBe(2);
    expect(toOverride({ id: "o1", period_span: 3 }).periodSpan).toBe(3);
    expect(toOverride({ id: "o1", period_span: null }).periodSpan).toBeNull();
    expect(patchToEntryColumns({ periodSpan: 2 })).toEqual({ period_span: 2 });
    expect(patchToOverrideColumns({ periodSpan: 2 })).toEqual({ period_span: 2 });
  });

  it("trims a period's time to HH:MM so the grid label matches the mockup", () => {
    // Postgres trả về "07:00:00" cho kiểu time; nhãn trong lưới là "07:00".
    expect(toPeriod({ id: "p1", position: 1, label: "Tiết 1", start_time: "07:00:00", end_time: "07:45:00" }))
      .toEqual({ id: "p1", position: 1, session: "morning", label: "Tiết 1", startTime: "07:00", endTime: "07:45" });
  });

  it("maps an override row", () => {
    expect(toOverride({
      id: "o1", entry_id: "e1", occurs_on: "2026-10-05", action: "moved",
      kind: null, title: null, subject_id: null, subject_label: null,
      class_label: null, room: null, note: null,
      moved_to_date: "2026-10-07", moved_to_period_id: "p2",
    })).toMatchObject({ entryId: "e1", occursOn: "2026-10-05", action: "moved", movedToDate: "2026-10-07", movedToPeriodId: "p2" });
  });

  it("converts a patch to entry columns, keeping explicit nulls", () => {
    // room: null nghĩa là XOÁ phòng, khác hẳn với việc không đụng tới room.
    expect(patchToEntryColumns({ room: null, classLabel: "6A2" }))
      .toEqual({ room: null, class_label: "6A2" });
  });

  it("omits keys the patch did not mention", () => {
    expect(patchToEntryColumns({ room: "205" })).toEqual({ room: "205" });
  });

  it("never lets movedTo fields leak into entry columns", () => {
    // movedTo* chỉ có nghĩa với ngoại lệ; ghi vào timetable_entries sẽ hỏng.
    expect(patchToEntryColumns({ room: "205", movedToDate: "2026-10-07" })).toEqual({ room: "205" });
  });

  it("converts a patch to override columns including the move target", () => {
    expect(patchToOverrideColumns({ movedToDate: "2026-10-07", movedToPeriodId: "p2" }))
      .toEqual({ moved_to_date: "2026-10-07", moved_to_period_id: "p2" });
  });

  it("F2: never lets dayOfWeek/periodId leak into override columns", () => {
    // timetable_overrides has neither column; upserting them produces PGRST204
    // (unknown column), which used to fall through errorResponse as a 500.
    expect(patchToOverrideColumns({ room: "205", dayOfWeek: 3, periodId: "p9" }))
      .toEqual({ room: "205" });
  });
});
