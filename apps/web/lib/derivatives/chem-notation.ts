/**
 * Deterministic mhchem `\ce{...}` → plain display text.
 *
 * `parseLatex` (`@soanday/domain`) has zero support for the mhchem package,
 * so a chemistry math run always used to fall back to the RAW LaTeX source
 * — a teacher would see `\ce{2H2 + O2 -> 2H2O}`, braces and backslash
 * included, sitting on the slide. Writing a real mhchem parser is out of
 * scope (a wrong-but-plausible rendering is worse than a safe fallback —
 * see `pptx-editable.ts`'s doc comment), but the RAW-wrapper fallback is a
 * regression a Hoá teacher would notice on the very first export.
 *
 * This covers the middle ground: no parsing, no chemistry semantics, just a
 * handful of mhchem notations that have an exact, unambiguous Unicode
 * equivalent — element/group subscripts, reaction arrows, explicit `^`
 * charge superscripts. Anything else is left exactly as written. The one
 * hard guarantee, held even for input this function doesn't understand:
 * `\ce`, `{`, `}` and a bare `\` never survive into the returned string.
 *
 * Standalone and side-effect free on purpose, so the HTML/KaTeX export path
 * can reuse it later without pulling in anything pptx-specific.
 */

import { stripLatexSyntax, toSubscript, toSuperscript } from "./latex-readable.js";

/** Index of the `}` matching the `{` at `openIndex`, or -1 if unbalanced. */
function matchingBraceEnd(src: string, openIndex: number): number {
  let depth = 0;
  for (let i = openIndex; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

const CE_PREFIX = "\\ce{";

/**
 * `latex` is a whole math run's LaTeX source. Returns the transformed
 * display text when it is exactly one `\ce{...}` block (surrounding
 * whitespace ignored), or `null` when it isn't a chemistry run at all —
 * the caller should fall through to the normal `parseLatex` path for null.
 */
export function convertCeToDisplayText(latex: string): string | null {
  const trimmed = latex.trim();
  if (!trimmed.startsWith(CE_PREFIX)) return null;
  const openIndex = CE_PREFIX.length - 1;
  const closeIndex = matchingBraceEnd(trimmed, openIndex);
  if (closeIndex !== trimmed.length - 1) return null; // unbalanced, or trailing content after the block
  const inner = trimmed.slice(CE_PREFIX.length, closeIndex);
  if (inner.trim().length === 0) return null;

  let out = inner
    .replace(/<=>/g, "⇌")
    .replace(/<->/g, "⇌")
    .replace(/->/g, "→")
    .replace(/<-/g, "←");

  // Element/group subscripts: a digit run directly after a letter or ')'.
  out = out.replace(/([A-Za-z)])(\d+)/g, (_m, before: string, digits: string) => before + toSubscript(digits));

  // Explicit `^` charge superscripts: `^2-`, `^2+`, `^-`, `^+`, optionally braced (`^{2-}`).
  out = out.replace(/\^\{?(\d*[+-]+)\}?/g, (_m, charge: string) => toSuperscript(charge));

  // Safety net, shared with every other "we could not render this" path (see
  // `latex-readable.ts`): whatever we didn't recognise — nested grouping
  // braces, an unhandled `\command` — must still never leak `\ce`/`{`/`}`/`\`
  // onto the slide.
  return stripLatexSyntax(out);
}
