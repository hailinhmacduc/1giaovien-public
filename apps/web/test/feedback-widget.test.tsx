// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("next/navigation", () => ({ usePathname: () => "/lessons/new" }));

import { areaFromPath, FeedbackWidget } from "../components/feedback/feedback-widget.js";

// jsdom ở repo này không dựng sẵn localStorage (xem query-provider.test), nên
// tự cắm một bản trong bộ nhớ và gieo sẵn cờ đã-xem để bong bóng gợi ý không
// che nút trong lúc kiểm thử.
const store = new Map<string, string>();

beforeEach(() => {
  vi.stubGlobal("React", React);
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
      clear: () => store.clear(),
    },
  });
  store.set("sd-feedback-hint-seen", "1");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  store.clear();
});

function openForm() {
  render(<FeedbackWidget />);
  fireEvent.click(screen.getByRole("button", { name: "Góp ý cho 1giaovien" }));
}

describe("FeedbackWidget", () => {
  it("báo lỗi hỏi mức độ và chỗ gặp", () => {
    openForm();

    expect(screen.getByText("Lỗi ảnh hưởng thế nào?")).toBeTruthy();
    expect(screen.getByText("Chỗ nào trong app")).toBeTruthy();
    expect(screen.getByText("Tóm tắt trong một câu")).toBeTruthy();
  });

  it("đề xuất bỏ chỗ gặp và mức độ, thay bằng thêm mới / cải thiện", () => {
    openForm();
    fireEvent.click(screen.getByRole("radio", { name: /Đề xuất/ }));

    expect(screen.queryByText("Chỗ nào trong app")).toBeNull();
    expect(screen.queryByText("Lỗi ảnh hưởng thế nào?")).toBeNull();
    expect(screen.getByText("Đề xuất của thầy cô là")).toBeTruthy();
    expect(screen.getByText("Đặt tên cho đề xuất")).toBeTruthy();
  });

  it("góp ý khác chỉ còn một ô nội dung và ảnh đính kèm", () => {
    openForm();
    fireEvent.click(screen.getByRole("radio", { name: /Góp ý khác/ }));

    expect(screen.getByText("Thầy cô muốn nói gì")).toBeTruthy();
    expect(screen.queryByText("Chỗ nào trong app")).toBeNull();
    expect(screen.queryByText("Đặt tên cho đề xuất")).toBeNull();
    expect(screen.queryByText("Số Zalo để liên hệ lại")).toBeNull();
    expect(screen.getByText("Ảnh đính kèm")).toBeTruthy();
  });

  it("không gọi API khi thiếu tóm tắt", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    openForm();

    fireEvent.click(screen.getByRole("button", { name: /Gửi báo lỗi/ }));

    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByText("Thầy cô nhập giúp một câu tóm tắt.")).toBeTruthy();
  });

  it("gửi đúng loại đang chọn rồi hiện mã góp ý", async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
      new Response(JSON.stringify({ code: "GY-2026-0142", telegramStatus: "sent" }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    openForm();

    fireEvent.change(screen.getByPlaceholderText(/Bấm Tạo giáo án bằng AI/), { target: { value: "Quay vòng mãi" } });
    fireEvent.change(screen.getByPlaceholderText(/Thầy cô làm gì trước đó/), {
      target: { value: "Em bấm nút rồi chờ hai phút thì báo lỗi, thử ba lần vẫn vậy." },
    });
    fireEvent.click(screen.getByRole("button", { name: /Gửi báo lỗi/ }));

    await waitFor(() => expect(screen.getByText("GY-2026-0142")).toBeTruthy());
    const body = fetchMock.mock.calls[0]?.[1].body as FormData;
    expect(body.get("kind")).toBe("bug");
    expect(body.get("severity")).toBe("minor");
    expect(body.get("pagePath")).toBe("/lessons/new");
    expect(body.get("area")).toBe("Soạn giáo án");
  });

  it("nói rõ khi đã hết lượt gửi trong ngày", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "daily_limit_reached" }), { status: 429 })));
    openForm();

    fireEvent.click(screen.getByRole("radio", { name: /Góp ý khác/ }));
    fireEvent.change(screen.getByPlaceholderText(/Viết thoải mái/), { target: { value: "Giao diện chữ hơi nhỏ ở trang tổng quan." } });
    fireEvent.click(screen.getByRole("button", { name: /Gửi góp ý/ }));

    await waitFor(() => expect(screen.getByText(/đã gửi 5 góp ý trong 24 giờ qua/i)).toBeTruthy());
  });
});

describe("areaFromPath", () => {
  it("đoán khu vực theo đường dẫn đang mở", () => {
    expect(areaFromPath("/dashboard")).toBe("Tổng quan");
    expect(areaFromPath("/lessons/abc/edit")).toBe("Soạn giáo án");
    expect(areaFromPath("/toolkit/slides")).toBe("Slide bài giảng");
    expect(areaFromPath("/homeroom/6a1")).toBe("Sổ chủ nhiệm");
    expect(areaFromPath("/khong-biet")).toBe("Chỗ khác");
  });
});
