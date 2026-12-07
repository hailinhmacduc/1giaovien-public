/**
 * LaTeX → cây công thức trung lập, để bộ xuất .docx dựng thành công thức Word.
 *
 * Nội dung giáo án giữ công thức dưới dạng `\(…\)` — do bộ trích xuất đọc từ
 * file Word, hoặc do giáo viên nhập bằng trình sửa công thức. Nếu lúc xuất
 * Word cứ ghi thẳng chuỗi đó ra thì giáo viên mở file lên thấy "\frac{a}{b}"
 * nằm giữa bài — tệ hơn cả lúc công thức bị mất.
 *
 * Phủ những gì giáo án Toán, Vật lý, Hoá học ở phổ thông cần: phân số, căn,
 * mũ/chỉ số, ngoặc, chữ Hy Lạp, toán tử và mũi tên, vectơ/gạch trên, mũi tên
 * phản ứng có điều kiện, hệ phương trình, ma trận. Gặp lệnh lạ thì báo
 * `ok: false` để chỗ gọi ghi nguyên chuỗi, không đoán bừa.
 *
 * Cây trả về cố tình **không** phụ thuộc thư viện `docx`: gói domain phải chạy
 * được cả trên trình duyệt, còn việc dựng ra XML là của worker.
 */

export type LatexNode =
  | { kind: "text"; value: string; upright?: boolean }
  | { kind: "frac"; num: LatexNode[]; den: LatexNode[] }
  | { kind: "script"; base: LatexNode[]; sub: LatexNode[] | null; sup: LatexNode[] | null }
  | { kind: "sqrt"; degree: LatexNode[] | null; body: LatexNode[] }
  | { kind: "delim"; open: string; close: string; body: LatexNode[] }
  /** Dấu đặt trên/dưới một biểu thức: `acc` (mũ, vectơ một chữ), `bar` (gạch), `group` (mũi tên dài trên AB). */
  | { kind: "accent"; mode: "acc" | "bar" | "group"; chr: string; position: "top" | "bot"; body: LatexNode[] }
  /** Mũi tên có chữ bên trên/dưới — điều kiện phản ứng hoá học. */
  | { kind: "arrow"; chr: string; above: LatexNode[]; below: LatexNode[] | null }
  /** Hệ phương trình (`cases`), ma trận, `aligned`…: các hàng, mỗi hàng các ô. */
  | { kind: "matrix"; env: string; rows: LatexNode[][][] };

export interface LatexParse {
  nodes: LatexNode[];
  /** `false` khi gặp lệnh chưa hỗ trợ — chỗ gọi phải quay về ghi chữ thường. */
  ok: boolean;
}

/** `\left\{` và bạn bè: tên lệnh → ký tự thật. */
const DELIM_NAME: Record<string, string> = {
  "\\{": "{", "\\}": "}", "\\|": "‖", "\\langle": "⟨", "\\rangle": "⟩", "\\vert": "|", "\\Vert": "‖",
  "\\lfloor": "⌊", "\\rfloor": "⌋", "\\lceil": "⌈", "\\rceil": "⌉", ".": "",
};

