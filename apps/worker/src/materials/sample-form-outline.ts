import JSZip from "jszip";
import type { LessonFormDraft, LessonFormDraftNode, LessonFormBinding, SampleSourceEntry } from "@soanday/ai-contracts";
import { drawingImageToken, ommlToLatex, parseDocxImageRels } from "@soanday/domain";
import { assertMaterialSourceBytes, assertZipResourceBudget, MATERIAL_RESOURCE_LIMITS, MaterialResourceLimitError } from "./material-text.js";

/**
 * Structure-preserving outline of a teacher's sample giáo án, fed to the
 * form analyzer. Unlike `extractDocxText` (which flattens a document for
 * search), this keeps what a FORM is made of: heading levels, bold lines,
 * automatic numbering and tables with their rows and cells.
 *
 * Line grammar (documented to the model in `buildLessonFormAnalysisInput`):
 *   [H1] …   heading (style "heading N", "Title" or an outline level)
 *   [L1] …   automatically numbered paragraph (level 1-based)
 *   [B] …    paragraph whose visible runs are all bold
 *   plain    body text
 *   [TABLE rows=R cols=C] / | cell | cell | / [/TABLE]
 */

export const SAMPLE_FORM_OUTLINE_MAX_CHARS = 60_000;
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const PDF_MIME = "application/pdf";
/** Below this many visible characters a PDF is treated as a scan (no text layer). */
export const SAMPLE_FORM_MIN_TEXT_CHARS = 200;

export class SampleFormOutlineError extends Error {
  constructor(readonly code: "unsupported_file" | "scanned_pdf" | "empty_document" | "file_too_complex") {
    super(code);
    this.name = "SampleFormOutlineError";
  }
}

export interface SampleFormOutline {
  /** Numbered (#n) outline for the analyzer prompt; long text is clipped. */
  outline: string;
  /** Full, unclipped entries addressed by #n — the content copied into the form. */
  entries: SampleSourceEntry[];
  /** Characters of visible text found — used to detect scans. */
  textChars: number;
}

export async function extractSampleFormOutline(buffer: Buffer, mimeType: string): Promise<SampleFormOutline> {
  assertMaterialSourceBytes(buffer.byteLength);
  try {
    if (mimeType === DOCX_MIME) return await extractDocxOutline(buffer);
    if (mimeType === PDF_MIME) return await extractPdfOutline(buffer);
  } catch (error) {
    if (error instanceof SampleFormOutlineError) throw error;
    if (error instanceof MaterialResourceLimitError || (error as { name?: string } | null)?.name === "TextbookResourceLimitError") {
      throw new SampleFormOutlineError("file_too_complex");
    }
    throw new SampleFormOutlineError("unsupported_file");
  }
  throw new SampleFormOutlineError("unsupported_file");
}

// ---------------------------------------------------------------------------
// DOCX
// ---------------------------------------------------------------------------

export type OutlineEntry = SampleSourceEntry;

interface StyleInfo {
  headingLevel: number | null;
  numbered: boolean;
  bold: boolean;
}

export async function extractDocxOutline(buffer: Buffer): Promise<SampleFormOutline> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new SampleFormOutlineError("unsupported_file");
  }
  assertZipResourceBudget(zip as never);
  const documentFile = zip.file("word/document.xml");
  if (!documentFile) throw new SampleFormOutlineError("unsupported_file");
  const documentXml = await documentFile.async("string");
  if (Buffer.byteLength(documentXml, "utf8") > MATERIAL_RESOURCE_LIMITS.textBytes) {
    throw new MaterialResourceLimitError("textBytes");
  }
  const stylesXml = await zip.file("word/styles.xml")?.async("string") ?? "";
  const relsXml = await zip.file("word/_rels/document.xml.rels")?.async("string") ?? "";
  const entries = parseDocxBody(documentXml, parseDocxStyles(stylesXml), undefined, parseDocxImageRels(relsXml));
  const textChars = entries.reduce((sum, entry) => sum + (entry.kind === "para" ? entry.text.length : entry.rows.flat().join("").length), 0);
  if (textChars === 0) throw new SampleFormOutlineError("empty_document");
  return { outline: renderOutline(entries), entries, textChars };
}

