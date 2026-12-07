// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import React from "react";
import type { MonthGrid as MonthGridData, TimetablePeriod, TimetableTerm, WeekGrid as WeekGridData } from "@soanday/domain";

const { router, searchState } = vi.hoisted(() => ({
  router: { replace: vi.fn(), refresh: vi.fn() },
  // Mutable so a test can simulate what `navigate()` produces in the real
  // app: the URL's search params change and Next re-renders with them.
  searchState: { value: "" },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(searchState.value),
}));

import { TimetableScreen, type TimetableView } from "../components/timetable/timetable-screen.js";

afterEach(cleanup);

const periods: TimetablePeriod[] = [
  { id: "p1", position: 1, session: "morning", label: "Tiết 1", startTime: "07:00", endTime: "07:45" },
];

const termA: TimetableTerm = {
  id: "term-1", name: "Học kỳ I (2026 - 2027)", schoolYear: "2026-2027",
  startDate: "2026-08-24", endDate: "2027-01-10", isCurrent: true,
};

const termB: TimetableTerm = {
  id: "term-2", name: "Học kỳ II (2026 - 2027)", schoolYear: "2026-2027",
  startDate: "2027-01-11", endDate: "2027-05-30", isCurrent: false,
};

function gridFor(weekStart: string, weekNumber: number): WeekGridData {
  return {
    weekStart,
    weekNumber,
    days: ["2026-08-31", "2026-09-01", "2026-09-02", "2026-09-03", "2026-09-04", "2026-09-05", "2026-09-06"],
    cells: [],
    summary: { totalPeriods: 0, classCount: 0, subjectCount: 0, averagePerTeachingDay: 0 },
  };
}

function monthGridFor(month: string): MonthGridData {
  return {
    month,
    weeks: [
      {
        weekStart: "2026-08-31",
        days: [
          { date: "2026-08-31", inMonth: false, cells: [] },
          { date: "2026-09-01", inMonth: true, cells: [] },
          { date: "2026-09-02", inMonth: true, cells: [] },
          { date: "2026-09-03", inMonth: true, cells: [] },
          { date: "2026-09-04", inMonth: true, cells: [] },
          { date: "2026-09-05", inMonth: true, cells: [] },
          { date: "2026-09-06", inMonth: true, cells: [] },
        ],
      },
    ],
  };
}

const viewA: TimetableView = {
  terms: [termA, termB],
  term: termA,
  periods,
  grid: gridFor("2026-08-31", 36),
  classOptions: [],
  subjectOptions: [],
  today: "2026-09-02",
  hasFeedToken: false,
  hasZaloLink: false,
  month: "2026-09",
};

const viewB: TimetableView = {
  ...viewA,
  term: termB,
  grid: gridFor("2027-01-11", 3),
};

