import { describe, expect, it } from "vitest";
import { parseLatex } from "../src/lesson-math/latex-to-math.js";
import { ommlToLatex } from "../src/lesson-math/omml-to-latex.js";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const realFormulas: string[] = JSON.parse(readFileSync(join(here, "fixtures/omml-bai-21.json"), "utf8"));

describe("parseLatex", () => {
  it("đọc phân số", () => {
    expect(parseLatex("\\frac{a}{b}")).toEqual({
      ok: true,
      nodes: [{ kind: "frac", num: [{ kind: "text", value: "a" }], den: [{ kind: "text", value: "b" }] }],
    });
  });

  it("đọc dãy tỉ số bằng nhau — dạng gặp nhiều nhất trong giáo án Toán 7", () => {
    const parsed = parseLatex("\\frac{a}{b}=\\frac{a+c}{b+d}");
    expect(parsed.ok).toBe(true);
    expect(parsed.nodes.map((n) => n.kind)).toEqual(["frac", "text", "frac"]);
  });

  it("đọc luỹ thừa và chỉ số, kể cả khi đi cùng nhau", () => {
    expect(parseLatex("x^{10}").nodes[0]).toMatchObject({ kind: "script", sup: [{ kind: "text", value: "10" }] });
    expect(parseLatex("a_1").nodes[0]).toMatchObject({ kind: "script", sub: [{ kind: "text", value: "1" }] });
    const both = parseLatex("a_1^2").nodes[0];
    expect(both).toMatchObject({ kind: "script" });
    expect(both && both.kind === "script" && both.sub && both.sup).toBeTruthy();
  });

  it("đọc căn có và không có bậc", () => {
    expect(parseLatex("\\sqrt{2}").nodes[0]).toMatchObject({ kind: "sqrt", degree: null });
    expect(parseLatex("\\sqrt[3]{8}").nodes[0]).toMatchObject({ kind: "sqrt", degree: [{ kind: "text", value: "3" }] });
  });

  it("đọc ngoặc \\left \\right", () => {
    const parsed = parseLatex("\\left(-3\\right)");
    expect(parsed.ok).toBe(true);
    expect(parsed.nodes[0]).toMatchObject({ kind: "delim", open: "(", close: ")" });
  });

  it("bỏ lớp vỏ \\text nhưng giữ chữ bên trong", () => {
    expect(parseLatex("\\text{Vậy}")).toEqual({ ok: true, nodes: [{ kind: "text", value: "Vậy", upright: true }] });
  });

  it("thiếu vế đóng thì báo không đọc nổi, không dựng ra file Word hỏng", () => {
    expect(parseLatex("\\left(-3").ok).toBe(false);
    expect(parseLatex("\\frac{a}{b").ok).toBe(false);
  });

  it("gặp lệnh chưa hỗ trợ thì báo không đọc nổi", () => {
    expect(parseLatex("\\foo{a}").ok).toBe(false);
    expect(parseLatex("\\begin{tabular}a\\end{tabular}").ok).toBe(false);
  });
});

describe("parseLatex — ký hiệu Toán, Lý, Hoá", () => {
  it("chữ Hy Lạp, toán tử, hàm viết đứng", () => {
    const parsed = parseLatex("\\Delta t \\le 2\\pi \\cdot \\sin\\alpha");
    expect(parsed.ok).toBe(true);
    expect(JSON.stringify(parsed.nodes)).toContain("Δ");
    expect(parsed.nodes).toContainEqual({ kind: "text", value: "sin", upright: true });
  });

  it("vectơ và gạch trên", () => {
    expect(parseLatex("\\overrightarrow{AB}").nodes[0]).toMatchObject({ kind: "accent", mode: "group", chr: "→" });
    expect(parseLatex("\\vec{F}").nodes[0]).toMatchObject({ kind: "accent", mode: "acc" });
    expect(parseLatex("\\overline{abc}").nodes[0]).toMatchObject({ kind: "accent", mode: "bar", position: "top" });
  });

  it("phương trình phản ứng có điều kiện", () => {
    const parsed = parseLatex("2\\mathrm{KMnO_4}\\xrightarrow{t^{\\circ}}\\mathrm{K_2MnO_4}+\\mathrm{O_2}\\uparrow");
    expect(parsed.ok).toBe(true);
    expect(parsed.nodes.some((node) => node.kind === "arrow")).toBe(true);
    expect(JSON.stringify(parsed.nodes)).toContain("↑");
  });

  it("hệ phương trình và ma trận", () => {
    const system = parseLatex("\\begin{cases}x+y=5\\\\x-y=1\\end{cases}");
    expect(system.ok).toBe(true);
    expect(system.nodes[0]).toMatchObject({ kind: "matrix", env: "cases" });
    expect(system.nodes[0]!.kind === "matrix" && system.nodes[0]!.rows.length).toBe(2);
    const matrix = parseLatex("\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}");
    expect(matrix.ok).toBe(true);
    expect(matrix.nodes[0]!.kind === "matrix" && matrix.nodes[0]!.rows.map((row) => row.length)).toEqual([2, 2]);
  });

  it("tập số và đơn vị", () => {
    expect(parseLatex("x\\in\\mathbb{R}").ok).toBe(true);
    expect(JSON.stringify(parseLatex("v=10\\,\\mathrm{m/s}").nodes)).toContain("m/s");
  });
});

describe("vòng tròn OMML → LaTeX → cây công thức", () => {
  it("cả 62 công thức của giáo án thật đi trọn vòng, không cái nào rơi", () => {
    const broken = realFormulas
      .map((xml) => ommlToLatex(xml).latex)
      .filter((latex) => latex && !parseLatex(latex).ok);
    expect(broken).toEqual([]);
  });
});

describe("latexNodesToOmml — công thức Word đọc ngược lại được", () => {
  const formulas = [
    "\\frac{a+c}{b+d}=\\sqrt[3]{x^{2}}",
    "\\overrightarrow{AB}+\\vec{F}=\\overline{x}",
    "\\begin{cases}x+y=5\\\\x-y=1\\end{cases}",
    "\\left(\\frac{1}{2}\\right)^{n}\\le\\pi",
    "2\\mathrm{KMnO_4}\\xrightarrow{t^{\\circ}}\\mathrm{K_2MnO_4}+\\mathrm{O_2}\\uparrow",
    "\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}",
  ];

  it("dựng OMML hợp lệ mà bộ đọc OMML của chính ta hiểu lại được", async () => {
    const { latexNodesToOmml } = await import("../src/lesson-math/latex-to-omml.js");
    for (const latex of formulas) {
      const parsed = parseLatex(latex);
      expect(parsed.ok, latex).toBe(true);
      const xml = latexNodesToOmml(parsed.nodes);
      expect(xml.startsWith("<m:oMath>") && xml.endsWith("</m:oMath>"), latex).toBe(true);
      // Cân thẻ: mỗi thẻ mở có thẻ đóng tương ứng.
      const opens = (xml.match(/<m:[a-zA-Z]+(?:\s[^>]*)?(?<!\/)>/g) ?? []).length;
      const closes = (xml.match(/<\/m:[a-zA-Z]+>/g) ?? []).length;
      expect(opens, latex).toBe(closes);
      expect(ommlToLatex(xml).latex, latex).not.toBe("");
    }
  });
});
