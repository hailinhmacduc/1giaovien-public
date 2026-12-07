// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import React from "react";
import type { TimetablePeriod, WeekGrid as WeekGridData } from "@soanday/domain";
import { WeekGrid } from "../components/timetable/week-grid.js";

afterEach(cleanup);

// jsdom không có PointerEvent: fireEvent rơi về Event trơn và bỏ mất `pointerType`,
// mà thẻ rê chuột lại dựa đúng vào trường đó để không bật lên trên màn cảm ứng.
if (typeof window.PointerEvent === "undefined") {
  class PointerEventShim extends MouseEvent {
    readonly pointerType: string;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerType = init.pointerType ?? "";
    }
  }
  (window as unknown as { PointerEvent: unknown }).PointerEvent = PointerEventShim;
}

const periods: TimetablePeriod[] = [
  { id: "p1", position: 1, session: "morning", label: "Tiết 1", startTime: "07:00", endTime: "07:45" },
  { id: "p2", position: 2, session: "morning", label: "Tiết 2", startTime: "07:50", endTime: "08:35" },
  // Buổi chiều đánh số LẠI TỪ 1 — nhãn trùng với buổi sáng là chuyện bình thường.
  { id: "p3", position: 3, session: "afternoon", label: "Tiết 1", startTime: "13:30", endTime: "14:15" },
];

const grid: WeekGridData = {
  weekStart: "2026-08-31",
  weekNumber: 36,
  days: ["2026-08-31", "2026-09-01", "2026-09-02", "2026-09-03", "2026-09-04", "2026-09-05", "2026-09-06"],
  cells: [{
    entryId: "e1", occursOn: "2026-08-31", renderedOn: "2026-08-31", dayOfWeek: 2,
    periodId: "p1", periodSpan: 1, kind: "lesson", title: "Toán",
    subjectId: null, subjectLabel: "Toán", classLabel: "6A1", room: "101", note: null,
    overrideId: null, overrideAction: null, recurring: true,
  }],
  summary: { totalPeriods: 1, classCount: 1, subjectCount: 1, averagePerTeachingDay: 1 },
};

const noop = vi.fn();
const props = { grid, periods, today: "2026-09-02", saving: false, onSelectCell: noop, onSelectEmpty: noop, onMoveCell: noop };

// Hai bố cục cùng tồn tại trong DOM — bảng cho màn rộng, danh sách theo ngày cho
// điện thoại — và Tailwind ẩn cái không hợp bằng media query. jsdom KHÔNG áp CSS,
// nên cả hai đều render và mọi truy vấn toàn màn hình sẽ thấy hai bản. Vì vậy mỗi
// test phải nói rõ nó đang kiểm bố cục nào.
const table = () => within(screen.getByRole("table"));

