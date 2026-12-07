import { describe, expect, it } from "vitest";
import { buildTimetableIcs } from "../src/timetable/ics.js";
import type { TimetableEntry, TimetableOverride, TimetablePeriod, TimetableTerm } from "../src/timetable/types.js";

// Ba tuần Thứ Hai liên tiếp: 2026-08-31, 2026-09-07, 2026-09-14.
const term: TimetableTerm = {
  id: "t1", name: "Học kỳ I (2026 - 2027)", schoolYear: "2026-2027",
  startDate: "2026-08-31", endDate: "2026-09-20", isCurrent: true,
};

const periods: TimetablePeriod[] = [
  { id: "p1", position: 1, session: "morning", label: "Tiết 1", startTime: "07:00", endTime: "07:45" },
  { id: "p2", position: 2, session: "morning", label: "Tiết 2", startTime: "07:50", endTime: "08:35" },
];

function entry(over: Partial<TimetableEntry> = {}): TimetableEntry {
  return {
    id: "e1", termId: "t1", dayOfWeek: 2, periodId: "p1", periodSpan: 1,
    kind: "lesson", title: "Toán",
    subjectId: null, subjectLabel: "Toán", classLabel: "6A1", room: "101", note: null,
    effectiveFrom: "2026-08-31", effectiveTo: "2026-09-20",
    ...over,
  };
}

function override(over: Partial<TimetableOverride> = {}): TimetableOverride {
  return {
    id: "o1", entryId: "e1", occursOn: "2026-09-07", action: "modified",
    kind: null, title: null, subjectId: null, subjectLabel: null,
    classLabel: null, room: null, note: null,
    movedToDate: null, movedToPeriodId: null, periodSpan: null,
    ...over,
  };
}

const NOW = new Date("2026-09-08T03:00:00Z");

/** Splits the raw .ics text on CRLF and un-folds continuation lines (RFC 5545 §3.1). */
function unfoldLines(ics: string): string[] {
  expect(ics.endsWith("\r\n")).toBe(true);
  const raw = ics.slice(0, -2).split("\r\n");
  const logical: string[] = [];
  for (const line of raw) {
    if (line.startsWith(" ") && logical.length > 0) {
      logical[logical.length - 1] += line.slice(1);
    } else {
      logical.push(line);
    }
  }
  return logical;
}

function findValue(lines: string[], property: string): string {
  const prefix = `${property}:`;
  const line = lines.find((candidate) => candidate.startsWith(prefix));
  if (!line) throw new Error(`property not found: ${property}`);
  return line.slice(prefix.length);
}

