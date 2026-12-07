import { createRequire } from "node:module";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { buildEditableDeckPptx } from "../lib/derivatives/pptx-editable.js";
import {
  SLIDE_WITH_TWO_BOXES,
  SLIDE_WITH_MATH,
  SLIDE_WITH_NOTES,
  SLIDE_WITH_HOSTILE_NOTES,
  SLIDE_WITH_BAD_MATH,
  SLIDE_WITH_CHEMISTRY,
  SLIDE_WITH_HOSTILE_SLOT_TEXT,
} from "./fixtures/measured-slides.js";

async function slideXml(slides: unknown[], opts = {}) {
  const zip = await JSZip.loadAsync(await (await buildEditableDeckPptx(slides as never, opts)).arrayBuffer());
  return zip.file("ppt/slides/slide1.xml")!.async("string");
}

const OMATH_NS = "http://schemas.openxmlformats.org/officeDocument/2006/math";
const A14_NS = "http://schemas.microsoft.com/office/drawing/2010/main";

// jsdom only for its namespace-aware XML parser. This test file must stay on
// the NODE environment (pptxgenjs's real browser bundle does not run under
// jsdom), and jsdom ships no type declarations, so it is pulled in through
// `createRequire` the same way `katex-assets.ts` resolves katex.
interface XmlWindow { DOMParser: new () => { parseFromString(source: string, type: string): Document } }
const { JSDOM } = createRequire(import.meta.url)("jsdom") as { JSDOM: new () => { window: XmlWindow } };

/** Parses the slide part as real, namespace-aware XML — the only way to assert element NESTING rather than substring presence. */
function parseSlide(xml: string): Document {
  const doc = new (new JSDOM().window.DOMParser)().parseFromString(xml, "text/xml");
  if (doc.getElementsByTagName("parsererror").length > 0) throw new Error(`slide XML is not well-formed: ${doc.documentElement.textContent}`);
  return doc;
}

/** Element children only (drops text/whitespace nodes), as `{namespaceURI, localName}` pairs. */
function childNames(element: Element): [string | null, string][] {
  return [...element.children].map((child) => [child.namespaceURI, child.localName]);
}