export function parseDocxStyles(xml: string): Map<string, StyleInfo> {
  const styles = new Map<string, StyleInfo>();
  const stylePattern = /<w:style\b([^>]*)>([\s\S]*?)<\/w:style>/g;
  for (const match of xml.matchAll(stylePattern)) {
    const id = /w:styleId="([^"]+)"/.exec(match[1] ?? "")?.[1];
    if (!id) continue;
    const body = match[2] ?? "";
    const name = /<w:name\s+w:val="([^"]+)"/.exec(body)?.[1] ?? "";
    const outline = /<w:outlineLvl\s+w:val="(\d+)"/.exec(body)?.[1];
    const headingFromName = /^heading\s*(\d)$/i.exec(name)?.[1] ?? /^Heading(\d)$/.exec(id)?.[1];
    const headingLevel = headingFromName
      ? Number(headingFromName)
      : /^(title)$/i.test(name) ? 1 : outline !== undefined ? Number(outline) + 1 : null;
    styles.set(id, {
      headingLevel: headingLevel !== null && headingLevel >= 1 && headingLevel <= 9 ? headingLevel : null,
      numbered: /<w:numPr>/.test(body),
      bold: /<w:rPr>[\s\S]*?<w:b(?:\s+w:val="(?:1|true|on)")?\s*\/>[\s\S]*?<\/w:rPr>/.test(body),
    });
  }
  return styles;
}

// Danh sách trắng: thẻ nào không có ở đây thì bộ quét đi qua như không thấy.
// `m:oMath` và `w:drawing` từng thiếu ở đây, và đó chính là lý do công thức
// toán cùng hình minh hoạ biến mất khi giáo viên tải giáo án lên.
const TOKEN = /<(\/?)(w:p|w:pPr|w:pStyle|w:numPr|w:ilvl|w:outlineLvl|w:r|w:rPr|w:b|w:t|w:tab|w:br|w:cr|w:tbl|w:tr|w:tc|w:drawing|m:oMath|mc:Fallback)(?=[\s/>])([^>]*?)(\/?)>/g;

/** Tag scanner over `word/document.xml`; tolerant of anything it does not know. */
/**
 * Bản gốc của một công thức, giữ lại để lúc xuất Word ghi trả nguyên văn.
 *
 * Khoá của map là chuỗi LaTeX đã dựng. Hai công thức OMML khác nhau mà ra cùng
 * LaTeX thì dùng chung một bản gốc — trông giống hệt nhau nên không ai nhận ra,
 * và đổi lại ta không phải nhồi id vào giữa câu chữ của giáo viên.
 */
export interface SampleMathSource {
  /** XML `<m:oMath>` nguyên văn trong file giáo viên tải lên. */
  omml: string;
  /** `true` khi bộ chuyển gặp cấu trúc chưa hỗ trợ — chỉ được hiện, cấm sửa. */
  locked: boolean;
}