/** Lệnh không đối số → ký tự Unicode. */
export const LATEX_SYMBOLS: Readonly<Record<string, string>> = {
  // Hy Lạp
  "\\alpha": "α", "\\beta": "β", "\\gamma": "γ", "\\delta": "δ", "\\epsilon": "ϵ", "\\varepsilon": "ε", "\\zeta": "ζ",
  "\\eta": "η", "\\theta": "θ", "\\vartheta": "ϑ", "\\iota": "ι", "\\kappa": "κ", "\\lambda": "λ", "\\mu": "μ",
  "\\nu": "ν", "\\xi": "ξ", "\\pi": "π", "\\varpi": "ϖ", "\\rho": "ρ", "\\varrho": "ϱ", "\\sigma": "σ",
  "\\varsigma": "ς", "\\tau": "τ", "\\upsilon": "υ", "\\phi": "ϕ", "\\varphi": "φ", "\\chi": "χ", "\\psi": "ψ",
  "\\omega": "ω", "\\Gamma": "Γ", "\\Delta": "Δ", "\\Theta": "Θ", "\\Lambda": "Λ", "\\Xi": "Ξ", "\\Pi": "Π",
  "\\Sigma": "Σ", "\\Upsilon": "Υ", "\\Phi": "Φ", "\\Psi": "Ψ", "\\Omega": "Ω",
  // Toán tử, quan hệ
  "\\cdot": "·", "\\times": "×", "\\div": "÷", "\\pm": "±", "\\mp": "∓", "\\ast": "∗", "\\star": "⋆",
  "\\circ": "∘", "\\degree": "°", "\\bullet": "•", "\\le": "≤", "\\leq": "≤", "\\ge": "≥", "\\geq": "≥",
  "\\ne": "≠", "\\neq": "≠", "\\approx": "≈", "\\simeq": "≃", "\\cong": "≅", "\\equiv": "≡", "\\sim": "∼",
  "\\propto": "∝", "\\ll": "≪", "\\gg": "≫", "\\parallel": "∥", "\\perp": "⊥", "\\mid": "∣",
  // Tập hợp, logic
  "\\in": "∈", "\\notin": "∉", "\\ni": "∋", "\\subset": "⊂", "\\supset": "⊃", "\\subseteq": "⊆", "\\supseteq": "⊇",
  "\\cup": "∪", "\\cap": "∩", "\\setminus": "∖", "\\emptyset": "∅", "\\varnothing": "∅", "\\forall": "∀",
  "\\exists": "∃", "\\neg": "¬", "\\land": "∧", "\\lor": "∨", "\\wedge": "∧", "\\vee": "∨",
  // Mũi tên
  "\\to": "→", "\\rightarrow": "→", "\\leftarrow": "←", "\\gets": "←", "\\leftrightarrow": "↔",
  "\\Rightarrow": "⇒", "\\Leftarrow": "⇐", "\\Leftrightarrow": "⇔", "\\implies": "⟹", "\\iff": "⟺",
  "\\longrightarrow": "⟶", "\\longleftarrow": "⟵", "\\longleftrightarrow": "⟷", "\\Longrightarrow": "⟹",
  "\\rightleftharpoons": "⇌", "\\leftrightharpoons": "⇋", "\\uparrow": "↑", "\\downarrow": "↓",
  "\\updownarrow": "↕", "\\mapsto": "↦",
  // Khác
  "\\infty": "∞", "\\partial": "∂", "\\nabla": "∇", "\\angle": "∠", "\\triangle": "△", "\\square": "□",
  "\\prime": "′", "\\ldots": "…", "\\dots": "…", "\\cdots": "⋯", "\\vdots": "⋮", "\\ddots": "⋱",
  "\\hbar": "ℏ", "\\ell": "ℓ", "\\Re": "ℜ", "\\Im": "ℑ", "\\aleph": "ℵ", "\\therefore": "∴", "\\because": "∵",
  "\\sum": "∑", "\\prod": "∏", "\\coprod": "∐", "\\int": "∫", "\\iint": "∬", "\\iiint": "∭", "\\oint": "∮",
  "\\bigcup": "⋃", "\\bigcap": "⋂", "\\lbrace": "{", "\\rbrace": "}", "\\langle": "⟨", "\\rangle": "⟩",
  "\\|": "‖", "\\vert": "|", "\\Vert": "‖", "\\backslash": "\\",
};

/** Hàm viết đứng: sin, cos, log… */
const FUNCTIONS = new Set([
  "sin", "cos", "tan", "cot", "sec", "csc", "arcsin", "arccos", "arctan", "sinh", "cosh", "tanh", "coth",
  "log", "ln", "lg", "exp", "lim", "max", "min", "sup", "inf", "det", "deg", "gcd", "dim", "arg", "ker", "mod",
]);

/** Khoảng trắng và lệnh trình bày không mang nội dung. */
const SPACES: Record<string, string> = {
  "\\,": " ", "\\:": " ", "\;": " ", "\\>": " ", "\\ ": " ", "\\quad": "  ", "\\qquad": "    ", "\\!": "",
  "\\displaystyle": "", "\\textstyle": "", "\\limits": "", "\\nolimits": "", "\\left.": "", "\\right.": "",
};

