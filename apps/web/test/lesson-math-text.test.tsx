// @vitest-environment jsdom
import React from "react";
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { LessonMediaContext, MathText, hasMath, splitMath } from "../components/editor/math-text.js";

describe("splitMath", () => {
  it("tách công thức ra khỏi câu, giữ nguyên thứ tự chữ trước và sau", () => {
    expect(splitMath("Cho tỉ lệ thức: \\(\\frac{a}{b}\\).")).toEqual([
      { kind: "text", value: "Cho tỉ lệ thức: " },
      { kind: "math", value: "\\frac{a}{b}" },
      { kind: "text", value: "." },
    ]);
  });

  it("đọc được nhiều công thức trong một câu", () => {
    const parts = splitMath("\\(x=8\\); \\(y=12\\)");
    expect(parts.filter((p) => p.kind === "math").map((p) => p.value)).toEqual(["x=8", "y=12"]);
  });

  it("câu không có công thức thì trả về đúng một mẩu chữ", () => {
    expect(splitMath("Học sinh làm việc nhóm.")).toEqual([{ kind: "text", value: "Học sinh làm việc nhóm." }]);
  });

  it("hasMath nhận ra câu nào cần dựng công thức", () => {
    expect(hasMath("Suy ra \\(a=4\\)")).toBe(true);
    expect(hasMath("Suy ra a = 4")).toBe(false);
  });
});

describe("MathText", () => {
  it("dựng công thức thành ký hiệu toán, không để lộ chuỗi LaTeX", () => {
    // Ngoặc nhọn là bắt buộc: chuỗi viết thẳng trong thuộc tính JSX không xử
    // lý ký tự thoát, nên value="\\(" sẽ là hai dấu gạch chéo chứ không phải một.
    const { container } = render(<MathText value={"Cho \\(\\frac{a}{b}\\) bất kỳ"} />);
    expect(container.querySelector(".katex")).not.toBeNull();
    expect(container.textContent).toContain("Cho");
    expect(container.textContent).toContain("bất kỳ");
    expect(container.textContent).not.toContain("\\frac");
  });

  it("công thức sai cú pháp thì hiện nguyên chuỗi, không làm trắng màn soạn bài", () => {
    render(<MathText value={"Hỏng: \\(\\frac{a\\)"} />);
    expect(screen.getByTitle("Công thức chưa hợp lệ").textContent).toBe("\\frac{a");
  });
});

describe("hình trong giáo án", () => {
  it("hiện ảnh từ file gốc của form, dấu cũ thì hiện ô đánh dấu", () => {
    const { container } = render(
      <LessonMediaContext.Provider value={{ formId: "07ae95bf-8def-439d-b58d-4b4720220a1e" }}>
        <MathText value="Bài toán [hình:image1.jpeg:157x153] rồi [hình]" />
      </LessonMediaContext.Provider>,
    );
    const image = container.querySelector("img")!;
    expect(image.getAttribute("src")).toBe("/api/lesson-forms/07ae95bf-8def-439d-b58d-4b4720220a1e/media/image1.jpeg");
    expect(image.getAttribute("width")).toBe("157");
    expect(screen.getByTitle("Hình trong file gốc chưa hiện được")).toBeTruthy();
  });
});
