/**
 * Deterministic "LaTeX we could not render → readable plain text".
 *
 * Both export paths need the same last resort. `chem-notation.ts` already had
 * one for `\ce{...}`, ending in a hard guarantee: `{`, `}` and a bare `\`
 * never survive onto a slide. That guarantee has to hold for ORDINARY
 * formulas too — `parseLatex` (`@soanday/domain`) covers a useful subset, and
 * a formula KaTeX renders happily in the HTML deck can still fail to convert
 * to OMML (`\overbrace{a+b}^{n}` is a confirmed example). Writing that source
 * string onto the slide verbatim is exactly the "raw LaTeX on the slide" this
 * pipeline exists to remove.
 *
 * This is NOT a renderer and never guesses at layout. It rewrites only the
 * notations that have one unambiguous plain-text form, then strips the
 * remaining command syntax — so a teacher sees `a+b^n`, never
 * `\overbrace{a+b}^{n}`. `chem-notation.ts` builds on the same pieces.
 *
 * Pure and side-effect free: no clock, no randomness, no I/O.
 */

const SUBSCRIPT_DIGITS: Record<string, string> = {
  "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉",
};
const SUPERSCRIPT_CHARS: Record<string, string> = {
  "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "+": "⁺", "-": "⁻",
};

export function toSubscript(digits: string): string {
  return digits.split("").map((d) => SUBSCRIPT_DIGITS[d] ?? d).join("");
}

export function toSuperscript(chars: string): string {
  return chars.split("").map((c) => SUPERSCRIPT_CHARS[c] ?? c).join("");
}

/**
 * The hard guarantee, shared with `chem-notation.ts`: whatever we did not
 * understand, `{`, `}` and a bare `\` must not reach the slide. A `\command`
 * is dropped NAME AND ALL — leaving the bare word ("overbrace") behind would
 * read as content the teacher never wrote.
 */
export function stripLatexSyntax(value: string): string {
  return value.replace(/\\[a-zA-Z]+/g, "").replace(/[{}\\]/g, "");
}

/**
 * Commands with one exact, universally-understood plain-text form. Kept
 * deliberately short: a wrong-but-plausible substitution on a maths slide is
 * worse than a dropped decoration, so anything whose meaning depends on
 * layout (`\overbrace`, `\binom`, `\begin{matrix}`…) is NOT listed and is
 * simply stripped by `stripLatexSyntax`.
 */
const COMMAND_TEXT: Record<string, string> = {
  times: "×", div: "÷", pm: "±", mp: "∓", cdot: "·",
  le: "≤", leq: "≤", ge: "≥", geq: "≥", ne: "≠", neq: "≠", approx: "≈", equiv: "≡",
  to: "→", rightarrow: "→", leftarrow: "←", leftrightarrow: "↔", Rightarrow: "⇒", Leftrightarrow: "⇔",
  infty: "∞", sum: "Σ", prod: "∏", int: "∫", partial: "∂", nabla: "∇",
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", theta: "θ", lambda: "λ",
  mu: "μ", pi: "π", rho: "ρ", sigma: "σ", tau: "τ", phi: "φ", omega: "ω",
  Delta: "Δ", Sigma: "Σ", Omega: "Ω", Phi: "Φ", Lambda: "Λ",
  circ: "°", degree: "°", cdots: "…", ldots: "…", dots: "…",
  in: "∈", notin: "∉", subset: "⊂", cup: "∪", cap: "∩", forall: "∀", exists: "∃",
  left: "", right: "", quad: " ", qquad: " ",
};

/** `\frac{a}{b}` → `a/b`, innermost first so nested fractions resolve too. */
function flattenFractions(value: string): string {
  const pattern = /\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/;
  let out = value;
  for (let pass = 0; pass < 8 && pattern.test(out); pass += 1) {
    out = out.replace(pattern, (_m, numerator: string, denominator: string) => `${numerator}/${denominator}`);
  }
  return out;
}

/** `\sqrt{x}` → `√x`. An explicit index (`\sqrt[3]{x}`) is dropped rather than mis-rendered. */
function flattenRoots(value: string): string {
  return value.replace(/\\sqrt\s*(?:\[[^\]]*\])?\s*\{([^{}]*)\}/g, (_m, radicand: string) => `√${radicand}`);
}

/**
 * `latex` is a whole math run's source that could NOT be turned into a real
 * Equation. Returns readable plain text for it. Guaranteed: the result never
 * contains `\`, `{` or `}`.
 */
export function latexToReadableText(latex: string): string {
  let out = flattenRoots(flattenFractions(latex));

  // Known commands → their plain-text form. The whole command name is matched
  // at once, so `\in` is never substituted inside `\infty`.
  out = out.replace(/\\([a-zA-Z]+)/g, (match, name: string) => {
    const replacement = COMMAND_TEXT[name];
    return replacement === undefined ? match : replacement;
  });

  // Sub/superscripts whose content has an exact Unicode form.
  out = out.replace(/\^\{([0-9+-]+)\}/g, (_m, chars: string) => toSuperscript(chars));
  out = out.replace(/_\{([0-9]+)\}/g, (_m, digits: string) => toSubscript(digits));
  out = out.replace(/\^([0-9+-])/g, (_m, char: string) => toSuperscript(char));
  out = out.replace(/_([0-9])/g, (_m, digit: string) => toSubscript(digit));

  return stripLatexSyntax(out).replace(/[ \t]{2,}/g, " ").trim();
}