const ACCENTS: Record<string, { mode: "acc" | "bar" | "group"; chr: string; position: "top" | "bot" }> = {
  "\\vec": { mode: "acc", chr: "⃗", position: "top" },
  "\\hat": { mode: "acc", chr: "̂", position: "top" },
  "\\widehat": { mode: "acc", chr: "̂", position: "top" },
  "\\tilde": { mode: "acc", chr: "̃", position: "top" },
  "\\widetilde": { mode: "acc", chr: "̃", position: "top" },
  "\\dot": { mode: "acc", chr: "̇", position: "top" },
  "\\ddot": { mode: "acc", chr: "̈", position: "top" },
  "\\bar": { mode: "bar", chr: "", position: "top" },
  "\\overline": { mode: "bar", chr: "", position: "top" },
  "\\underline": { mode: "bar", chr: "", position: "bot" },
  "\\overrightarrow": { mode: "group", chr: "→", position: "top" },
  "\\overleftarrow": { mode: "group", chr: "←", position: "top" },
  "\\overleftrightarrow": { mode: "group", chr: "↔", position: "top" },
  "\\overparen": { mode: "group", chr: "⏜", position: "top" },
  "\\overset": { mode: "group", chr: "", position: "top" },
};

const ARROWS: Record<string, string> = {
  "\\xrightarrow": "→", "\\xleftarrow": "←", "\\xleftrightarrow": "↔", "\\xRightarrow": "⇒",
  "\\xrightleftharpoons": "⇌", "\\xLeftrightarrow": "⇔",
};

const BLACKBOARD: Record<string, string> = { R: "ℝ", N: "ℕ", Z: "ℤ", Q: "ℚ", C: "ℂ", P: "ℙ", H: "ℍ" };

/** Lệnh một đối số chỉ để trang trí — bỏ lớp vỏ, giữ ruột (viết đứng). */
const UPRIGHT = new Set(["\\text", "\\mathrm", "\\textrm", "\\operatorname", "\\textnormal", "\\mbox"]);
const STYLED = new Set(["\\mathbf", "\\mathit", "\\boldsymbol", "\\bm", "\\mathsf", "\\mathcal", "\\textbf", "\\textit", "\\mathscr", "\\mathfrak"]);

const ENVIRONMENTS = new Set([
  "cases", "rcases", "matrix", "pmatrix", "bmatrix", "Bmatrix", "vmatrix", "Vmatrix", "array",
  "aligned", "align", "align*", "gathered", "gather", "gather*", "split", "alignedat", "eqnarray",
]);

class Reader {
  index = 0;
  ok = true;
  /** Đang ở trong môi trường nhiều hàng: `&` và `\\` là ranh giới ô/hàng. */
  envDepth = 0;
  constructor(readonly src: string) {}

  eof() { return this.index >= this.src.length; }
  peek() { return this.src[this.index] ?? ""; }
  next() { return this.src[this.index++] ?? ""; }

  /** Đọc tên lệnh sau dấu `\`, kể cả lệnh một ký tự như `\{`. */
  command(): string {
    let name = "\\";
    if (/[a-zA-Z]/.test(this.peek())) {
      while (/[a-zA-Z]/.test(this.peek())) name += this.next();
      if (this.peek() === "*" && (name === "\\operatorname")) this.next();
    } else {
      name += this.next();
    }
    return name;
  }

  /** Một đối số: `{…}` hoặc đúng một ký tự, đúng như LaTeX quy định. */
  argument(): LatexNode[] {
    this.skipSpace();
    if (this.peek() === "{") {
      this.next();
      const nodes = this.sequence("}");
      if (this.peek() === "}") this.next();
      else this.ok = false;
      return nodes;
    }
    if (this.eof()) {
      this.ok = false;
      return [];
    }
    if (this.peek() === "\\") return this.sequenceOfOne();
    return [{ kind: "text", value: this.next() }];
  }

