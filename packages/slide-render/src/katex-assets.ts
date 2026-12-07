/**
 * KaTeX rendering + self-contained font assets for AI Slide Canvas decks
 * (`ai-deck/render.ts`).
 *
 * The rendered deck runs inside a `Content-Security-Policy: sandbox` iframe
 * (see `apps/web/app/api/ai-slides/[id]/render/route.ts`), which gives it an
 * OPAQUE origin. An opaque-origin document cannot load a stylesheet or font
 * from any external origin — a `<link>` to `katex.min.css` or Google Fonts
 * for KaTeX would simply fail to load. So `katexStyleTag()` inlines KaTeX's
 * layout CSS and embeds the handful of font files a rendered formula
 * actually needs as base64 `@font-face` data URIs, read from the installed
 * `katex` package at runtime and cached in module scope (pure IO, no
 * clock/RNG, so the result is the same for the life of the process).
 */
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { dirname, join } from "node:path";
import katex from "katex";
// Side-effect only: registers the `\ce{...}` chemistry macro on the shared
// katex module instance. Imported once here so every caller of
// `renderMathToHtml` gets it for free.
import "katex/contrib/mhchem";

/**
 * Resolves `katex`'s `dist/` directory LAZILY (only when a formula is
 * actually rendered), never at module load time. `require.resolve` here is
 * real Node module resolution when this file runs under Node (vitest, the
 * worker), but when webpack bundles this module for a Next.js route that
 * merely imports `@soanday/slide-render` transitively without touching
 * KaTeX, webpack rewrites
 * `require.resolve` to return its own numeric module id instead of a path.
 * Calling this eagerly at import time made `dirname(<numeric id>)` throw
 * during Next's "Collecting page data" step for every route that merely
 * imports this package, even ones that never call `katexStyleTag()`. Doing
 * the resolution here means importing this module is a no-op; the path
 * lookup only runs the first time a caller needs the fonts, at which point
 * we're always running in a real Node module graph (the worker, or
 * vitest), never inside webpack's bundle.
 */
function getKatexDistDir(): string {
  // `createRequire` is looked up through the namespace on purpose: when
  // Next/webpack bundles this file (AI Slide Canvas renders decks in the web
  // app), a literal `createRequire(import.meta.url).resolve(...)` is rewritten
  // at build time into a build-relative path that does not exist at runtime
  // (ENOENT on katex.min.css). The indirect call keeps resolution at runtime,
  // where Node finds katex from this package's own node_modules.
  const create = (nodeModule as unknown as Record<string, typeof nodeModule.createRequire>)["create" + "Require"]!;
  return join(dirname(create(import.meta.url).resolve("katex/package.json")), "dist");
}

/** Escape the five HTML-significant characters. Formula sources are LaTeX
 *  supplied by an LLM. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

interface RequiredFontFace {
  family: string;
  style: "normal" | "italic";
  weight: 400 | 700;
  file: string;
}

/**
 * Only the faces a `\(...\)` (and `\ce{...}`) formula rendered in `output:
 * "html"` mode actually paints with. KaTeX ships ~20 font files (Caligraphic,
 * Fraktur, SansSerif, Script, Typewriter, bold/italic Math variants, ...)
 * for glyphs plain deck formulas never use — embedding all of them would
 * roughly triple the payload for nothing.
 */
const REQUIRED_FONT_FACES: RequiredFontFace[] = [
  { family: "KaTeX_Main", style: "normal", weight: 400, file: "KaTeX_Main-Regular.woff2" },
  { family: "KaTeX_Main", style: "normal", weight: 700, file: "KaTeX_Main-Bold.woff2" },
  { family: "KaTeX_Main", style: "italic", weight: 400, file: "KaTeX_Main-Italic.woff2" },
  { family: "KaTeX_Math", style: "italic", weight: 400, file: "KaTeX_Math-Italic.woff2" },
  { family: "KaTeX_Size1", style: "normal", weight: 400, file: "KaTeX_Size1-Regular.woff2" },
  { family: "KaTeX_Size2", style: "normal", weight: 400, file: "KaTeX_Size2-Regular.woff2" },
  { family: "KaTeX_Size3", style: "normal", weight: 400, file: "KaTeX_Size3-Regular.woff2" },
  { family: "KaTeX_Size4", style: "normal", weight: 400, file: "KaTeX_Size4-Regular.woff2" },
  { family: "KaTeX_AMS", style: "normal", weight: 400, file: "KaTeX_AMS-Regular.woff2" },
];