export function parseDocxBody(
  xml: string,
  styles: Map<string, StyleInfo> = new Map(),
  mathSources?: Map<string, SampleMathSource>,
  /** `rId` → tên ảnh trong `word/media`, để dấu hình ghi được tệp ảnh thật. */
  imageRels: Map<string, string> = new Map(),
): OutlineEntry[] {
  const entries: OutlineEntry[] = [];
  interface Paragraph { text: string; styleId: string | null; numLevel: number | null; outlineLevel: number | null; boldChars: number; plainChars: number }
  interface TableState { rows: string[][]; row: string[] | null; cell: string[] | null }
  const tables: TableState[] = [];
  const paragraphs: Paragraph[] = [];
  let inPPr = false;
  let inRun = false;
  let inRPr = false;
  let runBold: boolean | null = null;
  let runText = "";
  let skipDepth = 0;

  const pattern = new RegExp(TOKEN.source, "g");
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(xml)) !== null) {
    const [, closing, name, attrs = "", selfClosing] = match;
    if (name === "mc:Fallback") {
      // Word stores a legacy copy of drawing/textbox content in Fallback; the
      // Choice branch already produced that text once.
      if (!closing && !selfClosing) skipDepth += 1;
      else if (closing) skipDepth = Math.max(0, skipDepth - 1);
      continue;
    }
    if (skipDepth > 0) continue;
    // Text boxes nest whole paragraphs inside a run; track the innermost one.
    const paragraph = paragraphs[paragraphs.length - 1] ?? null;

    // Công thức toán. Word cất chúng trong cây `m:*`, không có `w:t` nào, nên
    // vòng lặp này trước đây đi qua mà không nhặt được gì — cả 79 công thức
    // của một giáo án Toán biến mất, để lại "Cho tỉ lệ thức: ."
    if (name === "m:oMath" && !closing && !selfClosing) {
      const close = xml.indexOf("</m:oMath>", pattern.lastIndex);
      if (close < 0) continue;
      const raw = xml.slice(match.index, close + "</m:oMath>".length);
      const { latex, locked } = ommlToLatex(raw);
      // Hỏng hẳn thì vẫn phải để lại dấu vết: giáo viên nhìn thấy chỗ trống và
      // tự gõ lại, còn hơn câu văn cụt mất một vế mà không ai biết.
      const piece = latex ? `\\(${latex}\\)` : "[công thức]";
      if (mathSources && latex) mathSources.set(latex, { omml: raw, locked });
      if (inRun) runText += piece;
      else if (paragraph) paragraph.text += piece;
      pattern.lastIndex = close + "</m:oMath>".length;
      continue;
    }

    // Hình vẽ. Ảnh vẫn nằm trong file .docx gốc; ở đây chỉ ghi dấu có tên tệp
    // và kích thước (`[hình:image1.jpeg:157x152]`) để trình soạn và bản xuất
    // Word lấy đúng bức tranh đó ra. Thứ tự đi qua phải khớp
    // `listDocxDrawingTokens` — giáo án cũ chỉ có `[hình]` được vá theo thứ tự này.
    if (name === "w:drawing" && !closing && !selfClosing) {
      const close = xml.indexOf("</w:drawing>", pattern.lastIndex);
      if (close < 0) continue;
      const piece = drawingImageToken(xml.slice(match.index, close), imageRels);
      if (inRun) runText += piece;
      else if (paragraph) paragraph.text += piece;
      pattern.lastIndex = close + "</w:drawing>".length;
      continue;
    }

    switch (name) {
      case "w:p":
        if (closing) {
          const finished = paragraphs.pop();
          if (finished) finishParagraph(finished);
        } else if (!selfClosing) {
          paragraphs.push({ text: "", styleId: null, numLevel: null, outlineLevel: null, boldChars: 0, plainChars: 0 });
        }
        break;
      case "w:pPr":
        inPPr = !closing && !selfClosing;
        break;
      case "w:pStyle":
        if (paragraph && inPPr) paragraph.styleId = attr(attrs, "w:val");
        break;
      case "w:numPr":
        if (paragraph && inPPr && !closing) paragraph.numLevel = paragraph.numLevel ?? 0;
        break;
      case "w:ilvl":
        if (paragraph && inPPr) paragraph.numLevel = Number(attr(attrs, "w:val") ?? 0) || 0;
        break;
      case "w:outlineLvl":
        if (paragraph && inPPr) paragraph.outlineLevel = Number(attr(attrs, "w:val") ?? 9);
        break;
      case "w:r":
        if (closing) {
          if (paragraph && runText) {
            const visible = runText.replace(/\s+/g, "").length;
            if (runBold ?? styleBold(paragraph.styleId)) paragraph.boldChars += visible;
            else paragraph.plainChars += visible;
            paragraph.text += runText;
          }
          inRun = false;
          runText = "";
        } else if (!selfClosing) {
          inRun = true;
          runBold = null;
          runText = "";
        }
        break;
      case "w:rPr":
        inRPr = inRun && !closing && !selfClosing;
        break;
      case "w:b":
        if (inRun && inRPr && !closing) {
          const value = attr(attrs, "w:val");
          runBold = value === null || /^(1|true|on)$/i.test(value);
        }
        break;
      case "w:t": {
        if (closing || selfClosing) break;
        const end = xml.indexOf("</w:t>", pattern.lastIndex);
        if (end < 0) break;
        const text = decodeXml(xml.slice(pattern.lastIndex, end));
        if (inRun) runText += text;
        else if (paragraph) paragraph.text += text;
        pattern.lastIndex = end + "</w:t>".length;
        break;
      }
      case "w:tab":
      case "w:br":
      case "w:cr":
        if (inRun && !closing) runText += " ";
        break;
      case "w:tbl":
        if (closing) {
          const table = tables.pop();
          if (!table) break;
          const parent = tables[tables.length - 1];
          if (parent?.cell) {
            // Nested table: keep its text inside the parent cell.
            parent.cell.push(table.rows.map((row) => row.join(" | ")).join("\n"));
          } else if (table.rows.length > 0) {
            entries.push({ kind: "table", rows: table.rows });
          }
        } else if (!selfClosing) {
          tables.push({ rows: [], row: null, cell: null });
        }
        break;
      case "w:tr": {
        const table = tables[tables.length - 1];
        if (!table) break;
        if (closing) {
          if (table.row && table.row.some((cell) => cell.length > 0)) table.rows.push(table.row);
          table.row = null;
        } else if (!selfClosing) {
          table.row = [];
        }
        break;
      }
      case "w:tc": {
        const table = tables[tables.length - 1];
        if (!table) break;
        if (closing) {
          if (table.row && table.cell) table.row.push(table.cell.filter(Boolean).join("\n"));
          table.cell = null;
        } else if (!selfClosing) {
          table.cell = [];
        }
        break;
      }
    }
  }
  return entries;

  function styleBold(styleId: string | null): boolean {
    return styleId ? styles.get(styleId)?.bold ?? false : false;
  }

  function finishParagraph(p: Paragraph) {
    const text = p.text.replace(/\s+/g, " ").trim();
    if (!text) return;
    const table = tables[tables.length - 1];
    if (table?.cell) {
      table.cell.push(text);
      return;
    }
    const style = p.styleId ? styles.get(p.styleId) : undefined;
    const headingLevel = style?.headingLevel ?? (p.outlineLevel !== null && p.outlineLevel < 9 ? p.outlineLevel + 1 : null);
    let tag: string | null = null;
    if (headingLevel !== null) tag = `H${headingLevel}`;
    else if (p.numLevel !== null || style?.numbered) tag = `L${(p.numLevel ?? 0) + 1}`;
    else if (p.boldChars > 0 && p.plainChars === 0) tag = "B";
    entries.push({ kind: "para", text, tag });
  }
}

