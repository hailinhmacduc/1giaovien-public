import { describe, expect, it } from "vitest";
import { latexToReadableText, stripLatexSyntax } from "../lib/derivatives/latex-readable.js";

describe("latexToReadableText", () => {
  it("công thức KaTeX dựng được nhưng parseLatex không đổi được thì ra chữ đọc hiểu", () => {
    // Ca THẬT đã xác nhận: `\overbrace` nằm ngoài tập parseLatex hỗ trợ.
    expect(latexToReadableText("\\overbrace{a+b}^{n}")).toBe("a+b^n");
  });

  it("phân số thành dấu gạch chéo, kể cả lồng nhau", () => {
    expect(latexToReadableText("\\frac{a}{b}")).toBe("a/b");
    expect(latexToReadableText("\\frac{\\frac{1}{2}}{3}")).toBe("1/2/3");
  });

  it("toán tử quen thuộc thành ký hiệu Unicode", () => {
    expect(latexToReadableText("3 \\times 4 \\le 12")).toBe("3 × 4 ≤ 12");
    expect(latexToReadableText("\\sqrt{16}")).toBe("√16");
    expect(latexToReadableText("x^2 + y_1")).toBe("x² + y₁");
  });

  it("`\\in` không bị thay nhầm bên trong `\\infty`", () => {
    expect(latexToReadableText("\\infty")).toBe("∞");
  });

  it("lệnh không hiểu bị bỏ CẢ TÊN, không để lọt chữ giáo viên không viết", () => {
    expect(latexToReadableText("\\binom{n}{k}")).toBe("nk");
    expect(latexToReadableText("\\unknowncmd{x}")).toBe("x");
  });

  it("bảo đảm cứng: không còn \\, { hay } trong kết quả", () => {
    for (const input of ["\\begin{matrix}a&b\\end{matrix}", "\\overbrace{a+b}^{n}", "\\text{Bài 3}", "\\left(\\frac{a}{b}\\right)"]) {
      const out = latexToReadableText(input);
      expect(out).not.toContain("\\");
      expect(out).not.toContain("{");
      expect(out).not.toContain("}");
    }
  });
});

describe("stripLatexSyntax", () => {
  it("là mạng an toàn dùng chung với chem-notation", () => {
    expect(stripLatexSyntax("X ->[\\Delta] Y^{2+}")).toBe("X ->[] Y^2+");
  });
});
