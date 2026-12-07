import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { extractOmmlBlocks, ommlToLatex } from "../src/lesson-math/omml-to-latex.js";

const here = dirname(fileURLToPath(import.meta.url));

/**
 * Bộ mẫu lấy từ chính giáo án "Bài 21 — Tính chất của dãy tỉ số bằng nhau" của
 * một giáo viên Toán THCS: 62 công thức khác nhau, đã bỏ các thẻ định dạng cho
 * gọn nhưng giữ nguyên cấu trúc toán.
 */
const realFormulas: string[] = JSON.parse(readFileSync(join(here, "fixtures/omml-bai-21.json"), "utf8"));

describe("ommlToLatex", () => {
  it("đọc được cả 62 công thức của một giáo án Toán thật, không bỏ sót thẻ nào", () => {
    const failures = realFormulas
      .map((xml, index) => ({ index, ...ommlToLatex(xml) }))
      .filter((result) => result.locked);
    expect(failures).toEqual([]);
  });

  it("dựng lại phân số đúng dạng", () => {
    const xml = realFormulas.find((f) => f.includes("<m:t>1</m:t>") && f.includes("<m:t>2</m:t>"))!;
    expect(ommlToLatex(xml).latex.startsWith("\\frac{1}{2}")).toBe(true);
  });

  it("giữ nguyên đẳng thức viết trong một run", () => {
    expect(ommlToLatex("<m:oMath><m:r><m:t>a+b=10</m:t></m:r></m:oMath>").latex).toBe("a+b=10");
  });

  it("dựng dãy tỉ số bằng nhau nhiều phân số nối nhau", () => {
    const xml =
      "<m:oMath><m:f><m:num><m:r><m:t>a</m:t></m:r></m:num><m:den><m:r><m:t>b</m:t></m:r></m:den></m:f>" +
      "<m:r><m:t>=</m:t></m:r>" +
      "<m:f><m:num><m:r><m:t>a+c</m:t></m:r></m:num><m:den><m:r><m:t>b+d</m:t></m:r></m:den></m:f></m:oMath>";
    expect(ommlToLatex(xml).latex).toBe("\\frac{a}{b}=\\frac{a+c}{b+d}");
  });

  it("dựng ngoặc theo đúng ký tự Word ghi", () => {
    const xml =
      '<m:oMath><m:d><m:dPr><m:begChr m:val="("/><m:endChr m:val=")"/></m:dPr>' +
      "<m:e><m:r><m:t>-3</m:t></m:r></m:e></m:d></m:oMath>";
    expect(ommlToLatex(xml).latex).toBe("\\left(-3\\right)");
  });

  it("dựng luỹ thừa, chỉ số dưới và căn", () => {
    const sup = "<m:oMath><m:sSup><m:e><m:r><m:t>x</m:t></m:r></m:e><m:sup><m:r><m:t>10</m:t></m:r></m:sup></m:sSup></m:oMath>";
    expect(ommlToLatex(sup).latex).toBe("x^{10}");

    const sub = "<m:oMath><m:sSub><m:e><m:r><m:t>a</m:t></m:r></m:e><m:sub><m:r><m:t>1</m:t></m:r></m:sub></m:sSub></m:oMath>";
    expect(ommlToLatex(sub).latex).toBe("a_1");

    const rad = "<m:oMath><m:rad><m:deg><m:r><m:t>3</m:t></m:r></m:deg><m:e><m:r><m:t>8</m:t></m:r></m:e></m:rad></m:oMath>";
    expect(ommlToLatex(rad).latex).toBe("\\sqrt[3]{8}");
  });

  it("bọc chữ tiếng Việt trong \\text để KaTeX không tách từng con chữ", () => {
    const xml = "<m:oMath><m:r><m:t>Vậy</m:t></m:r></m:oMath>";
    expect(ommlToLatex(xml).latex).toBe("\\text{Vậy}");
  });

  it("thoát ký tự đặc biệt của LaTeX thay vì sinh ra lệnh lạ", () => {
    const xml = "<m:oMath><m:r><m:t>50%</m:t></m:r></m:oMath>";
    expect(ommlToLatex(xml).latex).toBe("50\\%");
  });

  it("khoá công thức lại khi gặp cấu trúc chưa hỗ trợ, không âm thầm cắt bớt", () => {
    const xml = "<m:oMath><m:groupChr><m:e><m:r><m:t>x</m:t></m:r></m:e></m:groupChr></m:oMath>";
    const result = ommlToLatex(xml);
    expect(result.locked).toBe(true);
    expect(result.unsupported).toContain("m:groupChr");
  });

  it("coi công thức rỗng là khoá, để chỗ gọi giữ bản gốc", () => {
    expect(ommlToLatex("<m:oMath></m:oMath>").locked).toBe(true);
  });
});

describe("extractOmmlBlocks", () => {
  it("tách từng khối công thức, giữ nguyên văn để xuất lại Word không sai byte nào", () => {
    const xml = `<w:p>${realFormulas[0]}<w:r><w:t>và</w:t></w:r>${realFormulas[1]}</w:p>`;
    const blocks = extractOmmlBlocks(xml);
    expect(blocks).toEqual([realFormulas[0], realFormulas[1]]);
  });
});
