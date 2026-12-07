/**
 * Client-side "build a REAL, editable .pptx from a measured deck".
 *
 * `deck-measure.ts` gives us box geometry + styled text/math runs for every
 * slide (see `MeasuredSlide`). This module turns that into an actual
 * PowerPoint file: pptxgenjs lays out a background image plus real text
 * boxes, and — because pptxgenjs cannot emit Office Math — every math run is
 * first written as a unique marker string, then `injectOmmlRuns` opens the
 * generated .pptx zip and swaps each marker's `<a:r>` run for a real
 * `<m:oMath>` Equation wrapped in `mc:AlternateContent` (Word/PowerPoint's
 * own pattern for "new feature the reader's app might not understand yet":
 * `mc:Choice` carries the OMML, `mc:Fallback` carries the original LaTeX as
 * plain text). A formula `parseLatex` can't represent degrades straight to
 * plain text instead — never a half-written Equation, never a dropped run.
 *
 * Chemistry (`\ce{...}`, the mhchem package): `parseLatex` has no support for
 * it at all (confirmed against `packages/domain/src/lesson-math/latex-to-math.ts`),
 * so a chemistry run always fails to parse there. No `\ce`-to-basic-LaTeX
 * preprocessing is attempted here either — writing one that's honest about
 * the subset of mhchem it covers is a real parser in its own right, and a
 * wrong guess would be worse than a safe fallback. What IS done, in
 * `chem-notation.ts`: a `\ce{...}` run is recognised before it ever reaches
 * `parseLatex`, and converted to plain display text with Unicode
 * subscripts/superscripts/arrows where that conversion is unambiguous —
 * so a teacher sees "2H₂ + O₂ → 2H₂O" on the slide, not the raw
 * "\ce{2H2 + O2 -> 2H2O}" wrapper.
 */

import { latexNodesToOmml, parseLatex } from "@soanday/domain";
import JSZip from "jszip";
import { convertCeToDisplayText } from "./chem-notation.js";
import { latexToReadableText } from "./latex-readable.js";
import type { MeasuredBox, MeasuredSlide } from "./deck-measure.js";

const EMU_SLIDE_WIDTH_IN = 13.333; // pptxgenjs 16:9 widescreen width in inches, matches html-deck-export.ts

const OMATH_NS = "http://schemas.openxmlformats.org/officeDocument/2006/math";
const MC_NS = "http://schemas.openxmlformats.org/markup-compatibility/2006";
const A14_NS = "http://schemas.microsoft.com/office/drawing/2010/main";

/**
 * Drops the characters XML 1.0 forbids outright (everything below U+0020
 * except tab/LF/CR, plus the two non-characters). They have no escape form —
 * `&#11;` is just as illegal as a literal `\x0B` — so a stray control
 * character from a model would yield a .pptx no reader can open. Applied to
 * every string this module puts into the file, before escaping.
 */
function stripXmlIllegalChars(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "");
}

