// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import React from "react";
import { SyncCard } from "../components/timetable/sync-card.js";

afterEach(cleanup);

function renderCard(props: Partial<React.ComponentProps<typeof SyncCard>> = {}) {
  return render(
    <SyncCard
      connected={false}
      zaloConnected={false}
      onOpenCalendarSync={vi.fn()}
      onOpenZalo={vi.fn()}
      {...props}
    />,
  );
}

/**
 * Nhãn trạng thái nằm bên trong hàng của chính nó, không phải ở cấp thẻ.
 *
 * Hai hàng dùng hai bộ chữ KHÁC NHAU, có chủ ý: Zalo thật sự là "kết nối" (một
 * cuộc trò chuyện được gắn với tài khoản), còn Google Calendar chỉ là một
 * đường dẫn đăng ký nên là "bật" — xem bình luận trong `sync-card.tsx`.
 */
function pillOfRow(rowLabel: string): string {
  const row = screen.getByRole("button", { name: new RegExp(rowLabel) });
  const pill = within(row).getByText(/^(Đã kết nối|Kết nối|Đã bật|Bật)$/);
  return pill.textContent ?? "";
}

describe("SyncCard", () => {
  it("không còn hàng 'Sắp có' nào — mọi hàng đều dùng được", () => {
    // Chủ dự án đã bỏ hẳn "Thông báo tiết học". Một mục "Sắp có" không bao giờ
    // tới chỉ làm người dùng chờ một thứ sẽ không đến, nên hàng đó biến mất luôn.
    renderCard();
    expect(screen.queryByText("Sắp có")).toBeNull();
    expect(screen.queryByText("Thông báo tiết học")).toBeNull();
    // Còn đúng hai hàng, cả hai đều là nút bấm được.
    expect(screen.getAllByRole("button")).toHaveLength(2);
  });

  it("hàng Zalo là nút bấm thật, không còn bị vô hiệu hoá", () => {
    const onOpenZalo = vi.fn();
    renderCard({ onOpenZalo });
    fireEvent.click(screen.getByRole("button", { name: /Nhận thông báo qua Zalo/ }));
    expect(onOpenZalo).toHaveBeenCalledTimes(1);
  });

  it("mở hộp thoại đồng bộ lịch từ hàng Google Calendar", () => {
    const onOpen = vi.fn();
    renderCard({ onOpenCalendarSync: onOpen });
    fireEvent.click(screen.getByRole("button", { name: /Đồng bộ với Google Calendar/ }));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("mỗi hàng mang trạng thái kết nối của riêng nó", () => {
    // Đây là điểm dễ sai nhất sau khi hàng Zalo sống dậy: hai hàng dùng chung
    // một kiểu nhãn, nên một nhãn đặt nhầm chỗ sẽ báo "Đã kết nối" cho dịch vụ
    // mà giáo viên chưa hề nối.
    renderCard({ connected: true, zaloConnected: false });
    expect(pillOfRow("Đồng bộ với Google Calendar")).toBe("Đã bật");
    expect(pillOfRow("Nhận thông báo qua Zalo")).toBe("Kết nối");
  });

  it("và ngược lại khi chỉ Zalo được nối", () => {
    renderCard({ connected: false, zaloConnected: true });
    expect(pillOfRow("Đồng bộ với Google Calendar")).toBe("Bật");
    expect(pillOfRow("Nhận thông báo qua Zalo")).toBe("Đã kết nối");
  });

  it("hàng Google KHÔNG bao giờ nói 'Đã kết nối'", () => {
    // Không có tài khoản Google nào được nối — chỉ là một đường dẫn đăng ký.
    // Chữ "Đã kết nối" từng khiến chủ dự án tưởng đã cấp quyền cho Google và
    // đi tìm chỗ huỷ quyền. Test này khoá lại để không ai "sửa" ngược về.
    renderCard({ connected: true, zaloConnected: true });
    const googleRow = screen.getByRole("button", { name: /Đồng bộ với Google Calendar/ });
    expect(within(googleRow).queryByText(/kết nối/i)).toBeNull();
  });
});
