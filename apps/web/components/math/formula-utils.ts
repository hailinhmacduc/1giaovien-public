/**
 * Công thức trong nội dung giáo án nằm giữa `\(` và `\)`. Các hàm ở đây chèn,
 * thay và làm sạch công thức mà không đụng tới phần chữ xung quanh.
 */

const SEGMENT = /\\\(([\s\S]*?)\\\)/g;

/** Chuỗi LaTeX MathLive sinh ra → dạng KaTeX hiển thị và bộ xuất Word đọc được. */
export function normalizeFormulaLatex(latex: string): string {
  return latex
    .replace(/\\mleft/g, "\\left")
    .replace(/\\mright/g, "\\right")
    .replace(/\\placeholder(\[[^\]]*\])?\{[^}]*\}/g, "")
    .replace(/\\exponentialE/g, "e")
    .replace(/\\imaginaryI/g, "i")
    .replace(/\\differentialD/g, "d")
    .replace(/\\degree/g, "^{\\circ}")
    .replace(/\\operatorname\{(sin|cos|tan|cot|log|ln|lim|max|min|exp)\}/g, "\\$1")
    .trim();
}

/** Chèn công thức tại vị trí con trỏ (thay vùng đang chọn nếu có). */
export function insertFormula(value: string, start: number, end: number, latex: string): { value: string; caret: number } {
  const from = Math.max(0, Math.min(start, value.length));
  const to = Math.max(from, Math.min(end, value.length));
  const piece = `\\(${latex}\\)`;
  return { value: `${value.slice(0, from)}${piece}${value.slice(to)}`, caret: from + piece.length };
}

/** Thay công thức thứ `index` (đếm từ 0 theo thứ tự xuất hiện); `latex` rỗng là xoá công thức đó. */
export function replaceFormulaAt(value: string, index: number, latex: string): string {
  let seen = -1;
  return value.replace(new RegExp(SEGMENT.source, "g"), (whole) => {
    seen += 1;
    if (seen !== index) return whole;
    return latex ? `\\(${latex}\\)` : "";
  });
}

export function formulaAt(value: string, index: number): string | null {
  const matches = [...value.matchAll(new RegExp(SEGMENT.source, "g"))];
  return matches[index]?.[1] ?? null;
}

export interface FormulaTemplate {
  label: string;
  /** Mẫu chèn vào khung soạn; `#?` là ô trống để gõ tiếp. */
  latex: string;
}

export interface FormulaPalette {
  key: "math" | "physics" | "chemistry";
  label: string;
  groups: { title: string; items: FormulaTemplate[] }[];
}