  /** Đối số dạng chữ thô `{cases}` — tên môi trường, cột của `array`. */
  rawArgument(): string {
    this.skipSpace();
    if (this.peek() !== "{") {
      this.ok = false;
      return "";
    }
    const close = this.src.indexOf("}", this.index);
    if (close < 0) {
      this.ok = false;
      this.index = this.src.length;
      return "";
    }
    const raw = this.src.slice(this.index + 1, close);
    this.index = close + 1;
    return raw;
  }

  /** Đối số tuỳ chọn `[…]`, trả null khi không có. */
  optional(): LatexNode[] | null {
    this.skipSpace();
    if (this.peek() !== "[") return null;
    this.next();
    const nodes = this.sequence("]");
    if (this.peek() === "]") this.next();
    else this.ok = false;
    return nodes;
  }

  private sequenceOfOne(): LatexNode[] {
    const before = this.index;
    const nodes = this.sequence("", true);
    if (nodes.length === 0) this.index = before;
    return nodes;
  }

  skipSpace() {
    while (this.peek() === " ") this.next();
  }

  private atRowBreak(): boolean {
    return this.envDepth > 0 && this.src.startsWith("\\\\", this.index);
  }

  private atEnd(): boolean {
    return this.envDepth > 0 && this.src.startsWith("\\end", this.index);
  }

  sequence(stop: string, single = false): LatexNode[] {
    const nodes: LatexNode[] = [];
    let buffer = "";
    const flush = () => {
      if (buffer) nodes.push({ kind: "text", value: buffer });
      buffer = "";
    };

    while (!this.eof()) {
      const ch = this.peek();
      if (stop && ch === stop) break;
      if (ch === "}") break;
      if (this.envDepth > 0 && (ch === "&" || this.atRowBreak() || this.atEnd())) break;

      if (ch === "^" || ch === "_") {
        this.next();
        flush();
        const base = nodes.pop() ?? { kind: "text" as const, value: "" };
        const arg = this.argument();
        const existing = base.kind === "script" ? base : null;
        nodes.push({
          kind: "script",
          base: existing ? existing.base : [base],
          sub: ch === "_" ? arg : existing?.sub ?? null,
          sup: ch === "^" ? arg : existing?.sup ?? null,
        });
        if (single) break;
        continue;
      }

      if (ch === "{") {
        this.next();
        flush();
        nodes.push(...this.sequence("}"));
        if (this.peek() === "}") this.next();
        else this.ok = false;
        if (single) break;
        continue;
      }

      if (ch === "'") {
        this.next();
        buffer += "′";
        if (single) break;
        continue;
      }

      if (ch !== "\\") {
        // Dấu cách trong chế độ toán không có nghĩa, trừ khi nằm giữa chữ.
        buffer += this.next();
        if (single) break;
        continue;
      }

      this.next();
      const name = this.command();

      if (name === "\\frac" || name === "\\dfrac" || name === "\\tfrac" || name === "\\cfrac") {
        flush();
        nodes.push({ kind: "frac", num: this.argument(), den: this.argument() });
      } else if (name === "\\binom") {
        flush();
        const top = this.argument();
        const bottom = this.argument();
        nodes.push({ kind: "delim", open: "(", close: ")", body: [{ kind: "matrix", env: "binom", rows: [[top], [bottom]] }] });
      } else if (name === "\\sqrt") {
        flush();
        const degree = this.optional();
        nodes.push({ kind: "sqrt", degree, body: this.argument() });
      } else if (name === "\\left") {
        flush();
        const open = this.delimiter();
        // Đặt về null trước đã; `\right` ở nhánh dưới sẽ điền vào. Còn null
        // nghĩa là công thức thiếu vế đóng — thà báo không đọc nổi còn hơn
        // dựng ra file Word hỏng mà giáo viên chỉ phát hiện lúc đứng ở máy in.
        this.pendingClose = null;
        const body = this.sequence("");
        const close = this.pendingClose;
        if (close === null) this.ok = false;
        nodes.push({ kind: "delim", open, close: close ?? "", body });
        this.pendingClose = "";
      } else if (name === "\\right") {
        flush();
        this.pendingClose = this.delimiter();
        break;
      } else if (name === "\\big" || name === "\\Big" || name === "\\bigg" || name === "\\Bigg" || name === "\\bigl" || name === "\\bigr" || name === "\\Bigl" || name === "\\Bigr") {
        buffer += this.delimiter();
      } else if (UPRIGHT.has(name)) {
        flush();
        nodes.push(...markUpright(this.argument()));
      } else if (STYLED.has(name)) {
        flush();
        nodes.push(...this.argument());
      } else if (name === "\\mathbb") {
        flush();
        const arg = this.argument();
        nodes.push(...arg.map((node) => node.kind === "text"
          ? { ...node, value: [...node.value].map((letter) => BLACKBOARD[letter] ?? letter).join("") }
          : node));
      } else if (name in ACCENTS) {
        flush();
        const accent = ACCENTS[name]!;
        if (name === "\\overset") {
          const over = this.argument();
          const body = this.argument();
          nodes.push({ kind: "script", base: body, sub: null, sup: over });
        } else {
          nodes.push({ kind: "accent", ...accent, body: this.argument() });
        }
      } else if (name in ARROWS) {
        flush();
        const below = this.optional();
        nodes.push({ kind: "arrow", chr: ARROWS[name]!, above: this.argument(), below });
      } else if (name === "\\begin") {
        flush();
        const env = this.rawArgument();
        if (!ENVIRONMENTS.has(env)) {
          this.ok = false;
          break;
        }
        if (env === "array" || env === "alignedat") this.rawArgument();
        nodes.push(this.environment(env));
      } else if (name === "\\\\") {
        // Xuống dòng ngoài môi trường nhiều hàng: coi như khoảng trắng.
        buffer += " ";
      } else if (name in SPACES) {
        buffer += SPACES[name];
      } else if (name === "\\placeholder") {
        this.optional();
        this.argument();
      } else if (name === "\\%" || name === "\\$" || name === "\\&" || name === "\\#" || name === "\\_" || name === "\\{" || name === "\\}") {
        buffer += name.slice(1);
      } else if (name in LATEX_SYMBOLS) {
        buffer += LATEX_SYMBOLS[name];
      } else if (FUNCTIONS.has(name.slice(1))) {
        flush();
        nodes.push({ kind: "text", value: name.slice(1), upright: true });
      } else {
        this.ok = false;
        break;
      }
      if (single) break;
    }
    flush();
    return nodes;
  }

