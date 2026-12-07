// @vitest-environment jsdom
import React from "react";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PreschoolWorkspace } from "../components/preschool/preschool-workspace.js";

function mount(view: "activities" | "visuals" | "printables") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <PreschoolWorkspace view={view} userId="teacher-1" teacherName="Cô Lan" ages={["4-5"]} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: { getItem: () => null, setItem: () => undefined },
  });
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("preschool learning library", () => {
  it("shows a varied visual library covering emotions, routines, shapes and animals", () => {
    mount("visuals");

    expect(screen.getByRole("heading", { name: "Cảm xúc của bé" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Một ngày của bé" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Màu sắc & hình khối" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Thế giới động vật" })).toBeTruthy();
  });

  it("opens a real emotion game and gives gentle feedback without a score", () => {
    mount("activities");

    expect(screen.getByRole("button", { name: "Chơi nhận biết cảm xúc" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Chơi phân loại màu" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Chơi tìm cặp giống nhau" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Chơi nhận biết cảm xúc" }));
    expect(screen.getByRole("dialog", { name: "Bé đang cảm thấy thế nào?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Vui vẻ" }));
    expect(screen.getByRole("status").textContent).toContain("Mình đã nhận ra cảm xúc vui vẻ");
    expect(screen.queryByText(/điểm/i)).toBeNull();
  });

  it("lets the class practise sounds, colours, matching and routines", () => {
    const { unmount } = mount("activities");

    fireEvent.click(screen.getByRole("button", { name: "Chơi nghe và chọn con vật" }));
    fireEvent.click(screen.getByRole("button", { name: "Mèo" }));
    expect(screen.getByRole("status").textContent).toContain("Đúng rồi, tiếng meo meo là của bạn mèo");
    unmount();

    mount("activities");
    fireEvent.click(screen.getByRole("button", { name: "Chơi phân loại màu" }));
    fireEvent.click(screen.getByRole("button", { name: "Màu đỏ" }));
    expect(screen.getByRole("status").textContent).toContain("Quả táo đã về đúng ngôi nhà màu đỏ");
    cleanup();

    mount("activities");
    fireEvent.click(screen.getByRole("button", { name: "Chơi tìm cặp giống nhau" }));
    fireEvent.click(screen.getByRole("button", { name: "Lật thẻ 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Lật thẻ 3" }));
    expect(screen.getByRole("status").textContent).toContain("Một cặp bạn giống nhau");
    expect(screen.getByLabelText("Ăn mừng câu trả lời đúng").textContent).toContain("Giỏi quá!");
    cleanup();

    mount("activities");
    fireEvent.click(screen.getByRole("button", { name: "Chơi sắp xếp thói quen" }));
    fireEvent.click(screen.getByRole("button", { name: "Rửa tay" }));
    expect(screen.getByRole("status").textContent).toContain("Rửa tay là việc đầu tiên");
  });

  it("celebrates a correct answer with a large visual moment and keeps wrong feedback gentle", () => {
    mount("activities");
    fireEvent.click(screen.getByRole("button", { name: "Chơi nghe và chọn con vật" }));

    fireEvent.click(screen.getByRole("button", { name: "Cá" }));
    expect(screen.queryByLabelText("Ăn mừng câu trả lời đúng")).toBeNull();
    expect(screen.getByRole("button", { name: "Cá" }).classList.contains("is-wrong")).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Mèo" }));
    expect(screen.getByLabelText("Ăn mừng câu trả lời đúng").textContent).toContain("Giỏi quá!");
    expect(screen.getByRole("button", { name: "Mèo" }).classList.contains("is-correct")).toBe(true);
  });

  it("adds three visual games for counting, matching shadows and sorting objects", () => {
    const { unmount } = mount("activities");
    fireEvent.click(screen.getByRole("button", { name: "Chơi Bé đếm thật tài" }));
    expect(screen.getByRole("dialog", { name: "Bé đếm thật tài" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "3" }));
    expect(screen.getByRole("status").textContent).toContain("Ba quả dâu");
    unmount();

    mount("activities");
    fireEvent.click(screen.getByRole("button", { name: "Chơi Tìm bóng của bạn" }));
    fireEvent.click(screen.getByRole("button", { name: "Bóng của Thỏ" }));
    expect(screen.getByRole("status").textContent).toContain("bạn thỏ");
    cleanup();

    mount("activities");
    fireEvent.click(screen.getByRole("button", { name: "Chơi Chiếc giỏ kỳ diệu" }));
    fireEvent.click(screen.getByRole("button", { name: "Giỏ trái cây" }));
    expect(screen.getByRole("status").textContent).toContain("đúng giỏ trái cây");
  });

  it("offers a presentation surface and an optional celebration sound", () => {
    mount("activities");
    fireEvent.click(screen.getByRole("button", { name: "Chơi nhận biết cảm xúc" }));
    const dialog = screen.getByRole("dialog", { name: "Bé đang cảm thấy thế nào?" });

    const sound = screen.getByRole("button", { name: "Bật âm thanh" });
    expect(sound.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(sound);
    expect(screen.getByRole("button", { name: "Tắt âm thanh" }).getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Trình chiếu toàn màn hình" }));
    expect(dialog.classList.contains("is-presenting")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Thu nhỏ trò chơi" }));
    expect(dialog.classList.contains("is-presenting")).toBe(false);
  });

  it("offers several printable sets instead of one repeated animal pack", () => {
    mount("printables");

    expect(screen.getByRole("heading", { name: "Thẻ cảm xúc" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Thẻ màu & hình" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Trình tự thói quen tốt" })).toBeTruthy();
  });

  it("uses printable watercolor artwork with clear Vietnamese labels instead of emoji cards", () => {
    mount("printables");

    fireEvent.click(screen.getByRole("button", { name: "Xem thẻ cảm xúc" }));
    expect(screen.getByRole("dialog", { name: "Thẻ cảm xúc" })).toBeTruthy();
    expect(screen.getAllByRole("img", { name: /^Tranh / })).toHaveLength(4);
    expect(screen.getByRole("img", { name: "Tranh Vui vẻ" }).getAttribute("src")).toContain("flashcards-emotions-v2.png");
    expect(screen.getByText("Bình tĩnh")).toBeTruthy();
    expect(screen.queryByText("😊")).toBeNull();
  });

  it("gives every printable pack its own matching illustrated thumbnail", () => {
    mount("printables");

    expect(screen.getByRole("img", { name: "Thẻ cảm xúc" }).getAttribute("src")).toContain("flashcards-emotions-v2.png");
    expect(screen.getByRole("img", { name: "Thẻ màu & hình" }).getAttribute("src")).toContain("flashcards-colors-shapes-v2.png");
    expect(screen.getByRole("img", { name: "Trình tự thói quen tốt" }).getAttribute("src")).toContain("flashcards-routines-v2.png");
    expect(screen.getByRole("img", { name: "Bộ thẻ động vật" }).getAttribute("src")).toContain("flashcards-animals-v2.png");
  });

  it("declares an A4 portrait print page for the printable-card promise", () => {
    const css = readFileSync("apps/web/components/preschool/preschool.css", "utf8");
    expect(css).toContain("size: A4 portrait");
  });

  it("keeps the screen preview compact without shrinking the A4 print layout", () => {
    const css = readFileSync("apps/web/components/preschool/preschool.css", "utf8");
    expect(css).toMatch(/\.ps-flashcards\s*\{[^}]*max-width:\s*600px/);
    expect(css).toMatch(/@media print[\s\S]*?\.ps-flashcards\s*\{[\s\S]*?max-width:\s*none/);
  });
});
