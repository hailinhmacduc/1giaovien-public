/**
 * OMML (công thức toán trong .docx) → LaTeX.
 *
 * Giáo án Toán của giáo viên gần như bài nào cũng có công thức, và Word lưu
 * chúng dưới dạng cây `m:*` chứ không phải chữ. Bộ trích xuất cũ chỉ đọc
 * `w:t` nên mọi công thức biến mất khi tải lên — giáo án "Tính chất của dãy
 * tỉ số bằng nhau" mất trắng 79 công thức, còn lại những câu kiểu
 * "Cho tỉ lệ thức: ." hoàn toàn vô nghĩa.
 *
 * Nguyên tắc của mô-đun này: **không bao giờ làm mất nội dung**. Gặp cấu trúc
 * chưa hỗ trợ thì trả `locked: true`; chỗ gọi giữ nguyên OMML gốc, hiển thị
 * đúng và chỉ cấm sửa. Thà một công thức không sửa được còn hơn một công thức
 * biến mất.
 */

export interface OmmlConversion {
  /** LaTeX dựng lại được; rỗng khi không đọc nổi cấu trúc nào. */
  latex: string;
  /** `true` khi gặp thẻ ngoài danh sách hỗ trợ — giữ OMML gốc, cấm sửa. */
  locked: boolean;
  /** Tên các thẻ `m:*` không hiểu, để ghi log và biết cần bổ sung gì. */
  unsupported: string[];
}

interface MathNode {
  name: string;
  children: MathNode[];
  text: string;
  /**
   * Giá trị của thuộc tính `m:val`. Word ghi kiểu ngoặc, dấu tổng, kiểu phân số
   * vào thuộc tính chứ không vào nội dung thẻ — bỏ thuộc tính đi là mọi
   * `\left(` biến thành `\left.` và dấu tổng thành thẻ không hiểu.
   */
  val: string | null;
}

/** Thẻ chỉ mang định dạng (in nghiêng, cỡ chữ, kiểu ngoặc…) — bỏ qua an toàn. */
const PROPERTY_TAGS = new Set([
  "m:fPr", "m:ctrlPr", "m:rPr", "m:dPr", "m:radPr", "m:sSupPr", "m:sSubPr",
  "m:sSubSupPr", "m:sPrePr", "m:naryPr", "m:funcPr", "m:limLowPr", "m:limUppPr",
  "m:accPr", "m:barPr", "m:mPr", "m:mcPr", "m:mcs", "m:mc", "m:groupChrPr",
  "m:boxPr", "m:borderBoxPr", "m:eqArrPr", "m:phantPr", "m:oMathParaPr",
  "m:argPr", "m:sty", "m:nor", "m:brk", "m:aln", "m:count", "m:mcJc",
]);

/** Dấu của `m:nary` → lệnh LaTeX tương ứng. */
const NARY_CHAR: Record<string, string> = {
  "∑": "\\sum", "∏": "\\prod", "∐": "\\coprod", "∫": "\\int", "∬": "\\iint",
  "∭": "\\iiint", "∮": "\\oint", "⋃": "\\bigcup", "⋂": "\\bigcap",
};

/** Dấu mũ của `m:acc` → lệnh LaTeX tương ứng. */
const ACCENT_CHAR: Record<string, string> = {
  "̂": "\\hat", "^": "\\hat", "̄": "\\bar", "‾": "\\bar", "⃗": "\\vec",
  "→": "\\vec", "̃": "\\tilde", "~": "\\tilde", "̇": "\\dot", "̈": "\\ddot",
};

const OPEN_DELIM: Record<string, string> = { "(": "(", "[": "[", "{": "\\{", "|": "|", "‖": "\\|", "⟨": "\\langle", "⌊": "\\lfloor", "⌈": "\\lceil" };
const CLOSE_DELIM: Record<string, string> = { ")": ")", "]": "]", "}": "\\}", "|": "|", "‖": "\\|", "⟩": "\\rangle", "⌋": "\\rfloor", "⌉": "\\rceil" };

