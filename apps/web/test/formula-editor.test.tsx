// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import katex from "katex";
import { parseLatex } from "@soanday/domain/src/lesson-math/latex-to-math.js";
import { FormulaTextarea } from "../components/math/formula-textarea.js";
import {
  FORMULA_PALETTES,
  insertFormula,
  normalizeFormulaLatex,
  replaceFormulaAt,
  templatePreview,
} from "../components/math/formula-utils.js";

// Trong jsdom không dựng được MathLive: khung soạn phải tự lui về bảng mẫu + mã LaTeX.
vi.mock("mathlive", () => { throw new Error("no custom elements in jsdom"); });

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("formula-utils", () => {
  it("chèn công thức đúng vị trí con trỏ", () => {
    expect(insertFormula("Cho  là số", 4, 4, "x^2")).toEqual({ value: "Cho \\(x^2\\) là số", caret: 11 });
  });

  it("thay hoặc xoá đúng công thức thứ n", () => {
    const text = "\\(a\\) và \\(b\\) và \\(c\\)";
    expect(replaceFormulaAt(text, 1, "\\frac{1}{2}")).toBe("\\(a\\) và \\(\\frac{1}{2}\\) và \\(c\\)");
    expect(replaceFormulaAt(text, 2, "")).toBe("\\(a\\) và \\(b\\) và ");
  });

  it("làm sạch mã MathLive để KaTeX và Word đọc được", () => {
    expect(normalizeFormulaLatex("\\mleft(x\\mright)+\\placeholder{}")).toBe("\\left(x\\right)+");
    expect(normalizeFormulaLatex("30\\degree")).toBe("30^{\\circ}");
  });

  it("mọi mẫu Toán — Lý — Hoá đều hiển thị được và xuất ra công thức Word được", () => {
    const broken: string[] = [];
    for (const palette of FORMULA_PALETTES) {
      for (const group of palette.groups) {
        for (const item of group.items) {
          try {
            katex.renderToString(templatePreview(item.latex), { throwOnError: true });
          } catch {
            broken.push(`${palette.label}/${item.label}: hiển thị`);
          }
          const filled = item.latex.replace(/#\?/g, "x");
          if (!parseLatex(`a ${filled} b`).ok) broken.push(`${palette.label}/${item.label}: xuất Word`);
        }
      }
    }
    expect(broken).toEqual([]);
  });
});

describe("FormulaTextarea", () => {
  it("chèn công thức từ bảng mẫu vào ô soạn", async () => {
    const onValueChange = vi.fn();
    render(<FormulaTextarea label="Nội dung" value="Tính " onValueChange={onValueChange} />);
    fireEvent.click(screen.getByRole("button", { name: /Công thức/ }));
    expect(await screen.findByText(/Chưa mở được khung soạn trực quan/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Mẫu: Phân số" }));
    const code = screen.getByLabelText("Mã LaTeX của công thức") as HTMLTextAreaElement;
    expect(code.value).toBe("\\frac{}{}");
    fireEvent.change(code, { target: { value: "\\frac{1}{2}" } });
    fireEvent.click(screen.getByRole("button", { name: "Chèn công thức" }));
    expect(onValueChange).toHaveBeenCalledWith("Tính \\(\\frac{1}{2}\\)");
  });

  it("bấm vào công thức đã có để sửa, giữ nguyên chữ xung quanh", async () => {
    const onValueChange = vi.fn();
    render(<FormulaTextarea label="Nội dung" value={"Ta có \\(x^2\\) và \\(\\sqrt{2}\\)."} onValueChange={onValueChange} />);
    // Ô gõ vẫn nhận nhãn như cũ.
    expect((screen.getByLabelText("Nội dung") as HTMLTextAreaElement).value).toContain("\\(x^2\\)");
    fireEvent.click(screen.getByRole("button", { name: "Sửa công thức 2" }));
    const code = (await screen.findByLabelText("Mã LaTeX của công thức")) as HTMLTextAreaElement;
    expect(code.value).toBe("\\sqrt{2}");
    fireEvent.change(code, { target: { value: "\\sqrt{3}" } });
    fireEvent.click(screen.getByRole("button", { name: "Cập nhật" }));
    expect(onValueChange).toHaveBeenCalledWith("Ta có \\(x^2\\) và \\(\\sqrt{3}\\).");
  });

  it("chế độ văn bản: hiện công thức đã dựng, bấm vào chữ mới ra ô gõ", () => {
    render(<FormulaTextarea aria-label="Ví dụ" value={"Cho \\(\\frac{a}{b}\\)"} onValueChange={vi.fn()} renderWhenIdle />);
    expect(screen.queryByRole("textbox", { name: "Ví dụ" })).toBeNull();
    fireEvent.click(screen.getByRole("group", { name: /Ví dụ/ }));
    expect(screen.getByRole("textbox", { name: "Ví dụ" })).toBeTruthy();
  });
});