  /** Thân `\begin{env}…\end{env}`: hàng tách bởi `\\`, ô tách bởi `&`. */
  private environment(env: string): LatexNode {
    this.envDepth += 1;
    const rows: LatexNode[][][] = [];
    let row: LatexNode[][] = [];
    for (;;) {
      row.push(this.sequence(""));
      if (this.peek() === "&") {
        this.next();
        continue;
      }
      if (this.src.startsWith("\\\\", this.index)) {
        this.index += 2;
        this.optional();
        rows.push(row);
        row = [];
        continue;
      }
      break;
    }
    this.envDepth -= 1;
    if (row.some((cell) => cell.length > 0) || rows.length === 0) rows.push(row);
    if (!this.src.startsWith("\\end", this.index)) {
      this.ok = false;
      return { kind: "matrix", env, rows };
    }
    this.index += "\\end".length;
    if (this.rawArgument() !== env) this.ok = false;
    return { kind: "matrix", env, rows };
  }

  pendingClose: string | null = "";

  private delimiter(): string {
    this.skipSpace();
    if (this.peek() === "\\") {
      this.next();
      const name = this.command();
      if (name in DELIM_NAME) return DELIM_NAME[name]!;
      this.ok = false;
      return "";
    }
    const ch = this.next();
    return ch === "." ? "" : ch;
  }
}

function markUpright(nodes: LatexNode[]): LatexNode[] {
  return nodes.map((node) => (node.kind === "text" ? { ...node, upright: true } : node));
}

/**
 * Đọc một chuỗi LaTeX. Gặp lệnh lạ thì trả `ok: false` để chỗ gọi ghi nguyên
 * chuỗi ra như chữ, không đoán bừa.
 */
export function parseLatex(latex: string): LatexParse {
  const reader = new Reader(latex.trim());
  const nodes = reader.sequence("");
  const ok = reader.ok && reader.eof() && nodes.length > 0;
  return { nodes, ok };
}