export const FORMULA_PALETTES: readonly FormulaPalette[] = [
  {
    key: "math",
    label: "Toán học",
    groups: [
      {
        title: "Cơ bản",
        items: [
          { label: "Phân số", latex: "\\frac{#?}{#?}" },
          { label: "Căn bậc hai", latex: "\\sqrt{#?}" },
          { label: "Căn bậc n", latex: "\\sqrt[#?]{#?}" },
          { label: "Luỹ thừa", latex: "#?^{#?}" },
          { label: "Chỉ số dưới", latex: "#?_{#?}" },
          { label: "Giá trị tuyệt đối", latex: "\\left|#?\\right|" },
          { label: "Ngoặc tròn", latex: "\\left(#?\\right)" },
          { label: "Hỗn số", latex: "#?\\frac{#?}{#?}" },
        ],
      },
      {
        title: "Ký hiệu",
        items: [
          { label: "Nhân", latex: "\\cdot" },
          { label: "Nhân ×", latex: "\\times" },
          { label: "Chia", latex: "\\div" },
          { label: "Cộng trừ", latex: "\\pm" },
          { label: "Nhỏ hơn hoặc bằng", latex: "\\le" },
          { label: "Lớn hơn hoặc bằng", latex: "\\ge" },
          { label: "Khác", latex: "\\ne" },
          { label: "Xấp xỉ", latex: "\\approx" },
          { label: "Suy ra", latex: "\\Rightarrow" },
          { label: "Tương đương", latex: "\\Leftrightarrow" },
          { label: "Vô cực", latex: "\\infty" },
          { label: "Pi", latex: "\\pi" },
          { label: "Độ", latex: "#?^{\\circ}" },
        ],
      },
      {
        title: "Tập hợp",
        items: [
          { label: "Thuộc", latex: "\\in" },
          { label: "Không thuộc", latex: "\\notin" },
          { label: "Tập con", latex: "\\subset" },
          { label: "Hợp", latex: "\\cup" },
          { label: "Giao", latex: "\\cap" },
          { label: "Tập rỗng", latex: "\\varnothing" },
          { label: "Số thực", latex: "\\mathbb{R}" },
          { label: "Số tự nhiên", latex: "\\mathbb{N}" },
          { label: "Số nguyên", latex: "\\mathbb{Z}" },
          { label: "Số hữu tỉ", latex: "\\mathbb{Q}" },
        ],
      },
      {
        title: "Hình học",
        items: [
          { label: "Vectơ", latex: "\\overrightarrow{#?}" },
          { label: "Góc", latex: "\\widehat{#?}" },
          { label: "Đoạn thẳng", latex: "\\overline{#?}" },
          { label: "Tam giác", latex: "\\triangle #?" },
          { label: "Song song", latex: "\\parallel" },
          { label: "Vuông góc", latex: "\\perp" },
          { label: "Đồng dạng", latex: "\\sim" },
        ],
      },
      {
        title: "Đại số — Giải tích",
        items: [
          { label: "Hệ 2 phương trình", latex: "\\begin{cases}#?\\\\#?\\end{cases}" },
          { label: "Hệ 3 phương trình", latex: "\\begin{cases}#?\\\\#?\\\\#?\\end{cases}" },
          { label: "Ma trận 2×2", latex: "\\begin{pmatrix}#?&#?\\\\#?&#?\\end{pmatrix}" },
          { label: "Tổng", latex: "\\sum_{#?}^{#?}" },
          { label: "Tích phân", latex: "\\int_{#?}^{#?}#?\\,dx" },
          { label: "Giới hạn", latex: "\\lim_{#?\\to #?}" },
          { label: "Logarit", latex: "\\log_{#?}#?" },
          { label: "sin", latex: "\\sin #?" },
          { label: "cos", latex: "\\cos #?" },
          { label: "tan", latex: "\\tan #?" },
        ],
      },
    ],
  },
  {
    key: "physics",
    label: "Vật lý",
    groups: [
      {
        title: "Đại lượng",
        items: [
          { label: "Vectơ lực", latex: "\\vec{F}" },
          { label: "Vectơ", latex: "\\vec{#?}" },
          { label: "Độ biến thiên", latex: "\\Delta #?" },
          { label: "Tốc độ biến thiên", latex: "\\frac{\\Delta #?}{\\Delta t}" },
          { label: "Chỉ số", latex: "#?_{#?}" },
          { label: "Bình phương", latex: "#?^{2}" },
          { label: "Căn phân số", latex: "\\sqrt{\\frac{#?}{#?}}" },
          { label: "Tỉ lệ thuận", latex: "\\propto" },
        ],
      },
      {
        title: "Chữ Hy Lạp",
        items: [
          { label: "alpha", latex: "\\alpha" },
          { label: "beta", latex: "\\beta" },
          { label: "gamma", latex: "\\gamma" },
          { label: "lambda", latex: "\\lambda" },
          { label: "mu", latex: "\\mu" },
          { label: "rho", latex: "\\rho" },
          { label: "omega", latex: "\\omega" },
          { label: "phi", latex: "\\varphi" },
          { label: "Delta", latex: "\\Delta" },
          { label: "Omega (ôm)", latex: "\\Omega" },
        ],
      },
      {
        title: "Đơn vị",
        items: [
          { label: "Đơn vị", latex: "\\,\\mathrm{#?}" },
          { label: "m/s", latex: "\\,\\mathrm{m/s}" },
          { label: "m/s²", latex: "\\,\\mathrm{m/s^2}" },
          { label: "°C", latex: "^{\\circ}\\mathrm{C}" },
          { label: "Lũy thừa 10", latex: "\\times 10^{#?}" },
          { label: "kg·m/s", latex: "\\,\\mathrm{kg\\cdot m/s}" },
        ],
      },
    ],
  },
  {
    key: "chemistry",
    label: "Hoá học",
    groups: [
      {
        title: "Chất",
        items: [
          { label: "Công thức hoá học", latex: "\\mathrm{#?}" },
          { label: "Chỉ số nguyên tử", latex: "\\mathrm{#?}_{#?}" },
          { label: "H₂SO₄", latex: "\\mathrm{H_2SO_4}" },
          { label: "Ion dương", latex: "\\mathrm{#?}^{#?+}" },
          { label: "Ion âm", latex: "\\mathrm{#?}^{#?-}" },
          { label: "Số oxi hoá", latex: "\\overset{#?}{\\mathrm{#?}}" },
          { label: "Tinh thể ngậm nước", latex: "\\mathrm{#?}\\cdot #?\\mathrm{H_2O}" },
        ],
      },
      {
        title: "Phản ứng",
        items: [
          { label: "Tạo thành", latex: "\\rightarrow" },
          { label: "Thuận nghịch", latex: "\\rightleftharpoons" },
          { label: "Có điều kiện", latex: "\\xrightarrow{#?}" },
          { label: "Đun nóng", latex: "\\xrightarrow{t^{\\circ}}" },
          { label: "Xúc tác, nhiệt độ", latex: "\\xrightarrow[#?]{t^{\\circ}}" },
          { label: "Khí bay lên", latex: "\\uparrow" },
          { label: "Kết tủa", latex: "\\downarrow" },
          { label: "Cộng", latex: "+" },
        ],
      },
    ],
  },
];

/** Mẫu để hiển thị trên nút: ô trống vẽ thành hình vuông. */
export function templatePreview(latex: string): string {
  return latex.replace(/#\?/g, "\\square");
}

/** Mẫu để chèn khi không có MathLive: bỏ dấu ô trống, giữ khung `{}` để gõ vào. */
export function templateAsLatex(latex: string): string {
  return latex.replace(/#\?/g, "");
}