describe("TimetableScreen", () => {
  /**
   * Đổi Ngày/Tuần/Tháng là một vòng đi-về máy chủ, nên lưới mới chỉ tới sau vài
   * trăm mili-giây. Hoạt ảnh chỉ chạy lại được nếu React DỰNG LẠI cây con, mà
   * điều đó chỉ xảy ra khi `key` đổi. Test này ghim đúng giao kèo ấy: khung bọc
   * mang class hoạt ảnh, và danh tính của nó đổi theo chế độ xem.
   */
  it("bọc lưới trong khung hoạt ảnh mang danh tính theo chế độ xem", () => {
    const { unmount } = render(<TimetableScreen initial={viewA} />);
    expect(screen.getByTestId("timetable-view-tuan").className).toContain("timetable-view");
    expect(screen.queryByTestId("timetable-view-thang")).toBeNull();
    unmount();

    // `searchState` dùng chung cả file; các nhóm khác reset nó bằng afterEach
    // riêng, còn test này đứng ngoài nhóm nên phải tự trả lại — bỏ sót là hai
    // test kế tiếp đỏ ngay vì vẫn đang ở view tháng.
    try {
      searchState.value = "view=thang&month=2026-09";
      render(<TimetableScreen initial={{ ...viewA, month: "2026-09", monthGrid: monthGridFor("2026-09") }} />);
      expect(screen.getByTestId("timetable-view-thang").className).toContain("timetable-view");
    } finally {
      searchState.value = "";
    }
  });

  it("renders the week number, term name and day headers straight from its initial prop", () => {
    render(<TimetableScreen initial={viewA} />);
    expect(screen.getByText("Tuần 36 (31/08 - 06/09/2026)")).toBeTruthy();
    expect(screen.getByText(termA.name)).toBeTruthy();
    // Lưới tuần dựng SONG SONG hai bố cục — bảng cho màn rộng, danh sách theo
    // ngày cho điện thoại — và jsdom không áp CSS nên thấy cả hai. Nói rõ đang
    // kiểm bảng.
    expect(within(screen.getByRole("table")).getByText("Thứ Hai")).toBeTruthy();
    expect(within(screen.getByRole("table")).getByText("Thứ Bảy")).toBeTruthy();
    expect(within(screen.getByRole("table")).getByText("Chủ Nhật")).toBeTruthy();
  });

  it("reflects a different initial prop on re-render, instead of holding onto stale state", () => {
    const { rerender } = render(<TimetableScreen initial={viewA} />);
    expect(screen.getByText("Tuần 36 (31/08 - 06/09/2026)")).toBeTruthy();

    rerender(<TimetableScreen initial={viewB} />);

    expect(screen.queryByText("Tuần 36 (31/08 - 06/09/2026)")).toBeNull();
    expect(screen.getByText("Tuần 3 (11/01 - 17/01/2027)")).toBeTruthy();
    expect(screen.getByText(termB.name)).toBeTruthy();
  });

  it("never fetches — on mount, or after a filter/week change hands down a new initial prop", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    searchState.value = "";
    const { rerender } = render(<TimetableScreen initial={viewA} />);
    expect(fetchSpy).not.toHaveBeenCalled();

    // Simulate what `navigate()` produces in the real app: the URL search
    // params change and the server component re-runs, handing down a fresh
    // `initial` — the only two things a real navigation actually changes.
    searchState.value = "week=2027-01-11";
    rerender(<TimetableScreen initial={viewB} />);

    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("posts the term's own range when a new entry recurs weekly (the default)", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true } as Response);
    render(<TimetableScreen initial={viewA} />);

    fireEvent.click(within(screen.getByRole("table")).getByRole("button", { name: "Thêm tiết Tiết 1 ngày 01/09" }));
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Môn"), { target: { value: "Toán" } });
    fireEvent.click(dialog.getByRole("button", { name: /^Lưu$/ }));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.effectiveFrom).toBe(termA.startDate);
    expect(body.effectiveTo).toBe(termA.endDate);
    expect(body.periodSpan).toBe(1);

    fetchSpy.mockRestore();
  });

  it("posts the chosen number of periods for a double period", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true } as Response);
    const twoPeriods: TimetablePeriod[] = [
      ...periods,
      { id: "p2", position: 2, session: "morning", label: "Tiết 2", startTime: "07:50", endTime: "08:35" },
    ];
    render(<TimetableScreen initial={{ ...viewA, periods: twoPeriods }} />);

    fireEvent.click(within(screen.getByRole("table")).getByRole("button", { name: "Thêm tiết Tiết 1 ngày 01/09" }));
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Môn"), { target: { value: "Ngữ văn" } });
    fireEvent.click(dialog.getByRole("button", { name: "2 tiết" }));
    fireEvent.click(dialog.getByRole("button", { name: /^Lưu$/ }));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toMatchObject({ periodId: "p1", periodSpan: 2 });

    fetchSpy.mockRestore();
  });

  it("posts the slot's own date for both ends when \"Chỉ ngày này\" is chosen", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true } as Response);
    render(<TimetableScreen initial={viewA} />);

    fireEvent.click(within(screen.getByRole("table")).getByRole("button", { name: "Thêm tiết Tiết 1 ngày 01/09" }));
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Môn"), { target: { value: "Toán" } });
    fireEvent.click(dialog.getByText("Chỉ ngày này"));
    fireEvent.click(dialog.getByRole("button", { name: /^Lưu$/ }));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.effectiveFrom).toBe("2026-09-01");
    expect(body.effectiveTo).toBe("2026-09-01");

    fetchSpy.mockRestore();
  });

  it("keeps the modal open with the typed draft and shows an inline error when a write fails", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: false } as Response);
    const alertSpy = vi.spyOn(window, "alert");
    render(<TimetableScreen initial={viewA} />);

    fireEvent.click(within(screen.getByRole("table")).getByRole("button", { name: "Thêm tiết Tiết 1 ngày 01/09" }));
    let dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Môn"), { target: { value: "Toán" } });
    fireEvent.change(dialog.getByLabelText("Phòng"), { target: { value: "999" } });
    fireEvent.click(dialog.getByRole("button", { name: /^Lưu$/ }));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Không lưu được thay đổi. Vui lòng thử lại."));

    // The dialog itself is still mounted, and the typed value was never cleared.
    dialog = within(screen.getByRole("dialog"));
    expect((dialog.getByLabelText("Phòng") as HTMLInputElement).value).toBe("999");
    expect(alertSpy).not.toHaveBeenCalled();

    fetchSpy.mockRestore();
    alertSpy.mockRestore();
  });

  // F3: the spec says the term "bounds the ‹ › week navigation so a teacher
  // cannot page into a term that does not exist". A two-week term lets us
  // hit both boundaries without them coinciding.
  describe("F3: week navigation is bounded by the current term", () => {
    const twoWeekTerm: TimetableTerm = {
      id: "term-2w", name: "HK ngắn", schoolYear: "2026-2027",
      startDate: "2026-08-31", endDate: "2026-09-12", isCurrent: true,
    };

    it("disables the previous-week arrow, but not next, at the term's first week", () => {
      const view: TimetableView = {
        ...viewA, term: twoWeekTerm, terms: [twoWeekTerm], grid: gridFor("2026-08-31", 36),
      };
      render(<TimetableScreen initial={view} />);
      expect((screen.getByRole("button", { name: "Tuần trước" }) as HTMLButtonElement).disabled).toBe(true);
      expect((screen.getByRole("button", { name: "Tuần sau" }) as HTMLButtonElement).disabled).toBe(false);
    });

    it("disables the next-week arrow, but not previous, at the term's last week", () => {
      const view: TimetableView = {
        ...viewA, term: twoWeekTerm, terms: [twoWeekTerm], grid: gridFor("2026-09-07", 37),
      };
      render(<TimetableScreen initial={view} />);
      expect((screen.getByRole("button", { name: "Tuần trước" }) as HTMLButtonElement).disabled).toBe(false);
      expect((screen.getByRole("button", { name: "Tuần sau" }) as HTMLButtonElement).disabled).toBe(true);
    });

    it("clicking the disabled previous-week arrow does not navigate", () => {
      const view: TimetableView = {
        ...viewA, term: twoWeekTerm, terms: [twoWeekTerm], grid: gridFor("2026-08-31", 36),
      };
      render(<TimetableScreen initial={view} />);
      router.replace.mockClear();
      fireEvent.click(screen.getByRole("button", { name: "Tuần trước" }));
      expect(router.replace).not.toHaveBeenCalled();
    });

    it("choosing a past term snaps the week to that term's own start, not today's week", () => {
      // Trước fix: onTermChange xoá ?week, rơi về tuần chứa "hôm nay" — có
      // thể nằm ngoài học kỳ vừa chọn, hiện lưới trống không rõ lý do.
      render(<TimetableScreen initial={viewA} />);
      router.replace.mockClear();

      fireEvent.change(screen.getByLabelText("Học kỳ"), { target: { value: termB.id } });

      expect(router.replace).toHaveBeenCalledTimes(1);
      const [url] = router.replace.mock.calls[0] as [string];
      const query = new URLSearchParams(url.split("?")[1]);
      expect(query.get("term")).toBe(termB.id);
      expect(query.get("week")).toBe(termB.startDate); // "2027-01-11" đã là Thứ Hai.
    });
  });

  describe("calendar sync dialog", () => {
    // Hàng Zalo giờ cũng mang nhãn "Kết nối"/"Đã kết nối", nên hai khẳng định
    // dưới đây phải bám vào ĐÚNG hàng Google Calendar. Truy vấn ở phạm vi cả
    // màn hình sẽ khớp hai phần tử và không còn chứng minh được điều gì.
    const calendarPill = () =>
      within(screen.getByRole("button", { name: /Đồng bộ với Google Calendar/ }))
        .getByText(/^(Đã bật|Bật)$/).textContent;

    it("shows 'Đã bật' on first paint when the server already found an active token", () => {
      render(<TimetableScreen initial={{ ...viewA, hasFeedToken: true }} />);
      expect(calendarPill()).toBe("Đã bật");
    });

    it("shows 'Bật', not 'Đã bật', on first paint when the server found no active token", () => {
      render(<TimetableScreen initial={{ ...viewA, hasFeedToken: false }} />);
      expect(calendarPill()).toBe("Bật");
    });

    it("chọn ngày trong lịch con luôn có phản hồi, kể cả khi ngày đó đã ở trong tuần đang xem", () => {
      // Lỗi chủ dự án báo: đang xem tuần 07/09–12/09, bấm ngày 10 trong lịch
      // con thì màn hình đứng im, vì `isoWeekStart(10/09)` vẫn là 07/09 nên
      // `week` không đổi. Đúng về logic, hỏng về trải nghiệm.
      searchState.value = "week=2026-08-31&day=2026-09-02";
      render(<TimetableScreen initial={viewA} />);

      expect(screen.getByTestId("day-header-2026-09-02").getAttribute("data-selected")).toBe("true");
      // Ngày khác trong cùng tuần KHÔNG được đánh dấu.
      expect(screen.getByTestId("day-header-2026-08-31").getAttribute("data-selected")).toBe("false");
    });

    it("không đánh dấu ngày đã chọn khi nó không còn nằm trong tuần đang xem", () => {
      // Sau khi bấm ‹ › sang tuần khác, `day` cũ vẫn còn trên URL nhưng không
      // còn cột nào tương ứng — một dấu chọn vô hình thì vô nghĩa.
      searchState.value = "week=2026-08-31&day=2026-10-20";
      render(<TimetableScreen initial={viewA} />);

      for (const date of ["2026-08-31", "2026-09-02"]) {
        expect(screen.getByTestId(`day-header-${date}`).getAttribute("data-selected")).toBe("false");
      }
    });

    it("nhãn Zalo độc lập với nhãn Google Calendar", () => {
      render(<TimetableScreen initial={{ ...viewA, hasFeedToken: false, hasZaloLink: true }} />);
      expect(calendarPill()).toBe("Bật");
      expect(
        within(screen.getByRole("button", { name: /Nhận thông báo qua Zalo/ }))
          .getByText(/^(Đã kết nối|Kết nối)$/).textContent,
      ).toBe("Đã kết nối");
    });

    it("opens the same dialog from either entry point, and never fetches until one is clicked", () => {
      const feedToken = {
        token: "abc123", url: "https://app.example.com/api/timetable/feed/abc123/lich-day.ics",
        createdAt: "2026-09-08T00:00:00.000Z", lastFetchedAt: null,
      };
      const fetchSpy = vi.spyOn(globalThis, "fetch")
        .mockResolvedValue(new Response(JSON.stringify(feedToken), { status: 200 }));
      render(<TimetableScreen initial={viewA} />);
      expect(fetchSpy).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole("button", { name: /Đồng bộ với Google Calendar/ }));
      expect(screen.getByRole("dialog", { name: "Đồng bộ thời khoá biểu" })).toBeTruthy();
      fireEvent.keyDown(document, { key: "Escape" });
      expect(screen.queryByRole("dialog", { name: "Đồng bộ thời khoá biểu" })).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "Đồng bộ Lịch cá nhân" }));
      expect(screen.getByRole("dialog", { name: "Đồng bộ thời khoá biểu" })).toBeTruthy();
      fetchSpy.mockRestore();
    });
  });

  describe("month view", () => {
    afterEach(() => { searchState.value = ""; });

    it("renders the month grid instead of the week grid when the URL has view=thang", () => {
      searchState.value = "view=thang&month=2026-09";
      render(<TimetableScreen initial={{ ...viewA, month: "2026-09", monthGrid: monthGridFor("2026-09") }} />);

      // Nhãn ô điều hướng, không phải tiêu đề thẻ lưới: cả hai đều mang
      // "Tháng 9/2026", và chỉ nhãn điều hướng mới là nút mở lịch con.
      expect(screen.getByRole("button", { name: "Tháng 9/2026" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Hôm nay" })).toBeTruthy();
      expect(screen.getByTestId("month-day-2026-09-01")).toBeTruthy();
      expect(screen.queryByTestId("slot-p1-2026-08-31")).toBeNull();
    });

    it("clicking 'Xem lịch tháng' navigates to the month view", () => {
      searchState.value = "";
      render(<TimetableScreen initial={viewA} />);
      router.replace.mockClear();

      fireEvent.click(screen.getByRole("button", { name: "Xem lịch tháng" }));

      expect(router.replace).toHaveBeenCalledTimes(1);
      const [url] = router.replace.mock.calls[0] as [string];
      expect(new URLSearchParams(url.split("?")[1]).get("view")).toBe("thang");
    });

    it("clicking a day in the month grid switches to the week containing it, clearing view and month", () => {
      searchState.value = "view=thang&month=2026-09";
      render(<TimetableScreen initial={{ ...viewA, month: "2026-09", monthGrid: monthGridFor("2026-09") }} />);
      router.replace.mockClear();

      // 2026-09-03 (Thứ Năm) thuộc tuần bắt đầu Thứ Hai 2026-08-31.
      fireEvent.click(screen.getByTestId("month-day-2026-09-03"));

      expect(router.replace).toHaveBeenCalledTimes(1);
      const [url] = router.replace.mock.calls[0] as [string];
      const query = new URLSearchParams(url.split("?")[1]);
      expect(query.get("week")).toBe("2026-08-31");
      expect(query.get("view")).toBeNull();
      expect(query.get("month")).toBeNull();
    });

    it("bounds ‹ › month paging by the current term, mirroring week paging (F3)", () => {
      const shortTerm: TimetableTerm = {
        id: "term-short", name: "HK ngắn", schoolYear: "2026-2027",
        startDate: "2026-08-01", endDate: "2026-10-31", isCurrent: true,
      };
      searchState.value = "view=thang&month=2026-08";
      const { rerender } = render(<TimetableScreen initial={{
        ...viewA, term: shortTerm, terms: [shortTerm], month: "2026-08", monthGrid: monthGridFor("2026-08"),
      }} />);
      expect((screen.getByRole("button", { name: "Tháng trước" }) as HTMLButtonElement).disabled).toBe(true);
      expect((screen.getByRole("button", { name: "Tháng sau" }) as HTMLButtonElement).disabled).toBe(false);

      searchState.value = "view=thang&month=2026-10";
      rerender(<TimetableScreen initial={{
        ...viewA, term: shortTerm, terms: [shortTerm], month: "2026-10", monthGrid: monthGridFor("2026-10"),
      }} />);
      expect((screen.getByRole("button", { name: "Tháng trước" }) as HTMLButtonElement).disabled).toBe(false);
      expect((screen.getByRole("button", { name: "Tháng sau" }) as HTMLButtonElement).disabled).toBe(true);
    });
  });

  // Chủ dự án: bấm một tiết ở lưới tháng trước đây chỉ nhảy sang lưới tuần,
  // rồi còn phải bấm lại đúng tiết đó lần nữa mới xem được. `MonthDayCell.cells`
  // vốn đã là `WeekCell[]` — đúng kiểu EntryModal dùng — nên tiết ở lưới tháng
  // mở thẳng hộp thoại sửa, ngay tại chỗ, không đổi URL.
  describe("month view: clicking a lesson", () => {
    afterEach(() => { searchState.value = ""; });

    const lesson = {
      entryId: "e9", occursOn: "2026-09-03", renderedOn: "2026-09-03", dayOfWeek: 5,
      periodId: "p1", periodSpan: 1, kind: "lesson" as const, title: "Hình học",
      subjectId: null, subjectLabel: "Toán", classLabel: "6A1", room: "101", note: null,
      overrideId: null, overrideAction: null, recurring: true,
    };

    function monthGridWithLesson(): MonthGridData {
      const base = monthGridFor("2026-09");
      return {
        ...base,
        weeks: base.weeks.map((week) => ({
          ...week,
          days: week.days.map((day) => (day.date === "2026-09-03" ? { ...day, cells: [lesson] } : day)),
        })),
      };
    }

    it("opens the edit dialog on the lesson itself, without navigating to the week grid", () => {
      searchState.value = "view=thang&month=2026-09";
      render(<TimetableScreen initial={{ ...viewA, month: "2026-09", monthGrid: monthGridWithLesson() }} />);
      router.replace.mockClear();

      fireEvent.click(screen.getByTestId("month-entry-e9-2026-09-03"));

      const dialog = within(screen.getByRole("dialog", { name: "Sửa tiết" }));
      expect((dialog.getByLabelText("Tên tiết") as HTMLInputElement).value).toBe("Hình học");
      expect(dialog.getByText("Tiết 1 · Thứ Năm, 03/09")).toBeTruthy();
      // Không đổi URL: vẫn ở lưới tháng, và lưới tháng vẫn đang hiển thị.
      expect(router.replace).not.toHaveBeenCalled();
      expect(screen.getByTestId("month-day-2026-09-03")).toBeTruthy();
    });

    it("still switches to the week when the day number is what was clicked", () => {
      searchState.value = "view=thang&month=2026-09";
      render(<TimetableScreen initial={{ ...viewA, month: "2026-09", monthGrid: monthGridWithLesson() }} />);
      router.replace.mockClear();

      fireEvent.click(screen.getByTestId("month-day-2026-09-03"));

      expect(screen.queryByRole("dialog")).toBeNull();
      expect(router.replace).toHaveBeenCalledTimes(1);
      const [url] = router.replace.mock.calls[0] as [string];
      expect(new URLSearchParams(url.split("?")[1]).get("week")).toBe("2026-08-31");
    });
  });

  // Việc 3: nhãn ở giữa ô nav ("Tháng 9/2026" / "Tuần 37 (…)" / "Thứ Tư,
  // 09/09/2026") nay là nút mở một lịch con. Ngày chọn được đưa đi đâu là tuỳ
  // chế độ đang xem — đó là phần duy nhất màn hình này phải tự lo.
  describe("date picker", () => {
    afterEach(() => { searchState.value = ""; });

    /** Bấm như người thật: pointerdown rồi mới click, vì popover đóng theo pointerdown. */
    function pressLabel(name: string) {
      const label = screen.getByRole("button", { name });
      fireEvent.pointerDown(label);
      fireEvent.click(label);
    }

    it("opens and closes the picker from the nav label itself", () => {
      searchState.value = "view=thang&month=2026-09";
      render(<TimetableScreen initial={{ ...viewA, month: "2026-09", monthGrid: monthGridFor("2026-09") }} />);

      expect(screen.queryByRole("dialog", { name: "Chọn ngày" })).toBeNull();
      pressLabel("Tháng 9/2026");
      expect(screen.getByRole("dialog", { name: "Chọn ngày" })).toBeTruthy();

      // Cạm bẫy: listener pointerdown ngoài-vùng đóng popover, rồi click của
      // chính nút này mở lại — nhãn sẽ không bao giờ đóng được lịch nếu
      // popover không bỏ qua pointerdown xuất phát từ nút mở.
      pressLabel("Tháng 9/2026");
      expect(screen.queryByRole("dialog", { name: "Chọn ngày" })).toBeNull();
    });

    it("moves the week grid to the Monday of the chosen day", () => {
      searchState.value = "";
      render(<TimetableScreen initial={viewA} />);
      pressLabel("Tuần 36 (31/08 - 06/09/2026)");
      router.replace.mockClear();

      fireEvent.click(screen.getByRole("button", { name: "Xem tháng sau" }));
      fireEvent.click(screen.getByTestId("date-picker-day-2026-09-17"));

      expect(router.replace).toHaveBeenCalledTimes(1);
      const [url] = router.replace.mock.calls[0] as [string];
      const query = new URLSearchParams(url.split("?")[1]);
      expect(query.get("week")).toBe("2026-09-14");
      expect(query.get("view")).toBeNull();
    });

    it("moves the day grid to the chosen day, carrying its Monday along", () => {
      searchState.value = "view=ngay&day=2026-09-01&week=2026-08-31";
      render(<TimetableScreen initial={viewA} />);
      pressLabel("Thứ Ba, 01/09/2026");
      router.replace.mockClear();

      fireEvent.click(screen.getByTestId("date-picker-day-2026-09-17"));

      expect(router.replace).toHaveBeenCalledTimes(1);
      const [url] = router.replace.mock.calls[0] as [string];
      const query = new URLSearchParams(url.split("?")[1]);
      expect(query.get("view")).toBe("ngay");
      expect(query.get("day")).toBe("2026-09-17");
      expect(query.get("week")).toBe("2026-09-14");
    });

    it("moves the month grid to the chosen day's month, staying in the month view", () => {
      searchState.value = "view=thang&month=2026-09";
      render(<TimetableScreen initial={{ ...viewA, month: "2026-09", monthGrid: monthGridFor("2026-09") }} />);
      pressLabel("Tháng 9/2026");
      router.replace.mockClear();

      fireEvent.click(screen.getByRole("button", { name: "Xem tháng sau" }));
      fireEvent.click(screen.getByTestId("date-picker-day-2026-10-05"));

      expect(router.replace).toHaveBeenCalledTimes(1);
      const [url] = router.replace.mock.calls[0] as [string];
      const query = new URLSearchParams(url.split("?")[1]);
      expect(query.get("view")).toBe("thang");
      expect(query.get("month")).toBe("2026-10");
    });

    it("bounds the picker by the term the grid is showing", () => {
      searchState.value = "";
      render(<TimetableScreen initial={viewA} />);
      pressLabel("Tuần 36 (31/08 - 06/09/2026)");

      // termA chạy 24/08/2026 → 10/01/2027, nên 23/08 phải bị khoá.
      expect((screen.getByTestId("date-picker-day-2026-08-23") as HTMLButtonElement).disabled).toBe(true);
      expect((screen.getByTestId("date-picker-day-2026-08-24") as HTMLButtonElement).disabled).toBe(false);
    });
  });

  // Chế độ ngày là thuần client: cùng `initial.grid` của lưới tuần, chỉ lọc
  // lại theo ngày. Điều đáng canh là URL — `week` phải luôn là thứ Hai của
  // `day`, vì máy chủ dựa vào `week` để biết nạp lưới nào.
  describe("day view", () => {
    afterEach(() => { searchState.value = ""; });

    /** Query của lần `router.replace` gần nhất. */
    function lastQuery(): URLSearchParams {
      const [url] = router.replace.mock.calls[router.replace.mock.calls.length - 1] as [string];
      return new URLSearchParams(url.split("?")[1]);
    }

    it("renders the day grid instead of the week grid when the URL has view=ngay", () => {
      searchState.value = "view=ngay&day=2026-09-01&week=2026-08-31";
      render(<TimetableScreen initial={viewA} />);

      expect(screen.getByTestId("day-slot-p1")).toBeTruthy();
      expect(screen.queryByTestId("slot-p1-2026-08-31")).toBeNull();
      expect(screen.getByRole("button", { name: "Thứ Ba, 01/09/2026" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Hôm nay" })).toBeTruthy();
    });

    /**
     * Giao kèo đã ĐỔI, và đây chính là bản sửa độ mượt: đổi chế độ xem KHÔNG
     * được gọi router. Trang là `force-dynamic`, nên mỗi `router.replace` chạy
     * lại cả server component — một lượt gọi xác thực cộng khoảng sáu truy vấn
     * — chỉ để trả về đúng dữ liệu trình duyệt đang cầm: lịch ngày là tập con
     * của lưới tuần, còn lưới tháng nay luôn được tải kèm. URL vẫn phải đúng
     * (để chia sẻ và tải lại), nhưng ghi bằng `history.replaceState`.
     */
    it("về 'Tuần' thì bỏ view/day khỏi URL mà KHÔNG gọi router", () => {
      searchState.value = "view=ngay&day=2026-09-01&week=2026-08-31";
      window.history.replaceState(null, "", "/thoi-khoa-bieu?view=ngay&day=2026-09-01&week=2026-08-31");
      render(<TimetableScreen initial={viewA} />);
      router.replace.mockClear();

      fireEvent.click(screen.getByRole("button", { name: "Tuần" }));

      expect(router.replace).not.toHaveBeenCalled();
      const query = new URLSearchParams(window.location.search);
      expect(query.get("view")).toBeNull();
      expect(query.get("day")).toBeNull();
      // `week` phải còn nguyên: nó quyết định lưới máy chủ đã nạp.
      expect(query.get("week")).toBe("2026-08-31");
    });

    it("chọn 'Ngày' trong cùng tuần thì đổi ngay tại chỗ, không gọi router", () => {
      searchState.value = "";
      window.history.replaceState(null, "", "/thoi-khoa-bieu");
      render(<TimetableScreen initial={viewA} />);
      router.replace.mockClear();

      fireEvent.click(screen.getByRole("button", { name: "Ngày" }));

      // Ngày mặc định (02/09) nằm trong tuần máy chủ đã nạp, nên không cần
      // thêm dữ liệu nào — và do đó không được đi vòng qua máy chủ.
      expect(router.replace).not.toHaveBeenCalled();
      const query = new URLSearchParams(window.location.search);
      expect(query.get("view")).toBe("ngay");
      expect(query.get("day")).toBe("2026-09-02");
    });

    it("nhưng nhảy sang ngày thuộc tuần khác thì VẪN phải gọi máy chủ", () => {
      searchState.value = "";
      window.history.replaceState(null, "", "/thoi-khoa-bieu");
      render(<TimetableScreen initial={viewA} />);
      router.replace.mockClear();

      // Sang chế độ ngày trước (không router), rồi lùi quá Thứ Hai 31/08 —
      // ngày đích rơi sang tuần trước, lưới đó chưa có ở client.
      fireEvent.click(screen.getByRole("button", { name: "Ngày" }));
      expect(router.replace).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole("button", { name: "Ngày trước" }));
      fireEvent.click(screen.getByRole("button", { name: "Ngày trước" }));
      fireEvent.click(screen.getByRole("button", { name: "Ngày trước" }));

      expect(router.replace).toHaveBeenCalled();
      expect(lastQuery().get("week")).toBe("2026-08-24");
    });

    it("steps ‹ › onto Chủ Nhật, and past it into the next week", () => {
      // Chủ Nhật là một ngày thật (dạy thêm, chuyên đề, họp): Thứ Bảy 05/09
      // sang Chủ Nhật 06/09 vẫn trong cùng tuần nên không cần máy chủ.
      searchState.value = "view=ngay&day=2026-09-05&week=2026-08-31";
      const { rerender } = render(<TimetableScreen initial={viewA} />);
      router.replace.mockClear();

      fireEvent.click(screen.getByRole("button", { name: "Ngày sau" }));
      expect(router.replace).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "Chủ Nhật, 06/09/2026" })).toBeTruthy();

      // Chủ Nhật 06/09 bước tiếp là Thứ Hai 07/09 — tuần mới, phải gọi máy chủ.
      fireEvent.click(screen.getByRole("button", { name: "Ngày sau" }));
      expect(router.replace).toHaveBeenCalledTimes(1);
      let query = lastQuery();
      expect(query.get("day")).toBe("2026-09-07");
      expect(query.get("week")).toBe("2026-09-07");

      // Và ngược lại: Thứ Hai 31/08 lùi về Chủ Nhật 30/08 của tuần trước.
      searchState.value = "view=ngay&day=2026-08-31&week=2026-08-31";
      rerender(<TimetableScreen initial={viewA} />);
      router.replace.mockClear();

      fireEvent.click(screen.getByRole("button", { name: "Ngày trước" }));

      expect(router.replace).toHaveBeenCalledTimes(1);
      query = lastQuery();
      expect(query.get("day")).toBe("2026-08-30");
      expect(query.get("week")).toBe("2026-08-24");
    });

    it("bounds ‹ › by the term, like week and month paging (F3)", () => {
      const twoDayTerm: TimetableTerm = {
        id: "term-2d", name: "HK ngắn", schoolYear: "2026-2027",
        startDate: "2026-09-01", endDate: "2026-09-03", isCurrent: true,
      };
      searchState.value = "view=ngay&day=2026-09-01&week=2026-08-31";
      const { rerender } = render(<TimetableScreen initial={{ ...viewA, term: twoDayTerm, terms: [twoDayTerm] }} />);
      expect((screen.getByRole("button", { name: "Ngày trước" }) as HTMLButtonElement).disabled).toBe(true);
      expect((screen.getByRole("button", { name: "Ngày sau" }) as HTMLButtonElement).disabled).toBe(false);

      searchState.value = "view=ngay&day=2026-09-03&week=2026-08-31";
      rerender(<TimetableScreen initial={{ ...viewA, term: twoDayTerm, terms: [twoDayTerm] }} />);
      expect((screen.getByRole("button", { name: "Ngày trước" }) as HTMLButtonElement).disabled).toBe(false);
      expect((screen.getByRole("button", { name: "Ngày sau" }) as HTMLButtonElement).disabled).toBe(true);
    });

    it("reads a Sunday from the URL as that Sunday", () => {
      searchState.value = "view=ngay&day=2026-09-06&week=2026-08-31";
      render(<TimetableScreen initial={viewA} />);
      expect(screen.getByRole("button", { name: "Chủ Nhật, 06/09/2026" })).toBeTruthy();
    });
  });

  describe("nhập lịch từ Excel", () => {
    it("opens the import dialog on the term being viewed, and refreshes the grid when it closes", () => {
      searchState.value = "";
      render(<TimetableScreen initial={viewA} />);

      fireEvent.click(screen.getByRole("button", { name: "Nhập lịch (Excel)" }));
      const dialog = screen.getByRole("dialog", { name: "Nhập thời khoá biểu từ Excel" });
      expect(within(dialog).getByRole("link", { name: "Tải mẫu Excel" }).getAttribute("href"))
        .toBe(`/api/timetable/import/template?term=${termA.id}`);

      fireEvent.click(within(dialog).getByRole("button", { name: "Đóng" }));
      expect(screen.queryByRole("dialog", { name: "Nhập thời khoá biểu từ Excel" })).toBeNull();
      expect(router.refresh).toHaveBeenCalled();
    });
  });
});
