// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { DatePickerPopover } from "../components/timetable/date-picker-popover.js";

afterEach(cleanup);

/** Học kỳ I 2026-2027, đủ rộng để tháng 9 nằm gọn bên trong. */
const TERM_START = "2026-08-24";
const TERM_END = "2027-01-10";

function open(over: Partial<React.ComponentProps<typeof DatePickerPopover>> = {}) {
  const props = {
    value: "2026-09-09",
    today: "2026-09-09",
    minDate: TERM_START,
    maxDate: TERM_END,
    onPick: vi.fn(),
    onClose: vi.fn(),
    ...over,
  };
  render(<DatePickerPopover {...props} />);
  return props;
}

describe("DatePickerPopover", () => {
  it("heads seven columns Thứ Hai first, with Chủ Nhật last", () => {
    open();
    const heads = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];
    for (const head of heads) expect(screen.getByText(head)).toBeTruthy();

    // Thứ tự, không chỉ sự có mặt: một lịch bắt đầu từ Chủ Nhật vẫn chứa cả
    // bảy chữ này. 01/09/2026 là Thứ Ba, nên ô đầu hàng đầu phải là Thứ Hai
    // 31/08 của tháng trước.
    const dialog = screen.getByRole("dialog", { name: "Chọn ngày" });
    const texts = Array.from(dialog.querySelectorAll("span")).map((node) => node.textContent);
    expect(texts.slice(1, 8)).toEqual(heads);
    expect(screen.getByTestId("date-picker-day-2026-08-31").getAttribute("data-in-month")).toBe("false");
  });

  it("marks today, and dims the days that belong to a neighbouring month", () => {
    open();
    expect(screen.getByTestId("date-picker-day-2026-09-09").getAttribute("data-today")).toBe("true");
    expect(screen.getByTestId("date-picker-day-2026-09-08").getAttribute("data-today")).toBe("false");
    expect(screen.getByTestId("date-picker-day-2026-09-30").getAttribute("data-in-month")).toBe("true");
    expect(screen.getByTestId("date-picker-day-2026-10-01").getAttribute("data-in-month")).toBe("false");
  });

  it("HÔM NAY mới là ngày tô đặc, không phải ngày đang chọn", () => {
    // Đúng cảnh chủ dự án gặp: ở chế độ tuần, `value` là ngày ĐẦU TUẦN (07/09)
    // còn hôm nay là 10/09. Nếu ngày đang chọn được tô đặc thì nhìn vào ai cũng
    // tưởng 07/09 là hôm nay. Quy ước của Google Calendar và Lịch Apple đều là
    // hôm nay tô đặc, ngày đang chọn tô nhạt.
    open({ value: "2026-09-07", today: "2026-09-10" });

    const homNay = screen.getByTestId("date-picker-day-2026-09-10");
    const dangChon = screen.getByTestId("date-picker-day-2026-09-07");

    expect(homNay.className).toContain("bg-brand-600");
    expect(dangChon.className).not.toContain("bg-brand-600");
    // Ngày đang chọn vẫn phải thấy được, chỉ là không tranh chấp với hôm nay.
    expect(dangChon.className).toContain("bg-brand-50");

    // `aria-current="date"` theo chuẩn ARIA là NGÀY HIỆN TẠI, nên nó thuộc về
    // hôm nay; trình đọc màn hình phải nghe đúng thứ người nhìn thấy.
    expect(homNay.getAttribute("aria-current")).toBe("date");
    expect(dangChon.getAttribute("aria-current")).toBeNull();
    expect(dangChon.getAttribute("aria-label")).toContain("đang chọn");
  });

  it("disables the days outside [minDate, maxDate] and leaves the ones inside clickable", () => {
    // Học kỳ chỉ kéo dài 02/09 → 20/09 để cả hai mốc cùng rơi vào tháng 9.
    open({ minDate: "2026-09-02", maxDate: "2026-09-20" });
    expect((screen.getByTestId("date-picker-day-2026-09-01") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("date-picker-day-2026-09-02") as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByTestId("date-picker-day-2026-09-20") as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByTestId("date-picker-day-2026-09-21") as HTMLButtonElement).disabled).toBe(true);
  });

  it("hands the chosen day back as a YYYY-MM-DD string and closes", () => {
    const props = open();
    fireEvent.click(screen.getByTestId("date-picker-day-2026-09-17"));
    expect(props.onPick).toHaveBeenCalledTimes(1);
    expect(props.onPick).toHaveBeenCalledWith("2026-09-17");
    expect(props.onClose).toHaveBeenCalled();
  });

  it("flips its own month without touching the grid, and still returns the right date", () => {
    const props = open();
    fireEvent.click(screen.getByRole("button", { name: "Xem tháng sau" }));

    expect(screen.getByText("Tháng 10/2026")).toBeTruthy();
    // Lật tháng không tự chọn gì cả — chỉ khi bấm một ngày mới báo ra ngoài.
    expect(props.onPick).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("date-picker-day-2026-10-05"));
    expect(props.onPick).toHaveBeenCalledWith("2026-10-05");
  });

  it("bounds its own ‹ › by the term, so it cannot page into an empty stretch", () => {
    open({ value: "2026-08-26", minDate: "2026-08-24", maxDate: "2026-09-30" });
    expect((screen.getByRole("button", { name: "Xem tháng trước" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Xem tháng sau" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("closes on Escape", () => {
    const props = open();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on a pointerdown outside it, but not on one inside", () => {
    const props = open();

    fireEvent.pointerDown(screen.getByTestId("date-picker-day-2026-09-17"));
    expect(props.onClose).not.toHaveBeenCalled();

    fireEvent.pointerDown(document.body);
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps listening after a Strict Mode remount, which runs the effect twice", () => {
    // Cạm bẫy thật: nếu cleanup gỡ nhầm listener (hoặc dùng cờ useRef "đã
    // đăng ký"), lần mount thứ hai của Strict Mode để popover mất hẳn khả
    // năng tự đóng — mà chỉ hỏng trên dev, không hỏng trong test thường.
    const onClose = vi.fn();
    render(
      <React.StrictMode>
        <DatePickerPopover
          value="2026-09-09" today="2026-09-09" minDate={TERM_START} maxDate={TERM_END}
          onPick={vi.fn()} onClose={onClose}
        />
      </React.StrictMode>,
    );

    fireEvent.keyDown(document, { key: "Escape" });
    // Đúng một lần: hai listener trùng nhau sẽ đếm thành hai.
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
