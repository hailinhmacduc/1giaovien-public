import { describe, it, expect } from "vitest";
import JSZip from "jszip";
import type { DocumentModel } from "@soanday/domain";
import { buildDocxBuffer } from "../src/jobs/render-docx.js";

// A .docx is a zip archive: the first 4 bytes are always the PK zip
// signature, regardless of its contents.
const PK_ZIP_SIGNATURE = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

describe("buildDocxBuffer (v2 blocks)", () => {
  it("renders a subheading and a list block without throwing, producing a real .docx buffer", async () => {
    const model: DocumentModel = {
      headerLines: ["Môn học: Toán", "Lớp: 3"],
      sections: [
        {
          heading: "I. MỤC TIÊU",
          blocks: [
            { kind: "subheading", text: "1. Về kiến thức" },
            { kind: "list", items: ["Nhận biết số tự nhiên", "So sánh các số"] },
          ],
        },
      ],
    };

    const buffer = await buildDocxBuffer(model);

    expect(Buffer.isBuffer(buffer)).toBe(true);
    expect(buffer.subarray(0, 4)).toEqual(PK_ZIP_SIGNATURE);
  });
});

/** Đọc `word/document.xml` trong file .docx vừa dựng. */
async function documentXml(model: DocumentModel): Promise<string> {
  const zip = await JSZip.loadAsync(await buildDocxBuffer(model));
  return zip.file("word/document.xml")!.async("string");
}

describe("công thức toán khi xuất Word", () => {
  it("dựng thành công thức Word thật, không ghi chuỗi LaTeX ra giữa bài", async () => {
    const xml = await documentXml({
      headerLines: [],
      sections: [{ heading: "II. TIẾN TRÌNH", blocks: [{ kind: "paragraph", text: "Cho tỉ lệ thức: \\(\\frac{a}{b}\\)." }] }],
    });

    expect(xml).toContain("<m:oMath>");
    expect(xml).toContain("<m:f>");
    // Tử và mẫu phải nằm đúng chỗ, chứ không phải "a" với "b" trôi thành chữ thường.
    expect(xml).toMatch(/<m:num>.*?<m:t[^>]*>a<\/m:t>.*?<\/m:num>/s);
    expect(xml).toMatch(/<m:den>.*?<m:t[^>]*>b<\/m:t>.*?<\/m:den>/s);
    expect(xml).toContain("Cho tỉ lệ thức: ");
    expect(xml).not.toContain("\\frac");
  });

  it("giữ công thức trong ô bảng — tiến trình dạy học nào cũng là bảng", async () => {
    const xml = await documentXml({
      headerLines: [],
      sections: [{ heading: "", blocks: [{ kind: "grid", header: ["Nội dung"], rows: [["Suy ra \\(x^{2}\\)"]] }] }],
    });
    expect(xml).toContain("<m:sSup>");
    expect(xml).not.toContain("x^{2}");
  });

  it("công thức không đọc nổi thì ghi lại nguyên chuỗi chứ không làm hỏng file", async () => {
    const xml = await documentXml({
      headerLines: [],
      sections: [{ heading: "", blocks: [{ kind: "paragraph", text: "Hỏng \\(\\foo{a}\\) rồi" }] }],
    });
    expect(xml).toContain("Hỏng ");
    expect(xml).toContain("rồi");
    expect(xml).toContain("\\foo{a}");
  });

  it("nhúng lại tranh từ file gốc vào bản xuất Word, thiếu ảnh thì ghi [hình]", async () => {
    // PNG 1×1 điểm ảnh.
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    const model: DocumentModel = {
      headerLines: [],
      sections: [{ heading: "", blocks: [{ kind: "paragraph", text: "Bài toán [hình:image1.png:157x153] và [hình:mat.png:10x10]" }] }],
    };
    const buffer = await buildDocxBuffer(model, new Map([["image1.png", { type: "png" as const, data: png }]]));
    const zip = await JSZip.loadAsync(buffer);
    expect(Object.keys(zip.files).some((name) => name.startsWith("word/media/"))).toBe(true);
    const documentXml = await zip.file("word/document.xml")!.async("string");
    expect(documentXml).toContain("[hình]");
    expect(documentXml).not.toContain("image1.png:157x153");
  });
});


describe("buildDocxBuffer — công thức Toán, Lý, Hoá thành công thức Word", () => {
  it("dựng vectơ, hệ phương trình, ma trận và mũi tên phản ứng thành OMML", async () => {
    const model: DocumentModel = {
      headerLines: [],
      sections: [{
        heading: "",
        blocks: [
          { kind: "paragraph", text: "Cho \\(\\overrightarrow{AB}+\\vec{F}=\\overline{x}\\) và \\(\\begin{cases}x+y=5\\\\x-y=1\\end{cases}\\)" },
          { kind: "paragraph", text: "Ma trận \\(\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}\\), \\(\\Delta t\\le 2\\pi\\sin\\alpha\\)" },
          { kind: "paragraph", text: "\\(2\\mathrm{KMnO_4}\\xrightarrow{t^{\\circ}}\\mathrm{K_2MnO_4}+\\mathrm{MnO_2}+\\mathrm{O_2}\\uparrow\\)" },
        ],
      }],
    };
    const zip = await JSZip.loadAsync(await buildDocxBuffer(model));
    const xml = await zip.file("word/document.xml")!.async("string");
    for (const tag of ["<m:groupChr>", "<m:acc>", "<m:bar>", "<m:eqArr>", "<m:m>", "<m:sSub>", "<m:sSup>"]) expect(xml).toContain(tag);
    expect(xml).toContain("Δ");
    expect(xml).toContain("↑");
    // Không còn chuỗi LaTeX thô nào lọt ra file Word.
    expect(xml).not.toMatch(/\\(frac|begin|overrightarrow|xrightarrow|mathrm)/);
    expect(xml).not.toContain("<undefined>");
  });
});
