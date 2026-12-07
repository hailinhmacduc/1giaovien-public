// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import React from "react";
import type { TimetablePeriod } from "@soanday/domain";
import { PeriodSettingsDialog } from "../components/timetable/period-settings-dialog.js";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const periods: TimetablePeriod[] = [
  { id: "p1", position: 1, session: "morning", label: "Tiết 1", startTime: "07:00", endTime: "07:45" },
  { id: "p2", position: 2, session: "morning", label: "Tiết 2", startTime: "07:50", endTime: "08:35" },
  { id: "p3", position: 3, session: "afternoon", label: "Tiết 1", startTime: "13:30", endTime: "14:15" },
];

const props = { periods, onClose: vi.fn(), onSaved: vi.fn() };

// Tên buổi xuất hiện ở HAI nơi: phần "Tạo nhanh" và tiêu đề nhóm trong bảng.
// Mọi phép kiểm về bảng phải nói rõ là bảng.
const table = () => within(screen.getByTestId("period-table"));

/** Thân JSON của lượt PUT gần nhất. `fetch` có chữ ký nạp chồng nên nhận
 *  `typeof globalThis.fetch` thay vì cố suy ra kiểu của spy. */
function bodyOfLastPut(spy: { mock: { calls: Parameters<typeof globalThis.fetch>[] } }) {
  const call = spy.mock.calls.at(-1);
  return JSON.parse(String(call?.[1]?.body ?? "{}"));
}