function attr(attrs: string, name: string): string | null {
  const match = new RegExp(`${name}="([^"]*)"`).exec(attrs);
  return match ? match[1]! : null;
}

function decodeXml(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&amp;/g, "&");
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

export function renderOutline(entries: OutlineEntry[]): string {
  for (const plainLimit of [400, 160, 60]) {
    const outline = renderWithLimit(entries, plainLimit);
    if (outline.length <= SAMPLE_FORM_OUTLINE_MAX_CHARS) return outline;
  }
  return `${renderWithLimit(entries, 60).slice(0, SAMPLE_FORM_OUTLINE_MAX_CHARS)}\n[…]`;
}

function renderWithLimit(entries: OutlineEntry[], plainLimit: number): string {
  const lines: string[] = [];
  for (const [index, entry] of entries.entries()) {
    if (entry.kind === "para") {
      lines.push(`#${index} ${entry.tag ? `[${entry.tag}] ${clip(entry.text, 300)}` : clip(entry.text, plainLimit)}`);
      continue;
    }
    const cols = Math.max(...entry.rows.map((row) => row.length));
    lines.push(`#${index} [TABLE rows=${entry.rows.length} cols=${cols}]`);
    const shown = entry.rows.slice(0, 25);
    for (const row of shown) lines.push(`| ${row.map((cell) => clip(cell.replace(/\s*\n\s*/g, " / "), Math.min(200, plainLimit)).replace(/\|/g, "/")).join(" | ")} |`);
    if (entry.rows.length > shown.length) lines.push(`| … ${entry.rows.length - shown.length} hàng nữa |`);
    lines.push("[/TABLE]");
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

async function extractPdfOutline(buffer: Buffer): Promise<SampleFormOutline> {
  const { extractPdfPages } = await import("../textbooks/pdf-pages.js");
  const extracted = await extractPdfPages(buffer);
  const lines: string[] = [];
  let textChars = 0;
  for (const page of extracted.pages) {
    const blocks = page.blocks.filter((block) => block.text.trim().length > 0);
    textChars += blocks.reduce((sum, block) => sum + block.text.trim().length, 0);
    // Group text items into visual lines by their top edge, then order by x.
    const sorted = [...blocks].sort((a, b) => a.y - b.y || a.x - b.x);
    let current: typeof sorted = [];
    const flush = () => {
      if (current.length === 0) return;
      current.sort((a, b) => a.x - b.x);
      let text = "";
      let lastEnd: number | null = null;
      for (const block of current) {
        const gap = lastEnd === null ? 0 : block.x - lastEnd;
        text += lastEnd === null ? block.text : gap > 36 ? ` | ${block.text}` : gap > 1 ? ` ${block.text}` : block.text;
        lastEnd = block.x + block.width;
      }
      const line = text.replace(/\s+/g, " ").trim();
      if (line) lines.push(line.slice(0, 4_000));
      current = [];
    };
    for (const block of sorted) {
      const anchor = current[0];
      if (anchor && Math.abs(block.y - anchor.y) > Math.max(3, anchor.height * 0.5)) flush();
      current.push(block);
    }
    flush();
  }
  if (textChars < SAMPLE_FORM_MIN_TEXT_CHARS) throw new SampleFormOutlineError("scanned_pdf");
  const entries: SampleSourceEntry[] = lines.map((text) => ({ kind: "para", text, tag: null }));
  return { outline: renderOutline(entries), entries, textChars };
}

// ---------------------------------------------------------------------------
// Deterministic fallback: outline → draft form (used when the model fails)
// ---------------------------------------------------------------------------

const SECTION_LINE = /^(?:[IVX]{1,4}\s*[.)-]|\d{1,2}\s*[.)]|[a-dđ]\s*\)|hoạt động\s+\d+|phần\s+\d+|bước\s+\d+)\s*/iu;
const BINDING_LINES: Array<[RegExp, LessonFormBinding]> = [
  [/^(tên\s+)?bài(\s+dạy|\s+học)?\s*[:：]/iu, "title"],
  [/^môn(\s+học)?\s*[:：]/iu, "subject"],
  [/^lớp\s*[:：]/iu, "grade"],
  [/^(thời\s+gian(\s+thực\s+hiện)?|thời\s+lượng|số\s+tiết)\s*[:：]/iu, "duration"],
  [/^(họ\s+(và\s+)?tên\s+)?giáo\s+viên\s*[:：]/iu, "teacher"],
  [/^trường\s*[:：]/iu, "school"],
];
const SKIP_LINE = /^(cộng hoà|cộng hòa|độc lập\s*[-–]|ngày\s+\d|\[…\]|\d+$)/iu;

