// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

import { QuickEventModal } from "../components/homeroom/quick-event-modal.js";

beforeEach(() => {
  vi.stubGlobal("React", React);
});

afterEach(cleanup);

const rule = {
  id: "r1",
  name: "Đi muộn",
  category: "Nề nếp",
  allowed_scope: "both",
  default_points: -2,
  min_points: null,
  max_points: null,
};

function renderModal() {
  return render(
    <QuickEventModal
      classId="c1"
      students={[{ id: "s1", label: "Vũ Đức Mạnh" }]}
      groups={[]}
      rules={[rule]}
      open
      onClose={() => {}}
    />,
  );
}

describe("QuickEventModal", () => {
  it("hiển thị nút quy tắc thi đua không phụ thuộc bề rộng màn hình", () => {
    renderModal();

    const button = screen.getByRole("button", { name: /Đi muộn/ });
    // Panel quy tắc từng đặt `hidden md:flex` nên giáo viên dùng điện thoại
    // không bao giờ bấm được, phải gõ tay điểm thi đua.
    expect(button.closest(".hidden")).toBeNull();
  });

  it("mở lại sau khi ghi thành công thì form sạch và nút Ghi nhận bấm được", async () => {
    // Nhánh thành công từng không trả submitting về false: mở lại modal thì nút
    // kẹt "Đang lưu..." và còn nguyên dữ liệu lần trước, phải tải lại trang.
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 201 })));
    function Harness() {
      const [open, setOpen] = React.useState(true);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>Mở lại</button>
          <QuickEventModal
            classId="c1"
            students={[{ id: "s1", label: "Vũ Đức Mạnh" }]}
            groups={[]}
            rules={[rule]}
            open={open}
            onClose={() => setOpen(false)}
            defaultScope="class"
          />
        </>
      );
    }
    render(<Harness />);

    fireEvent.click(screen.getByRole("button", { name: /Đi muộn/ }));
    fireEvent.click(screen.getByRole("button", { name: "Ghi nhận" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Mở lại" }));
    const submit = screen.getByRole("button", { name: "Ghi nhận" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
    expect((screen.getByLabelText("Điểm thi đua (+/–)") as HTMLInputElement).value).toBe("");
  });

  it("điền sẵn điểm thi đua khi chọn quy tắc", () => {
    renderModal();

    fireEvent.click(screen.getByRole("button", { name: /Đi muộn/ }));

    expect((screen.getByLabelText("Điểm thi đua (+/–)") as HTMLInputElement).value).toBe("-2");
  });
});