const TAG = /<(\/?)([A-Za-z][\w:.-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g;

function decodeXml(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&amp;/g, "&");
}

function attr(attrs: string, name: string): string | null {
  const match = new RegExp(`${name}\\s*=\\s*"([^"]*)"`).exec(attrs);
  return match ? decodeXml(match[1]!) : null;
}

/**
 * Dựng cây từ chuỗi OMML. Chỉ giữ thẻ `m:*`; thẻ `w:*` lồng bên trong (rPr,
 * lang…) bị bỏ qua vì chúng chỉ tả cách vẽ chữ, không tả cấu trúc toán.
 */
function parse(xml: string): MathNode {
  const root: MathNode = { name: "#root", children: [], text: "", val: null };
  const stack: MathNode[] = [root];
  const pattern = new RegExp(TAG.source, "g");
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(xml)) !== null) {
    const [, closing, name, attrs = "", selfClosing] = match;
    if (!name!.startsWith("m:")) continue;

    if (name === "m:t") {
      if (closing || selfClosing) continue;
      const end = xml.indexOf("</m:t>", pattern.lastIndex);
      if (end < 0) continue;
      const node: MathNode = { name: "m:t", children: [], text: decodeXml(xml.slice(pattern.lastIndex, end)), val: null };
      stack[stack.length - 1]!.children.push(node);
      pattern.lastIndex = end + "</m:t>".length;
      continue;
    }

    if (closing) {
      if (stack.length > 1) stack.pop();
    } else if (selfClosing) {
      stack[stack.length - 1]!.children.push({ name: name!, children: [], text: "", val: attr(attrs, "m:val") });
    } else {
      const node: MathNode = { name: name!, children: [], text: "", val: attr(attrs, "m:val") };
      stack[stack.length - 1]!.children.push(node);
      stack.push(node);
    }
  }
  return root;
}

function child(node: MathNode, name: string): MathNode | null {
  return node.children.find((c) => c.name === name) ?? null;
}

/**
 * Chuỗi ký tự của một thẻ thuộc tính dạng `<m:chr m:val="∑"/>`. Word ghi giá
 * trị vào thuộc tính `m:val`; vài bộ sinh khác ghi vào nội dung thẻ, nên đọc
 * cả hai.
 */
function propChar(node: MathNode, wrapper: string, tag: string): string | null {
  const pr = child(node, wrapper);
  if (!pr) return null;
  const holder = pr.children.find((c) => c.name === tag);
  if (!holder) return null;
  return holder.val ?? (holder.text || null);
}

/**
 * Chữ trong `m:t`. Ký tự đặc biệt của LaTeX phải thoát, còn chữ có dấu tiếng
 * Việt thì bọc `\text{}` — để trần thì KaTeX dựng ra chữ nghiêng rời rạc,
 * "Vậy" thành "V a ̣ y".
 */
