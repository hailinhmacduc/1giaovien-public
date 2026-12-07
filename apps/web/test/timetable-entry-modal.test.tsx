// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import type { TimetablePeriod, WeekCell } from "@soanday/domain";
import { EntryModal } from "../components/timetable/entry-modal.js";

afterEach(cleanup);

const cell: WeekCell = {
  entryId: "e1", occursOn: "2026-08-31", renderedOn: "2026-08-31", dayOfWeek: 2,
  periodId: "p1", periodSpan: 1, kind: "lesson", title: "Toán",
  subjectId: null, subjectLabel: "Toán", classLabel: "6A1", room: "101", note: null,
  overrideId: null, overrideAction: null, recurring: true,
};

const periods: TimetablePeriod[] = [
  { id: "p1", position: 1, session: "morning", label: "Tiết 1", startTime: "07:00", endTime: "07:45" },
  { id: "p2", position: 2, session: "morning", label: "Tiết 2", startTime: "07:50", endTime: "08:35" },
  { id: "p3", position: 3, session: "morning", label: "Tiết 3", startTime: "08:50", endTime: "09:35" },
  { id: "a1", position: 4, session: "afternoon", label: "Tiết 1", startTime: "13:30", endTime: "14:15" },
];

const baseProps = {
  slotLabel: "Tiết 1 · Thứ Hai, 31/08",
  periods,
  startPeriodId: "p1",
  classOptions: [],
  subjectOptions: [],
  saving: false,
  onSave: vi.fn(),
  onDelete: null,
  onClose: vi.fn(),
};

