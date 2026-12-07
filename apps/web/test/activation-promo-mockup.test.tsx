// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ActivationPromoMockup } from "../components/admin/activation-promo-mockup.js";

afterEach(() => cleanup());

describe("ActivationPromoMockup", () => {
  it("shows the activation promotion and hides pricing while the campaign is live", () => {
    render(<ActivationPromoMockup />);

    expect(screen.getByRole("heading", { name: "Khuyến mãi & mã kích hoạt" })).toBeTruthy();
    expect(screen.getByText("MIỄN PHÍ MÃ KÍCH HOẠT")).toBeTruthy();
    expect(screen.getByRole("status", { name: "Trạng thái chương trình: Đang diễn ra" })).toBeTruthy();
    expect(screen.getAllByText("Đang diễn ra").length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: "Mua gói cước" })).toBeNull();
    expect(screen.getByRole("link", { name: "Nhận mã kích hoạt miễn phí" }).getAttribute("href")).toBe("https://zalo.me/g/demo-community");
    expect(screen.getByText("CHƯA CÓ MÃ? LIÊN HỆ VỚI CHÚNG TÔI")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Cộng đồng Zalo" }).getAttribute("href")).toBe("https://zalo.me/g/demo-community");
    expect(screen.getByRole("link", { name: "Nhóm Facebook" }).getAttribute("href")).toBe("https://www.facebook.com/groups/demo-community");
    expect(screen.getByRole("link", { name: "Liên hệ Admin qua Zalo" }).getAttribute("href")).toBe("https://zalo.me/0900000000");
  });

  it("updates the live popup copy from the admin fields", () => {
    render(<ActivationPromoMockup />);

    fireEvent.change(screen.getByRole("textbox", { name: "Tiêu đề popup" }), {
      target: { value: "TẶNG MÃ CHO GIÁO VIÊN MỚI" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "CTA chính" }), {
      target: { value: "NHẬN MÃ MIỄN PHÍ NGAY" },
    });

    expect(screen.getByText("TẶNG MÃ CHO GIÁO VIÊN MỚI")).toBeTruthy();
    expect(screen.getByRole("link", { name: "NHẬN MÃ MIỄN PHÍ NGAY" })).toBeTruthy();
  });

  it("updates each CTA destination from the admin link fields", () => {
    render(<ActivationPromoMockup />);

    fireEvent.change(screen.getByRole("textbox", { name: "Link CTA chính" }), {
      target: { value: "https://example.com/free-code" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Link Cộng đồng Zalo" }), {
      target: { value: "https://example.com/community" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Link Nhóm Facebook" }), {
      target: { value: "https://example.com/facebook" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Link Liên hệ Admin" }), {
      target: { value: "https://example.com/admin" },
    });

    expect(screen.getByRole("link", { name: "Nhận mã kích hoạt miễn phí" }).getAttribute("href")).toBe("https://example.com/free-code");
    expect(screen.getByRole("link", { name: "Cộng đồng Zalo" }).getAttribute("href")).toBe("https://example.com/community");
    expect(screen.getByRole("link", { name: "Nhóm Facebook" }).getAttribute("href")).toBe("https://example.com/facebook");
    expect(screen.getByRole("link", { name: "Liên hệ Admin qua Zalo" }).getAttribute("href")).toBe("https://example.com/admin");
  });

  it("restores the pricing action when the promotion is disabled", () => {
    render(<ActivationPromoMockup />);

    fireEvent.click(screen.getByRole("switch", { name: "Bật chương trình" }));

    expect(screen.getAllByText("Đang tắt").length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: "Mua gói cước" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Cộng đồng Zalo" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Nhận mã kích hoạt miễn phí" })).toBeNull();
    expect(screen.queryByRole("status", { name: /Trạng thái chương trình:/ })).toBeNull();
  });

  it("keeps the contact CTA block independent from the promotion switch", () => {
    render(<ActivationPromoMockup />);

    fireEvent.click(screen.getByRole("switch", { name: "Bật chương trình" }));
    expect(screen.getByRole("link", { name: "Nhóm Facebook" })).toBeTruthy();

    fireEvent.click(screen.getByRole("switch", { name: "Hiển thị CTA liên hệ ngoài chương trình" }));
    expect(screen.queryByRole("link", { name: "Cộng đồng Zalo" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Nhóm Facebook" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Liên hệ Admin qua Zalo" })).toBeNull();
  });

  it("lets the admin inspect the ended state without changing the draft", () => {
    render(<ActivationPromoMockup />);

    fireEvent.click(screen.getByRole("button", { name: "Đã kết thúc" }));

    expect(screen.getAllByText("Đã kết thúc").length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: "Mua gói cước" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Cộng đồng Zalo" })).toBeTruthy();
    expect((screen.getByRole("textbox", { name: "Tiêu đề popup" }) as HTMLInputElement).value).toBe("MIỄN PHÍ MÃ KÍCH HOẠT");
  });

  it("shows a local save confirmation for the mockup controls", () => {
    render(<ActivationPromoMockup />);

    fireEvent.click(screen.getByRole("button", { name: "Lưu bản nháp" }));

    expect(screen.getByText("Đã lưu bản nháp")).toBeTruthy();
  });

  it("keeps the open-preview affordance anchored to the preview panel", () => {
    render(<ActivationPromoMockup />);

    expect(screen.getByRole("link", { name: "Mở riêng" }).getAttribute("href")).toBe("#preview-popup");
    expect(document.getElementById("preview-popup")).toBeTruthy();
  });
});
