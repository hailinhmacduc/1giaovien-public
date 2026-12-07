import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createServerSupabase: vi.fn(),
  loadTimetableWeek: vi.fn(),
  renderWeekPdf: vi.fn(),
  loadTimetableFonts: vi.fn(),
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/timetable/queries.js", () => ({ loadTimetableWeek: mocks.loadTimetableWeek }));
vi.mock("../lib/timetable/pdf-render.js", () => ({ renderWeekPdf: mocks.renderWeekPdf }));
vi.mock("../lib/timetable/fonts.js", () => ({ loadTimetableFonts: mocks.loadTimetableFonts }));

import { GET } from "../app/api/timetable/pdf/route.js";

const VIEW = {
  terms: [],
  term: {
    id: "t1", name: "Học kỳ 1", schoolYear: "2026-2027",
    startDate: "2026-08-31", endDate: "2027-01-15", isCurrent: true,
  },
  periods: [],
  grid: {
    weekStart: "2026-09-07", weekNumber: 37,
    days: ["2026-09-07", "2026-09-08", "2026-09-09", "2026-09-10", "2026-09-11", "2026-09-12"],
    cells: [],
    summary: { totalPeriods: 0, classCount: 0, subjectCount: 0, averagePerTeachingDay: 0 },
  },
  classOptions: [], subjectOptions: [], hasFeedToken: false,
};

function req(qs = ""): Request {
  return new Request(`http://localhost/api/timetable/pdf${qs}`);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createServerSupabase.mockResolvedValue({
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "user-1" } }, error: null }) },
  });
  mocks.loadTimetableWeek.mockResolvedValue(VIEW);
  mocks.loadTimetableFonts.mockReturnValue({ regular: new Uint8Array(), bold: new Uint8Array() });
  mocks.renderWeekPdf.mockResolvedValue(new Uint8Array([1, 2, 3]));
});

describe("GET /api/timetable/pdf", () => {
  it("returns a PDF with an ASCII filename= fallback and a UTF-8 filename* form", async () => {
    const response = await GET(req());
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/pdf");

    const disposition = response.headers.get("Content-Disposition") ?? "";
    expect(disposition).toContain("attachment");
    expect(disposition).toContain('filename="thoi-khoa-bieu-tuan-37-2026.pdf"');
    expect(disposition).toContain("filename*=UTF-8''");

    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(bytes).toEqual(new Uint8Array([1, 2, 3]));
  });

  it("rejects an unauthenticated request before touching timetable data", async () => {
    mocks.createServerSupabase.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null }, error: null }) },
    });
    const response = await GET(req());
    expect(response.status).toBe(401);
    expect(mocks.loadTimetableWeek).not.toHaveBeenCalled();
    expect(mocks.renderWeekPdf).not.toHaveBeenCalled();
  });

  it("passes the screen's term/week/class/subject filters through to the same loader the grid view uses", async () => {
    await GET(req("?term=t2&week=2026-09-14&class=6A1&subject=To%C3%A1n"));
    expect(mocks.loadTimetableWeek).toHaveBeenCalledWith(
      expect.anything(),
      "user-1",
      expect.objectContaining({
        termId: "t2",
        weekStart: "2026-09-14",
        filters: { classLabel: "6A1", subjectLabel: "Toán" },
      }),
    );
  });

  it("maps a query loader failure to the shared error response rather than leaking a 500 with internals", async () => {
    mocks.loadTimetableWeek.mockRejectedValue(new Error("boom"));
    const response = await GET(req());
    expect(response.status).toBe(500);
  });
});