/**
 * Builds a draft form from the extracted entries without any model: headings,
 * numbered or bold lines and "I./1./a)/Hoạt động N" lines start a section whose
 * following body lines become its content field (source range), info lines
 * ("Môn học: …") become bound fields and tables keep their header row as
 * columns and their body as rows.
 */
export function buildFallbackFormDraft(entries: readonly SampleSourceEntry[], fileName: string): LessonFormDraft {
  const nodes: LessonFormDraftNode[] = [];
  let section: { type: "section"; title: string; children: LessonFormDraftNode[] } | null = null;
  let body: [number, number] | null = null;

  const pushNode = (node: LessonFormDraftNode) => {
    if (section) section.children.push(node);
    else nodes.push(node);
  };
  const flushBody = () => {
    if (body) pushNode({ type: "field", label: "", source: body, multiline: true });
    body = null;
  };
  const closeSection = () => {
    flushBody();
    if (!section) return;
    if (section.children.length === 0) section.children.push({ type: "field", label: "", multiline: true });
    nodes.push(section);
    section = null;
  };

  entries.forEach((entry, index) => {
    if (entry.kind === "table") {
      flushBody();
      const header = entry.rows[0] ?? [];
      const rest = entry.rows.slice(1);
      // Row-label tables leave the top-left header cell empty ("" | GV | HS).
      const labelled = header.length > 1 && (header[0] ?? "").trim() === "" && rest.length > 0 && rest.length <= 12 && rest.every((row) => (row[0] ?? "").length > 0);
      const titles = labelled ? header.slice(1) : header;
      pushNode({
        type: "table",
        label: "",
        columns: titles.length > 0 ? titles.map((title, column) => ({ title: title.split("\n")[0] || `Cột ${column + 1}` })) : [{ title: "Nội dung" }],
        rows: labelled ? rest.map((row) => ({ label: row[0] ?? null })) : undefined,
        allowAddRows: !labelled,
        source: index,
        headerRows: 1,
      });
      return;
    }
    const text = entry.text.trim();
    if (!text || SKIP_LINE.test(text)) return;
    const binding = BINDING_LINES.find(([pattern]) => pattern.test(text));
    if (binding) {
      flushBody();
      pushNode({ type: "field", label: text.split(/[:：]/u)[0]!.trim(), bind: binding[1], multiline: false, source: [index, index] });
      return;
    }
    if ((entry.tag !== null || SECTION_LINE.test(text)) && text.length <= 160) {
      closeSection();
      section = { type: "section", title: text, children: [] };
      return;
    }
    body = body ? [body[0], index] : [index, index];
  });
  closeSection();
  if (nodes.length === 0) nodes.push({ type: "section", title: "Nội dung giáo án", children: [{ type: "field", label: "", multiline: true }] });
  return { name: fileName.replace(/\.(docx|pdf)$/iu, "").slice(0, 120) || "Form giáo án mẫu", nodes };
}

