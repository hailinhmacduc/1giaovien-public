/**
 * Mọi công thức trong hệ thống chỉ có MỘT dạng: `\(…\)`. Model hay viết `$…$`
 * (đã gặp ở Đề kiểm tra) hoặc `\[…\]`, còn bộ trích .docx có khi cắt công thức
 * qua hai dòng. Chuẩn hoá ở một chỗ để mọi tầng phía sau chỉ phải biết một dạng.
 *
 * `$50` (tiền tệ) KHÔNG được coi là công thức: chỉ nhận `$…$` khi phần bên trong
 * không rỗng, không bắt đầu/kết thúc bằng khoảng trắng và không chứa xuống dòng.
 */

const INLINE_PAREN = /\\\(([\s\S]*?)\\\)/g;
const DISPLAY_BRACKET = /\\\[([\s\S]*?)\\\]/g;
const DOUBLE_DOLLAR = /\$\$([^\n$]+?)\$\$/g;
const SINGLE_DOLLAR = /(?<!\$)\$(?!\s)([^\n$]+?)(?<!\s)\$(?!\$)/g;

/** Gộp khoảng trắng/xuống dòng bên trong một công thức về một dấu cách. */
function tidy(latex: string): string {
  return latex.replace(/\s*\n\s*/g, " ").trim();
}

export function normalizeMathDelimiters(value: string): string {
  let result = value
    .replace(DISPLAY_BRACKET, (_m, latex?: string) => `\\(${tidy(latex ?? "")}\\)`)
    .replace(DOUBLE_DOLLAR, (_m, latex?: string) => `\\(${tidy(latex ?? "")}\\)`);

  // Manually process $…$ to handle adjacent pairs: $a+b$$c+d$ → \(a+b\)\(c+d\)
  let output = "";
  let i = 0;
  const chars = result.split("");
  while (i < chars.length) {
    const char = chars[i] as string;
    const nextChar = i + 1 < chars.length ? (chars[i + 1] as string) : "";
    if (char === "$" && nextChar !== "$" && !/\s/.test(nextChar) && nextChar !== "") {
      // Found opening $ followed by non-whitespace, non-$
      let j = i + 1;
      let hasNewline = false;
      while (j < chars.length && chars[j] !== "$") {
        if (chars[j] === "\n") hasNewline = true;
        j++;
      }
      const closeChar = j < chars.length ? (chars[j] as string) : "";
      const prevChar = j > 0 ? (chars[j - 1] as string) : "";
      if (closeChar === "$" && !/\s/.test(prevChar) && !hasNewline) {
        // Found closing $ not preceded by whitespace and no newline in content
        const latex = chars.slice(i + 1, j).join("");
        output += `\\(${tidy(latex)}\\)`;
        i = j + 1;
      } else {
        output += char;
        i++;
      }
    } else {
      output += char;
      i++;
    }
  }

  result = output.replace(INLINE_PAREN, (_m, latex?: string) => `\\(${tidy(latex ?? "")}\\)`);
  return result;
}

export function collectMathSegments(value: string): string[] {
  const segments: string[] = [];
  const pattern = new RegExp(INLINE_PAREN.source, "g");
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(value)) !== null) segments.push(match[1] ?? "");
  return segments;
}

export function hasUnbalancedMath(value: string): boolean {
  const opens = (value.match(/\\\(/g) ?? []).length;
  const closes = (value.match(/\\\)/g) ?? []).length;
  return opens !== closes;
}
