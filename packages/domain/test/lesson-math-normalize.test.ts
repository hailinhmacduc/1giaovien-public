import { describe, expect, it } from "vitest";
import { collectMathSegments, hasUnbalancedMath, normalizeMathDelimiters } from "../src/lesson-math/normalize.js";

describe("normalizeMathDelimiters", () => {
  it("đổi $…$ và \\[…\\] thành \\(…\\)", () => {
    expect(normalizeMathDelimiters("Ta có $a+b$ và \\[x^2\\] rồi")).toBe("Ta có \\(a+b\\) và \\(x^2\\) rồi");
  });

  it("giữ nguyên \\(…\\) có sẵn và không đụng tới tiền tệ", () => {
    expect(normalizeMathDelimiters("Giá 50$ cho \\(y=2x\\)")).toBe("Giá 50$ cho \\(y=2x\\)");
  });

  it("ghép lại công thức bị xuống dòng giữa delimiter", () => {
    expect(normalizeMathDelimiters("\\(\\frac{1}\n{2}\\)")).toBe("\\(\\frac{1} {2}\\)");
  });

  it("đổi hai công thức $…$ dính nhau mà không khoảng trắng", () => {
    expect(normalizeMathDelimiters("$a+b$$c+d$")).toBe("\\(a+b\\)\\(c+d\\)");
  });

  it("đổi $$…$$ (display math) và giữ tiền tệ", () => {
    expect(normalizeMathDelimiters("Tính $$x^2 + y^2$$, giá 50$")).toBe("Tính \\(x^2 + y^2\\), giá 50$");
  });

  it("không dán công thức qua xuống dòng", () => {
    expect(normalizeMathDelimiters("line1 $a+b\nline2 c+d$")).toBe("line1 $a+b\nline2 c+d$");
  });
});

describe("collectMathSegments", () => {
  it("trả về LaTeX bên trong từng công thức", () => {
    expect(collectMathSegments("\\(a+b\\) và \\(\\frac{1}{2}\\)")).toEqual(["a+b", "\\frac{1}{2}"]);
  });
});

describe("hasUnbalancedMath", () => {
  it("bắt delimiter mở mà không đóng", () => {
    expect(hasUnbalancedMath("Kết quả \\(a+b")).toBe(true);
    expect(hasUnbalancedMath("Kết quả \\(a+b\\)")).toBe(false);
  });
});
