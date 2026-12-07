import { beforeEach, describe, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
import type { TimetablePeriod } from "@soanday/domain";

const mocks = vi.hoisted(() => ({
  createServerSupabase: vi.fn(),
  loadTimetableImportContext: vi.fn(),
  ensureTimetableBootstrap: vi.fn(),
  createEntry: vi.fn(),
  deleteEntriesByIds: vi.fn(),
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/timetable/queries.js", () => ({
  loadTimetableImportContext: mocks.loadTimetableImportContext,
}));
vi.mock("../lib/timetable/defaults.js", () => ({
  ensureTimetableBootstrap: mocks.ensureTimetableBootstrap,
}));
vi.mock("../lib/timetable/mutations.js", () => ({
  createEntry: mocks.createEntry,
  deleteEntriesByIds: mocks.deleteEntriesByIds,
}));

import { POST as previewPost } from "../app/api/timetable/import/preview/route.js";
import { POST as commitPost } from "../app/api/timetable/import/commit/route.js";
import { GET as templateGet } from "../app/api/timetable/import/template/route.js";

const TERM_ID = "11111111-1111-4111-8111-111111111111";

const PERIODS: TimetablePeriod[] = [
  { id: "p1", position: 1, session: "morning", label: "Tiết 1", startTime: "07:00", endTime: "07:45" },
  { id: "p2", position: 2, session: "morning", label: "Tiết 2", startTime: "07:50", endTime: "08:35" },
];

const TERM = {
  id: TERM_ID, name: "Học kỳ I", schoolYear: "2026 - 2027",
  startDate: "2026-09-01", endDate: "2027-01-15", isCurrent: true,
};

function signedIn(userId = "user-1") {
  mocks.createServerSupabase.mockResolvedValue({
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: userId } }, error: null }) },
    from: vi.fn(() => ({
      select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
    })),
  });
}

function workbookFile(rows: string[][], name = "tkb.xlsx"): File {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), "Thời khoá biểu");
  const bytes = new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
  return new File([bytes], name);
}

function previewRequest(file: File | null, termId: string | null = TERM_ID): Request {
  const form = new FormData();
  if (file) form.set("file", file);
  if (termId) form.set("termId", termId);
  return new Request("http://localhost/api/timetable/import/preview", { method: "POST", body: form });
}

function commitRequest(body: unknown): Request {
  return new Request("http://localhost/api/timetable/import/commit", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** The raw-row shape the browser posts back, with every optional cell blank. */
function rawRow(rowNumber: number, patch: Record<string, string> = {}) {
  return {
    rowNumber, day: "", period: "", kind: "", title: "",
    subjectLabel: "", classLabel: "", room: "", note: "",
    ...patch,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  signedIn();
  mocks.loadTimetableImportContext.mockResolvedValue({ term: TERM, periods: PERIODS, existing: [] });
  mocks.ensureTimetableBootstrap.mockResolvedValue({ terms: [TERM], periods: PERIODS });
  mocks.createEntry.mockResolvedValue("new-entry");
  mocks.deleteEntriesByIds.mockResolvedValue(undefined);
});

describe("POST /api/timetable/import/preview", () => {
  it("rejects an unauthenticated request before reading the upload", async () => {
    mocks.createServerSupabase.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null }, error: null }) },
    });
    const response = await previewPost(previewRequest(workbookFile([["Thứ", "Tiết", "Tên tiết"]])));
    expect(response.status).toBe(401);
    expect(mocks.loadTimetableImportContext).not.toHaveBeenCalled();
  });

  it("rejects a file over 1 MB", async () => {
    const big = new File([new Uint8Array(1024 * 1024 + 1)], "to.xlsx");
    const response = await previewPost(previewRequest(big));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "file_too_large" });
  });

  it("rejects anything not named .xlsx, whatever mime the browser claims", async () => {
    const response = await previewPost(previewRequest(workbookFile([["Thứ"]], "lich.xls")));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "unsupported_type" });
  });

  it("rejects a request with no file at all", async () => {
    const response = await previewPost(previewRequest(null));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "missing_file" });
  });

  it("404s a term belonging to someone else", async () => {
    mocks.loadTimetableImportContext.mockResolvedValue(null);
    const response = await previewPost(previewRequest(workbookFile([["Thứ", "Tiết", "Tên tiết"]])));
    expect(response.status).toBe(404);
  });

  it("surfaces a missing required column as a 400 with its own code", async () => {
    const response = await previewPost(previewRequest(workbookFile([["Thứ", "Tiết"], ["2", "1"]])));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "missing_columns" });
  });

  it("returns the plan and the raw rows, and writes nothing", async () => {
    const response = await previewPost(previewRequest(workbookFile([
      ["Thứ", "Tiết", "Tên tiết"],
      ["Thứ Hai", "Tiết 1", "Toán"],
      ["Thứ Chín", "Tiết 1", "Hỏng"],
    ])));

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.plan.summary).toEqual({ total: 2, newCount: 1, conflictCount: 0, errorCount: 1 });
    expect(body.rows).toHaveLength(2);
    expect(body.rows[0]).toMatchObject({ rowNumber: 2, day: "Thứ Hai", period: "Tiết 1", title: "Toán" });
    expect(mocks.createEntry).not.toHaveBeenCalled();
  });
});