describe("EntryModal", () => {
  it("moves focus into the dialog on mount and closes on Escape", () => {
    const onClose = vi.fn();
    render(<EntryModal {...baseProps} cell={null} onClose={onClose} />);

    const dialog = screen.getByRole("dialog");
    expect(document.activeElement).toBe(dialog);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("goes inert and stops taking focus/Escape while a scope dialog is stacked on top", () => {
    const onClose = vi.fn();
    render(<EntryModal {...baseProps} cell={null} onClose={onClose} inert={true} />);

    // aria-hidden correctly removes it from the accessibility tree, so this
    // dialog must be looked up with `hidden: true` to find it at all.
    const dialog = screen.getByRole("dialog", { hidden: true });
    expect(dialog.hasAttribute("inert")).toBe(true);
    expect(document.activeElement).not.toBe(dialog);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("shows an inline error for a write that failed, instead of an alert", () => {
    render(<EntryModal {...baseProps} cell={null} error="Không lưu được thay đổi. Vui lòng thử lại." />);
    expect(screen.getByRole("alert").textContent).toBe("Không lưu được thay đổi. Vui lòng thử lại.");
  });

  it("offers the recurrence toggle only when adding a new entry, not when editing one", () => {
    const { unmount } = render(<EntryModal {...baseProps} cell={null} />);
    expect(screen.getByText("Lặp lại hằng tuần")).toBeTruthy();
    expect(screen.getByText("Chỉ ngày này")).toBeTruthy();
    unmount();

    render(<EntryModal {...baseProps} cell={cell} />);
    expect(screen.queryByText("Chỉ ngày này")).toBeNull();
  });

  it("uses an alpha-capable backdrop colour, not the var()-backed ink palette", () => {
    // `ink` is a var()-backed Tailwind palette here; an alpha suffix on it
    // (bg-ink-900/40) compiles to no CSS rule at all, leaving the backdrop
    // fully transparent. This only pins the class string — jsdom does not
    // run Tailwind, so it can't see the resulting colour itself.
    render(<EntryModal {...baseProps} cell={null} />);
    const dialog = screen.getByRole("dialog");
    expect(dialog.className).toContain("bg-black/40");
    expect(dialog.className).not.toContain("bg-ink-900/40");
  });

  it("reports recurs: false after choosing \"Chỉ ngày này\"", () => {
    const onSave = vi.fn();
    render(<EntryModal {...baseProps} cell={null} onSave={onSave} />);

    fireEvent.change(screen.getByText("Môn").parentElement!.querySelector("input")!, { target: { value: "Toán" } });
    fireEvent.click(screen.getByText("Chỉ ngày này"));
    fireEvent.click(screen.getByRole("button", { name: /^Lưu$/ }));

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ recurs: false }));
  });

  describe("số tiết (tiết đôi)", () => {
    it("mặc định 1 tiết, chọn 2 tiết thì lưu periodSpan 2 và nói rõ khối phủ tới đâu", () => {
      const onSave = vi.fn();
      render(<EntryModal {...baseProps} cell={null} onSave={onSave} />);

      expect(screen.getByRole("button", { name: "1 tiết" }).getAttribute("aria-pressed")).toBe("true");
      fireEvent.click(screen.getByRole("button", { name: "2 tiết" }));
      expect(screen.getByTestId("entry-span-hint").textContent).toBe("Tiết 1–2 · 07:00–08:35");

      fireEvent.change(screen.getByLabelText("Tên tiết"), { target: { value: "Ngữ văn" } });
      fireEvent.click(screen.getByRole("button", { name: "Lưu" }));
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ periodSpan: 2 }));
    });

    it("không cho khối vắt qua giờ nghỉ trưa: chỉ đếm các tiết còn lại trong buổi", () => {
      render(<EntryModal {...baseProps} cell={null} startPeriodId="p2" />);
      expect(screen.getByRole("button", { name: "2 tiết" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "3 tiết" })).toBeNull();
    });

    it("tiết cuối buổi thì không hiện lựa chọn số tiết, mà nói rõ vì sao", () => {
      render(<EntryModal {...baseProps} cell={null} startPeriodId="a1" />);
      expect(screen.queryByRole("button", { name: "1 tiết" })).toBeNull();
      expect(screen.getByTestId("entry-span-last").textContent).toBe("Tiết 1 là tiết cuối buổi chiều nên tiết này chỉ dài 1 tiết.");
    });

    it("số lựa chọn theo đúng cài đặt tiết học: buổi sáng 3 tiết, từ Tiết 2 còn 2 tiết", () => {
      render(<EntryModal {...baseProps} cell={null} startPeriodId="p2" />);
      expect(screen.getByTestId("entry-span-context").textContent).toBe("Buổi sáng có 3 tiết · từ Tiết 2 còn 2 tiết");
      // Mỗi lựa chọn ghi rõ phủ tới tiết nào.
      expect(screen.getByRole("button", { name: "2 tiết" }).textContent).toContain("Tiết 2–3");
    });

    it("không có trần cứng 5: buổi 7 tiết thì chọn được tới 7 tiết", () => {
      const seven: TimetablePeriod[] = Array.from({ length: 7 }, (_, index) => ({
        id: `s${index + 1}`, position: index + 1, session: "morning" as const, label: `Tiết ${index + 1}`,
        startTime: `0${7 + index}:00`.slice(-5), endTime: `0${7 + index}:45`.slice(-5),
      }));
      render(<EntryModal {...baseProps} cell={null} periods={seven} startPeriodId="s1" />);
      expect(screen.getByRole("button", { name: "7 tiết" })).toBeTruthy();
    });

    it("cảnh báo TRƯỚC khi lưu nếu khối đè lên tiết đã có trong ngày, nhưng không chặn", () => {
      const onSave = vi.fn();
      const busy: WeekCell = { ...cell, entryId: "busy", periodId: "p2", title: "Toán", classLabel: "7A2" };
      render(<EntryModal {...baseProps} cell={cell} dayCells={[cell, busy]} onSave={onSave} />);

      // Chính tiết đang sửa không bị coi là "tiết khác".
      expect(screen.queryByTestId("entry-span-clash")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "2 tiết" }));
      expect(screen.getByTestId("entry-span-clash").textContent)
        .toBe("Tiết 2 đang có Toán (7A2). Vẫn lưu được — hai tiết sẽ xếp chung một ô.");

      fireEvent.click(screen.getByRole("button", { name: "Lưu" }));
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ periodSpan: 2 }));
    });

    it("sửa một tiết đôi sẵn có thì mở đúng ở 2 tiết", () => {
      render(<EntryModal {...baseProps} cell={{ ...cell, periodSpan: 2 }} />);
      expect(screen.getByRole("button", { name: "2 tiết" }).getAttribute("aria-pressed")).toBe("true");
    });
  });

  describe("khung sheet — chặn lỗi nút Lưu ngoài tầm chạm", () => {
    /**
     * Lỗi thật, đo trên viewport 535×666: hộp thoại chỉ là
     * `w-full max-w-lg rounded-2xl p-5` trong lớp phủ `items-center`, không có
     * `max-h` lẫn `overflow`. Nội dung cao hơn màn hình ⇒ hộp tràn ra hai đầu ⇒
     * hàng nút nằm dưới mép dưới và KHÔNG bấm tới được. Trên điện thoại giáo
     * viên không lưu nổi một tiết nào, mà console lẫn network đều sạch.
     *
     * jsdom không tính bố cục nên không đo được pixel; thứ kiểm được — và cũng
     * là thứ thực sự bảo đảm không tái diễn — là giao kèo cấu trúc: sheet có
     * trần chiều cao, thân tự cuộn, và hàng nút nằm NGOÀI vùng cuộn.
     */
    it("giới hạn chiều cao sheet và cho thân tự cuộn", () => {
      render(<EntryModal {...baseProps} cell={null} />);
      const sheet = screen.getByTestId("timetable-sheet");

      expect(sheet.className).toMatch(/max-h-\[92dvh\]/);
      expect(sheet.className).toContain("flex-col");

      const scroller = sheet.querySelector(".overflow-y-auto");
      expect(scroller).toBeTruthy();
      expect(scroller?.className).toContain("flex-1");
    });

    /**
     * Khoá cuộn nền bằng `overflow: hidden` làm thanh cuộn biến mất, và cả
     * trang nhảy ngang đúng bằng bề rộng thanh cuộn — cú giật nhìn thấy được
     * ngay khoảnh khắc bấm vào một tiết dạy. Phần bù `padding-right` khử nó,
     * nên đây là thứ đáng kiểm nhất trong cả nhóm hoạt ảnh.
     */
    it("khoá cuộn nền, bù đúng bề rộng thanh cuộn, rồi trả lại nguyên trạng", () => {
      // jsdom cho innerWidth bằng clientWidth (không có thanh cuộn thật), nên
      // phải tự dựng chênh lệch 15px của một trình duyệt máy tính bàn.
      const original = Object.getOwnPropertyDescriptor(document.documentElement, "clientWidth");
      Object.defineProperty(document.documentElement, "clientWidth", {
        value: window.innerWidth - 15, configurable: true,
      });
      document.body.style.paddingRight = "";

      try {
        const view = render(<EntryModal {...baseProps} cell={null} />);
        expect(document.body.style.overflow).toBe("hidden");
        expect(document.body.style.paddingRight).toBe("15px");

        view.unmount();
        expect(document.body.style.overflow).toBe("");
        expect(document.body.style.paddingRight).toBe("");
      } finally {
        if (original) Object.defineProperty(document.documentElement, "clientWidth", original);
        else Reflect.deleteProperty(document.documentElement, "clientWidth");
      }
    });

    it("không thêm padding khi thanh cuộn không chiếm chỗ (điện thoại)", () => {
      const original = Object.getOwnPropertyDescriptor(document.documentElement, "clientWidth");
      Object.defineProperty(document.documentElement, "clientWidth", {
        value: window.innerWidth, configurable: true,
      });
      document.body.style.paddingRight = "";

      try {
        const view = render(<EntryModal {...baseProps} cell={null} />);
        expect(document.body.style.overflow).toBe("hidden");
        expect(document.body.style.paddingRight).toBe("");
        view.unmount();
      } finally {
        if (original) Object.defineProperty(document.documentElement, "clientWidth", original);
        else Reflect.deleteProperty(document.documentElement, "clientWidth");
      }
    });

    it("bỏ qua phần bù nếu hiệu số vô lý — thà không bù còn hơn ép nát bố cục", () => {
      // jsdom trả `clientWidth` = 0, nên hiệu số bằng cả bề rộng màn hình.
      document.body.style.paddingRight = "";
      const view = render(<EntryModal {...baseProps} cell={null} />);
      expect(document.documentElement.clientWidth).toBe(0);
      expect(document.body.style.paddingRight).toBe("");
      view.unmount();
    });

    it("đặt nút Lưu ngoài vùng cuộn, nên nội dung dài mấy cũng chạm tới được", () => {
      render(<EntryModal {...baseProps} cell={null} />);
      const sheet = screen.getByTestId("timetable-sheet");
      const scroller = sheet.querySelector(".overflow-y-auto");
      const save = screen.getByRole("button", { name: /^Lưu$/ });

      expect(sheet.contains(save)).toBe(true);
      expect(scroller?.contains(save)).toBe(false);
    });
  });
});
