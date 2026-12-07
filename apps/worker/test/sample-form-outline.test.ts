import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { materializeLessonFormDraft } from "@soanday/ai-contracts";
import {
  buildFallbackFormDraft,
  extractSampleFormOutline,
  parseDocxBody,
  parseDocxStyles,
  SampleFormOutlineError,
  type SampleMathSource,
} from "../src/materials/sample-form-outline.js";

/** Một phân số đúng như Word ghi ra, dùng lại cho các test công thức. */
function frac(num: string, den: string) {
  return `<m:oMath><m:f><m:fPr><m:ctrlPr/></m:fPr><m:num><m:r><m:t>${num}</m:t></m:r></m:num>` +
    `<m:den><m:r><m:t>${den}</m:t></m:r></m:den></m:f></m:oMath>`;
}

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const STYLES = `<?xml version="1.0"?><w:styles xmlns:w="w">
  <w:style w:type="paragraph" w:styleId="u1"><w:name w:val="heading 1"/><w:rPr><w:b/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
</w:styles>`;

function p(text: string, options: { style?: string; bold?: boolean; numbered?: boolean } = {}) {
  const pPr = options.style || options.numbered
    ? `<w:pPr>${options.style ? `<w:pStyle w:val="${options.style}"/>` : ""}${options.numbered ? `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="3"/></w:numPr>` : ""}<w:rPr><w:b/></w:rPr></w:pPr>`
    : "";
  const rPr = options.bold ? "<w:rPr><w:b/><w:bCs/></w:rPr>" : "";
  return `<w:p>${pPr}<w:r>${rPr}<w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
}

function cell(text: string) {
  return `<w:tc><w:tcPr/>${p(text)}</w:tc>`;
}

const DOCUMENT = `<?xml version="1.0"?><w:document xmlns:w="w" xmlns:mc="mc"><w:body>
  ${p("CỘNG HOÀ XÃ HỘI CHỦ NGHĨA VIỆT NAM", { bold: true })}
  ${p("Tên bài dạy: Tia số &amp; số liền trước")}
  ${p("I. MỤC TIÊU", { style: "u1" })}
  ${p("Về kiến thức", { numbered: true })}
  ${p("Học sinh nhận biết được tia số.")}
  <w:p><w:r><mc:AlternateContent><mc:Choice><w:t>Hộp chữ</w:t></mc:Choice><mc:Fallback><w:t>Hộp chữ</w:t></mc:Fallback></mc:AlternateContent></w:r></w:p>
  <w:tbl><w:tblPr/>
    <w:tr>${cell("Hoạt động của GV")}${cell("Hoạt động của HS")}</w:tr>
    <w:tr>${cell("Giao nhiệm vụ")}${cell("Thực hiện")}</w:tr>
  </w:tbl>
  <w:p/>
</w:body></w:document>`;

async function buildDocx(documentXml = DOCUMENT) {
  const zip = new JSZip();
  zip.file("word/document.xml", documentXml);
  zip.file("word/styles.xml", STYLES);
  return zip.generateAsync({ type: "nodebuffer" });
}

describe("sample form outline (docx)", () => {
  it("keeps headings, numbering, bold, tables and drops AlternateContent fallbacks", async () => {
    const { outline } = await extractSampleFormOutline(await buildDocx(), DOCX_MIME);
    expect(outline.split("\n")).toEqual([
      "#0 [B] CỘNG HOÀ XÃ HỘI CHỦ NGHĨA VIỆT NAM",
      "#1 Tên bài dạy: Tia số & số liền trước",
      "#2 [H1] I. MỤC TIÊU",
      "#3 [L1] Về kiến thức",
      "#4 Học sinh nhận biết được tia số.",
      "#5 Hộp chữ",
      "#6 [TABLE rows=2 cols=2]",
      "| Hoạt động của GV | Hoạt động của HS |",
      "| Giao nhiệm vụ | Thực hiện |",
      "[/TABLE]",
    ]);
  });

  it("reads heading levels from style names and outline levels", () => {
    const styles = parseDocxStyles(`<w:style w:styleId="Heading2"><w:name w:val="Heading 2"/></w:style><w:style w:styleId="x"><w:name w:val="Tiêu đề riêng"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style>`);
    expect(styles.get("Heading2")?.headingLevel).toBe(2);
    expect(styles.get("x")?.headingLevel).toBe(1);
    const entries = parseDocxBody(`${p("A", { style: "Heading2" })}${p("B", { style: "x" })}`, styles);
    expect(entries).toEqual([{ kind: "para", text: "A", tag: "H2" }, { kind: "para", text: "B", tag: "H1" }]);
  });

  it("rejects files that are not a docx and empty documents", async () => {
    await expect(extractSampleFormOutline(Buffer.from("not a zip"), DOCX_MIME)).rejects.toMatchObject({ code: "unsupported_file" });
    await expect(extractSampleFormOutline(await buildDocx("<w:document><w:body><w:p/></w:body></w:document>"), DOCX_MIME))
      .rejects.toBeInstanceOf(SampleFormOutlineError);
    await expect(extractSampleFormOutline(Buffer.from("x"), "text/plain")).rejects.toMatchObject({ code: "unsupported_file" });
  });
});

describe("fallback form draft", () => {
  it("turns the extracted sample into a form that keeps its content", async () => {
    const { entries } = await extractSampleFormOutline(await buildDocx(), DOCX_MIME);
    const draft = buildFallbackFormDraft(entries, "Mẫu tổ Toán.docx");
    expect(draft.name).toBe("Mẫu tổ Toán");
    const form = materializeLessonFormDraft(draft, { fallbackName: "x", document: entries });
    expect(form.ok).toBe(true);
    if (!form.ok) return;
    const kinds = form.value.nodes.map((node) => node.kind === "section" ? `section:${node.title}` : node.kind === "field" ? `field:${node.bind}` : node.kind);
    expect(kinds).toEqual(["field:title", "section:I. MỤC TIÊU", "section:Về kiến thức"]);
    const title = form.value.nodes[0]!;
    expect(title.kind === "field" && title.value).toBe("Tia số & số liền trước");
    const knowledge = form.value.nodes[2]!;
    if (knowledge.kind !== "section") throw new Error("shape");
    const [body, table] = knowledge.children;
    expect(body!.kind === "field" && body!.value).toBe("Học sinh nhận biết được tia số.\nHộp chữ");
    expect(table!.kind === "table" && table!.rows.map((row) => row.cells)).toEqual([["Giao nhiệm vụ", "Thực hiện"]]);
  });

  it("splits PDF-style plain lines on roman/numbered headings", () => {
    const entries = ["I. MỤC TIÊU", "1. Kiến thức", "Nội dung mẫu", "II. THIẾT BỊ", "Môn học: Toán"].map((text) => ({ kind: "para" as const, text, tag: null }));
    const form = materializeLessonFormDraft(buildFallbackFormDraft(entries, "a.pdf"), { fallbackName: "a", document: entries });
    expect(form.ok).toBe(true);
    if (!form.ok) return;
    expect(form.value.nodes.map((node) => node.kind === "section" ? node.title : node.kind)).toEqual(["I. MỤC TIÊU", "1. Kiến thức", "II. THIẾT BỊ"]);
    const knowledge = form.value.nodes[1]!;
    expect(knowledge.kind === "section" && knowledge.children[0]!.kind === "field" && (knowledge.children[0] as { value: string }).value).toBe("Nội dung mẫu");
  });
});

describe("detectSampleLessonInfo", () => {
  it("reads môn and lớp from explicit info lines only", async () => {
    const { detectSampleLessonInfo } = await import("../src/materials/sample-form-outline.js");
    expect(detectSampleLessonInfo("#0 [B] KẾ HOẠCH BÀI DẠY\n#1 Tên bài dạy: Dãy tỉ số bằng nhau\n#2 Môn học: Toán; Lớp: 6\n#3 Thời gian thực hiện: 2 tiết"))
      .toEqual({ subject: "Toán", grade: 6, title: "Dãy tỉ số bằng nhau", periods: 2 });
    expect(detectSampleLessonInfo("| Môn: Ngữ văn - Lớp 7 |\n#4 [H1] BÀI 21. TÍNH CHẤT CỦA DÃY TỈ SỐ BẰNG NHAU (2 tiết)"))
      .toEqual({ subject: "Ngữ văn", grade: 7, title: "BÀI 21. TÍNH CHẤT CỦA DÃY TỈ SỐ BẰNG NHAU", periods: 2 });
    expect(detectSampleLessonInfo("I. MỤC TIÊU\nHọc sinh lớp học nhóm")).toEqual({ subject: null, grade: null, title: null, periods: null });
  });
});

describe("công thức toán và hình trong giáo án", () => {
  it("giữ công thức lại trong câu thay vì để câu cụt mất một vế", () => {
    const xml = `<w:document xmlns:w="w"><w:body><w:p><w:r><w:t xml:space="preserve">Cho tỉ lệ thức: </w:t></w:r>${frac("a", "b")}<w:r><w:t>.</w:t></w:r></w:p></w:body></w:document>`;
    const entries = parseDocxBody(xml);
    expect(entries).toEqual([{ kind: "para", text: "Cho tỉ lệ thức: \\(\\frac{a}{b}\\).", tag: null }]);
  });

  it("đọc được công thức đứng riêng giữa hai đoạn văn", () => {
    const xml = `<w:document xmlns:w="w"><w:body><w:p>${frac("a+c", "b+d")}</w:p></w:body></w:document>`;
    expect(parseDocxBody(xml)[0]).toEqual({ kind: "para", text: "\\(\\frac{a+c}{b+d}\\)", tag: null });
  });

  it("giữ công thức nằm trong ô bảng — tiến trình dạy học nào cũng là bảng", () => {
    const xml = `<w:document xmlns:w="w"><w:body><w:tbl><w:tr><w:tc><w:p><w:r><w:t xml:space="preserve">Suy ra </w:t></w:r>${frac("x", "2")}</w:p></w:tc></w:tr></w:tbl></w:body></w:document>`;
    expect(parseDocxBody(xml)).toEqual([{ kind: "table", rows: [["Suy ra \\(\\frac{x}{2}\\)"]] }]);
  });

  it("giữ bản OMML gốc để lúc xuất Word ghi trả nguyên văn", () => {
    const sources = new Map<string, SampleMathSource>();
    const xml = `<w:document xmlns:w="w"><w:body><w:p>${frac("a", "b")}</w:p></w:body></w:document>`;
    parseDocxBody(xml, new Map(), sources);
    const stored = sources.get("\\frac{a}{b}");
    expect(stored?.locked).toBe(false);
    expect(stored?.omml).toBe(frac("a", "b"));
  });

  it("ghi tên tệp ảnh và kích thước để trình soạn hiện đúng bức tranh", () => {
    const xml = `<w:document xmlns:w="w"><w:body><w:p><w:r><w:t xml:space="preserve">Bài toán </w:t></w:r><w:r><w:drawing><wp:inline><wp:extent cx="1499190" cy="1454864"/><a:blip r:embed="rId7"/></wp:inline></w:drawing></w:r></w:p></w:body></w:document>`;
    expect(parseDocxBody(xml, new Map(), undefined, new Map([["rId7", "image1.jpeg"]]))[0]).toEqual({ kind: "para", text: "Bài toán [hình:image1.jpeg:157x153]", tag: null });
  });

  it("để lại dấu chỗ có hình thay vì nuốt mất", () => {
    const xml = `<w:document xmlns:w="w"><w:body><w:p><w:r><w:t xml:space="preserve">Bài toán mở đầu </w:t></w:r><w:r><w:drawing><wp:inline><a:blip r:embed="rId7"/></wp:inline></w:drawing></w:r></w:p></w:body></w:document>`;
    expect(parseDocxBody(xml)[0]).toEqual({ kind: "para", text: "Bài toán mở đầu [hình]", tag: null });
  });

  it("không nhặt nhầm chữ bên trong công thức thành văn bản thường", () => {
    const xml = `<w:document xmlns:w="w"><w:body><w:p>${frac("1", "2")}</w:p></w:body></w:document>`;
    const text = parseDocxBody(xml)[0];
    expect(text && text.kind === "para" ? text.text : "").toBe("\\(\\frac{1}{2}\\)");
  });
});