describe("POST /api/timetable/import/commit", () => {
  it("re-runs the planner against the caller's own periods, so a foreign period writes nothing", async () => {
    // "Tiết 9" tồn tại trong bộ tiết của giáo viên khác chứ không của người
    // gọi. Giao thức chỉ nhận nhãn tiết chứ không nhận periodId, và kế hoạch
    // được dựng lại từ dữ liệu đọc mới, nên dòng này thành lỗi.
    const response = await commitPost(commitRequest({
      termId: TERM_ID,
      rows: [rawRow(2, { day: "2", period: "Tiết 9", title: "Toán" })],
      overwriteRowNumbers: [2],
    }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ created: 0, overwritten: 0, skipped: 0, errors: 1 });
    expect(mocks.createEntry).not.toHaveBeenCalled();
    expect(mocks.deleteEntriesByIds).not.toHaveBeenCalled();
  });

  it("writes each new row across the whole term, once", async () => {
    const response = await commitPost(commitRequest({
      termId: TERM_ID,
      rows: [
        rawRow(2, { day: "Thứ Hai", period: "Tiết 1", title: "Toán", classLabel: "6A1" }),
        rawRow(3, { day: "3", period: "2", kind: "Ôn tập", title: "Ôn Văn" }),
      ],
      overwriteRowNumbers: [],
    }));

    expect(await response.json()).toEqual({ created: 2, overwritten: 0, skipped: 0, errors: 0 });
    expect(mocks.createEntry).toHaveBeenCalledTimes(2);
    expect(mocks.createEntry).toHaveBeenNthCalledWith(1, expect.anything(), "user-1", {
      termId: TERM_ID, dayOfWeek: 2, periodId: "p1", kind: "lesson", title: "Toán",
      subjectLabel: null, classLabel: "6A1", room: null, note: null,
      effectiveFrom: "2026-09-01", effectiveTo: "2027-01-15",
    });
    expect(mocks.createEntry).toHaveBeenNthCalledWith(2, expect.anything(), "user-1",
      expect.objectContaining({ dayOfWeek: 3, periodId: "p2", kind: "review" }));
  });

  it("replaces a clashing entry only when its row number was ticked", async () => {
    mocks.loadTimetableImportContext.mockResolvedValue({
      term: TERM, periods: PERIODS,
      existing: [
        { entryId: "old-1", dayOfWeek: 2, periodId: "p1", title: "Toán cũ", classLabel: "6A1" },
        { entryId: "old-2", dayOfWeek: 3, periodId: "p2", title: "Văn cũ", classLabel: null },
      ],
    });

    const response = await commitPost(commitRequest({
      termId: TERM_ID,
      rows: [
        rawRow(2, { day: "2", period: "1", title: "Toán mới" }),
        rawRow(3, { day: "3", period: "2", title: "Văn mới" }),
      ],
      overwriteRowNumbers: [2],
    }));

    expect(await response.json()).toEqual({ created: 0, overwritten: 1, skipped: 1, errors: 0 });
    expect(mocks.deleteEntriesByIds).toHaveBeenCalledTimes(1);
    expect(mocks.deleteEntriesByIds).toHaveBeenCalledWith(expect.anything(), "user-1", ["old-1"]);
    expect(mocks.createEntry).toHaveBeenCalledTimes(1);
    expect(mocks.createEntry).toHaveBeenCalledWith(expect.anything(), "user-1",
      expect.objectContaining({ title: "Toán mới" }));
  });

  it("clears every lesson sitting in an overwritten slot, not just the first one", async () => {
    // Lược đồ cho phép nhiều tiết cùng một ô. Xoá thiếu thì ô kết thúc với một
    // tiết cũ còn sót lại nằm cạnh tiết vừa nhập — đè mà không đè hết.
    mocks.loadTimetableImportContext.mockResolvedValue({
      term: TERM, periods: PERIODS,
      existing: [
        { entryId: "old-1", dayOfWeek: 4, periodId: "p1", title: "Dạy bù Hoá", classLabel: "9A" },
        { entryId: "old-2", dayOfWeek: 4, periodId: "p1", title: "Ôn tập", classLabel: null },
      ],
    });

    const response = await commitPost(commitRequest({
      termId: TERM_ID,
      rows: [rawRow(2, { day: "Thứ Tư", period: "1", title: "Toán" })],
      overwriteRowNumbers: [2],
    }));

    // "đè 1 tiết" đếm theo dòng nhập, không theo số tiết cũ bị xoá.
    expect(await response.json()).toEqual({ created: 0, overwritten: 1, skipped: 0, errors: 0 });
    expect(mocks.deleteEntriesByIds).toHaveBeenCalledTimes(1);
    expect(mocks.deleteEntriesByIds).toHaveBeenCalledWith(expect.anything(), "user-1", ["old-1", "old-2"]);
    expect(mocks.createEntry).toHaveBeenCalledTimes(1);
  });

  it("rejects an unauthenticated commit before touching the database", async () => {
    mocks.createServerSupabase.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null }, error: null }) },
    });
    const response = await commitPost(commitRequest({ termId: TERM_ID, rows: [], overwriteRowNumbers: [] }));
    expect(response.status).toBe(401);
    expect(mocks.loadTimetableImportContext).not.toHaveBeenCalled();
  });

  it("404s a term belonging to someone else before writing anything", async () => {
    mocks.loadTimetableImportContext.mockResolvedValue(null);
    const response = await commitPost(commitRequest({
      termId: TERM_ID,
      rows: [rawRow(2, { day: "2", period: "1", title: "Toán" })],
      overwriteRowNumbers: [],
    }));
    expect(response.status).toBe(404);
    expect(mocks.createEntry).not.toHaveBeenCalled();
  });

  it("rejects a malformed body", async () => {
    const response = await commitPost(commitRequest({ termId: "not-a-uuid", rows: [] }));
    expect(response.status).toBe(400);
  });
});

describe("GET /api/timetable/import/template", () => {
  it("returns a spreadsheet as an attachment with an RFC 5987 filename", async () => {
    const response = await templateGet(
      new Request(`http://localhost/api/timetable/import/template?term=${TERM_ID}`),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type"))
      .toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    const disposition = response.headers.get("Content-Disposition") ?? "";
    expect(disposition).toContain("attachment");
    expect(disposition).toContain('filename="mau-thoi-khoa-bieu.xlsx"');
    expect(disposition).toContain("filename*=UTF-8''");

    const book = XLSX.read(new Uint8Array(await response.arrayBuffer()), { type: "array" });
    expect(book.SheetNames).toEqual(["Thời khoá biểu", "Hướng dẫn"]);
  });

  it("rejects an unauthenticated download", async () => {
    mocks.createServerSupabase.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null }, error: null }) },
    });
    const response = await templateGet(new Request("http://localhost/api/timetable/import/template"));
    expect(response.status).toBe(401);
  });
});