describe("buildTimetableIcs", () => {
  it("expands a plain weekly pattern to one VEVENT per occurrence, in UTC", () => {
    const ics = buildTimetableIcs({ periods, entries: [entry()], overrides: [], term, calendarName: "TKB", now: NOW });
    const lines = unfoldLines(ics);

    const veventCount = lines.filter((line) => line === "BEGIN:VEVENT").length;
    expect(veventCount).toBe(3); // 08-31, 09-07, 09-14

    // Tiết 1 07:00-07:45 giờ Việt Nam (UTC+7) = 00:00-00:45 UTC, không lệch ngày.
    expect(lines).toContain("DTSTART:20260831T000000Z");
    expect(lines).toContain("DTEND:20260831T004500Z");
  });

  it("omits a cancelled occurrence entirely", () => {
    const ics = buildTimetableIcs({
      periods, entries: [entry()],
      overrides: [override({ action: "cancelled" })],
      term, calendarName: "TKB", now: NOW,
    });
    const lines = unfoldLines(ics);
    expect(lines.filter((line) => line === "BEGIN:VEVENT")).toHaveLength(2);
    expect(ics).not.toContain("20260907");
  });

  it("renders a moved occurrence at its new date and period, keyed by the original date", () => {
    const ics = buildTimetableIcs({
      periods, entries: [entry()],
      overrides: [override({
        action: "moved", movedToDate: "2026-09-08", movedToPeriodId: "p2",
      })],
      term, calendarName: "TKB", now: NOW,
    });
    const lines = unfoldLines(ics);

    // Dời sang Thứ Ba (09-08), Tiết 2 (07:50-08:35 VN = 00:50-01:35 UTC).
    expect(lines).toContain("DTSTART:20260908T005000Z");
    expect(lines).toContain("DTEND:20260908T013500Z");
    // UID vẫn khoá theo ngày GỐC của mẫu lặp (occursOn), không phải ngày dời tới —
    // nếu không, mỗi lần đồng bộ lại sẽ nhân đôi buổi học trong lịch của giáo viên.
    expect(ics).toContain("UID:e1-2026-09-07@1giaovien.example");
    expect(ics).not.toContain("DTSTART:20260907");
  });

  // The case above only moves an occurrence within the single ISO week
  // `resolveWeek` is called with. `buildTimetableIcs` re-runs `resolveWeek`
  // once per week and merges the results itself (see its own `seen` set) —
  // the riskiest part of that merge is a move that crosses from one of those
  // week-by-week calls into another, where a bug could double-emit the
  // occurrence (both calls think they own it) or drop it (neither does).
  it("moves an occurrence forward across a week boundary without duplicating or dropping it", () => {
    const ics = buildTimetableIcs({
      periods, entries: [entry()],
      // 08-31 (tuần 1, Thứ Hai) dời sang 09-10 (tuần 2, Thứ Năm).
      overrides: [override({ occursOn: "2026-08-31", action: "moved", movedToDate: "2026-09-10" })],
      term, calendarName: "TKB", now: NOW,
    });
    const lines = unfoldLines(ics);

    expect(lines.filter((line) => line === "BEGIN:VEVENT")).toHaveLength(3); // vẫn 3 buổi: 09-10 (dời), 09-07, 09-14.
    expect(lines.filter((line) => line === "UID:e1-2026-08-31@1giaovien.example")).toHaveLength(1);
    expect(lines).toContain("DTSTART:20260910T000000Z");
    expect(lines).not.toContain("DTSTART:20260831T000000Z");
  });

  it("moves an occurrence backward across a week boundary without duplicating or dropping it", () => {
    const ics = buildTimetableIcs({
      periods, entries: [entry()],
      // 09-14 (tuần 3, Thứ Hai) dời sang 09-03 (tuần 1, Thứ Năm).
      overrides: [override({ occursOn: "2026-09-14", action: "moved", movedToDate: "2026-09-03" })],
      term, calendarName: "TKB", now: NOW,
    });
    const lines = unfoldLines(ics);

    expect(lines.filter((line) => line === "BEGIN:VEVENT")).toHaveLength(3); // vẫn 3 buổi: 08-31, 09-07, 09-03 (dời).
    expect(lines.filter((line) => line === "UID:e1-2026-09-14@1giaovien.example")).toHaveLength(1);
    expect(lines).toContain("DTSTART:20260903T000000Z");
    expect(lines).not.toContain("DTSTART:20260914T000000Z");
  });

  it("merges a modified occurrence's overridden fields with the rest of the pattern", () => {
    const ics = buildTimetableIcs({
      periods, entries: [entry()],
      overrides: [override({ action: "modified", title: "Kiểm tra 15 phút", room: "203" })],
      term, calendarName: "TKB", now: NOW,
    });
    const lines = unfoldLines(ics);
    const modifiedEvent = ics.split("BEGIN:VEVENT")
      .find((block) => block.includes("UID:e1-2026-09-07"));
    expect(modifiedEvent).toBeDefined();
    // Dấu phẩy nối tiêu đề và tên lớp cũng là một dấu phẩy TEXT thật sự nên phải escape.
    expect(modifiedEvent).toContain("SUMMARY:Kiểm tra 15 phút\\, 6A1");
    expect(modifiedEvent).toContain("LOCATION:203");
    // Vẫn giữ nguyên ngày/tiết gốc — "modified" không dời buổi.
    expect(lines).toContain("DTSTART:20260907T000000Z");
  });

  it("folds a long Vietnamese SUMMARY on an octet boundary without corrupting multi-byte characters", () => {
    const longTitle = "Bồi dưỡng học sinh giỏi Ngữ văn — chuyên đề nghị luận xã hội và nghị luận văn học nâng cao";
    const ics = buildTimetableIcs({
      periods, entries: [entry({ title: longTitle, classLabel: null })],
      overrides: [], term, calendarName: "TKB", now: NOW,
    });

    const rawLines = ics.slice(0, -2).split("\r\n");
    const encoder = new TextEncoder();
    const decoder = new TextDecoder("utf-8", { fatal: true });
    for (const line of rawLines) {
      const bytes = encoder.encode(line);
      expect(bytes.length).toBeLessThanOrEqual(75);
      // Không được cắt giữa một chuỗi UTF-8 nhiều byte.
      expect(() => decoder.decode(bytes)).not.toThrow();
    }

    const summaryLine = rawLines.find((line) => line.startsWith("SUMMARY:"));
    expect(summaryLine).toBeDefined();
    // Xác nhận thật sự có gấp dòng xảy ra (dòng tiếp theo bắt đầu bằng một khoảng trắng).
    const summaryIndex = rawLines.indexOf(summaryLine!);
    expect(rawLines[summaryIndex + 1]?.startsWith(" ")).toBe(true);

    const lines = unfoldLines(ics);
    expect(findValue(lines, "SUMMARY")).toBe(longTitle);
  });

  it("escapes commas and semicolons in text values", () => {
    const ics = buildTimetableIcs({
      periods, entries: [entry({ title: "Toán, lớp 6A1; tiết đôi", classLabel: null })],
      overrides: [], term, calendarName: "TKB", now: NOW,
    });
    expect(ics).toContain("SUMMARY:Toán\\, lớp 6A1\\; tiết đôi");
  });

  it("ends every line, including the last, with CRLF", () => {
    const ics = buildTimetableIcs({ periods, entries: [entry()], overrides: [], term, calendarName: "TKB", now: NOW });
    expect(ics.endsWith("\r\n")).toBe(true);
    // Không dòng nào chỉ có \n hoặc chỉ có \r đứng một mình.
    expect(/(?<!\r)\n/.test(ics)).toBe(false);
    expect(/\r(?!\n)/.test(ics)).toBe(false);
  });

  it("keeps UIDs stable across repeated generation from the same input", () => {
    const input = { periods, entries: [entry()], overrides: [], term, calendarName: "TKB", now: NOW };
    const first = [...buildTimetableIcs(input).matchAll(/UID:([^\r\n]+)/g)].map((m) => m[1]).sort();
    const second = [...buildTimetableIcs(input).matchAll(/UID:([^\r\n]+)/g)].map((m) => m[1]).sort();
    expect(first).toEqual(second);
    expect(first.length).toBeGreaterThan(0);
  });

  it("requires DTSTAMP on every VEVENT", () => {
    const ics = buildTimetableIcs({ periods, entries: [entry()], overrides: [], term, calendarName: "TKB", now: NOW });
    const veventBlocks = ics.split("BEGIN:VEVENT").slice(1);
    expect(veventBlocks.length).toBeGreaterThan(0);
    for (const block of veventBlocks) {
      expect(block).toMatch(/DTSTAMP:\d{8}T\d{6}Z/);
    }
  });

  it("omits LOCATION and DESCRIPTION when the cell has neither room nor note", () => {
    const ics = buildTimetableIcs({
      periods, entries: [entry({ room: null, note: null, classLabel: null })],
      overrides: [], term, calendarName: "TKB", now: NOW,
    });
    expect(ics).not.toContain("LOCATION:");
    expect(ics).not.toContain("DESCRIPTION:");
  });
});