function escapeXml(text: string): string {
  return stripXmlIllegalChars(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * A fresh random nonce for one export's run markers. The marker is written
 * into the deck as ordinary run text and later found by string search, so a
 * PREDICTABLE marker is a hijack: slot text a model wrote containing
 * `⟪OMML:0:0⟫` verbatim would be taken for a real formula's placeholder, and
 * that slide's text would be replaced by someone else's Equation.
 */
function newMarkerNonce(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID().replace(/-/g, "")
    : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
}

/** Unique per-run marker text embedded as a run's ONLY content, so it's safe to find-and-replace the whole enclosing `<a:r>`. */
function markerFor(nonce: string, slideIndex: number, runIndex: number): string {
  return `\u27EAOMML:${nonce}:${slideIndex}:${runIndex}\u27EB`;
}

export interface OmmlInjectionPlan {
  marker: string;
  latex: string;
}

interface PptxTextRun {
  text: string;
  options: Record<string, unknown>;
}

/** Builds the pptxgenjs run array for one measured box, recording a plan entry for every math run. */
function buildBoxRuns(
  box: MeasuredBox,
  nonce: string,
  slideIndex: number,
  nextRunIndex: () => number,
  plan: OmmlInjectionPlan[],
  safeFonts: boolean,
): PptxTextRun[] {
  const shared = {
    fontFace: safeFonts ? "Arial" : box.fontFamily,
    fontSize: box.fontSizePx * 0.75,
    color: box.color.replace(/^#/, ""),
    bold: box.bold,
    italic: box.italic,
  };
  return box.runs.map((run) => {
    // pptxgenjs escapes `&`/`<`/`>` for us but does NOT drop XML-illegal
    // control characters, so scrub every model-authored string on the way in.
    if (run.kind === "text") return { text: stripXmlIllegalChars(run.value), options: { ...shared } };
    const chemistry = convertCeToDisplayText(run.value);
    if (chemistry !== null) return { text: stripXmlIllegalChars(chemistry), options: { ...shared } };
    const marker = markerFor(nonce, slideIndex, nextRunIndex());
    plan.push({ marker, latex: run.value });
    return { text: marker, options: { ...shared } };
  });
}

/** Minimal shape of pptxgenjs we rely on — keeps the dynamic import typed. */
interface PptxSlideLike {
  background: { data: string };
  addText(runs: PptxTextRun[], options: Record<string, unknown>): void;
  addNotes(notes: string): void;
}
interface PptxLike {
  defineLayout(opts: { name: string; width: number; height: number }): void;
  layout: string;
  title?: string;
  addSlide(): PptxSlideLike;
  write(opts: { outputType: "arraybuffer" }): Promise<unknown>;
}

/**
 * Builds a real, editable .pptx: background image + text boxes for every
 * `MeasuredSlide`, with math runs resolved to PowerPoint Equations via
 * `injectOmmlRuns`. `safeFonts: true` replaces every font with "Arial" —
 * for teachers whose machine is missing the deck's Vietnamese display fonts.
 */
export async function buildEditableDeckPptx(
  slides: MeasuredSlide[],
  opts: { title?: string; safeFonts?: boolean } = {},
): Promise<Blob> {
  const [first] = slides;
  if (!first) throw new Error("no-slides");
  const mod = await import("pptxgenjs");
  const PptxGenJS = (mod as unknown as { default: new () => PptxLike }).default;
  const pptx = new PptxGenJS();

  const width = EMU_SLIDE_WIDTH_IN;
  const ratio = first.w > 0 ? first.h / first.w : 9 / 16;
  const height = Math.round(width * ratio * 1000) / 1000;
  pptx.defineLayout({ name: "DECK", width, height });
  pptx.layout = "DECK";
  if (opts.title) pptx.title = opts.title;

  const safeFonts = opts.safeFonts === true;
  const plan: OmmlInjectionPlan[] = [];
  const nonce = newMarkerNonce();

  slides.forEach((measured, slideIndex) => {
    const slide = pptx.addSlide();
    slide.background = { data: measured.background };
    let runCounter = 0;
    for (const box of measured.boxes) {
      const runs = buildBoxRuns(box, nonce, slideIndex, () => runCounter++, plan, safeFonts);
      if (runs.length === 0) continue;
      slide.addText(runs, {
        x: (box.xPct / 100) * width,
        y: (box.yPct / 100) * height,
        w: (box.wPct / 100) * width,
        h: (box.hPct / 100) * height,
        align: box.align,
        valign: "top",
        margin: 0,
        shrinkText: false,
        isTextBox: true,
        wrap: true,
      });
    }
    const notes = stripXmlIllegalChars(measured.notes.join("\n")).trim();
    if (notes) slide.addNotes(notes);
  });

  const raw = new Uint8Array((await pptx.write({ outputType: "arraybuffer" })) as ArrayBuffer);
  const bytes = plan.length > 0 ? await injectOmmlRuns(raw, plan) : raw;
  return new Blob([bytes as BlobPart], { type: "application/vnd.openxmlformats-officedocument.presentationml.presentation" });
}

/** Replaces the FIRST occurrence of `needle` — never `split`/`join`, which would rewrite every occurrence of a string the model could also have written itself. */
function replaceFirst(haystack: string, needle: string, replacement: string): string {
  const index = haystack.indexOf(needle);
  return index < 0 ? haystack : haystack.slice(0, index) + replacement + haystack.slice(index + needle.length);
}

/** Finds the `<a:r>…</a:r>` run whose `<a:t>` holds `marker` and replaces the whole run with `replacement`. */
function replaceMarkerRun(xml: string, marker: string, replacement: string): string {
  const markerIndex = xml.indexOf(marker);
  if (markerIndex < 0) return xml;
  const runStart = xml.lastIndexOf("<a:r>", markerIndex);
  const runEndIndex = xml.indexOf("</a:r>", markerIndex);
  if (runStart < 0 || runEndIndex < 0) return xml;
  const runEnd = runEndIndex + "</a:r>".length;
  return xml.slice(0, runStart) + replacement + xml.slice(runEnd);
}

/**
 * Post-processes a pptxgenjs-generated .pptx: for every `{marker, latex}` in
 * `plan`, finds the marker inside `ppt/slides/slideN.xml` and either
 * - `parseLatex(latex).ok`: replaces the whole marker run with an
 *   `mc:AlternateContent` carrying a real `<m:oMath>` Equation (Choice) and
 *   the original LaTeX as plain text (Fallback) — PowerPoint renders the
 *   Equation, anything older/unaware renders the Fallback text.
 * - otherwise: swaps just the marker substring for the escaped LaTeX text,
 *   leaving the run's own formatting untouched — plain text, never a
 *   half-written Equation.
 *
 * Every slide XML part is re-parsed as a plain string, never touched via
 * XML DOM APIs (none are available in this environment for XHTML/XML with
 * namespaces without extra dependencies), so this is careful to work only
 * within `<a:t>…</a:t>` / `<a:r>…</a:r>` boundaries pptxgenjs itself emits.
 */
export async function injectOmmlRuns(zipBytes: Uint8Array, plan: OmmlInjectionPlan[]): Promise<Uint8Array> {
  if (plan.length === 0) return zipBytes;
  const zip = await JSZip.loadAsync(zipBytes);
  const slidePaths = Object.keys(zip.files).filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name));

  for (const path of slidePaths) {
    const file = zip.file(path);
    if (!file) continue;
    let xml = await file.async("string");
    let changed = false;
    for (const { marker, latex } of plan) {
      if (!xml.includes(marker)) continue;
      changed = true;
      const parsed = parseLatex(latex);
      if (parsed.ok) {
        const oMath = latexNodesToOmml(parsed.nodes);
        // `a14:m` (CT_M, the DrawingML-2010 "mathematics" extension) takes a
        // single `m:oMathPara` child, NOT a bare `m:oMath` — that is exactly
        // what PowerPoint itself writes, and `mc:Choice Requires="a14"` is
        // taken by every modern PowerPoint, so an out-of-schema child here is
        // the kind of thing that makes PowerPoint offer to "repair" the file.
        //
        // No `m:oMathParaPr` is emitted: its only meaningful child is `m:jc`
        // (math-paragraph justification), and the enclosing text box already
        // carries the slot's own alignment via `a:pPr algn` — writing e.g.
        // `centerGroup` here would silently override it. The element is
        // optional in CT_OMathPara, so omitting it leaves the reader's default
        // justification in place.
        //
        // This is where the .pptx path necessarily differs from the .docx one
        // (`apps/worker/src/jobs/docx-math.ts`), which drops the very same
        // `latexNodesToOmml` output in as a bare `m:oMath` child of a `w:p`:
        // in WordprocessingML that IS the schema for an inline equation, and
        // the `m` namespace is declared once on the document root. DrawingML
        // has no equivalent slot inside `a:p`, so the equation has to travel
        // through the `mc:AlternateContent`/`a14:m` extension — hence the
        // extra `m:oMathPara` wrapper and the locally-declared `xmlns:m`.
        const replacement =
          `<mc:AlternateContent xmlns:mc="${MC_NS}">` +
          `<mc:Choice xmlns:a14="${A14_NS}" Requires="a14"><a14:m><m:oMathPara xmlns:m="${OMATH_NS}">${oMath}</m:oMathPara></a14:m></mc:Choice>` +
          `<mc:Fallback><a:r><a:t xml:space="preserve">${escapeXml(latex)}</a:t></a:r></mc:Fallback>` +
          `</mc:AlternateContent>`;
        xml = replaceMarkerRun(xml, marker, replacement);
      } else {
        // NOT the raw LaTeX: acceptance criterion #1 is "no raw LaTeX on the
        // slide", and a formula KaTeX renders fine can still fail `parseLatex`
        // (`\overbrace{a+b}^{n}` is a confirmed case). Degrade it the same way
        // `chem-notation.ts` degrades an unrecognised `\ce{...}` — no
        // backslash, no brace ever reaches the slide.
        // Only the marker substring is swapped, so the run keeps its own
        // `<a:rPr>` (font, size, colour) — and only the FIRST occurrence, since
        // every marker is unique to one run by construction.
        xml = replaceFirst(xml, marker, escapeXml(latexToReadableText(latex)));
      }
    }
    if (changed) zip.file(path, xml);
  }

  return zip.generateAsync({ type: "uint8array" });
}