describe("buildEditableDeckPptx", () => {
  it("mỗi slide có ảnh nền và các ô chữ thật", async () => {
    const zip = await JSZip.loadAsync(await (await buildEditableDeckPptx([SLIDE_WITH_TWO_BOXES], {})).arrayBuffer());
    const xml = await zip.file("ppt/slides/slide1.xml")!.async("string");
    expect(xml).toContain("<a:t>Phép cộng trong phạm vi 100</a:t>");
    expect((xml.match(/<p:sp>/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(Object.keys(zip.files).some((name) => name.startsWith("ppt/media/"))).toBe(true);
  });

  it("công thức thành Equation OMML trong mc:AlternateContent", async () => {
    const xml = await slideXml([SLIDE_WITH_MATH]);
    expect(xml).toContain("<m:oMath>");
    expect(xml).toContain('Requires="a14"');
    expect(xml).toContain("<mc:Fallback>");
  });

  it("Equation lồng đúng thứ bậc a14:m → m:oMathPara → m:oMath mà PowerPoint tự ghi", async () => {
    // Khẳng định theo CÂY XML chứ không theo chuỗi: đây là chỗ PowerPoint đòi
    // "repair" nếu sai lược đồ, mà `toContain("<m:oMath>")` vẫn xanh kể cả khi
    // oMath nằm thẳng trong a14:m (đúng lỗi của bản trước).
    const doc = parseSlide(await slideXml([SLIDE_WITH_MATH]));

    const a14m = doc.getElementsByTagNameNS(A14_NS, "m");
    expect(a14m).toHaveLength(1);
    expect(childNames(a14m[0]!)).toEqual([[OMATH_NS, "oMathPara"]]);

    const para = a14m[0]!.children[0]!;
    expect(childNames(para)).toEqual([[OMATH_NS, "oMath"]]);

    // Và không còn oMath nào là con TRỰC TIẾP của a14:m.
    expect([...a14m[0]!.children].some((child) => child.localName === "oMath")).toBe(false);
  });

  it("lời dẫn giáo viên vào phần Notes", async () => {
    const zip = await JSZip.loadAsync(await (await buildEditableDeckPptx([SLIDE_WITH_NOTES], {})).arrayBuffer());
    const notes = await zip.file("ppt/notesSlides/notesSlide1.xml")!.async("string");
    expect(notes).toContain("Nhắc học sinh đặt tính thẳng cột");
  });

  it("lời dẫn chứa ký tự nguy hiểm (nháy, &, <, xuống dòng) vẫn thành XML hợp lệ và giải mã lại đúng nguyên văn", async () => {
    const zip = await JSZip.loadAsync(await (await buildEditableDeckPptx([SLIDE_WITH_HOSTILE_NOTES], {})).arrayBuffer());
    const xml = await zip.file("ppt/notesSlides/notesSlide1.xml")!.async("string");

    // Well-formed OOXML: every raw `<`/`&` in the note text must have been
    // escaped to an entity, never left as literal syntax. A naive
    // text-injection bug (writing the note straight into the XML without
    // escaping) would leave a literal "<mục" here, breaking the tag
    // structure the real PowerPoint XML parser would then choke on.
    expect(xml).not.toContain("<mục");
    expect(xml).toContain("&lt;mục");
    expect(xml).not.toMatch(/[^&]& (?!amp;|lt;|gt;|quot;|apos;|#)/);

    // Scope to the Notes Placeholder shape only — the notes slide also has a
    // slide-number field shape with its own unrelated `<a:t>1</a:t>`, which
    // an unscoped match would wrongly fold into the note text.
    const notesShapeXml = /<p:ph type="body"[\s\S]*?<\/p:sp>/.exec(xml)?.[0];
    expect(notesShapeXml).toBeDefined();

    // Extract every `<a:t>…</a:t>` run's text, XML-unescape it the same way
    // any real XML parser would, and confirm the concatenated result is
    // byte-identical to the original note (pptxgenjs may split it across
    // multiple runs/paragraphs on the '\n').
    const runs = [...notesShapeXml!.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((m) => m[1]!);
    const unescapeXml = (s: string) =>
      s
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&amp;/g, "&");
    // pptxgenjs's own XML writer normalizes a bare "\n" to "\r\n" inside
    // `<a:t>` — pre-existing behavior of the (untouched) Notes-writing path,
    // not something this slice's encoding does, so the comparison
    // normalizes line endings back before checking equality.
    const rendered = runs.map(unescapeXml).join("").replace(/\r\n/g, "\n");
    expect(rendered).toBe(SLIDE_WITH_HOSTILE_NOTES.notes[0]);
  });

  it("safeFonts đổi mọi phông sang Arial", async () => {
    expect(await slideXml([SLIDE_WITH_TWO_BOXES], { safeFonts: true })).toContain('typeface="Arial"');
  });

  it("công thức không parse được thì rơi về chữ ĐỌC ĐƯỢC, không phải LaTeX thô", async () => {
    const xml = await slideXml([SLIDE_WITH_BAD_MATH]);
    expect(xml).not.toContain("<m:oMath>");
    // Tiêu chí nghiệm thu #1: không còn LaTeX thô trên slide. KaTeX dựng được
    // `\\overbrace{a+b}^{n}` nhưng parseLatex thì không, nên đây là ca THẬT.
    expect(xml).toContain("a+b");
    expect(xml).not.toContain("overbrace");
    expect(xml).not.toContain("\\");
    expect(xml).not.toContain("{");
    expect(xml).not.toContain("}");
  });

  it("không còn chuỗi mốc nội bộ nào sót trong file", async () => {
    expect(await slideXml([SLIDE_WITH_MATH])).not.toContain("⟪OMML");
  });

  it("công thức hoá học \\ce{...} lên slide bằng ký hiệu Unicode, không phải LaTeX thô", async () => {
    const xml = await slideXml([SLIDE_WITH_CHEMISTRY]);
    expect(xml).toContain("<a:t>2H₂ + O₂ → 2H₂O</a:t>");
    expect(xml).not.toContain("\\ce");
    expect(xml).not.toContain("<m:oMath>");
  });

  it("chữ của model chứa đúng chuỗi mốc nội bộ thì KHÔNG cướp được ô công thức", async () => {
    const xml = await slideXml([SLIDE_WITH_HOSTILE_SLOT_TEXT]);
    // Công thức thật vẫn thành Equation…
    expect(xml).toContain("<m:oMathPara");
    // …và chữ giả mạo vẫn còn nguyên trên slide, không bị thay bằng Equation.
    expect(xml).toContain("Mốc giả");
    expect(xml).toContain("OMML:0:0");
  });

  it("ký tự điều khiển XML cấm bị loại khỏi cả ô chữ lẫn lời dẫn", async () => {
    const zip = await JSZip.loadAsync(await (await buildEditableDeckPptx([SLIDE_WITH_HOSTILE_SLOT_TEXT] as never, {})).arrayBuffer());
    const slide = await zip.file("ppt/slides/slide1.xml")!.async("string");
    const notes = await zip.file("ppt/notesSlides/notesSlide1.xml")!.async("string");

    // \x0B không có dạng escape hợp lệ trong XML 1.0, nên còn sót là file hỏng.
    expect(slide).not.toContain("\u000B");
    expect(notes).not.toContain("\u000B");
    // Và mọi phần vẫn phải parse được như XML thật.
    expect(() => parseSlide(slide)).not.toThrow();
    expect(() => parseSlide(notes)).not.toThrow();
  });
});