describe("PeriodSettingsDialog", () => {
  it("mở ra với đúng bộ tiết hiện có, nhóm theo buổi", () => {
    render(<PeriodSettingsDialog {...props} />);

    expect(table().getByText("Buổi sáng")).toBeTruthy();
    expect(table().getByText("Buổi chiều")).toBeTruthy();
    expect(screen.getByTestId("period-row-1")).toBeTruthy();
    expect(screen.getByTestId("period-row-3")).toBeTruthy();
  });

  it("'Tạo lại bảng tiết' dựng bảng theo tham số, đánh số lại từng buổi", () => {
    render(<PeriodSettingsDialog {...props} />);

    fireEvent.change(screen.getByLabelText("Số tiết Buổi sáng"), { target: { value: "6" } });
    fireEvent.change(screen.getByLabelText("Giờ vào Buổi sáng"), { target: { value: "06:45" } });
    fireEvent.change(screen.getByLabelText("Số tiết Buổi chiều"), { target: { value: "0" } });
    fireEvent.change(screen.getByLabelText("Số tiết Buổi tối"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Tạo lại bảng tiết" }));

    // Sáu tiết sáng, không còn buổi chiều.
    expect(screen.getByTestId("period-row-6")).toBeTruthy();
    expect(screen.queryByTestId("period-row-7")).toBeNull();
    expect(table().queryByText("Buổi chiều")).toBeNull();
    expect((screen.getByLabelText("Giờ bắt đầu tiết thứ 1") as HTMLInputElement).value).toBe("06:45");
  });

  /**
   * CẠM BẪY thật: `timetable_entries.period_id` mang khoá ngoại
   * `ON DELETE CASCADE`. Bớt tiết là XOÁ THẬT tiết dạy đang nằm ở đó. API chặn
   * bằng 409 kèm số tiết dạy sẽ mất; hộp thoại tuyệt đối không được tự gửi lại
   * kèm `confirmDrop` cho xong việc.
   */
  it("gặp 409 thì DỪNG lại, hiện số tiết dạy sẽ mất, không tự ghi đè", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ droppedPositions: [3], affectedEntries: 8 }), { status: 409 }),
    );
    const onSaved = vi.fn();
    render(<PeriodSettingsDialog {...props} onSaved={onSaved} />);

    fireEvent.click(screen.getByRole("button", { name: "Lưu bảng tiết" }));

    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("8 tiết dạy"));
    // Đúng MỘT lượt gọi: không có lượt thứ hai kèm confirmDrop.
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(bodyOfLastPut(fetchSpy).confirmDrop).toBeUndefined();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("chỉ gửi confirmDrop sau khi người dùng bấm xác nhận", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify({ droppedPositions: [3], affectedEntries: 8 }), { status: 409 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const onSaved = vi.fn();
    render(<PeriodSettingsDialog {...props} onSaved={onSaved} />);

    fireEvent.click(screen.getByRole("button", { name: "Lưu bảng tiết" }));
    await waitFor(() => expect(screen.getByRole("button", { name: /Vẫn xoá 8 tiết dạy/ })).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: /Vẫn xoá 8 tiết dạy/ }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(bodyOfLastPut(fetchSpy).confirmDrop).toBe(true);
  });

  it("'Để tôi sửa lại' huỷ cảnh báo mà không ghi gì", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ droppedPositions: [3], affectedEntries: 8 }), { status: 409 }),
    );
    render(<PeriodSettingsDialog {...props} />);

    fireEvent.click(screen.getByRole("button", { name: "Lưu bảng tiết" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Để tôi sửa lại" })).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "Để tôi sửa lại" }));

    expect(screen.queryByText(/Vẫn xoá/)).toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("gửi lên bảng đã chuẩn hoá: buổi suy từ giờ, số tiết đánh lại trong buổi", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    render(<PeriodSettingsDialog {...props} />);

    // Kéo tiết 2 buổi sáng sang 13h: nó phải tự rơi xuống buổi chiều và được
    // đánh số lại, chứ không giữ nhãn cũ rồi làm buổi chiều đọc thành "2, 1".
    fireEvent.change(screen.getByLabelText("Giờ bắt đầu tiết thứ 2"), { target: { value: "13:00" } });
    fireEvent.change(screen.getByLabelText("Giờ kết thúc tiết thứ 2"), { target: { value: "13:45" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu bảng tiết" }));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    const sent = bodyOfLastPut(fetchSpy).periods as Array<{ session: string; label: string }>;

    expect(sent.map((period) => [period.session, period.label])).toEqual([
      ["morning", "Tiết 1"],
      ["afternoon", "Tiết 1"],
      ["afternoon", "Tiết 2"],
    ]);
  });

  /**
   * Hồi quy cho lỗi thật người dùng gặp: đổi 45 phút thành 40 thì ô nhảy loạn
   * "20 rồi 120" và không bao giờ nhận số 40. Nguyên nhân là kẹp biên ngay
   * trong onChange — trạng thái nửa chừng "4" bị kẹp lên 20, gõ tiếp thành
   * "200" rồi kẹp xuống 120. Ô số phải giữ nguyên chữ người dùng gõ.
   */
  it("gõ được số phút nhỏ hơn cận dưới trong lúc đang gõ dở", () => {
    render(<PeriodSettingsDialog {...props} />);
    const minutes = screen.getByLabelText("Số phút mỗi tiết") as HTMLInputElement;

    // Đúng đường người dùng đi: xoá trắng rồi gõ từng chữ số.
    fireEvent.change(minutes, { target: { value: "" } });
    expect(minutes.value).toBe("");
    fireEvent.change(minutes, { target: { value: "4" } });
    expect(minutes.value).toBe("4");
    fireEvent.change(minutes, { target: { value: "40" } });
    expect(minutes.value).toBe("40");
  });

  it("tạo lại bảng theo đúng số phút vừa gõ", () => {
    render(<PeriodSettingsDialog {...props} />);

    fireEvent.change(screen.getByLabelText("Số phút mỗi tiết"), { target: { value: "40" } });
    fireEvent.change(screen.getByLabelText("Số tiết Buổi sáng"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Giờ vào Buổi sáng"), { target: { value: "07:00" } });
    fireEvent.change(screen.getByLabelText("Số tiết Buổi chiều"), { target: { value: "0" } });
    fireEvent.change(screen.getByLabelText("Số tiết Buổi tối"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Tạo lại bảng tiết" }));

    expect((screen.getByLabelText("Giờ bắt đầu tiết thứ 1") as HTMLInputElement).value).toBe("07:00");
    // 40 phút, không phải 45 và cũng không phải 120.
    expect((screen.getByLabelText("Giờ kết thúc tiết thứ 1") as HTMLInputElement).value).toBe("07:40");
  });

  /** Ô để trống hoặc số vô lý chỉ được nắn lại lúc DÙNG, và nắn về mặc định. */
  it("ô trống thì lúc tạo lại quay về mặc định 45 phút, không sinh bảng hỏng", () => {
    render(<PeriodSettingsDialog {...props} />);

    fireEvent.change(screen.getByLabelText("Số phút mỗi tiết"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Số tiết Buổi sáng"), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText("Giờ vào Buổi sáng"), { target: { value: "07:00" } });
    fireEvent.change(screen.getByLabelText("Số tiết Buổi chiều"), { target: { value: "0" } });
    fireEvent.change(screen.getByLabelText("Số tiết Buổi tối"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Tạo lại bảng tiết" }));

    expect((screen.getByLabelText("Giờ kết thúc tiết thứ 1") as HTMLInputElement).value).toBe("07:45");
  });

  it("chặn lưu khi giờ kết thúc không sau giờ bắt đầu", () => {
    render(<PeriodSettingsDialog {...props} />);

    fireEvent.change(screen.getByLabelText("Giờ kết thúc tiết thứ 1"), { target: { value: "06:00" } });

    const save = screen.getByRole("button", { name: "Lưu bảng tiết" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    expect(screen.getByRole("alert").textContent).toContain("Giờ kết thúc phải sau giờ bắt đầu");
  });
});