// ---------------------------------------------------------------------------
// Lesson info written in the sample ("Môn học: Toán; Lớp: 6")
// ---------------------------------------------------------------------------

/**
 * Reads the subject and grade a sample states in its info lines, so a new
 * lesson on this form can be prefilled. Only explicit "Môn…:" / "Lớp…:" lines
 * count — nothing is guessed from the lesson content.
 */
export function detectSampleLessonInfo(outline: string): { subject: string | null; grade: number | null; title: string | null; periods: number | null } {
  let subject: string | null = null;
  let grade: number | null = null;
  let title: string | null = null;
  let periods: number | null = null;
  for (const rawLine of outline.split("\n").slice(0, 80)) {
    const line = rawLine.replace(/^#\d+\s+/u, "").replace(/^\[(?:H\d|L\d|B)\]\s*/u, "").replace(/^\|\s*|\s*\|$/gu, "").trim();
    if (!subject) {
      const match = /(?:^|[;|,.]\s*)môn(?:\s+học)?\s*[:：]\s*([^;|,\n]+)/iu.exec(line);
      const value = match?.[1]?.replace(/\s*[-–]?\s*lớp.*$/iu, "").trim();
      if (value && value.length <= 60 && !/^[.…_\s]+$/u.test(value)) subject = value;
    }
    if (grade === null) {
      const match = /(?:^|[;|,.]\s*|\s)lớp\s*[:：]?\s*(\d{1,2})\b/iu.exec(line);
      const value = match ? Number(match[1]) : NaN;
      if (Number.isInteger(value) && value >= 1 && value <= 12) grade = value;
    }
    if (!title) {
      const named = /^(?:tên\s+bài(?:\s+dạy|\s+học)?|bài\s+dạy|chủ\s+đề)\s*[:：]\s*(.{2,200})$/iu.exec(line);
      const numbered = /^(bài\s+\d+\s*[.:：\-–]\s*.{2,200})$/iu.exec(line);
      const value = (named?.[1] ?? numbered?.[1])?.replace(/\s*\(\s*\d+\s*tiết\s*\)\s*$/iu, "").trim();
      if (value && !/^[.…_\s]+$/u.test(value)) title = value;
    }
    if (periods === null) {
      const match = /(?:thời\s+gian(?:\s+thực\s+hiện)?|thời\s+lượng|số\s+tiết)[^\d]{0,20}(\d{1,2})\s*tiết/iu.exec(line)
        ?? /\(\s*(\d{1,2})\s*tiết\s*\)/iu.exec(line);
      const value = match ? Number(match[1]) : NaN;
      if (Number.isInteger(value) && value >= 1 && value <= 20) periods = value;
    }
  }
  return { subject, grade, title, periods };
}