function buildFontFaceRule(fontsDir: string, face: RequiredFontFace): string {
  const bytes = readFileSync(join(fontsDir, face.file));
  const base64 = bytes.toString("base64");
  return (
    `@font-face{font-family:${face.family};font-style:${face.style};` +
    `font-weight:${face.weight};font-display:block;` +
    `src:url(data:font/woff2;base64,${base64}) format("woff2")}`
  );
}

/** Builds the full inline `<style>` payload once: KaTeX's shipped layout CSS
 *  (its own `@font-face` rules stripped out — those point at relative
 *  `fonts/...woff2` URLs the sandboxed iframe can't fetch) plus our base64
 *  `@font-face` rules for `REQUIRED_FONT_FACES`. All path resolution happens
 *  here, not at module scope — see `getKatexDistDir`. */
function buildStyleTag(): string {
  const distDir = getKatexDistDir();
  const fontsDir = join(distDir, "fonts");
  const cssPath = join(distDir, "katex.min.css");
  const baseCss = readFileSync(cssPath, "utf8").replace(/@font-face\{[^}]*\}/g, "");
  const fontFaces = REQUIRED_FONT_FACES.map((face) => buildFontFaceRule(fontsDir, face)).join("");
  return `<style>${fontFaces}${baseCss}</style>`;
}

let cachedStyleTag: string | null = null;

/** Self-contained `<style>` tag carrying KaTeX's CSS + embedded fonts. Call
 *  only when the deck actually contains a rendered formula — it's tens of KB
 *  and would be dead weight on a deck with no math. Cached after first build. */
export function katexStyleTag(): string {
  if (cachedStyleTag === null) cachedStyleTag = buildStyleTag();
  return cachedStyleTag;
}

const MATH_SEGMENT = /\\\(([\s\S]*?)\\\)/g;

function renderFormula(latex: string): { html: string; ok: boolean } {
  try {
    const html = katex.renderToString(latex, { throwOnError: true, output: "html", displayMode: false });
    return { html, ok: true };
  } catch {
    return { html: "", ok: false };
  }
}

/**
 * Renders every `\(...\)` formula inside `value` to KaTeX HTML, escaping the
 * plain-text segments around it exactly like `escapeHtml` always has. Each
 * rendered formula is wrapped in a `<span class="deck-math"
 * data-latex="...">` carrying its original LaTeX source, so a later slice
 * (the PowerPoint exporter) can recover it — see `data-latex` in the
 * task-13 brief.
 *
 * `ok` is `false` when any formula in `value` fails to parse. A failed
 * formula NEVER leaks its raw LaTeX into `html` (the model's output is
 * untrusted markup-wise, and a broken `\(...\)` shown verbatim on a slide
 * reads as noise to students, unlike the teacher-facing editor which shows
 * it for fixing). It is replaced with a small generic error marker instead.
 *
 * `rendered` counts the formulas that actually came out as KaTeX markup. It
 * is what decides whether the deck needs the (~198 KB) KaTeX stylesheet and
 * fonts: `ok` cannot answer that, since a value holding one good and one
 * broken formula is `ok: false` but still needs them, and a value whose
 * formulas ALL failed is also `ok: false` and needs none of it.
 */
export function renderMathToHtml(value: string): { html: string; ok: boolean; rendered: number } {
  let html = "";
  let ok = true;
  let rendered = 0;
  let last = 0;
  const pattern = new RegExp(MATH_SEGMENT.source, "g");
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(value)) !== null) {
    if (match.index > last) html += escapeHtml(value.slice(last, match.index));
    const latex = match[1] ?? "";
    const formula = renderFormula(latex);
    if (formula.ok) {
      rendered += 1;
      html += `<span class="deck-math" data-latex="${escapeHtml(latex)}">${formula.html}</span>`;
    } else {
      ok = false;
      html += `<span class="deck-math-error" role="img" aria-label="Công thức lỗi">⚠</span>`;
    }
    last = match.index + match[0].length;
  }
  if (last < value.length) html += escapeHtml(value.slice(last));
  return { html, ok, rendered };
}