describe("WeekGrid", () => {
  describe("rê chuột xem đủ thông tin", () => {
    afterEach(() => { vi.useRealTimers(); });

    const long: WeekGridData = {
      ...grid,
      cells: [{
        ...grid.cells[0]!, title: "Hoạt động trải nghiệm hướng nghiệp", periodSpan: 2,
        subjectLabel: "HĐTN", note: "Mang theo phiếu khảo sát",
      }],
    };
    const desktopCell = () => within(screen.getByTestId("slot-p1-2026-08-31")).getByRole("button");

    it("hiện thẻ đủ tên, giờ, lớp, phòng, ghi chú sau một nhịp — không cần bấm", () => {
      vi.useFakeTimers();
      render(<WeekGrid {...props} grid={long} />);

      fireEvent.pointerEnter(desktopCell(), { pointerType: "mouse" });
      expect(screen.queryByTestId("entry-hover-card")).toBeNull();
      act(() => { vi.advanceTimersByTime(200); });

      const card = within(screen.getByTestId("entry-hover-card"));
      expect(card.getByText("Hoạt động trải nghiệm hướng nghiệp")).toBeTruthy();
      expect(card.getByText("Tiết 1–2 · 07:00–08:35")).toBeTruthy();
      expect(card.getByText("HĐTN")).toBeTruthy();
      expect(card.getByText("Lớp 6A1")).toBeTruthy();
      expect(card.getByText("Phòng 101")).toBeTruthy();
      expect(card.getByText("Mang theo phiếu khảo sát")).toBeTruthy();
      // Vẽ qua portal vào body, không nằm trong ô lưới bị overflow-hidden cắt.
      expect(screen.getByTestId("slot-p1-2026-08-31").contains(screen.getByTestId("entry-hover-card"))).toBe(false);

      fireEvent.pointerLeave(desktopCell(), { pointerType: "mouse" });
      expect(screen.queryByTestId("entry-hover-card")).toBeNull();
    });

    it("không bật thẻ khi chạm trên màn cảm ứng", () => {
      vi.useFakeTimers();
      render(<WeekGrid {...props} grid={long} />);
      fireEvent.pointerEnter(desktopCell(), { pointerType: "touch" });
      act(() => { vi.advanceTimersByTime(200); });
      expect(screen.queryByTestId("entry-hover-card")).toBeNull();
    });
  });

  describe("tiết đôi", () => {
    const double: WeekGridData = {
      ...grid,
      cells: [
        { ...grid.cells[0]!, entryId: "d1", periodId: "p1", periodSpan: 2, title: "Ngữ văn" },
      ],
    };

    it("một tiết đôi là MỘT ô trải hai hàng, và hàng dưới không có ô trống giả", () => {
      render(<WeekGrid {...props} grid={double} />);
      const slot = screen.getByTestId("slot-p1-2026-08-31");
      expect(slot.getAttribute("rowspan")).toBe("2");
      expect(within(slot).getByText("2 tiết liền")).toBeTruthy();
      expect(screen.queryByTestId("slot-p2-2026-08-31")).toBeNull();
      // Ngày khác vẫn đủ ô ở tiết 2.
      expect(screen.getByTestId("slot-p2-2026-09-01")).toBeTruthy();
    });

    it("trên điện thoại gộp thành một mục 'Tiết 1–2' thay vì hai dòng", () => {
      render(<WeekGrid {...props} grid={double} />);
      const section = within(screen.getByTestId("day-section-2026-08-31"));
      expect(section.getByText("Tiết 1–2")).toBeTruthy();
      expect(section.getByText("07:00–08:35")).toBeTruthy();
      expect(section.queryByText("Tiết 2")).toBeNull();
    });
  });

  it("renders all seven Vietnamese day headers, Chủ Nhật included, with their dates", () => {
    render(<WeekGrid {...props} />);
    expect(table().getByText("Thứ Hai")).toBeTruthy();
    expect(table().getByText("Thứ Bảy")).toBeTruthy();
    expect(table().getByText("Chủ Nhật")).toBeTruthy();
    expect(table().getByText("01/09")).toBeTruthy();
    expect(table().getByText("06/09")).toBeTruthy();
  });

  it("lets a teacher add an entry on Chủ Nhật", () => {
    const onSelectEmpty = vi.fn();
    render(<WeekGrid {...props} onSelectEmpty={onSelectEmpty} />);
    fireEvent.click(within(screen.getByTestId("slot-p1-2026-09-06")).getByRole("button"));
    expect(onSelectEmpty).toHaveBeenCalledWith("p1", "2026-09-06");
  });

  it("renders each period's label and time range", () => {
    render(<WeekGrid {...props} />);
    // "Tiết 1" xuất hiện HAI lần — sáng và chiều — vì số tiết đánh lại từ 1 ở
    // mỗi buổi. Khoảng giờ mới là thứ phân biệt chúng, nên kiểm bằng giờ.
    expect(table().getAllByText("Tiết 1")).toHaveLength(2);
    expect(table().getByText("07:00 - 07:45")).toBeTruthy();
    expect(table().getByText("13:30 - 14:15")).toBeTruthy();
  });

  it("places a cell in the slot named by its period and day, with its legend colour", () => {
    render(<WeekGrid {...props} />);
    const slot = screen.getByTestId("slot-p1-2026-08-31");
    expect(within(slot).getByText("Toán")).toBeTruthy();
    expect(within(slot).getByText("Lớp 6A1")).toBeTruthy();
    expect(within(slot).getByText("P. 101")).toBeTruthy();
    expect(slot.querySelector(".bg-sky-100")).toBeTruthy();
  });

  it("marks today's column so the teacher can find it at a glance", () => {
    render(<WeekGrid {...props} />);
    expect(screen.getByTestId("day-header-2026-09-02").getAttribute("data-today")).toBe("true");
    expect(screen.getByTestId("day-header-2026-09-01").getAttribute("data-today")).toBe("false");
  });

  it("leaves an empty slot clickable so a teacher can add a lesson there", () => {
    render(<WeekGrid {...props} />);
    expect(screen.getByTestId("slot-p2-2026-09-01").querySelector("button")).toBeTruthy();
  });

  it("is draggable while no write is in flight", () => {
    render(<WeekGrid {...props} saving={false} />);
    expect(table().getByTestId("entry-e1-2026-08-31").getAttribute("draggable")).toBe("true");
  });

  it("is not draggable while a write is in flight, and a drop onto another slot does nothing", () => {
    const onMoveCell = vi.fn();
    render(<WeekGrid {...props} saving={true} onMoveCell={onMoveCell} />);

    const cell = table().getByTestId("entry-e1-2026-08-31");
    expect(cell.getAttribute("draggable")).toBe("false");

    fireEvent.dragStart(cell);
    fireEvent.drop(screen.getByTestId("slot-p2-2026-09-01"));
    expect(onMoveCell).not.toHaveBeenCalled();
  });

  describe("bố cục điện thoại", () => {
    // Bảng 6 cột ép rộng 800px buộc phải kéo ngang mới xem được một ngày, nên ở
    // khổ hẹp lưới đổi thành danh sách xếp dọc từng ngày.
    const daySection = (date: string) => within(screen.getByTestId(`day-section-${date}`));

    it("dựng một mục cho mỗi ngày trong tuần", () => {
      render(<WeekGrid {...props} />);
      for (const date of grid.days) expect(screen.getByTestId(`day-section-${date}`)).toBeTruthy();
      expect(daySection("2026-09-01").getByText("Thứ Ba")).toBeTruthy();
      expect(daySection("2026-09-01").getByText("01/09")).toBeTruthy();
    });

    it("liệt kê tiết dạy dưới đúng ngày của nó", () => {
      render(<WeekGrid {...props} />);
      const monday = daySection("2026-08-31");
      expect(monday.getByText("Toán")).toBeTruthy();
      expect(monday.getByText("Lớp 6A1")).toBeTruthy();
      // Tiết này nằm ở Thứ Hai, nên Thứ Ba không được có nó.
      expect(daySection("2026-09-01").queryByText("Toán")).toBeNull();
    });

    it("đánh dấu hôm nay và ngày đang chọn, giống hệt bảng", () => {
      render(<WeekGrid {...props} selectedDay="2026-09-04" />);
      expect(screen.getByTestId("day-section-2026-09-02").getAttribute("data-today")).toBe("true");
      expect(screen.getByTestId("day-section-2026-09-01").getAttribute("data-today")).toBe("false");
      expect(screen.getByTestId("day-section-2026-09-04").getAttribute("data-selected")).toBe("true");
    });

    it("ô trống vẫn bấm được để thêm tiết", () => {
      const onSelectEmpty = vi.fn();
      render(<WeekGrid {...props} onSelectEmpty={onSelectEmpty} />);
      fireEvent.click(daySection("2026-09-01").getByLabelText("Thêm tiết Tiết 2 ngày 01/09"));
      expect(onSelectEmpty).toHaveBeenCalledWith("p2", "2026-09-01");
    });

    it("không cho kéo-thả: trên màn cảm ứng thao tác đó không dùng được", () => {
      render(<WeekGrid {...props} saving={false} />);
      const onPhone = daySection("2026-08-31").getByTestId("entry-e1-2026-08-31");
      expect(onPhone.getAttribute("draggable")).toBe("false");
    });

    it("mỗi ngày có dải tên buổi trước tiết đầu của buổi đó", () => {
      render(<WeekGrid {...props} />);
      const monday = daySection("2026-08-31");
      expect(monday.getByText("Buổi sáng")).toBeTruthy();
      expect(monday.getByText("Buổi chiều")).toBeTruthy();
    });
  });

  /**
   * Hồi quy cho lỗi thật: lệnh In cho ra SÁU trang, mỗi ngày gần một trang.
   * `md:` là ngưỡng theo bề ngang TRANG IN, mà A4 dọc trừ lề chỉ còn ~718px —
   * dưới 768px — nên khi in, bảng bị ẩn và danh sách theo ngày được in.
   * Cách duy nhất để khoá là ép bố cục bằng biến thể `print:`.
   */
  it("bản in lấy bảng, không lấy danh sách theo ngày", () => {
    render(<WeekGrid {...props} />);

    const phoneList = screen.getByTestId("day-section-2026-08-31").parentElement;
    expect(phoneList?.className).toContain("print:hidden");

    const tableWrapper = screen.getByRole("table").parentElement;
    expect(tableWrapper?.className).toContain("print:block");
  });

  describe("dải đầu thẻ lưới", () => {
    it("nêu tuần đang xem và khoảng ngày của nó", () => {
      render(<WeekGrid {...props} />);
      expect(screen.getByText("Thời khoá biểu tuần 36")).toBeTruthy();
      expect(screen.getByText("Từ 31/08 - 06/09/2026")).toBeTruthy();
    });

    /**
     * Màu ô là thứ DUY NHẤT phân biệt "Kiểm tra" với "Hoạt động khác" trên
     * lưới. Bảng chú thích thiếu một loại là để lại một màu không ai giải
     * thích, nên nó phải liệt kê đủ cả sáu.
     */
    it("liệt kê đủ sáu loại tiết, mỗi loại một chấm màu", () => {
      render(<WeekGrid {...props} />);
      const legend = within(screen.getByTestId("timetable-legend"));

      for (const label of ["Tiết dạy", "Khác", "Sinh hoạt", "Kiểm tra", "Phụ đạo", "Ôn tập"]) {
        expect(legend.getByText(label)).toBeTruthy();
      }
      expect(screen.getByTestId("timetable-legend").querySelectorAll("li")).toHaveLength(6);
      expect(screen.getByTestId("timetable-legend").querySelector(".bg-sky-500")).toBeTruthy();
    });
  });

  describe("dải phân cách buổi", () => {
    /**
     * Số tiết đánh lại từ 1 ở mỗi buổi, nên cột đầu bảng đọc là
     * "Tiết 1, Tiết 2, Tiết 1". Không có dải tên buổi thì nó trông như dữ liệu
     * hỏng chứ không như một thời khoá biểu.
     */
    it("chèn đúng MỘT dải cho mỗi buổi, ngay trước tiết đầu của buổi", () => {
      render(<WeekGrid {...props} />);

      expect(screen.getAllByTestId("session-row-morning")).toHaveLength(1);
      expect(screen.getAllByTestId("session-row-afternoon")).toHaveLength(1);
      expect(table().getByText("Buổi sáng")).toBeTruthy();
      expect(table().getByText("Buổi chiều")).toBeTruthy();
    });

    it("dải trải hết bề ngang bảng, nếu không sẽ xé vỡ lưới", () => {
      render(<WeekGrid {...props} />);
      const header = screen.getAllByTestId("session-row-morning")[0]?.querySelector("th");
      // 7 cột ngày + 1 cột "Tiết / Thời gian".
      expect(header?.getAttribute("colspan")).toBe("8");
    });

    /** Sáng và chiều phải mang HAI hình khác nhau — cùng một hình thì dải chỉ
     *  còn là chữ, và chữ thì đã có sẵn. */
    it("mỗi buổi mang một hình riêng", () => {
      render(<WeekGrid {...props} />);
      const morning = screen.getAllByTestId("session-row-morning")[0]?.querySelector("svg");
      const afternoon = screen.getAllByTestId("session-row-afternoon")[0]?.querySelector("svg");

      expect(morning).toBeTruthy();
      expect(afternoon).toBeTruthy();
      expect(morning?.innerHTML).not.toBe(afternoon?.innerHTML);
    });

    it("chỉ có một buổi thì vẫn gắn nhãn, không im lặng bỏ qua", () => {
      const morningOnly = periods.filter((period) => period.session === "morning");
      render(<WeekGrid {...props} periods={morningOnly} />);

      expect(screen.getAllByTestId("session-row-morning")).toHaveLength(1);
      expect(screen.queryByTestId("session-row-afternoon")).toBeNull();
    });
  });
});