function renderText(raw: string): string {
  if (!raw) return "";
  const escaped = raw.replace(/([\\{}$&#_%])/g, "\\$1").replace(/\^/g, "\\hat{}").replace(/~/g, "\\sim ");
  return /[^\u0000-\u007F]/.test(raw) ? `\\text{${escaped}}` : escaped;
}

function renderMany(nodes: readonly MathNode[], out: string[], unsupported: string[]): string {
  return nodes.map((node) => render(node, out, unsupported)).join("");
}

/** Bọc ngoặc nhọn cho đối số nhiều hơn một ký tự, để `x^{10}` không thành `x^1 0`. */
function group(value: string): string {
  return value.length === 1 ? value : `{${value}}`;
}

function render(node: MathNode, out: string[], unsupported: string[]): string {
  if (PROPERTY_TAGS.has(node.name)) return "";

  switch (node.name) {
    case "#root":
    case "m:oMath":
    case "m:oMathPara":
    case "m:e":
    case "m:num":
    case "m:den":
    case "m:sub":
    case "m:sup":
    case "m:deg":
    case "m:lim":
    case "m:fName":
    case "m:r":
      return renderMany(node.children, out, unsupported);

    case "m:t":
      return renderText(node.text);

    case "m:f": {
      const type = propChar(node, "m:fPr", "m:type");
      const num = renderMany(child(node, "m:num")?.children ?? [], out, unsupported);
      const den = renderMany(child(node, "m:den")?.children ?? [], out, unsupported);
      if (type === "lin") return `${group(num)}/${group(den)}`;
      return `\\frac{${num}}{${den}}`;
    }

    case "m:sSup":
      return `${group(renderMany(child(node, "m:e")?.children ?? [], out, unsupported))}^${group(renderMany(child(node, "m:sup")?.children ?? [], out, unsupported))}`;

    case "m:sSub":
      return `${group(renderMany(child(node, "m:e")?.children ?? [], out, unsupported))}_${group(renderMany(child(node, "m:sub")?.children ?? [], out, unsupported))}`;

    case "m:sSubSup":
      return `${group(renderMany(child(node, "m:e")?.children ?? [], out, unsupported))}_${group(renderMany(child(node, "m:sub")?.children ?? [], out, unsupported))}^${group(renderMany(child(node, "m:sup")?.children ?? [], out, unsupported))}`;

    case "m:rad": {
      const body = renderMany(child(node, "m:e")?.children ?? [], out, unsupported);
      const degNode = child(node, "m:deg");
      const deg = degNode ? renderMany(degNode.children, out, unsupported) : "";
      const hidden = propChar(node, "m:radPr", "m:degHide");
      return deg && hidden !== "1" && hidden !== "on" ? `\\sqrt[${deg}]{${body}}` : `\\sqrt{${body}}`;
    }

    case "m:d": {
      const beg = propChar(node, "m:dPr", "m:begChr");
      const end = propChar(node, "m:dPr", "m:endChr");
      const sep = propChar(node, "m:dPr", "m:sepChr") ?? ",";
      const parts = node.children.filter((c) => c.name === "m:e").map((c) => renderMany(c.children, out, unsupported));
      const open = beg === null ? "(" : OPEN_DELIM[beg] ?? ".";
      const close = end === null ? ")" : CLOSE_DELIM[end] ?? ".";
      return `\\left${open}${parts.join(sep)}\\right${close}`;
    }

    case "m:nary": {
      const chr = propChar(node, "m:naryPr", "m:chr") ?? "∫";
      const command = NARY_CHAR[chr];
      if (!command) {
        unsupported.push(`m:nary(${chr})`);
        return "";
      }
      const sub = renderMany(child(node, "m:sub")?.children ?? [], out, unsupported);
      const sup = renderMany(child(node, "m:sup")?.children ?? [], out, unsupported);
      const body = renderMany(child(node, "m:e")?.children ?? [], out, unsupported);
      return `${command}${sub ? `_{${sub}}` : ""}${sup ? `^{${sup}}` : ""} ${body}`;
    }

    case "m:func": {
      const name = renderMany(child(node, "m:fName")?.children ?? [], out, unsupported);
      const body = renderMany(child(node, "m:e")?.children ?? [], out, unsupported);
      return `\\operatorname{${name}}${body ? `{\\left(${body}\\right)}` : ""}`;
    }

    case "m:limLow":
      return `${renderMany(child(node, "m:e")?.children ?? [], out, unsupported)}_{${renderMany(child(node, "m:lim")?.children ?? [], out, unsupported)}}`;

    case "m:limUpp":
      return `${renderMany(child(node, "m:e")?.children ?? [], out, unsupported)}^{${renderMany(child(node, "m:lim")?.children ?? [], out, unsupported)}}`;

    case "m:acc": {
      const chr = propChar(node, "m:accPr", "m:chr") ?? "̂";
      const command = ACCENT_CHAR[chr];
      const body = renderMany(child(node, "m:e")?.children ?? [], out, unsupported);
      if (!command) {
        unsupported.push(`m:acc(${chr})`);
        return body;
      }
      return `${command}{${body}}`;
    }

    case "m:bar": {
      const pos = propChar(node, "m:barPr", "m:pos");
      const body = renderMany(child(node, "m:e")?.children ?? [], out, unsupported);
      return pos === "bot" ? `\\underline{${body}}` : `\\overline{${body}}`;
    }

    case "m:m": {
      const rows = node.children
        .filter((c) => c.name === "m:mr")
        .map((row) => row.children.filter((c) => c.name === "m:e").map((c) => renderMany(c.children, out, unsupported)).join(" & "));
      return `\\begin{matrix}${rows.join(" \\\\ ")}\\end{matrix}`;
    }

    default:
      unsupported.push(node.name);
      return "";
  }
}

/**
 * Chuyển một khối `<m:oMath>` (hoặc `<m:oMathPara>`) sang LaTeX.
 *
 * Trả `locked: true` khi có thẻ chưa hỗ trợ: chỗ gọi phải giữ nguyên OMML gốc
 * và không cho giáo viên sửa công thức đó, thay vì ghi đè bằng một bản LaTeX
 * thiếu mất một phần.
 */
export function ommlToLatex(xml: string): OmmlConversion {
  const unsupported: string[] = [];
  const latex = render(parse(xml), [], unsupported).replace(/[ \t]+/g, " ").trim();
  return { latex, locked: unsupported.length > 0 || latex.length === 0, unsupported: [...new Set(unsupported)] };
}

/** Tách mọi khối `<m:oMath>` trong một chuỗi XML, giữ nguyên văn để xuất lại. */
export function extractOmmlBlocks(xml: string): string[] {
  const blocks: string[] = [];
  const pattern = /<m:oMath(?:\s[^>]*)?>[\s\S]*?<\/m:oMath>/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(xml)) !== null) blocks.push(match[0]);
  return blocks;
}
