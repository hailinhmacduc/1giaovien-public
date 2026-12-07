import { describe, expect, it } from "vitest";
import { convertCeToDisplayText } from "../lib/derivatives/chem-notation.js";

describe("convertCeToDisplayText", () => {
  it("chuyển phản ứng hoá học sang ký hiệu Unicode", () => {
    expect(convertCeToDisplayText("\\ce{2H2 + O2 -> 2H2O}")).toBe("2H₂ + O₂ → 2H₂O");
  });

  it("chuyển chỉ số dưới của công thức phân tử", () => {
    expect(convertCeToDisplayText("\\ce{H2SO4}")).toBe("H₂SO₄");
  });

  it("chỉ số dưới sau dấu ngoặc đóng", () => {
    expect(convertCeToDisplayText("\\ce{Ca(OH)2}")).toBe("Ca(OH)₂");
  });

  it("chuyển điện tích thành số mũ", () => {
    expect(convertCeToDisplayText("\\ce{SO4^2-}")).toBe("SO₄²⁻");
  });

  it("mũi tên cân bằng hai chiều", () => {
    expect(convertCeToDisplayText("\\ce{N2 + 3H2 <=> 2NH3}")).toBe("N₂ + 3H₂ ⇌ 2NH₃");
  });

  it("cấu trúc chưa xử lý vẫn không để lọt \\ce, { hay }", () => {
    const result = convertCeToDisplayText("\\ce{X ->[\\Delta] Y^{2+}}");
    expect(result).not.toBeNull();
    expect(result).not.toContain("\\ce");
    expect(result).not.toContain("{");
    expect(result).not.toContain("}");
    expect(result).not.toContain("\\");
  });

  it("không phải \\ce{...} thì trả về null để dùng đường parseLatex bình thường", () => {
    expect(convertCeToDisplayText("\\frac{a}{b}")).toBeNull();
  });

  it("\\ce{...} lệch ngoặc thì trả về null thay vì đoán bừa", () => {
    expect(convertCeToDisplayText("\\ce{H2O")).toBeNull();
  });
});
