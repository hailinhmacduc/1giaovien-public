import type { LatexNode } from "./latex-to-math.js";

/**
 * Cây công thức → OMML (`<m:oMath>`), định dạng công thức gốc của Word.
 *
 * Tự viết XML thay vì dùng các lớp `Math*` của thư viện `docx`, vì thư viện
 * không có dấu vectơ, gạch trên, mũi tên có điều kiện, hệ phương trình hay ma
 * trận — mà đó lại là thứ giáo án Toán, Lý, Hoá dùng hằng ngày. Công thức ghi
 * ra là công thức Word thật: mở bằng Word (hay MathType) sửa tiếp được.
 */

function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function run(text: string, upright = false): string {
  const style = upright ? `<m:rPr><m:sty m:val="p"/></m:rPr>` : "";
  return `<m:r>${style}<m:t xml:space="preserve">${escapeXml(text)}</m:t></m:r>`;
}

/** Word báo file hỏng khi gặp `<m:e>` không có gì, nên chỗ trống phải có một dấu cách. */
function body(nodes: readonly LatexNode[]): string {
  return nodes.length === 0 ? run(" ") : nodes.map(node).join("");
}

function wrap(tag: string, nodes: readonly LatexNode[]): string {
  return `<${tag}>${body(nodes)}</${tag}>`;
}

const MATRIX_DELIMS: Record<string, [string, string]> = {
  pmatrix: ["(", ")"], bmatrix: ["[", "]"], Bmatrix: ["{", "}"], vmatrix: ["|", "|"], Vmatrix: ["‖", "‖"],
};

function delimiter(open: string, close: string, inner: string): string {
  return `<m:d><m:dPr><m:begChr m:val="${escapeXml(open)}"/><m:endChr m:val="${escapeXml(close)}"/></m:dPr><m:e>${inner}</m:e></m:d>`;
}

function matrix(env: string, rows: readonly LatexNode[][][]): string {
  // Hệ phương trình, các dòng biến đổi: mỗi hàng một dòng, dấu `&` chỉ để căn lề.
  if (env === "cases" || env === "rcases" || env === "aligned" || env === "align" || env === "align*" || env === "gathered"
    || env === "gather" || env === "gather*" || env === "split" || env === "alignedat" || env === "eqnarray") {
    const lines = rows.map((row) => `<m:e>${body(row.flat())}</m:e>`).join("");
    const array = `<m:eqArr>${lines}</m:eqArr>`;
    if (env === "cases") return delimiter("{", "", array);
    if (env === "rcases") return delimiter("", "}", array);
    return array;
  }
  const columns = Math.max(1, ...rows.map((row) => row.length));
  const properties = `<m:mPr><m:mcs><m:mc><m:mcPr><m:count m:val="${columns}"/><m:mcJc m:val="center"/></m:mcPr></m:mc></m:mcs></m:mPr>`;
  const lines = rows
    .map((row) => `<m:mr>${Array.from({ length: columns }, (_, index) => `<m:e>${body(row[index] ?? [])}</m:e>`).join("")}</m:mr>`)
    .join("");
  const grid = `<m:m>${properties}${lines}</m:m>`;
  const delims = MATRIX_DELIMS[env];
  return delims ? delimiter(delims[0], delims[1], grid) : grid;
}

function node(item: LatexNode): string {
  switch (item.kind) {
    case "text":
      return run(item.value, item.upright === true);
    case "frac":
      return `<m:f>${wrap("m:num", item.num)}${wrap("m:den", item.den)}</m:f>`;
    case "sqrt":
      return item.degree && item.degree.length > 0
        ? `<m:rad>${wrap("m:deg", item.degree)}${wrap("m:e", item.body)}</m:rad>`
        : `<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/>${wrap("m:e", item.body)}</m:rad>`;
    case "script":
      if (item.sub && item.sup) return `<m:sSubSup>${wrap("m:e", item.base)}${wrap("m:sub", item.sub)}${wrap("m:sup", item.sup)}</m:sSubSup>`;
      if (item.sub) return `<m:sSub>${wrap("m:e", item.base)}${wrap("m:sub", item.sub)}</m:sSub>`;
      return `<m:sSup>${wrap("m:e", item.base)}${wrap("m:sup", item.sup ?? [])}</m:sSup>`;
    case "delim":
      return delimiter(item.open, item.close, body(item.body));
    case "accent":
      if (item.mode === "bar") return `<m:bar><m:barPr><m:pos m:val="${item.position}"/></m:barPr>${wrap("m:e", item.body)}</m:bar>`;
      if (item.mode === "acc") return `<m:acc><m:accPr><m:chr m:val="${escapeXml(item.chr)}"/></m:accPr>${wrap("m:e", item.body)}</m:acc>`;
      return `<m:groupChr><m:groupChrPr><m:chr m:val="${escapeXml(item.chr)}"/><m:pos m:val="top"/><m:vertJc m:val="bot"/></m:groupChrPr>${wrap("m:e", item.body)}</m:groupChr>`;
    case "arrow": {
      // Mẫu "chữ trên mũi tên" của Word: điều kiện nằm trên, mũi tên kéo dài theo.
      const arrow = `<m:groupChr><m:groupChrPr><m:chr m:val="${escapeXml(item.chr)}"/><m:vertJc m:val="bot"/></m:groupChrPr>${wrap("m:e", item.above.length > 0 ? item.above : [{ kind: "text", value: "  " }])}</m:groupChr>`;
      return item.below && item.below.length > 0 ? `<m:limLow><m:e>${arrow}</m:e>${wrap("m:lim", item.below)}</m:limLow>` : arrow;
    }
    case "matrix":
      return matrix(item.env, item.rows);
    default:
      return "";
  }
}

export function latexNodesToOmml(nodes: readonly LatexNode[]): string {
  return `<m:oMath>${body(nodes)}</m:oMath>`;
}
